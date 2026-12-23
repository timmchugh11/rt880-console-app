//! The RM-08's USB link (Radtel's HID reports), the host side: the report framing, the session open that tells
//! Ferrite from stock and the bootloader, and Ferrite's console pipe, which carries the link's byte stream exactly
//! as the RT-950's cable does. Sans I/O: the web build (WebHID, the bridge) and the desktop shell (hidapi) move the
//! 64-byte reports; this decides what they hold.
//!
//! The framing is Ferrite's own (`drivers/at32-usbd`, the radio's side), reused by path, never copied:
//!
//! ```text
//! [0] 0xF0 (the report ID)  [1] len = 3 + n + 2  [2] cmd  [3..5] arg, big-endian  [5..5+n] data
//! [5+n..7+n] CRC-16/XMODEM over [2..5+n), big-endian; padding (0xFF from the PC, 0x00 from the radio)
//! ```
//!
//! Opening (the contract, `CONSOLE-RM08.md` 1): the host sends HANDSHAKE (0x01) with `PROGRAMC8000U`; Ferrite
//! answers ACK with the data `FERRITE`, stock's app ACK with no data, the bootloader nothing. After that CONSOLE
//! ('c') reports carry the link's bytes each way, up to 57 a report; `arg` counts the reports in each direction
//! (wrapping), so a lost one shows as a gap.

pub use at32_usbd::crc::crc16_xmodem;
pub use at32_usbd::frame::{
    decode, encode, Frame, FrameError, ACK, APP_HELLO, BOOT_HELLO, CONSOLE, CPS_END, CPS_READ, CPS_SESSION,
    CPS_TO_BOOTLOADER, CPS_VERSION, E_ADDRESS, E_DATA, E_HANDSHAKE, E_WRITE, FERRITE_HELLO, HANDSHAKE, MAX_DATA,
    REPORT_ID, REPORT_LEN, STOCK_MAX_DATA,
};

/// Stock's USB identity, which Ferrite keeps (`at32-usbd/src/desc.rs`).
pub const VID: u16 = 0x2E3C;
pub const PID: u16 = 0x5745;

/// What the PC pads its reports with (Radtel's tools, `tools/rm08.py`).
pub const HOST_PAD: u8 = 0xFF;

/// A report from the host, padded as the PC tools pad.
pub fn request(cmd: u8, arg: u16, data: &[u8]) -> [u8; REPORT_LEN] {
    encode(cmd, arg, data, HOST_PAD)
}

/// A report as it came from a backend, with the report ID put back where one dropped it (Windows and some hidapi
/// backends hand over a numbered report's 63 bytes without its ID; the browser's `inputreport` always does).
pub fn normalise(r: &[u8]) -> Vec<u8> {
    if r.len() == REPORT_LEN - 1 && r.first() != Some(&REPORT_ID) {
        let mut v = Vec::with_capacity(REPORT_LEN);
        v.push(REPORT_ID);
        v.extend_from_slice(r);
        v
    } else {
        r.to_vec()
    }
}

/// The stock status codes in words (FINDINGS "USB update protocol").
pub fn status_text(s: u8) -> &'static str {
    match s {
        ACK => "ok",
        E_HANDSHAKE => "handshake error",
        E_DATA => "data error",
        E_ADDRESS => "wrong address or command",
        E_WRITE => "write error or bad frame",
        _ => "unknown answer",
    }
}

/// A reply's status: stock puts it in `arg`'s low byte, the high byte 0 (V0.14 0x0801D7B0).
pub fn status(f: &Frame<'_>) -> Option<u8> {
    (f.arg >> 8 == 0).then_some(f.arg as u8)
}

/// Who answered the handshake.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Firmware {
    /// ACK with `FERRITE`: the console pipe is there.
    Ferrite,
    /// ACK with no data: stock's app, now in its CPS mode.
    Stock,
    /// Some other valid reply (an error status, or data that isn't ours).
    Other,
}

/// Classifies a handshake reply (`None` when it isn't a valid report).
pub fn identify(reply: &[u8]) -> Option<Firmware> {
    let f = decode(reply).ok()?;
    Some(match status(&f) {
        Some(ACK) if f.data.starts_with(FERRITE_HELLO) => Firmware::Ferrite,
        Some(ACK) if f.data.is_empty() => Firmware::Stock,
        _ => Firmware::Other,
    })
}

