//! The RT-880's stock bootloader, for Firmware Update on an RT-880 with
//! rt880-ui's firmware and for getting a radio back (Recover).
//!
//! The protocol's facts are fagci's rt880-fw `flash.py` (no licence there: facts only, re-written), proven on a radio
//! on Dec 21, 2026 by rt880-ui's `tools/rt880_flash.py`: 115200 8N1; [`CONNECT`] three times, each answered
//! [`ACK`]; [`UPDATE`], answered once the bootloader has erased the application area (seconds: [`ERASE_MS`]); then
//! [`BLOCKS`] blocks of 1 KB, each `0x57`, the offset's bytes 1 and 0, the 1024 bytes and a checksum (their sum + 82),
//! answered [`ACK`] ([`NAK`]: refused, send it again); a second [`ACK`] after the last block, and the radio starts the
//! image. Its answers are single bytes. How the sender uses them (never a block twice, a stopped install only from a
//! radio switched off and on) is `src/lib/rt880send.ts`.
//!
//! The bootloader writes only from [`SLOT`] up: never itself (0x08000000-0x080027FF) and never the SPI flash (the
//! calibration, the channels). Nothing here talks to a radio.
//!
//! **The channel names' fonts** (firmware after v0.65): its images keep them on the SPI flash, and one file carries both,
//! the slot image and then Ferrite's own part (ferrite_core::part: NAMES). The bootloader gets the image alone; the
//! firmware, once it runs, takes the part through DATA_WRITE ([`font_writes`]; `src/lib/rt880fonts.ts`), in its own area
//! alone. Without it the radio works, its names in the plain font.

use crate::ffw::part_header;
use crate::link::data;
use crate::model::{MODELS, RT880};
use ferrite_core::part::{FORMAT, HEADER, NAMES};
use serde::Serialize;

/// Where the image goes: the bootloader writes from here.
pub const SLOT: u32 = 0x0800_2800;
pub const BLOCK: usize = 1024;
/// The whole slot (246 KB): the bootloader takes exactly this many blocks.
pub const IMAGE: usize = 251_904;
pub const BLOCKS: usize = IMAGE / BLOCK;
pub const CONNECT: [u8; 5] = [57, 51, 5, 16, 211];
pub const UPDATE: [u8; 5] = [57, 51, 5, 85, 24];
pub const END: [u8; 5] = [57, 51, 5, 238, 177];
pub const ACK: u8 = 0x06;
/// A block not taken: sent again.
pub const NAK: u8 = 0xFF;
/// The connect frames answered before the update frame.
pub const CONNECTS: usize = 3;
/// How long one connect frame waits for its answer before the next goes.
pub const CONNECT_GAP_MS: u32 = 250;
/// The update frame's answer comes after the erase: 3 s was too short on the radio (Dec 21, 2026).
pub const ERASE_MS: u32 = 30_000;
/// One block's answer.
pub const BLOCK_MS: u32 = 3_000;
/// Tries per block (a NAK sends it again; no answer never does).
pub const BLOCK_TRIES: usize = 4;
/// rt880-ui's own images carry this (its start-up line).
pub const MARK: &[u8] = b"rt880-radio v";
/// The initial stack pointers the bootloader starts an image with (its own test: 0x20000000 to 0x2000BFFF).
const RAM: (u32, u32) = (0x2000_0000, 0x2000_C000);
/// The slot's last 32 bytes on rt880-ui's images (its tools/rt880_slot.py): this, the base,
/// the raw length and the CRC-32 of everything before (u32 each), the version as text.
pub const TRAILER: &[u8] = b"RT880SLT";
const TRAILER_LEN: usize = 32;
/// Where Ferrite's images for its other radios have their model tag.
const TAG_AT: [usize; 2] = [0x3E0, 0x7E0];
/// An image whose name fonts are on the SPI flash says which build they must be for: this, then its 16 bytes
/// (rt880-ui's app/src/fonts.rs). An image without it has them built in.
pub const WANTS: &[u8] = b"RT880FNT";
/// The free part of the RT-880's SPI flash that rt880-ui lives in: no font write is made outside it, whatever a radio says.
const OURS: core::ops::Range<u32> = 0x0D_8000..0x10_0000;

