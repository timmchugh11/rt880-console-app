//! The RM-08's USB protocols (core/src/usbhid.rs, rm08stock.rs, binx.rs) against a simulated radio: stock's app
//! (V0.14's CPS mode), Radtel's bootloader (as the flasher knows it) and Ferrite's image. A Rust port of
//! `FakeRM08` in Ferrite's `tools/rm08.py`, with the same faults: no USB anywhere.

use std::collections::HashMap;

use ferrite_console_core::binx;
use ferrite_console_core::rm08stock::{
    Backup, EnterBootloader, Flasher, Step, BACKUP_END, BL_COUNT, BL_DATA, BL_FINISH, FLASH_SENDS, RAM_WINDOWS,
    READ_LEN,
};
use ferrite_console_core::usbhid::{
    decode, encode, Firmware, Got, Pipe, ACK, APP_HELLO, BOOT_HELLO, CONSOLE, CPS_END, CPS_READ, CPS_SESSION,
    CPS_TO_BOOTLOADER, CPS_VERSION, FERRITE_HELLO, HANDSHAKE, MAX_DATA, REPORT_LEN,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    Stock,
    Bootloader,
    Ferrite,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Key {
    Hello,
    /// Stock's version request (a reply as the real bootloader gives, in place of stock's).
    Version,
    Count,
    Finish,
    Packet(u16),
}

/// The simulated radio. `drop`: requests whose reply goes missing (times); `error`: a status to answer instead.
struct Fake {
    mode: Mode,
    spi: Vec<u8>,
    queue: Vec<Vec<u8>>,
    sent: Vec<Vec<u8>>,
    cmds: Vec<(Mode, u8)>,
    state: u8,
    count: Option<u16>,
    flashed: HashMap<u16, Vec<u8>>,
    finished: bool,
    drop: HashMap<Key, u32>,
    error: HashMap<Key, u8>,
    console_in: Vec<u8>,
    seq_out: u16,
}

impl Fake {
    fn new(mode: Mode) -> Fake {
        Fake {
            mode,
            spi: (0..BACKUP_END as usize).map(|i| ((i * 7 + (i >> 8)) & 0xFF) as u8).collect(),
            queue: Vec::new(),
            sent: Vec::new(),
            cmds: Vec::new(),
            state: 0,
            count: None,
            flashed: HashMap::new(),
            finished: false,
            drop: HashMap::new(),
            error: HashMap::new(),
            console_in: Vec::new(),
            seq_out: 0,
        }
    }

    fn reply(&mut self, cmd: u8, status: u8, data: &[u8]) {
        self.queue.push(encode(cmd, status as u16, data, 0).to_vec());
    }

    fn write(&mut self, r: &[u8]) {
        assert_eq!(r.len(), REPORT_LEN);
        self.sent.push(r.to_vec());
        match self.mode {
            Mode::Stock => self.stock(r),
            Mode::Bootloader => self.boot(r),
            Mode::Ferrite => self.ferrite(r),
        }
    }

    fn read(&mut self) -> Option<Vec<u8>> {
        (!self.queue.is_empty()).then(|| self.queue.remove(0))
    }

    fn stock(&mut self, r: &[u8]) {
        let Ok(f) = decode(r) else {
            self.reply(if self.state > 0 { r[2] } else { 1 }, 0xE4, &[]);
            return;
        };
        self.cmds.push((Mode::Stock, f.cmd));
        let (cmd, arg, data) = (f.cmd, f.arg, f.data.to_vec());
        if cmd == CPS_VERSION {
            match self.fault(Key::Version) {
                Some(None) => return,
                Some(Some(code)) => return self.reply(cmd, code, &[]),
                None => {}
            }
        }
        match self.state {
            0 if data == APP_HELLO => {
                self.state = 1;
                self.reply(1, ACK, &[]);
            }
            0 => self.reply(1, 0xE4, &[]),
            1 if cmd == CPS_VERSION => {
                self.state = 2;
                self.reply(cmd, ACK, b"Ver0.14SVer1.00");
            }
            1 => self.reply(cmd, 0xE3, &[]),
            2 if cmd == CPS_SESSION => {
                self.state = 3;
                self.reply(cmd, ACK, &(0..32).collect::<Vec<u8>>());
            }
            2 if cmd == CPS_TO_BOOTLOADER => {
                self.reply(cmd, ACK, &[]);
                self.mode = Mode::Bootloader;
                self.state = 0;
            }
            2 => self.reply(cmd, 0xE3, &[]),
            3 if cmd == CPS_READ => {
                if let Some(i) = RAM_WINDOWS.iter().position(|&w| w == arg) {
                    self.reply(cmd, ACK, &[0xA0 | i as u8; READ_LEN]);
                } else {
                    let a = arg as usize;
                    let d = self.spi[a..(a + READ_LEN).min(self.spi.len())].to_vec();
                    self.reply(cmd, ACK, &d);
                }
            }
            3 if cmd == CPS_END => {
                self.reply(cmd, ACK, &[]);
                self.state = 0;
            }
            _ => {} // stock doesn't answer a wrong command in state 3
        }
    }

    fn fault(&mut self, key: Key) -> Option<Option<u8>> {
        if let Some(n) = self.drop.get_mut(&key) {
            if *n > 0 {
                *n -= 1;
                return Some(None);
            }
        }
        self.error.remove(&key).map(Some)
    }

    fn boot(&mut self, r: &[u8]) {
        let Ok(f) = decode(r) else {
            self.reply(0, 0xE2, &[]);
            return;
        };
        self.cmds.push((Mode::Bootloader, f.cmd));
        let (cmd, arg, data) = (f.cmd, f.arg, f.data.to_vec());
        let key = match cmd {
            HANDSHAKE => Key::Hello,
            BL_COUNT => Key::Count,
            BL_FINISH => Key::Finish,
            _ => Key::Packet(arg),
        };
        match self.fault(key) {
            Some(None) => return,
            Some(Some(code)) => return self.reply(cmd, code, &[]),
            None => {}
        }
        match cmd {
            HANDSHAKE => self.reply(cmd, if data == BOOT_HELLO { ACK } else { 0xE1 }, &[]),
            BL_COUNT => {
                self.count = Some(u16::from_be_bytes([data[0], data[1]]));
                self.reply(cmd, ACK, &[]);
            }
            BL_DATA => {
                if self.count.is_none_or(|c| arg >= c) || data.len() != binx::PACKET {
                    return self.reply(cmd, 0xE3, &[]);
                }
                self.flashed.insert(arg, data);
                self.reply(cmd, ACK, &[]);
            }
            BL_FINISH => {
                self.finished = true;
                self.reply(cmd, ACK, &[]);
            }
            _ => self.reply(cmd, 0xE1, &[]),
        }
    }

    fn ferrite(&mut self, r: &[u8]) {
        let Ok(f) = decode(r) else {
            self.reply(1, 0xE4, &[]);
            return;
        };
        self.cmds.push((Mode::Ferrite, f.cmd));
        match f.cmd {
            HANDSHAKE if f.data == APP_HELLO => {
                self.seq_out = 0;
                self.reply(1, ACK, FERRITE_HELLO)
            }
            CONSOLE => {
                // an echo, uppercased: enough to see bytes go both ways
                self.console_in.extend_from_slice(f.data);
                let out: Vec<u8> = std::mem::take(&mut self.console_in).to_ascii_uppercase();
                for c in out.chunks(MAX_DATA) {
                    self.queue.push(encode(CONSOLE, self.seq_out, c, 0).to_vec());
                    self.seq_out += 1;
                }
            }
            CPS_TO_BOOTLOADER => {
                self.reply(f.cmd, ACK, &[]);
                self.mode = Mode::Bootloader;
            }
            c => self.reply(c, 0xE3, &[]),
        }
    }

    fn image(&self) -> Vec<u8> {
        let mut k: Vec<_> = self.flashed.keys().copied().collect();
        k.sort();
        k.iter().flat_map(|i| self.flashed[i].clone()).collect()
    }
}

/// What a host driver does with a machine's steps (the same loop as src/lib/rm08usb.ts): send, take one reply or
/// time out. Returns the final step and how many sends there were.
trait Machine {
    fn reply(&mut self, r: &[u8]) -> Step;
    fn timeout(&mut self) -> Step;
}

macro_rules! machine {
    ($($t:ty),*) => {$(
        impl Machine for $t {
            fn reply(&mut self, r: &[u8]) -> Step { <$t>::reply(self, r) }
            fn timeout(&mut self) -> Step { <$t>::timeout(self) }
        }
    )*};
}
machine!(Flasher, EnterBootloader, Backup, ferrite_console_core::rm08stock::LeaveCps);

fn drive(dev: &mut Fake, start: Step, m: &mut impl Machine) -> (Step, usize) {
    let mut step = start;
    let mut sends = 0;
    loop {
        step = match step {
            Step::Send { report, .. } => {
                sends += 1;
                dev.write(&report);
                match dev.read() {
                    Some(r) => m.reply(&r),
                    None => m.timeout(),
                }
            }
            Step::Wait => match dev.read() {
                Some(r) => m.reply(&r),
                None => m.timeout(),
            },
            s => return (s, sends),
        }
    }
}

fn flash(dev: &mut Fake, file: &[u8]) -> (Step, Flasher) {
    let mut fl = Flasher::new(file).unwrap();
    let start = fl.start();
    let (step, _) = drive(dev, start, &mut fl);
    (step, fl)
}

fn image(n: usize) -> Vec<u8> {
    let mut b: Vec<u8> = (0..n).map(|i| ((i * 13 + 5) & 0xFF) as u8).collect();
    b[0..4].copy_from_slice(&0x2001_8000u32.to_le_bytes());
    b[4..8].copy_from_slice(&(binx::APP_BASE + 0x191).to_le_bytes());
    for off in binx::TAG_OFFSETS {
        b[off..off + 12].copy_from_slice(binx::MODEL_TAG);
    }
    b
}

fn failed(s: &Step) -> &str {
    match s {
        Step::Failed { why } => why,
        other => panic!("not a failure: {other:?}"),
    }
}

// ---- the flasher ----

#[test]
fn flash_round_trip() {
    let img = image(5000);
    let mut dev = Fake::new(Mode::Bootloader);
    let (step, fl) = flash(&mut dev, &img);
    assert_eq!(step, Step::Done);
    assert_eq!(fl.packets(), 90); // ceil(5000 / 56)
    assert_eq!(dev.count, Some(90));
    let mut want = img.clone();
    want.resize(90 * 56, 0);
    assert_eq!(dev.image(), want);
    assert!(dev.finished);
    assert_eq!(decode(&dev.sent[0]).unwrap().data, BOOT_HELLO);
    assert_eq!(dev.sent.len(), 1 + 1 + 90 + 1);
    assert_eq!(fl.done(), 90);
}

#[test]
fn flash_silence_is_resent() {
    let mut dev = Fake::new(Mode::Bootloader);
    dev.drop.insert(Key::Packet(7), 3);
    dev.drop.insert(Key::Count, 1);
    let (step, fl) = flash(&mut dev, &image(5000));
    assert_eq!(step, Step::Done);
    let sevens = dev.sent.iter().filter(|r| decode(r).map(|f| f.cmd == BL_DATA && f.arg == 7).unwrap_or(false)).count();
    assert_eq!(sevens, FLASH_SENDS as usize);
    assert_eq!(fl.resends, 4);
    assert!(dev.finished);
}

#[test]
fn flash_too_much_silence_stops() {
    let mut dev = Fake::new(Mode::Bootloader);
    dev.drop.insert(Key::Packet(7), 4);
    let (step, _) = flash(&mut dev, &image(5000));
    assert!(failed(&step).contains("packet 7"), "{step:?}");
    assert!(!dev.finished);
    // nothing after packet 7: the finish never went
    assert!(!dev.sent.iter().any(|r| decode(r).unwrap().cmd == BL_FINISH));
}

#[test]
fn flash_data_error_is_resent_other_errors_stop() {
    let mut dev = Fake::new(Mode::Bootloader);
    dev.error.insert(Key::Packet(3), 0xE2);
    assert_eq!(flash(&mut dev, &image(5000)).0, Step::Done);
    for code in [0xE1, 0xE3, 0xE4] {
        let mut dev = Fake::new(Mode::Bootloader);
        dev.error.insert(Key::Packet(3), code);
        let (step, _) = flash(&mut dev, &image(5000));
        assert!(failed(&step).contains("packet 3"), "{code:#x}");
        assert!(!dev.finished);
    }
    // the handshake refused
    let mut dev = Fake::new(Mode::Bootloader);
    dev.error.insert(Key::Hello, 0xE1);
    let (step, _) = flash(&mut dev, &image(5000));
    assert!(failed(&step).contains("handshake"));
    assert_eq!(dev.sent.len(), 1);
}

#[test]
fn flash_a_silent_bootloader_stops_at_the_handshake() {
    let mut dev = Fake::new(Mode::Bootloader);
    dev.drop.insert(Key::Hello, 99);
    let (step, _) = flash(&mut dev, &image(5000));
    assert!(failed(&step).contains("handshake"));
    assert_eq!(dev.sent.len(), FLASH_SENDS as usize);
    assert!(dev.cmds.iter().all(|&(_, c)| c == HANDSHAKE));
}

#[test]
fn flash_refusals() {
    let mut rt = image(20000);
    rt[0x3E0..0x3EC].copy_from_slice(b"RT-950      ");
    assert!(Flasher::new(&rt).is_err());
    let mut rt = image(20000);
    rt[0x7E0..0x7EC].copy_from_slice(b"RT-950      ");
    assert!(Flasher::new(&rt).is_err());
    assert!(Flasher::new(&image(20000)[..300]).is_err());
    let mut v = image(20000);
    v[4..8].copy_from_slice(&[0; 4]);
    assert!(Flasher::new(&v).is_err());
}

#[test]
fn flash_a_packed_image_reaches_the_bootloader_as_packed() {
    let raw = image(20000);
    let file = binx::pack(&raw).unwrap();
    let mut dev = Fake::new(Mode::Bootloader);
    assert_eq!(flash(&mut dev, &file).0, Step::Done);
    assert_eq!(dev.image(), file);
    assert_eq!(binx::crypt(&dev.image())[..raw.len()], raw[..]);
}

// ---- 'U' ----

fn enter(dev: &mut Fake) -> (Step, EnterBootloader) {
    let mut m = EnterBootloader::new();
    let start = m.start();
    let (step, _) = drive(dev, start, &mut m);
    (step, m)
}

#[test]
fn enter_bootloader_from_stock_and_from_ferrite() {
    let mut dev = Fake::new(Mode::Stock);
    let (step, m) = enter(&mut dev);
    assert_eq!(step, Step::Done);
    assert_eq!(m.firmware, Some(Firmware::Stock));
    assert_eq!(m.version, "Ver0.14SVer1.00");
    assert_eq!(dev.mode, Mode::Bootloader);
    assert_eq!(dev.cmds.iter().map(|c| c.1).collect::<Vec<_>>(), [HANDSHAKE, CPS_VERSION, CPS_TO_BOOTLOADER]);

    let mut dev = Fake::new(Mode::Ferrite);
    let (step, m) = enter(&mut dev);
    assert_eq!(step, Step::Done);
    assert_eq!(m.firmware, Some(Firmware::Ferrite));
    assert_eq!(dev.mode, Mode::Bootloader);
    // then the update itself
    assert_eq!(flash(&mut dev, &image(3000)).0, Step::Done);
}

#[test]
fn enter_bootloader_silence_and_others() {
    // the fake bootloader answers the CPS handshake 0xE1: neither stock nor Ferrite
    let mut dev = Fake::new(Mode::Bootloader);
    let (step, m) = enter(&mut dev);
    assert!(failed(&step).contains("neither"));
    assert_eq!(m.firmware, Some(Firmware::Other));
    assert!(!dev.sent.iter().any(|r| decode(r).unwrap().data == BOOT_HELLO));
    // a bootloader that doesn't answer it at all (the contract's case)
    let mut dev = Fake::new(Mode::Bootloader);
    dev.drop.insert(Key::Hello, 99);
    let (_, m) = enter(&mut dev);
    assert!(m.silent);
    assert_eq!(dev.sent.len(), 2);
}

/// The real bootloader (bench, Dec 11, 2026): an empty ACK to the app's handshake, as stock's, then no ACK to stock's
/// version request: taken as the bootloader already (silent), so the update goes straight to its flash.
#[test]
fn enter_bootloader_an_ack_then_no_version_is_the_bootloader() {
    let mut dev = Fake::new(Mode::Stock);
    dev.error.insert(Key::Version, 0x7F);
    let (step, m) = enter(&mut dev);
    assert!(failed(&step).contains("bootloader"), "{step:?}");
    assert!(m.silent);
    assert_eq!(dev.cmds.iter().map(|c| c.1).collect::<Vec<_>>(), [HANDSHAKE, CPS_VERSION], "no 'U'");
}

#[test]
fn leave_cps_after_the_handshake() {
    use ferrite_console_core::rm08stock::LeaveCps;
    let mut dev = Fake::new(Mode::Stock);
    dev.write(&Pipe::new().hello());
    dev.read();
    assert_eq!(dev.state, 1);
    let mut m = LeaveCps::new();
    let start = m.start();
    assert_eq!(drive(&mut dev, start, &mut m).0, Step::Done);
    assert_eq!(dev.state, 0);
    assert_eq!(m.version, "Ver0.14SVer1.00");
    assert_eq!(dev.cmds.iter().map(|c| c.1).collect::<Vec<_>>(), [HANDSHAKE, CPS_VERSION, CPS_SESSION, CPS_END]);
}

// ---- the backup ----

fn backup(dev: &mut Fake) -> (Step, Backup) {
    let mut m = Backup::new();
    let start = m.start();
    let (step, _) = drive(dev, start, &mut m);
    (step, m)
}

#[test]
fn backup_2048_reads_and_the_ram_windows() {
    let mut dev = Fake::new(Mode::Stock);
    let (step, m) = backup(&mut dev);
    assert_eq!(step, Step::Done);
    let data = m.data().unwrap();
    assert_eq!(data.len(), 0x10000);
    assert_eq!(dev.cmds.iter().filter(|c| c.1 == CPS_READ).count(), 2048);
    for a in (0..0x10000usize).step_by(32).filter(|a| !RAM_WINDOWS.contains(&(*a as u16))) {
        assert_eq!(data[a..a + 32], dev.spi[a..a + 32]);
    }
    let info = m.info();
    assert_eq!(info.version, "Ver0.14SVer1.00");
    assert_eq!(info.not_flash.len(), 9);
    assert_eq!(info.not_flash[4].0, "0x9040");
    assert!(info.not_flash[4].2.contains("first 6 bytes"));
    assert_eq!(info.session_f, (0..32u8).map(|b| format!("{b:02x}")).collect::<String>());
    assert_eq!(dev.state, 0); // 'E' sent: the radio left CPS mode
}

#[test]
fn backup_sends_only_read_commands() {
    let mut dev = Fake::new(Mode::Stock);
    backup(&mut dev);
    let allowed = [HANDSHAKE, CPS_VERSION, CPS_SESSION, CPS_READ, CPS_END];
    assert!(dev.cmds.iter().all(|c| allowed.contains(&c.1)));
}

#[test]
fn backup_resends_a_lost_read_then_stops() {
    // a reply lost twice: the third send gets it
    let mut dev = Fake::new(Mode::Stock);
    let mut lost = 2;
    let mut m = Backup::new();
    let mut step = m.start();
    let mut sends_0100 = 0;
    loop {
        step = match step {
            Step::Send { report, .. } => {
                let f = decode(&report).unwrap();
                let at = f.cmd == CPS_READ && f.arg == 0x0100;
                sends_0100 += at as u32;
                dev.write(&report);
                if at && lost > 0 {
                    lost -= 1;
                    dev.queue.clear();
                }
                match dev.read() {
                    Some(r) => m.reply(&r),
                    None => m.timeout(),
                }
            }
            s => break assert_eq!(s, Step::Done),
        }
    }
    assert_eq!(sends_0100, 3);
    // lost three times: stopped there
    let mut dev = Fake::new(Mode::Stock);
    let mut m = Backup::new();
    let mut step = m.start();
    loop {
        step = match step {
            Step::Send { report, .. } => {
                let f = decode(&report).unwrap();
                dev.write(&report);
                if f.cmd == CPS_READ && f.arg == 0x0100 {
                    dev.queue.clear();
                }
                match dev.read() {
                    Some(r) => m.reply(&r),
                    None => m.timeout(),
                }
            }
            s => break assert!(failed(&s).contains("0x0100")),
        }
    }
    assert!(m.data().is_none());
}

#[test]
fn backup_stops_at_the_first_unexpected_reply() {
    let mut dev = Fake::new(Mode::Stock);
    let mut m = Backup::new();
    let mut step = m.start();
    loop {
        step = match step {
            Step::Send { report, .. } => {
                let f = decode(&report).unwrap();
                dev.write(&report);
                if f.cmd == CPS_READ && f.arg == 0x0100 {
                    dev.queue = vec![encode(CPS_READ, 0xE4, &[], 0).to_vec()];
                }
                match dev.read() {
                    Some(r) => m.reply(&r),
                    None => m.timeout(),
                }
            }
            s => break assert!(failed(&s).contains("0x0100")),
        }
    }
    assert_eq!(dev.cmds.iter().filter(|c| c.1 == CPS_READ).count(), 0x100 / 32 + 1);
}

#[test]
fn backup_refuses_ferrite_and_silence() {
    let mut dev = Fake::new(Mode::Ferrite);
    let (step, _) = backup(&mut dev);
    assert!(failed(&step).contains("Ferrite"));
    assert_eq!(dev.sent.len(), 1);
    let mut dev = Fake::new(Mode::Stock);
    dev.mode = Mode::Bootloader;
    dev.drop.insert(Key::Hello, 9);
    let (step, _) = backup(&mut dev);
    assert!(failed(&step).contains("no answer"));
}

// ---- the console pipe against the fake Ferrite ----

#[test]
fn console_pipe_over_the_fake() {
    let mut dev = Fake::new(Mode::Ferrite);
    let mut p = Pipe::new();
    dev.write(&p.hello());
    assert_eq!(p.read(&dev.read().unwrap()), Got::Hello(Firmware::Ferrite));
    let msg: Vec<u8> = b"hello link ".iter().copied().cycle().take(200).collect();
    for r in p.write(&msg) {
        dev.write(&r);
    }
    let mut back = Vec::new();
    while let Some(r) = dev.read() {
        match p.read(&r) {
            Got::Bytes { data, lost: 0 } => back.extend(data),
            other => panic!("{other:?}"),
        }
    }
    assert_eq!(back, msg.to_ascii_uppercase());
    // a lost report shows
    dev.write(&p.write(b"a")[0]);
    dev.write(&p.write(b"b")[0]);
    dev.read();
    assert_eq!(p.read(&dev.read().unwrap()), Got::Bytes { data: b"B".to_vec(), lost: 1 });
}

// ---- read only for stock, by construction ----

/// Safety (CONSOLE-RM08.md 5, Ferrite's HW rules): the code that talks to an RM-08 has no stock write, erase,
/// package or picture command ('W', 'T', 'X', 0x13, 0x12, 0x05, 0x10) and no Bluetooth AT command; only the fake
/// radio above names what it must never see. Comments are skipped (they say what is left out).
#[test]
fn no_stock_write_commands_in_the_code() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let files = [
        "core/src/usbhid.rs",
        "core/src/rm08stock.rs",
        "core/src/binx.rs",
        "src/lib/rm08usb.ts",
        "src/lib/transport/webhid.ts",
        "src/lib/transport/hidpipe.ts",
        "src/lib/transport/hidjob.ts",
        "src/lib/rm08panel.svelte.ts",
        "src-tauri/src/hid.rs",
    ];
    let pats = [
        "0x57", "0x13", "0x12", "0x10", "0x05", "b'W'", "b'T'", "b'X'", "'W'.charCodeAt", "0x54", "0x58", "AT+",
    ];
    for f in files {
        let Ok(src) = std::fs::read_to_string(root.join(f)) else { panic!("{f} missing") };
        let code = src.split("#[cfg(test)]").next().unwrap();
        for (n, line) in code.lines().enumerate() {
            let t = line.trim_start();
            if t.starts_with("//") || t.starts_with('*') || t.starts_with("/*") {
                continue;
            }
            // whole hex tokens only (0x10000 isn't 0x10)
            for p in pats {
                for (i, _) in line.match_indices(p) {
                    let after = line[i + p.len()..].chars().next();
                    let hex_more = p.starts_with("0x") && after.is_some_and(|c| c.is_ascii_hexdigit() || c == '_');
                    assert!(hex_more, "{f}:{}: `{p}` in {line:?}", n + 1);
                }
            }
        }
    }
}