/// What one report from the radio meant to the console pipe.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Got {
    /// The handshake's answer.
    Hello(Firmware),
    /// Console bytes (empty when a report carried none). `lost` is how many reports went missing before this one
    /// (its `arg` past the one expected).
    Bytes { data: Vec<u8>, lost: u16 },
    /// A stock-shaped reply with a status: 0xE4 means the radio got a garbled report from us (its bytes are lost),
    /// 0xE3 a command it doesn't take.
    Status { cmd: u8, status: u8 },
    /// Not a valid report (wrong ID, length or CRC): its bytes, if it held any, are lost.
    Bad(FrameError),
}

/// The console pipe's state: the sequence each way and what has been lost. One per opened device.
#[derive(Debug, Default, Clone)]
pub struct Pipe {
    seq_out: u16,
    seq_in: u16,
    /// Set by the handshake's answer.
    pub firmware: Option<Firmware>,
    /// Reports from the radio that went missing (by `arg`), and ones that failed their check.
    pub lost_in: u32,
    pub bad_in: u32,
    /// Our reports the radio said were garbled (0xE4): their bytes never reached the link.
    pub refused: u32,
}

impl Pipe {
    pub fn new() -> Self {
        Self::default()
    }

    /// The handshake report; both sequences start again (the radio resets its own on it).
    pub fn hello(&mut self) -> [u8; REPORT_LEN] {
        self.seq_out = 0;
        self.seq_in = 0;
        request(HANDSHAKE, 0, APP_HELLO)
    }

    /// The reports that carry `bytes` to the radio, 57 bytes each, numbered.
    pub fn write(&mut self, bytes: &[u8]) -> Vec<[u8; REPORT_LEN]> {
        bytes
            .chunks(MAX_DATA)
            .map(|c| {
                let r = request(CONSOLE, self.seq_out, c);
                self.seq_out = self.seq_out.wrapping_add(1);
                r
            })
            .collect()
    }

