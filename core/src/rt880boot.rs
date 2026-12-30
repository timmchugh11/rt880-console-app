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
//!
//! **Some of its screens** (its pages; firmware from v0.89) are there too, after the fonts in the file: [`PAGES`], the
//! length and the CRC-32 of the rest (u32 each), then the part. That is a table, 16 bytes a page (the image's own CRC-32 as
//! its trailer has it, the page's CRC-32, where it goes, its length), and the pages. They go in as the fonts do
//! ([`page_writes`]; `src/lib/rt880pages.ts`). Without them the radio works, those screens saying "Page missing".
//! In v0.90 to v0.105's files those that don't fit in the first place follow, a second place's part of its own: [`MORE`].
//! Which version's places a file is for is what its own table says ([`Layout`]).

use crate::ffw::part_header;
use crate::link::data;
use crate::model::{MODELS, RT880};
use core::ops::Range;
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
/// The free part of the RT-880's SPI flash that rt880-ui lives in: before v0.106 no font write is made outside it, whatever a radio says.
const OURS: Range<u32> = 0x0D_8000..0x10_0000;
/// What the pages' part starts with in a file: this, its length and its CRC-32.
pub const PAGES: &[u8] = b"RT880PGS";
const FRAME: usize = 16;
/// What a further place's part starts with, in the file and on the flash, where it says whose the place is: this, the build
/// (as in the table), where it goes, the length and the CRC-32 of the rest (u32 each).
pub const MORE: &[u8] = b"RT880PG2";
const MORE_HEAD: usize = 24;
/// Where a version keeps what an install writes on the SPI flash, and nowhere else: the pages' table with what fits behind it, the
/// further places for the rest of them, the fonts.
#[derive(Debug, PartialEq)]
struct Layout {
    table: Range<u32>,
    more: &'static [Range<u32>],
    fonts: Range<u32>,
}
/// From v0.106 on (rt880-ui's app/src/flashmap.rs): all of it in one block. Most of that is in [`VOICE`].
const V106: Layout = Layout { table: 0x34_3000..0x3A_3000, more: &[], fonts: 0x3A_3000..0x3A_B000 };
/// v0.90 to v0.105. The last place is where v0.89 had all of its own.
const V090: Layout = Layout { table: 0x3D_D000..0x3F_F000, more: &[0x34_3000..0x35_2000, 0x0C_6000..0x0D_2000], fonts: OURS };
const V089: Layout = Layout { table: 0x0C_6000..0x0D_2000, more: &[], fonts: OURS };
/// The stock firmware's voice prompts: gone once something is installed there, until a full backup of the SPI flash is put back.
const VOICE: Range<u32> = 0x35_2000..0x3D_D000;

impl Layout {
    /// Which it is, by the file alone: the table's first entry says where its first page is. One with further places is v0.90 to
    /// v0.105's, whose first page may be in one of them.
    fn of(table: &[u8], further: bool) -> &'static Layout {
        let first = word(table, 8);
        [&V106, &V089].into_iter().find(|l| !further && l.table.contains(&first)).unwrap_or(&V090)
    }
    /// It takes some of the voice prompts' space.
    fn in_voice(&self) -> bool {
        [&self.table, &self.fonts].into_iter().chain(self.more).any(|r| r.start < VOICE.end && r.end > VOICE.start)
    }
}
/// The least a pages' part can be: one entry of its table.
const ENTRY: usize = 16;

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
    /// The build its pages are for (the image's own CRC-32); None: the file has none.
    pub pages_for: Option<String>,
    /// The further places its pages go to, after the table's.
    pub pages_more: Vec<u32>,
    /// Its pages and fonts go where the stock firmware has its voice prompts (v0.106 on): these are overwritten.
    pub voice_prompts: bool,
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

/// The slot image, the name fonts that follow it, and the pages after them with their frame (nothing: none).
fn split(bin: &[u8]) -> (&[u8], &[u8], &[u8]) {
    let (slot, rest) = bin.split_at(bin.len().min(IMAGE));
    let (fonts, pages) = rest.split_at(find(rest, PAGES).unwrap_or(rest.len()));
    (slot, fonts, pages)
}