/// The channel names' fonts, as a file has them.
#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum Fonts {
    /// In the firmware itself (v0.65 and before), or not this firmware.
    BuiltIn,
    /// After the image, in the same file.
    File,
    /// The firmware needs them and the file hasn't got them: names in the plain font.
    Missing,
}

/// What the page shows about a picked file, and why it can't be sent (`problems`; empty: it can).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Checked {
    pub file_len: usize,
    pub blocks: usize,
    /// One of rt880-ui's images (its mark); false: another image (stock's, say), which replaces it.
    pub ours: bool,
    /// rt880-ui's version ("v0.81"), when it is one of its images.
    pub version: Option<String>,
    pub crc32: String,
    /// The whole slot's CRC-32 once it is installed (the file padded): what the radio reads back (its DEBUG 0x1A).
    pub slot_crc32: u32,
    /// The image carries its own checksum, and it is right.
    pub sealed: bool,
    pub fonts: Fonts,
    /// The build its fonts must be for, when they aren't built in.
    pub fonts_for: Option<String>,
    pub sp: String,
    pub reset: String,
    pub problems: Vec<String>,
}

fn word(img: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(img[at..at + 4].try_into().expect("4 bytes"))
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

/// The slot image, and the name fonts that follow it (nothing: none).
fn split(bin: &[u8]) -> (&[u8], &[u8]) {
    bin.split_at(bin.len().min(IMAGE))
}

/// The build an image's fonts must be for; None: built in.
fn fonts_for(slot: &[u8]) -> Option<String> {
    let b = slot.get(find(slot, WANTS)? + WANTS.len()..)?.get(..16)?;
    Some(String::from_utf8_lossy(b).trim_end_matches('\0').to_string())
}

/// Why `part` isn't the name fonts for `build` (None: it is).
fn part_problem(part: &[u8], build: &str) -> Option<&'static str> {
    let Some(h) = part_header(part).filter(|h| h.magic == NAMES.magic && h.format == FORMAT) else {
        return Some("what follows the firmware in the file isn't its channel-name fonts");
    };
    let body = &part[HEADER..];
    if h.len as usize != body.len() || part.len() > NAMES.slot.len() {
        Some("its channel-name fonts are cut short")
    } else if h.crc != crate::firmware::crc32(body) {
        Some("its channel-name fonts are damaged")
    } else if h.build != build {
        Some("its channel-name fonts are for another build of the firmware")
    } else {
        None
    }
}

/// A checked file's name fonts (its bytes after the slot image; empty: none).
pub fn fonts(bin: &[u8]) -> &[u8] {
    split(bin).1
}

/// The raw writes (DATA_WRITE's payloads, LINK-60) that put `part` where the radio says its fonts go, `at`, with `room` for
/// them: the whole place erased, the header's sector last (stopped before that, it still says whose it is; stopped after, it
/// is blank, so the next try finds nobody else's there), then 64 bytes at a time but what stays erased. The firmware reads each back.
pub fn font_writes(part: &[u8], at: u32, room: u32) -> Result<Vec<Vec<u8>>, String> {
    let len = part.len() as u32;
    let end = at.checked_add(room).filter(|&end| at >= OURS.start && end <= OURS.end && at % data::SECTOR == 0);
    if end.is_none() || len > room {
        return Err(format!("the radio gives {room} bytes at {at:#08x} for its fonts: not a place for them"));
    }
    let frame = |op: u8, a: u32, d: &[u8]| [&[op][..], &a.to_le_bytes(), d].concat();
    let erase = (at..at + room).step_by(data::SECTOR as usize).rev().map(|a| frame(data::ERASE, a, &[]));
    let program = part.chunks(data::PROGRAM_MAX).enumerate().filter(|(_, d)| d.iter().any(|&b| b != 0xFF));
    Ok(erase.chain(program.map(|(i, d)| frame(data::PROGRAM, at + (i * data::PROGRAM_MAX) as u32, d))).collect())
}