    /// A report from the radio.
    pub fn read(&mut self, report: &[u8]) -> Got {
        let r = normalise(report);
        let f = match decode(&r) {
            Ok(f) => f,
            Err(e) => {
                self.bad_in += 1;
                return Got::Bad(e);
            }
        };
        if f.cmd == CONSOLE {
            let lost = f.arg.wrapping_sub(self.seq_in);
            if lost != 0 {
                self.lost_in += lost as u32;
            }
            self.seq_in = f.arg.wrapping_add(1);
            return Got::Bytes { data: f.data.to_vec(), lost };
        }
        if f.cmd == HANDSHAKE && self.firmware.is_none() {
            if let Some(k) = identify(&r) {
                self.firmware = Some(k);
                return Got::Hello(k);
            }
        }
        let status = status(&f).unwrap_or(0);
        if status == E_WRITE {
            self.refused += 1;
        }
        Got::Status { cmd: f.cmd, status }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The vectors Ferrite's own tests check (drivers/at32-usbd/src/frame.rs, tools/tests/test_rm08.py): the same
    /// bytes from Console's side.
    #[test]
    fn shared_vectors() {
        assert_eq!(crc16_xmodem(b"123456789"), 0x31C3);
        let r = request(CPS_READ, 0x1240, &[]);
        assert_eq!(&r[..7], &[0xF0, 0x05, 0x52, 0x12, 0x40, 0x1D, 0x7B]);
        assert!(r[7..].iter().all(|&b| b == 0xFF));
        let h = Pipe::new().hello();
        assert_eq!(&h[..5], &[0xF0, 18, 0x01, 0, 0]);
        assert_eq!(&h[5..18], b"PROGRAMC8000U");
        // CRC over 01 00 00 "PROGRAMC8000U"
        assert_eq!(u16::from_be_bytes([h[18], h[19]]), crc16_xmodem(&h[2..18]));
        assert_eq!(h.len(), 64);
    }

    #[test]
    fn identify_the_three() {
        assert_eq!(identify(&encode(HANDSHAKE, ACK as u16, FERRITE_HELLO, 0)), Some(Firmware::Ferrite));
        assert_eq!(identify(&encode(HANDSHAKE, ACK as u16, &[], 0)), Some(Firmware::Stock));
        assert_eq!(identify(&encode(HANDSHAKE, E_HANDSHAKE as u16, &[], 0)), Some(Firmware::Other));
        assert_eq!(identify(&[0u8; 64]), None);
    }

    #[test]
    fn write_chunks_and_numbers() {
        let mut p = Pipe::new();
        p.hello();
        let data: Vec<u8> = (0..130u8).collect();
        let rs = p.write(&data);
        assert_eq!(rs.len(), 3);
        let mut back = Vec::new();
        for (i, r) in rs.iter().enumerate() {
            let f = decode(r).unwrap();
            assert_eq!((f.cmd, f.arg), (CONSOLE, i as u16));
            back.extend_from_slice(f.data);
        }
        assert_eq!(back, data);
        assert_eq!(decode(&p.write(b"x")[0]).unwrap().arg, 3);
        // a new handshake starts the count again, as the radio does
        p.hello();
        assert_eq!(decode(&p.write(b"y")[0]).unwrap().arg, 0);
    }

    #[test]
    fn read_bytes_and_gaps() {
        let mut p = Pipe::new();
        p.hello();
        assert_eq!(p.read(&encode(HANDSHAKE, ACK as u16, FERRITE_HELLO, 0)), Got::Hello(Firmware::Ferrite));
        assert_eq!(p.read(&encode(CONSOLE, 0, b"ab", 0)), Got::Bytes { data: b"ab".to_vec(), lost: 0 });
        assert_eq!(p.read(&encode(CONSOLE, 1, b"c", 0)), Got::Bytes { data: b"c".to_vec(), lost: 0 });
        // report 2 lost
        assert_eq!(p.read(&encode(CONSOLE, 3, b"e", 0)), Got::Bytes { data: b"e".to_vec(), lost: 1 });
        assert_eq!(p.lost_in, 1);
        // the radio's count wraps
        let mut q = Pipe::new();
        q.seq_in = 0xFFFF;
        assert_eq!(q.read(&encode(CONSOLE, 0xFFFF, b"z", 0)), Got::Bytes { data: b"z".to_vec(), lost: 0 });
        assert_eq!(q.read(&encode(CONSOLE, 0, b"z", 0)), Got::Bytes { data: b"z".to_vec(), lost: 0 });
    }

    #[test]
    fn read_without_report_id_and_bad_ones() {
        let mut p = Pipe::new();
        let r = encode(CONSOLE, 0, b"hi", 0);
        assert_eq!(p.read(&r[1..]), Got::Bytes { data: b"hi".to_vec(), lost: 0 });
        let mut bad = encode(CONSOLE, 1, b"hi", 0);
        bad[6] ^= 1;
        assert_eq!(p.read(&bad), Got::Bad(FrameError::Crc));
        assert_eq!(p.bad_in, 1);
        // the radio refusing a garbled report of ours (as stock: HANDSHAKE, 0xE4)
        p.firmware = Some(Firmware::Ferrite);
        assert_eq!(p.read(&encode(HANDSHAKE, E_WRITE as u16, &[], 0)), Got::Status { cmd: HANDSHAKE, status: E_WRITE });
        assert_eq!(p.refused, 1);
    }

    /// Ferrite's own console (at32-usbd) on the other end: bytes both ways, unchanged.
    #[test]
    fn against_ferrites_console() {
        let mut radio = at32_usbd::Console::new();
        let mut p = Pipe::new();
        radio.on_report(&p.hello());
        assert_eq!(p.read(&radio.next_report().unwrap()), Got::Hello(Firmware::Ferrite));
        let link: Vec<u8> = (0..=255u8).cycle().take(1000).collect();
        for r in p.write(&link) {
            radio.on_report(&r);
            // the radio's side reads as the link would
        }
        let got: Vec<u8> = core::iter::from_fn(|| radio.read()).collect();
        // the ring holds 256: what fitted, in order (the device NAKs the rest until there's room; here we just read)
        assert_eq!(&got[..], &link[..got.len()]);
        assert_eq!(radio.gaps, 0);
        assert_eq!(radio.write(&link), 1000);
        let mut back = Vec::new();
        while let Some(r) = radio.next_report() {
            match p.read(&r) {
                Got::Bytes { data, lost: 0 } => back.extend(data),
                other => panic!("{other:?}"),
            }
        }
        assert_eq!(back, link);
    }
}