/// The CRC-32 in a slot image's trailer: its build, for its pages.
fn stamp(slot: &[u8]) -> u32 {
    word(slot, IMAGE - TRAILER_LEN + 16)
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

/// The pages' parts in a file, each with where it goes.
type Parts<'a> = Vec<(u32, &'a [u8])>;

/// The pages' parts in a file, each with where it goes: the table's, then a further place's with its head; and whose places those
/// are. None: cut short, or something else after them.
fn page_parts(framed: &[u8]) -> Option<(&'static Layout, Parts<'_>)> {
    let rest = framed.get(FRAME..).filter(|r| r.len() >= ENTRY)?;
    let (first, mut rest) = rest.split_at_checked(word(framed, 8) as usize).filter(|(f, _)| f.len() >= ENTRY)?;
    let layout = Layout::of(first, !rest.is_empty());
    let mut parts = vec![(layout.table.start, first)];
    while !rest.is_empty() {
        let head = rest.get(..MORE_HEAD).filter(|h| h.starts_with(MORE))?;
        let (part, after) = rest.split_at_checked(MORE_HEAD.checked_add(word(head, 16) as usize)?)?;
        parts.push((word(head, 12), part));
        rest = after;
    }
    Some((layout, parts))
}

/// Why `framed` isn't the pages for the image `slot` (None: it is).
fn pages_problem(framed: &[u8], slot: &[u8]) -> Option<&'static str> {
    use crate::firmware::crc32;
    const CUT: Option<&str> = Some("its screens are cut short");
    let Some((layout, parts)) = page_parts(framed) else { return CUT };
    let (start, first) = parts[0];
    if first.len() > layout.table.len() {
        return CUT;
    }
    // each place once, in their order: the last is written last
    let place = |&(at, p): &(u32, &[u8])| layout.more.iter().position(|r| r.start == at && p.len() <= r.len());
    if parts[1..].iter().any(|p| place(p).is_none()) || !parts[1..].is_sorted_by(|a, b| place(a) < place(b)) {
        return Some("some of its screens go to a place this Console doesn't know: it needs a newer one");
    }
    if word(framed, 12) != crc32(first) || parts[1..].iter().any(|(_, p)| word(p, 20) != crc32(&p[MORE_HEAD..])) {
        return Some("its screens are damaged");
    }
    if word(first, 0) != stamp(slot) || parts[1..].iter().any(|(_, p)| word(p, 8) != stamp(slot)) {
        return Some("its screens are for another build of the firmware");
    }
    // every page the table names is in the file, whole; the table ends where the first of them begins
    let (mut k, mut end) = (0, first.len());
    while k + ENTRY <= end {
        let [build, crc, at, len] = [0, 4, 8, 12].map(|i| word(first, k + i));
        let page = parts.iter().find_map(|(a, p)| {
            let from = at.checked_sub(*a)? as usize;
            p.get(from..from.checked_add(len as usize)?)
        });
        if build != stamp(slot) || len == 0 || page.is_none_or(|p| crc32(p) != crc) {
            return Some("its screens and their list don't belong together");
        }
        if layout.table.contains(&at) {
            end = end.min((at - start) as usize);
        }
        k += ENTRY;
    }
    None
}

/// A checked file's name fonts (empty: none).
pub fn fonts(bin: &[u8]) -> &[u8] {
    split(bin).1
}

/// A checked file's pages, the table's place alone, without their frame (empty: none).
pub fn pages(bin: &[u8]) -> &[u8] {
    page_parts(split(bin).2).map_or(&[], |(_, p)| p[0].1)
}

/// The raw writes that put a checked file's name fonts where the radio says they go ([`writes`]): the place that goes with its pages.
/// A file without pages doesn't say which; either is this firmware's own.
pub fn font_writes(bin: &[u8], at: u32, room: u32, known: bool) -> Result<Vec<Vec<u8>>, String> {
    let (_, part, framed) = split(bin);
    let area = page_parts(framed).map_or(if V106.fonts.contains(&at) { &V106.fonts } else { &OURS }, |(l, _)| &l.fonts);
    writes(part, at, room, known, area, "fonts")
}

/// A place as the radio gives it: where, how much, and whether what is there is this firmware's own.
pub type Place = (u32, u32, bool);