/// Checks a file: a slot image (a `.bin` for 0x08002800, up to 246 KB; shorter ones are padded with 0xFF), and the name
/// fonts after it when it has them.
pub fn check(file: &[u8]) -> Checked {
    let (mut bin, part) = split(file);
    let fonts_for = fonts_for(bin);
    // bytes after a slot that doesn't say it has fonts elsewhere: not a slot image at all
    if fonts_for.is_none() {
        bin = file;
    }
    let mut problems = Vec::new();
    let (mut sp, mut reset) = (0, 0);
    if bin.len() < 8 {
        problems.push(format!("the file is only {} bytes: not a firmware image", bin.len()));
    } else {
        (sp, reset) = (word(bin, 0), word(bin, 4));
        if bin.len() > IMAGE {
            problems.push(format!(
                "the file is {} bytes, more than the slot's {IMAGE} (a whole-flash dump with the bootloader in it?)",
                bin.len()
            ));
        }
        if !(sp > RAM.0 && sp < RAM.1) || sp % 4 != 0 {
            problems.push(format!("initial stack pointer {sp:#010x}: the bootloader wouldn't start this image"));
        }
        let r = reset & !1;
        if reset & 1 == 0 || r < SLOT || r as u64 >= SLOT as u64 + IMAGE as u64 {
            problems.push(format!(
                "reset vector {reset:#010x} isn't a Thumb address in the slot (0x08002800 up): not an image for it"
            ));
        } else {
            let at = (r - SLOT) as usize;
            if bin.get(at..at + 2).is_none_or(|c| c == [0xFF, 0xFF]) {
                problems.push(format!("nothing at its reset vector {reset:#010x}: cut short, or made for another address"));
            }
        }
    }
    // the bootloader compares no model: an image that says it is another radio's is refused here
    if let Some(m) = MODELS.iter().filter(|m| m.id != RT880).find(|m| TAG_AT.iter().any(|&o| bin.get(o..o + m.tag.len()) == Some(m.tag.as_bytes()))) {
        problems.push(format!("this image is the {}'s, not the RT-880's", m.name));
    }
    let at = find(bin, MARK);
    let version = at.map(|i| {
        let v = &bin[i + MARK.len() - 1..];
        let n = v.iter().take_while(|b| b.is_ascii_alphanumeric() || **b == b'.').count();
        String::from_utf8_lossy(&v[..n]).into_owned()
    });
    let mut sealed = false;
    if bin.len() == IMAGE && bin[IMAGE - TRAILER_LEN..].starts_with(TRAILER) {
        let t = IMAGE - TRAILER_LEN;
        if word(bin, t + 8) != SLOT {
            problems.push(format!("made for {:#010x}, not {SLOT:#010x}", word(bin, t + 8)));
        }
        sealed = word(bin, t + 16) == crate::firmware::crc32(&bin[..t]) && word(bin, t + 12) as usize <= t;
        if !sealed {
            problems.push("its checksum doesn't match: the file is damaged".into());
        }
    } else if at.is_some() {
        problems.push("rt880-ui's image without its checksum at the end: cut short, or not the -slot.bin".into());
    }
    let fonts = match &fonts_for {
        None => Fonts::BuiltIn,
        Some(_) if part.is_empty() => Fonts::Missing,
        Some(build) => {
            problems.extend(part_problem(part, build).map(String::from));
            Fonts::File
        }
    };
    let mut slot = bin.to_vec();
    slot.resize(IMAGE.max(bin.len()), 0xFF);
    Checked {
        file_len: file.len(),
        blocks: BLOCKS,
        ours: at.is_some(),
        version,
        crc32: format!("{:08X}", crate::firmware::crc32(file)),
        slot_crc32: crate::firmware::crc32(&slot),
        sealed,
        fonts,
        fonts_for,
        sp: format!("{sp:#010x}"),
        reset: format!("{reset:#010x}"),
        problems,
    }
}

/// The image the bootloader gets: the file's slot image, padded with 0xFF to the whole slot, without the fonts after it.
/// The check's problems when it can't.
pub fn image(bin: &[u8]) -> Result<Vec<u8>, Vec<String>> {
    let c = check(bin);
    if !c.problems.is_empty() {
        return Err(c.problems);
    }
    let mut img = split(bin).0.to_vec();
    img.resize(IMAGE, 0xFF);
    Ok(img)
}

/// Block `i` as the bootloader takes it: 0x57, the offset's bytes 1 and 0, the 1 KB, the checksum.
pub fn block(img: &[u8], i: usize) -> Vec<u8> {
    let off = i * BLOCK;
    let mut p = Vec::with_capacity(BLOCK + 4);
    p.extend_from_slice(&[0x57, (off >> 8) as u8, off as u8]);
    p.extend_from_slice(&img[off..off + BLOCK]);
    let sum = p.iter().fold(82u32, |s, &b| s + b as u32);
    p.push(sum as u8);
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An image that isn't rt880-ui's.
    fn sample() -> Vec<u8> {
        let mut b = vec![0u8; 4096];
        b[..4].copy_from_slice(&0x2000_B000u32.to_le_bytes());
        b[4..8].copy_from_slice(&0x0800_2A01u32.to_le_bytes());
        b[0x200..0x202].copy_from_slice(&[0x80, 0xB5]);
        b
    }

    #[test]
    fn an_image_of_ours_passes_and_says_its_version() {
        let c = check(&sealed_sample());
        assert!(c.problems.is_empty(), "{:?}", c.problems);
        assert!(c.ours);
        assert_eq!(c.version.as_deref(), Some("v0.49"));
        assert_eq!(c.blocks, 246);
    }

    /// v0.82's receive-only build says so after its version; the one that transmits doesn't.
    #[test]
    fn a_receive_only_image_is_ours_with_the_same_version() {
        let line = b"rt880-radio v0.82 receive only: A started";
        let mut b = sample();
        b[100..100 + line.len()].copy_from_slice(line);
        let c = check(&seal(b));
        assert!(c.problems.is_empty() && c.ours && c.sealed, "{:?}", c.problems);
        assert_eq!(c.version.as_deref(), Some("v0.82"));
    }

    #[test]
    fn one_of_ours_without_its_checksum_is_refused() {
        let mut b = sample();
        b[100..100 + 31].copy_from_slice(b"rt880-radio v0.45 (REBOOT into ");
        let c = check(&b);
        assert!(c.ours && !c.sealed);
        assert!(c.problems[0].contains("without its checksum"), "{:?}", c.problems);
        assert!(image(&b).is_err());
    }

    #[test]
    fn another_slot_image_passes_as_another() {
        let c = check(&sample());
        assert!(c.problems.is_empty());
        assert!(!c.ours);
        assert_eq!(c.version, None);
    }

    #[test]
    fn another_radios_image_is_refused() {
        for (at, tag, name) in [(0x3E0, b"RT-950      ", "RT-950 Pro"), (0x7E0, b"C8000       ", "RM-08")] {
            let mut b = sample();
            b[at..at + 12].copy_from_slice(tag);
            let c = check(&b);
            assert!(c.problems.len() == 1 && c.problems[0].contains(name), "{:?}", c.problems);
            assert!(image(&b).is_err());
        }
        // our own tag there is no other radio's
        let mut b = sample();
        b[0x3E0..0x3EC].copy_from_slice(b"RT-880      ");
        assert!(check(&b).problems.is_empty());
    }

    /// An image as rt880-ui's tools/rt880_slot.py closes it.
    fn sealed_sample() -> Vec<u8> {
        let mut b = sample();
        b[100..100 + 17].copy_from_slice(b"rt880-radio v0.49");
        seal(b)
    }

    fn seal(mut b: Vec<u8>) -> Vec<u8> {
        let raw = b.len() as u32;
        b.resize(IMAGE - TRAILER_LEN, 0xFF);
        let crc = crate::firmware::crc32(&b);
        b.extend_from_slice(TRAILER);
        for w in [SLOT, raw, crc] {
            b.extend_from_slice(&w.to_le_bytes());
        }
        b.extend_from_slice(b"0.49\0\0\0\0\0\0\0\0");
        b
    }

    #[test]
    fn a_sealed_image_is_checked_whole() {
        let b = sealed_sample();
        let c = check(&b);
        assert!(c.problems.is_empty(), "{:?}", c.problems);
        assert!(c.sealed && c.ours);
        assert_eq!(c.slot_crc32, crate::firmware::crc32(&b));
        // a byte changed, cut short, made for another address
        let mut d = b.clone();
        d[3000] ^= 1;
        assert!(check(&d).problems[0].contains("damaged"));
        assert!(check(&b[..100_000]).problems[0].contains("cut short"));
        let mut o = b;
        o[IMAGE - 24..IMAGE - 20].copy_from_slice(&0x0800_4800u32.to_le_bytes());
        assert!(check(&o).problems[0].contains("made for"));
        assert!(!check(&sample()).sealed);
    }

    /// An image whose fonts are on the SPI flash, for build `b`.
    fn wants_sample(b: &str) -> Vec<u8> {
        let mut s = sealed_sample();
        s[300..308].copy_from_slice(WANTS);
        s[308..324].fill(0);
        s[308..308 + b.len()].copy_from_slice(b.as_bytes());
        let t = IMAGE - TRAILER_LEN;
        let crc = crate::firmware::crc32(&s[..t]);
        s[t + 16..t + 20].copy_from_slice(&crc.to_le_bytes());
        s
    }

    fn part_sample(b: &str) -> Vec<u8> {
        let body: Vec<u8> = (0..17_211u32).map(|i| if (4096..4300).contains(&i) { 0xFF } else { (i * 31 >> 3) as u8 }).collect();
        [&ferrite_core::part::header(&NAMES, b, &body)[..], &body].concat()
    }

    #[test]
    fn a_file_with_its_name_fonts_is_the_image_and_then_them() {
        let (img, part) = (wants_sample("f4a1e85"), part_sample("f4a1e85"));
        let f = [&img[..], &part].concat();
        let c = check(&f);
        assert!(c.problems.is_empty(), "{:?}", c.problems);
        assert_eq!((c.fonts, c.fonts_for.as_deref(), c.sealed, c.file_len), (Fonts::File, Some("f4a1e85"), true, IMAGE + part.len()));
        // the bootloader gets the slot alone, and the radio's own CRC is of that
        assert_eq!((c.blocks, c.slot_crc32), (246, crate::firmware::crc32(&img)));
        assert_eq!(image(&f).unwrap(), img);
        assert_eq!(fonts(&f), part);
        // without them it installs too, and says so
        let c = check(&img);
        assert!(c.problems.is_empty(), "{:?}", c.problems);
        assert_eq!((c.fonts, fonts(&img).len()), (Fonts::Missing, 0));
        // an image from before has them built in
        assert_eq!((check(&sealed_sample()).fonts, check(&sample()).fonts), (Fonts::BuiltIn, Fonts::BuiltIn));
        assert_eq!(serde_json::to_string(&Fonts::BuiltIn).unwrap(), "\"built-in\"");
    }

    #[test]
    fn name_fonts_that_arent_the_images_are_refused() {
        let img = wants_sample("f4a1e85");
        let part = part_sample("f4a1e85");
        let why = |p: &[u8]| check(&[&img[..], p].concat()).problems.join("; ");
        assert!(why(&part[..part.len() - 1]).contains("cut short"));
        assert!(why(&part[..20]).contains("isn't its channel-name fonts"));
        assert!(why(&[&part[..], &[0]].concat()).contains("cut short"));
        let mut d = part.clone();
        d[9000] ^= 1;
        assert!(why(&d).contains("damaged"));
        assert!(why(&part_sample("f4a1e86")).contains("another build"));
        assert!(why(&part_sample("f4a1e8")).contains("another build"));
        // fonts after an image that has its own: not a slot image
        assert!(check(&[&sealed_sample()[..], &part].concat()).problems[0].contains("more than the slot"));
        // the image damaged, its fonts good
        let mut f = [&img[..], &part].concat();
        f[3000] ^= 1;
        assert!(check(&f).problems[0].contains("damaged") && image(&f).is_err());
    }

    #[test]
    fn the_font_writes_fill_the_radios_place_and_no_other() {
        let part = part_sample("f4a1e85");
        let w = font_writes(&part, 0x0F_4000, 0x8000).unwrap();
        let mut mem = vec![0u8; 0x8000];
        for p in &w {
            let a = (u32::from_le_bytes(p[1..5].try_into().unwrap()) - 0x0F_4000) as usize;
            match p[0] {
                data::ERASE => mem[a..a + 4096].fill(0xFF),
                _ => {
                    let d = &p[5..];
                    assert!(p[0] == data::PROGRAM && d.len() <= data::PROGRAM_MAX && a / 256 == (a + d.len() - 1) / 256);
                    assert!(mem[a..a + d.len()].iter().all(|&b| b == 0xFF), "erased first");
                    mem[a..a + d.len()].copy_from_slice(d);
                }
            }
        }
        assert_eq!(mem[..part.len()], part);
        assert_eq!(w.iter().filter(|p| p[0] == data::ERASE).count(), 8, "the whole place");
        assert_eq!(w[7], [&[data::ERASE][..], &0x0F_4000u32.to_le_bytes()].concat(), "the header's sector is erased last");
        assert!(w.iter().all(|p| p.len() > 5 || p[0] == data::ERASE));
        // a radio that names another place is not written: the calibration, stock's data, too small, misaligned, wrapping
        for (at, room) in [(0, 0x8000), (0x1000, 0x8000), (0x28_0000, 0x8000), (0x0F_4000, 0x4000), (0x0F_4100, 0x8000), (0x0F_C000, 0x8000), (0xFFFF_F000, 0x8000)] {
            assert!(font_writes(&part, at, room).is_err(), "{at:#x}+{room:#x}");
        }
    }

    #[test]
    fn what_isnt_a_slot_image_is_refused() {
        // a whole-flash dump: the bootloader's own vectors, and too long
        let mut b = vec![0xFFu8; 256 * 1024];
        b[..4].copy_from_slice(&0x2000_0800u32.to_le_bytes());
        b[4..8].copy_from_slice(&0x0800_0101u32.to_le_bytes());
        let c = check(&b);
        assert_eq!(c.problems.len(), 2, "{:?}", c.problems);
        assert!(check(&[1, 2, 3]).problems[0].contains("only 3 bytes"));
        let mut s = sample();
        s[..4].copy_from_slice(&0x0800_0000u32.to_le_bytes());
        assert!(check(&s).problems[0].contains("stack pointer"));
        let mut s = sample();
        s[4..8].copy_from_slice(&0x0800_2A00u32.to_le_bytes());
        assert!(check(&s).problems[0].contains("Thumb"), "an even reset vector");
        assert!(image(&s).is_err());
    }

    #[test]
    fn the_image_fills_the_slot_and_blocks_are_framed_as_the_bootloader_takes_them() {
        let img = image(&sample()).unwrap();
        assert_eq!(img.len(), IMAGE);
        assert!(img[4096..].iter().all(|&b| b == 0xFF));
        let b0 = block(&img, 0);
        assert_eq!(b0.len(), 1028);
        assert_eq!(&b0[..3], &[0x57, 0, 0]);
        let sum: u32 = b0[..1027].iter().map(|&b| b as u32).sum();
        assert_eq!(b0[1027], ((sum + 82) & 0xFF) as u8);
        // the last block: offset 0x3D400, its bytes 1 and 0 (the bootloader counts the blocks itself)
        let last = block(&img, BLOCKS - 1);
        assert_eq!(&last[..3], &[0x57, 0xD4, 0x00]);
        // an all-0xFF block: 0x57 + 0xD4 + 1024 x 0xFF + 82
        assert_eq!(last[1027], ((0x57u32 + 0xD4 + 1024 * 0xFF + 82) & 0xFF) as u8);
    }
}