/// The same for a checked file's pages, the table's place first: `places` has each that the file has something for.
pub fn pages_writes(bin: &[u8], places: &[Place]) -> Result<Vec<Vec<u8>>, String> {
    const OTHER: &str = "the radio gives other places for its screens than the file";
    let (layout, parts) = page_parts(split(bin).2).ok_or(OTHER)?;
    if parts.len() != places.len() || parts.iter().zip(places).any(|(p, r)| p.0 != r.0) {
        return Err(OTHER.into());
    }
    let area = |at: u32| layout.more.iter().find(|r| r.start == at).unwrap_or(&layout.table);
    let all = parts.iter().zip(places).map(|((_, part), &(at, room, known))| writes(part, at, room, known, area(at), "screens"));
    Ok(all.collect::<Result<Vec<_>, _>>()?.concat())
}

/// The raw writes (DATA_WRITE's payloads, LINK-60) that put `part` at `at`, with `room` for it, inside `area` alone. What is
/// there is this firmware's own (`known`): the whole place erased, the first sector last, as that one says whose it is. Else
/// all but the first sector is blank already, and that one alone is erased: the power lost in an erase leaves noise, which
/// further on would have nothing to say whose it is. So the next try can go on from a stop anywhere. Then 64 bytes at a
/// time but what stays erased. The firmware reads each back.
fn writes(part: &[u8], at: u32, room: u32, known: bool, area: &Range<u32>, what: &str) -> Result<Vec<Vec<u8>>, String> {
    let end = at.checked_add(room).filter(|&end| at >= area.start && end <= area.end && at.is_multiple_of(data::SECTOR));
    if end.is_none() || part.len() > room as usize {
        return Err(format!("the radio gives {room} bytes at {at:#08x} for its {what}: not a place for them"));
    }
    let frame = |op: u8, a: u32, d: &[u8]| [&[op][..], &a.to_le_bytes(), d].concat();
    let erased = if known { room } else { data::SECTOR.min(room) };
    let erase = (at..at + erased).step_by(data::SECTOR as usize).rev().map(|a| frame(data::ERASE, a, &[]));
    let program = part.chunks(data::PROGRAM_MAX).enumerate().filter(|(_, d)| d.iter().any(|&b| b != 0xFF));
    Ok(erase.chain(program.map(|(i, d)| frame(data::PROGRAM, at + (i * data::PROGRAM_MAX) as u32, d))).collect())
}

/// Checks a file: a slot image (a `.bin` for 0x08002800, up to 246 KB; shorter ones are padded with 0xFF), and the name
/// fonts and the pages after it when it has them.
pub fn check(file: &[u8]) -> Checked {
    let (mut bin, part, mut framed) = split(file);
    let fonts_for = fonts_for(bin);
    // bytes after a slot that doesn't say it has fonts elsewhere: not a slot image at all
    if fonts_for.is_none() {
        (bin, framed) = (file, &[]);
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
    let pages_for = (!framed.is_empty()).then(|| format!("{:08X}", stamp(bin)));
    if pages_for.is_some() {
        problems.extend(pages_problem(framed, bin).map(String::from));
    }
    let parts = pages_for.as_ref().and_then(|_| page_parts(framed));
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
        pages_more: parts.as_ref().map_or(vec![], |(_, p)| p[1..].iter().map(|p| p.0).collect()),
        voice_prompts: parts.is_some_and(|(l, _)| l.in_voice()),
        pages_for,
        sp: format!("{sp:#010x}"),
        reset: format!("{reset:#010x}"),
        problems,
    }
}

/// The image the bootloader gets: the file's slot image, padded with 0xFF to the whole slot, without what is after it.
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

    /// v0.90 to v0.105's, the table's first.
    const PLACES: [Range<u32>; 3] = [0x3D_D000..0x3F_F000, 0x34_3000..0x35_2000, 0x0C_6000..0x0D_2000];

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
        let body: Vec<u8> = (0..17_211u32).map(|i| if (4096..4300).contains(&i) { 0xFF } else { ((i * 31) >> 3) as u8 }).collect();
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

    /// The pages' part for the image `img`, as rt880-ui's build writes it, and its frame.
    fn pages_sample(img: &[u8]) -> (Vec<u8>, Vec<u8>) {
        let (part, _) = pages_in(img, PLACES[0].start, 0);
        (framed(&part), part)
    }

    /// The table's place at `at`, and the second's part with the last `more` of the four pages.
    fn pages_in(img: &[u8], at: u32, more: usize) -> (Vec<u8>, Vec<u8>) {
        pages_to(img, at, more, &PLACES[1])
    }

    /// The same, `far` instead of the second place.
    fn pages_to(img: &[u8], at: u32, more: usize, far: &Range<u32>) -> (Vec<u8>, Vec<u8>) {
        let sizes = [1960usize, 3790, 1460, 3421];
        let (mut table, mut body, mut second) = (Vec::new(), vec![0; 64], vec![0; MORE_HEAD]);
        for (k, n) in sizes.into_iter().enumerate() {
            let p: Vec<u8> = (0..n).map(|i| ((i * 41) ^ n ^ (i >> 6)) as u8).collect();
            let (to, start) = if k + more < 4 { (&mut body, at) } else { (&mut second, far.start) };
            for w in [stamp(img), crate::firmware::crc32(&p), start + to.len() as u32, n as u32] {
                table.extend_from_slice(&w.to_le_bytes());
            }
            to.extend(p);
            to.resize(to.len().next_multiple_of(4), 0xFF);
        }
        body[..64].copy_from_slice(&table);
        sealed_at(&mut second, stamp(img), far.start);
        (body, second)
    }

    /// The second place's head as it has to be for what follows it.
    fn sealed(second: &mut [u8], build: u32) {
        sealed_at(second, build, PLACES[1].start)
    }

    fn sealed_at(second: &mut [u8], build: u32, at: u32) {
        let crc = crate::firmware::crc32(&second[MORE_HEAD..]);
        let len = (second.len() - MORE_HEAD) as u32;
        second[..8].copy_from_slice(MORE);
        for (k, w) in [build, at, len, crc].into_iter().enumerate() {
            second[8 + 4 * k..12 + 4 * k].copy_from_slice(&w.to_le_bytes());
        }
    }

    fn framed(part: &[u8]) -> Vec<u8> {
        [PAGES, &(part.len() as u32).to_le_bytes(), &crate::firmware::crc32(part).to_le_bytes(), part].concat()
    }

    #[test]
    fn a_file_with_pages_after_its_fonts() {
        let (img, part) = (wants_sample("f4a1e85"), part_sample("f4a1e85"));
        let (pf, p) = pages_sample(&img);
        let f = [&img[..], &part, &pf].concat();
        let c = check(&f);
        assert!(c.problems.is_empty(), "{:?}", c.problems);
        assert_eq!((c.fonts, c.pages_for, c.file_len), (Fonts::File, Some(format!("{:08X}", stamp(&img))), f.len()));
        assert_eq!((image(&f).unwrap(), fonts(&f), pages(&f)), (img.clone(), &part[..], &p[..]));
        // a file without them, and pages with no fonts before them
        let c = check(&f[..IMAGE + part.len()]);
        assert_eq!((c.problems.len(), c.pages_for, pages(&f[..IMAGE + part.len()]).len()), (0, None, 0));
        let c = check(&[&img[..], &pf].concat());
        assert_eq!((c.problems.len(), c.fonts, c.pages_for.is_some()), (0, Fonts::Missing, true));

        let why = |pf: &[u8]| check(&[&img[..], &part, pf].concat()).problems.join("; ");
        for n in [8, 15, 16, 31, 32, pf.len() - 1] {
            assert_eq!(why(&pf[..n]), "its screens are cut short", "{n}");
        }
        assert!(why(&pf[..7]).contains("fonts are cut short"), "their mark is cut");
        assert_eq!(why(&[&pf[..], &[0]].concat()), "its screens are cut short");
        assert_eq!(why(&framed(&[&p[..], &[0; 0x2_0000]].concat())), "its screens are cut short", "more than their place");
        let mut d = pf.clone();
        d[5000] ^= 1;
        assert_eq!(why(&d), "its screens are damaged");
        let mut other = p.clone();
        other[0] ^= 1;
        assert_eq!(why(&framed(&other)), "its screens are for another build of the firmware");
        // the fonts before them are looked at still, and an image with its own fonts takes nothing after it
        assert!(check(&[&img[..], &part[..part.len() - 1], &pf].concat()).problems[0].contains("fonts are cut short"));
        let c = check(&[&sealed_sample()[..], &pf].concat());
        assert!(c.problems[0].contains("more than the slot") && c.pages_for.is_none());
        // one page's entry changed, the part's own sum right
        for (at, by) in [(4, 1), (16 + 8, 4), (32 + 12, 1), (48, 1)] {
            let mut d = p.clone();
            d[at] ^= by;
            assert_eq!(why(&framed(&d)), "its screens and their list don't belong together", "{at}");
        }
        // v0.89's, in its own place
        let (old, _) = pages_in(&img, V089.table.start, 0);
        assert_eq!(why(&framed(&old)), "");
        assert_eq!(why(&framed(&[&old[..], &[0; 0xC000]].concat())), "its screens are cut short");
    }

    #[test]
    fn a_file_with_pages_for_a_second_place() {
        let (img, part) = (wants_sample("f4a1e85"), part_sample("f4a1e85"));
        let (first, second) = pages_in(&img, PLACES[0].start, 2);
        let file = |a: &[u8], b: &[u8]| [&img[..], &part, &framed(a), b].concat();
        let f = file(&first, &second);
        let c = check(&f);
        assert_eq!((c.problems, c.pages_more, pages(&f)), (vec![], vec![0x34_3000], &first[..]));
        assert_eq!(check(&file(&pages_in(&img, PLACES[0].start, 0).0, &[])).pages_more, vec![0u32; 0]);

        let why = |a: &[u8], b: &[u8]| check(&file(a, b)).problems.join("; ");
        for n in [1, 8, 23, 24, second.len() - 1] {
            assert_eq!(why(&first, &second[..n]), "its screens are cut short", "{n}");
        }
        assert_eq!(why(&first, &[&second[..], &[0]].concat()), "its screens are cut short");
        assert_eq!(why(&first, &[]), "its screens and their list don't belong together", "none of the second place's");
        let with = |f: &dyn Fn(&mut Vec<u8>)| {
            let mut s = second.clone();
            f(&mut s);
            why(&first, &s)
        };
        assert_eq!(with(&|s| s[100] ^= 1), "its screens are damaged");
        assert_eq!(with(&|s| sealed(s, stamp(&img) ^ 1)), "its screens are for another build of the firmware");
        assert!(with(&|s| (s[100] ^= 1, sealed(s, stamp(&img))).1).contains("don't belong together"));
        for at in [0u32, 0x28_0000, 0x34_2000, 0x34_4000, 0x3D_D000] {
            assert!(with(&|s| s[12..16].copy_from_slice(&at.to_le_bytes())).contains("needs a newer one"), "{at:#x}");
        }
        assert!(why(&first, &[&second[..], &second].concat()).contains("needs a newer one"));
        assert!(with(&|s| (s.resize(0xF001, 0), sealed(s, stamp(&img))).1).contains("needs a newer one"), "more than its place");

        // the writes: the table's place, then the second's, whatever is known of each
        let rooms = [PLACES[0].len() as u32, PLACES[1].len() as u32];
        for known in [[true, true], [true, false], [false, true], [false, false]] {
            let places = [(PLACES[0].start, rooms[0], known[0]), (PLACES[1].start, rooms[1], known[1])];
            let w = pages_writes(&f, &places).unwrap();
            let split = w.iter().position(|p| PLACES[1].contains(&word(p, 1))).unwrap();
            for (k, (w, part)) in [(&w[..split], &first), (&w[split..], &second)].into_iter().enumerate() {
                let mut mem = vec![if known[k] { 0 } else { 0xFF }; PLACES[k].len()];
                written(&mut mem, PLACES[k].start, w);
                assert!(mem[..part.len()] == part[..] && mem[part.len()..].iter().all(|&b| b == 0xFF));
            }
        }
        // the places aren't those of the file
        let a = (PLACES[0].start, rooms[0], true);
        for places in [&[][..], &[a], &[a, a], &[a, (0x34_4000, 0xE000, true)], &[a, (0x34_3000, 0xF000, true), (0x34_3000, 0xF000, true)], &[a, (0x34_3000, 0x1_0000, true)]] {
            assert!(pages_writes(&f, places).is_err(), "{places:x?}");
        }
        // all of them in the second
        let (first, second) = pages_in(&img, PLACES[0].start, 4);
        assert_eq!((why(&first, &second), first.len()), (String::new(), 64));
    }

    /// The third place, where v0.89 had its own: what is for it there, beside v0.89's own file.
    #[test]
    fn a_file_with_pages_for_the_third_place() {
        let (img, part) = (wants_sample("f4a1e85"), part_sample("f4a1e85"));
        let file = |a: &[u8], b: &[u8]| [&img[..], &part, &framed(a), b].concat();
        // the last ones there; all of them, the first page too (a table as v0.89's, which had no further places)
        for more in [1, 4] {
            let (first, third) = pages_to(&img, PLACES[0].start, more, &PLACES[2]);
            let f = file(&first, &third);
            assert_eq!((check(&f).problems, check(&f).pages_more, pages(&f)), (vec![], vec![0x0C_6000], &first[..]), "{more}");
            let places = [(PLACES[0].start, PLACES[0].len() as u32, false), (0x0C_6000, 0xC000, true)];
            let w = pages_writes(&f, &places).unwrap();
            let split = w.iter().position(|p| PLACES[2].contains(&word(p, 1))).unwrap();
            assert!(w[..split].iter().all(|p| PLACES[0].contains(&word(p, 1))) && w[split..].iter().all(|p| PLACES[2].contains(&word(p, 1))), "written last");
            let mut mem = vec![0; 0xC000];
            written(&mut mem, 0x0C_6000, &w[split..]);
            assert!(mem[..third.len()] == third[..] && mem[third.len()..].iter().all(|&b| b == 0xFF));
        }
        // in all three; the last two in the wrong order; one of them twice
        let (first, second) = pages_in(&img, PLACES[0].start, 1);
        let spare = pages_to(&img, PLACES[0].start, 1, &PLACES[2]).1;
        let after = |b: &[&[u8]]| check(&file(&first, &b.concat())).problems.join("; ");
        assert_eq!((after(&[&second, &spare]), after(&[&second])), (String::new(), String::new()));
        for b in [[&spare[..], &second], [&spare, &spare], [&second, &second]] {
            assert!(after(&b).contains("needs a newer one"));
        }
    }

    /// `mem` (at `at`) after the writes `w`: NOR flash, a byte programmed only once erased.
    fn written(mem: &mut [u8], at: u32, w: &[Vec<u8>]) {
        for p in w {
            let a = (word(p, 1) - at) as usize;
            match p[0] {
                data::ERASE => mem[a..a + 4096].fill(0xFF),
                _ => {
                    let d = &p[5..];
                    assert!(p[0] == data::PROGRAM && !d.is_empty() && d.len() <= data::PROGRAM_MAX && a / 256 == (a + d.len() - 1) / 256);
                    assert!(mem[a..a + d.len()].iter().all(|&b| b == 0xFF), "erased first");
                    mem[a..a + d.len()].copy_from_slice(d);
                }
            }
        }
    }

    #[test]
    fn the_writes_fill_the_radios_place_and_no_other() {
        let (_, pages) = pages_sample(&wants_sample("f4a1e85"));
        for (part, at, room, area) in [
            (part_sample("f4a1e85"), 0x0F_4000u32, 0x8000u32, OURS),
            (part_sample("f4a1e85"), 0x3A_3000, 0x8000, V106.fonts),
            (pages.clone(), PLACES[0].start, PLACES[0].len() as u32, V090.table),
            (pages.clone(), PLACES[1].start, PLACES[1].len() as u32, V090.more[0].clone()),
            (pages.clone(), 0x0C_6000, 0xC000, V089.table),
            (pages, 0x34_3000, 0x6_0000, V106.table),
        ] {
            let writes = |part: &[u8], at, room, known| writes(part, at, room, known, &area, "test");
            let erases = |w: &[Vec<u8>]| w.iter().filter(|p| p[0] == data::ERASE).map(|p| word(p, 1)).collect::<Vec<_>>();
            // over this firmware's own: the whole place, the sector that says whose it is last
            let w = writes(&part, at, room, true).unwrap();
            let mut mem = vec![0u8; room as usize];
            written(&mut mem, at, &w);
            assert!(mem[..part.len()] == part && mem[part.len()..].iter().all(|&b| b == 0xFF));
            assert_eq!(erases(&w), (at..at + room).step_by(4096).rev().collect::<Vec<_>>());
            // where nothing says so, the rest blank: the first sector alone
            let w = writes(&part, at, room, false).unwrap();
            let mut mem = [vec![0u8; 4096], vec![0xFF; room as usize - 4096]].concat();
            written(&mut mem, at, &w);
            assert!(mem[..part.len()] == part);
            assert_eq!((erases(&w), w[0][0]), (vec![at], data::ERASE));
            // a radio that names another place is not written: the calibration, stock's data, too small, misaligned, wrapping
            for (a, r) in [(0, room), (0x1000, room), (0x28_0000, room), (at, 0x2000), (at + 0x100, room), (at + 0x1_8000, room), (0xFFFF_F000, room)] {
                assert!(writes(&part, a, r, true).is_err() && writes(&part, a, r, false).is_err(), "{a:#x}+{r:#x}");
            }
        }
    }

    /// Each version's file goes to that version's places and to no other's, whatever a radio says.
    #[test]
    fn a_file_says_whose_places_it_is_for() {
        let (img, fonts) = (wants_sample("f4a1e85"), part_sample("f4a1e85"));
        let file = |p: &[&[u8]]| [&img[..], &fonts, &framed(p[0]), &p[1..].concat()].concat();
        let one = |at: u32| pages_in(&img, at, 0).0;
        let (first, second) = pages_in(&img, PLACES[0].start, 2);
        // (all of the pages in its second place, the first of them at 0x343018: v0.90 to v0.105's still)
        let (none, all) = pages_in(&img, PLACES[0].start, 4);
        let old = (0x0F_4000, 0x8000);
        let new = (0x3A_3000, 0x8000);
        let table = |r: &Range<u32>| (r.start, r.len() as u32);
        let further = table(&PLACES[1]);
        let cases = [
            (file(&[&one(V106.table.start)]), true, vec![table(&V106.table)], new),
            (file(&[&one(PLACES[0].start)]), false, vec![table(&PLACES[0])], old),
            (file(&[&first, &second]), false, vec![table(&PLACES[0]), further], old),
            (file(&[&none, &all]), false, vec![table(&PLACES[0]), further], old),
            (file(&[&one(V089.table.start)]), false, vec![table(&V089.table)], old),
        ];
        for (k, (f, voice, places, fonts)) in cases.iter().enumerate() {
            let c = check(f);
            assert_eq!((c.problems, c.voice_prompts, c.pages_more.len()), (vec![], *voice, places.len() - 1), "{k}");
            for (j, (_, _, other, other_fonts)) in cases.iter().enumerate() {
                let to: Vec<Place> = other.iter().map(|&(at, room)| (at, room, true)).collect();
                assert_eq!(pages_writes(f, &to).is_ok(), places == other, "{k} to {j}'s");
                assert_eq!(font_writes(f, other_fonts.0, other_fonts.1, true).is_ok(), fonts == other_fonts, "{k} to {j}'s");
            }
            for at in [0, 0x28_0000, 0x35_2000, 0x3A_B000, 0x3D_1000] {
                assert!(pages_writes(f, &[(at, 0x8000, true)]).is_err() && font_writes(f, at, 0x8000, true).is_err(), "{k} {at:#x}");
            }
        }
        // without pages it doesn't say: either version's fonts' place; nothing of the voice prompts is announced
        let f = [&img[..], &fonts].concat();
        assert!(!check(&f).voice_prompts && !check(&img).voice_prompts);
        for (at, ok) in [(old.0, true), (new.0, true), (0x39_B000, false), (0x3A_B000, false), (0x34_3000, false)] {
            assert_eq!(font_writes(&f, at, 0x8000, true).is_ok(), ok, "{at:#x}");
        }
        // the new place takes what the old one couldn't, and no more than its own room; a further place after it is one too many
        let long = |n: usize| {
            let mut p = one(V106.table.start);
            p.resize(n, 0xFF);
            check(&file(&[&p])).problems.join("; ")
        };
        assert_eq!((long(0x5_0000), long(0x6_0000), long(0x6_0004)), (String::new(), String::new(), "its screens are cut short".into()));
        assert!(!check(&file(&[&one(V106.table.start), &second])).problems.is_empty());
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
