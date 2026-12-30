//! The RT-880's settings, from Ferrite's crates built for it (`radio-rt880`): what it lacks
//! (`ferrite_app::lacks`) against its own firmware's menu, and Radio Settings over them.
//!     cargo test -p ferrite-console-core --features radio-rt880 --target-dir target/rt880 rt880menu
//! The firmware is another repository (rt880-firmware; rt880-ui before it was public), read as text from a folder above this one; without it those tests pass
//! and say they were skipped.

use crate::settings::{leaves, plan, radio_write, record_of, rt880_gps, rt880_picture, set, settings_of, view, Extras, Item, Kind, WATCH_ZONES};
use ferrite_app::lacks::{lacked, set_gps, set_picture};
use ferrite_app::settings::{Settings, GPS_AUTO, GPS_OFF};
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::{RwLock, RwLockReadGuard};

/// Whether the radio has a receiver is one flag for the process: the tests that say it has run alone.
static GPS: RwLock<()> = RwLock::new(());
fn no_receiver() -> RwLockReadGuard<'static, ()> {
    GPS.read().unwrap_or_else(|e| e.into_inner())
}

/// What the firmware greys and Console does set.
const IN_CONSOLE: &str = "set in Console";

/// What the firmware's row greyed for `why` is to Console.
fn here(why: Option<&str>) -> Option<&str> {
    why.filter(|w| *w != IN_CONSOLE)
}

/// One of the firmware's sources, or None (said) where it isn't there.
fn firmware(file: &str) -> Option<String> {
    let at = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().flat_map(|a| ["rt880-firmware", "rt880-ui"].map(|r| a.join(r).join("app/src").join(file))).find(|f| f.exists());
    if at.is_none() {
        eprintln!("skipped: no rt880-firmware beside this repository");
    }
    at.map(|f| std::fs::read_to_string(f).unwrap())
}

/// The string literal `s` starts with, and what follows it.
fn literal(s: &str) -> Option<(&str, &str)> {
    s.strip_prefix('"')?.split_once('"')
}

/// Every row of the firmware's menu (menu.rs: MORE and its lists G1..G91) by its path, and why where it is greyed.
fn rows(src: &str) -> BTreeMap<Vec<u8>, Option<String>> {
    let word = |name: &str| {
        let at = src.split_once(&format!("const {name}: &str = ")).unwrap_or_else(|| panic!("{name}: not in menu.rs")).1;
        literal(at).unwrap().0.to_string()
    };
    let mut out = BTreeMap::new();
    for list in src.split("static ").skip(1) {
        let Some((head, body)) = list.split_once("] = [") else { continue };
        let Some((name, n)) = head.split_once(": [Ent; ") else { continue };
        let group: Vec<u8> = match name.strip_prefix('G') {
            Some(d) if d.bytes().all(|b| b.is_ascii_digit()) => d.bytes().map(|b| b - b'0').collect(),
            _ if name == "MORE" => Vec::new(),
            _ => continue, // Quick's
        };
        let mut rest = body.split_once("];").unwrap().0;
        let mut i = 0u8;
        while let Some((at, how)) = ["set(\"", "open(\"", "grey(\"", "typed(\"", "does(\"", "Ent { name: \"", "Row { name: \""].iter().filter_map(|k| Some((rest.find(k)?, *k))).min() {
            rest = literal(&rest[at + how.len() - 1..]).unwrap().1;
            let why = (how == "grey(\"").then(|| {
                let w = rest.strip_prefix(", ").unwrap();
                literal(w).map_or_else(|| word(w.split(')').next().unwrap()), |(t, _)| t.to_string())
            });
            i += 1;
            out.insert([&group[..], &[i]].concat(), why);
        }
        assert_eq!(n, i.to_string(), "{name}: rows read");
    }
    out
}

/// One truth: each row the firmware greys is one Ferrite's crates say the RT-880 lacks, in the same words, and no other
/// is; and every setting Console shows is in the firmware's menu.
#[test]
fn lacks_what_the_firmware_greys() {
    let _alone = GPS.write().unwrap_or_else(|e| e.into_inner());
    let Some(src) = firmware("menu.rs") else { return };
    let rows = rows(&src);
    assert!(rows.len() > 80, "{} rows", rows.len());
    let mut wrong = Vec::new();
    // what a radio's receiver opens is greyed as the firmware runs, not in its table: "no GPS here" too while it has none
    let gps: Vec<&[u8]> = vec![&[6, 1], &[6, 2], &[6, 7], &[6, 8], &[7, 5, 4]];
    assert!(gps.iter().all(|p| lacked(p) == Some("no GPS here")));
    set_gps(true); // (the test's radio has one: the table is what is compared)
    // a firmware before it had a boot picture greys that row
    set_picture(rows[&[7u8, 3, 4][..]].is_none());
    for (p, why) in &rows {
        let why = here(why.as_deref());
        if lacked(p) != why {
            wrong.push(format!("0 {p:?}: the firmware {why:?}, Ferrite's crates {:?}", lacked(p)));
        }
    }
    for (p, name, ..) in leaves() {
        // its own row, or a row or a group over it that is greyed
        let Some(why) = (1..=p.len()).find_map(|n| rows.get(&p[..n]).filter(|w| n == p.len() || w.is_some())) else {
            wrong.push(format!("0 {p:?} {name}: not in the firmware's menu"));
            continue;
        };
        if lacked(&p) != here(why.as_deref()) {
            wrong.push(format!("0 {p:?} {name}: the firmware {why:?}, Ferrite's crates {:?}", lacked(&p)));
        }
    }
    set_gps(false);
    set_picture(false);
    assert!(wrong.is_empty(), "the two disagree:\n{}", wrong.join("\n"));
}

fn item(rec: &[u8], ex: &Extras, id: &str) -> Item {
    view(rec, ex).groups.into_iter().flat_map(|g| g.items).find(|i| i.id == id).unwrap_or_else(|| panic!("{id}: not shown"))
}

/// Where the firmware has a list of a setting's values of its own (its model.rs), Console offers those and no others, the
/// lowest first, whatever order the firmware keeps them in.
#[test]
fn choices_are_the_firmwares() {
    let _none = no_receiver();
    let Some(src) = firmware("model.rs") else { return };
    let rec = record_of(&Settings::DEFAULT);
    let ex = Extras::new();
    type Field = fn(&Settings) -> u8;
    let lists: [(&str, &str, Field); 5] = [
        ("0 3 1 2", "SCOPE_STEP_SET", |s| s.scope_step),
        ("0 3 1 3", "SCOPE_DWELL", |s| s.scope_dwell),
        ("0 8 1", "TOT_30S", |s| s.tx_timeout),
        ("0 8 5 3", "DTMF_MS", |s| s.dtmf_ms),
        ("0 8 5 5", "DTMF_DELAY", |s| s.dtmf_delay),
    ];
    for (id, name, field) in lists {
        let (_, at) = src.split_once(&format!("const {name}: [u8; ")).unwrap_or_else(|| panic!("{name}: not in model.rs"));
        let at = at.split_once("= [").unwrap().1.split_once(']').unwrap().0;
        let mut want: Vec<u8> = at.split(',').map(|v| v.trim().parse().unwrap()).collect();
        want.sort_unstable();
        let got: Vec<u8> = item(&rec, &ex, id).choices.iter().map(|c| field(&settings_of(&set(&rec, &ex, id, c).unwrap().0))).collect();
        assert_eq!(got, want, "{id} {name}");
    }
    assert_eq!(item(&rec, &ex, "0 6 6").choices, ["24 h", "12 h"], "no GPS here");
}

/// The settings record of the firmware before v0.105 is this one without its last two bytes, which are 0 unless set: Picture time
/// and Dual scan, neither of them its. (src/lib/rt880settings.ts puts them after it.)
#[test]
fn an_older_firmwares_record_lacks_two_bytes() {
    let whole = record_of(&Settings { boot_card: 1, tx_timeout: 4, msg_card: false, ..Settings::DEFAULT });
    let old = &whole[..whole.len() - 2];
    assert_eq!(record_of(&settings_of(old)), whole);
    assert_eq!([old, &[0, 0]].concat(), whole);
    let (tail, at) = (record_of(&Settings { picture_time: 2, dual_scan: true, ..Settings::DEFAULT }), whole.len() - 2);
    assert_eq!((&tail[at..], &tail[..at]), (&[2u8, 1][..], &record_of(&Settings::DEFAULT)[..at]));
}

/// Boot screen is Logo or Owner card, 0 and 1 in the byte that was the owner card's bool before the firmware's v0.105: what is written
/// is right for both, and Picture is never offered, nor kept from another radio's file.
#[test]
fn the_boot_screen_is_one_the_firmware_has() {
    let _none = no_receiver();
    let (rec, ex) = (record_of(&Settings::DEFAULT), Extras::new());
    let i = item(&rec, &ex, "0 7 3 3");
    assert_eq!((i.value.as_str(), i.choices.join("/")), ("Logo", "Logo/Owner card".into()));
    let card = set(&rec, &ex, "0 7 3 3", "Owner card").unwrap().0;
    assert_eq!((settings_of(&card).boot_card, settings_of(&set(&card, &ex, "0 7 3 3", "Logo").unwrap().0).boot_card), (1, 0));
    assert!(set(&rec, &ex, "0 7 3 3", "Picture").is_err());
    assert_eq!(item(&rec, &ex, "0 7 3 4").note, "not built yet");
}

/// A firmware that says it has a boot picture has Boot screen's Picture and its time; one without has them greyed again.
#[test]
fn a_boot_picture_opens_its_settings() {
    let _alone = GPS.write().unwrap_or_else(|e| e.into_inner());
    let (rec, ex) = (record_of(&Settings::DEFAULT), Extras::new());
    let shown = || ["0 7 3 3", "0 7 3 4"].map(|id| item(&rec, &ex, id)).map(|i| (i.kind, i.note, i.choices.join("/")));
    let without = shown();
    rt880_picture(true);
    assert_eq!(shown(), ["Logo/Owner card/Picture", "2.5 s/5 s/10 s"].map(|c| (Kind::Pick, String::new(), c.to_string())));
    let on = set(&set(&rec, &ex, "0 7 3 4", "5 s").unwrap().0, &ex, "0 7 3 3", "Picture").unwrap().0;
    assert_eq!((settings_of(&on).boot_card, settings_of(&on).picture_time), (2, 1));
    rt880_picture(false);
    assert_eq!(shown(), without);
    // (Picture from a file or another radio: shown, and left only for what this one has)
    assert_eq!(settings_of(&set(&on, &ex, "0 7 3 3", "Logo").unwrap().0).boot_card, 0);
}

/// What it lacks is shown read only with the reason, ACARS's page too, and refused; the
/// rest is as on any radio. (Ferrite's page: greyed, never left out.)
#[test]
fn lacked_settings_are_read_only() {
    let _none = no_receiver();
    let rec = record_of(&Settings::DEFAULT);
    let ex: Extras = [("0 1 1", "A+B"), ("0 7 7 1", "Level 1"), ("0 7 5 5", "Packet"), ("acars.own.1", "")].map(|(k, v)| (k.to_string(), v.to_string())).into();
    for (id, why) in [("0 5 9 5", "not built yet"), ("0 5 4", "the region's"), ("0 5 8", "the cable only"), ("0 8 2 1", "not proven here"), ("0 8 3 2", "same input here"), ("0 6 1", "no GPS here"), ("acars.own.1", "not on the RT-880")] {
        let i = item(&rec, &ex, id);
        assert_eq!((i.kind, i.note.as_str(), i.changed, i.choices.len()), (Kind::Readonly, why, false, 0), "{id}");
        assert!(set(&rec, &ex, id, "1").unwrap_err().contains(why), "{id}");
    }
    let v = view(&rec, &ex);
    let noted: Vec<&str> = v.groups.iter().filter(|g| !g.note.is_empty()).map(|g| g.path.as_str()).collect();
    assert_eq!(noted, ["0 1", "0 5", "0 9", "xb", "owner"], "range presets, APRS Settings, SSB patch and About, the crossband repeater's and the card's own; no way to a page it hasn't got");
    assert_eq!(item(&rec, &ex, "0 6 5").kind, Kind::Pick, "Time zone: Console sets it");
    // Console opened on a radio with APRS mode on: what a setting is, is learnt from the first record seen (a thread's own)
    let (r, x) = (record_of(&Settings { aprs_mode: true, ..Settings::DEFAULT }), ex.clone());
    std::thread::spawn(move || {
        let i = item(&r, &x, "0 5 3");
        assert_eq!((i.kind, i.value.as_str(), i.choices.join(",")), (Kind::Pick, "On", "Off,On".into()));
        assert!(!settings_of(&set(&r, &x, "0 5 3", "Off").unwrap().0).aprs_mode);
    })
    .join()
    .unwrap();
    let on = set(&rec, &ex, "0 5 3", "On").unwrap().0;
    assert!(settings_of(&on).aprs_mode, "APRS mode, from firmware 0.84");
    assert!(!settings_of(&set(&on, &ex, "0 5 3", "Off").unwrap().0).aprs_mode, "and off again");
    let named = set(&on, &ex, "0 8 6 1", "Q0TEST").unwrap().0;
    assert!(!settings_of(&set(&named, &ex, "0 5 3", "Off").unwrap().0).aprs_mode, "with a callsign too");
}

/// A radio that says it has a GPS receiver (the RT-880G) has its settings, and the clock's GPS choices; one without has them
/// greyed again.
#[test]
fn a_receiver_opens_its_settings() {
    let _alone = GPS.write().unwrap_or_else(|e| e.into_inner());
    let rec = record_of(&Settings::DEFAULT);
    let ex: Extras = [("0 1 1", "A+B"), ("0 7 7 1", "Level 1"), ("0 7 5 5", "Packet")].map(|(k, v)| (k.to_string(), v.to_string())).into();
    let shown = |on: bool| {
        rt880_gps(on);
        ["0 6 1", "0 6 8", "0 7 5 4", "0 6 6"].map(|id| item(&rec, &ex, id)).map(|i| (i.kind, i.note, i.choices.join("/")))
    };
    let without = shown(false);
    assert!(without[..3].iter().all(|(k, note, _)| *k == Kind::Readonly && note == "no GPS here"));
    let with = shown(true);
    assert!(with.iter().all(|(k, note, _)| *k == Kind::Pick && note.is_empty()), "{with:?}");
    assert_eq!(with.clone().map(|i| i.2), ["Off/Auto/On", "Never/Receive/Transmit/Both", "Off/On", "24 h/12 h, GPS/12 h/24 h, GPS"].map(String::from));
    let off = set(&rec, &ex, "0 6 1", "Off").unwrap().0;
    assert_eq!((settings_of(&off).gps, settings_of(&set(&off, &ex, "0 6 1", "Auto").unwrap().0).gps), (GPS_OFF, GPS_AUTO));
    assert!(!settings_of(&set(&rec, &ex, "0 6 6", "12 h").unwrap().0).clock_gps);
    assert_eq!(shown(false), without);
    assert!(set(&rec, &ex, "0 6 1", "Off").is_err());
}

/// And its APRS Settings have Smart beacons, with their preset and values; a record with them on is one its firmware takes.
#[test]
fn a_receiver_opens_smart_beacons() {
    use crate::aprs_settings::{set, view, RECORD_LEN};
    let _alone = GPS.write().unwrap_or_else(|e| e.into_inner());
    let (s, ex) = (record_of(&Settings::DEFAULT), Extras::new());
    let mut rec = vec![0u8; RECORD_LEN];
    (rec[4], rec[7], rec[26], rec[27], rec[28]) = (2, 7, 1, 30, 1);
    rec[RECORD_LEN - 7..].copy_from_slice(&ferrite_app::aprs::SB_PRESETS[0]);
    let shown = |on: bool| {
        rt880_gps(on);
        let v = view(&s, &rec, &ex);
        let i = |id: &str| v.items.iter().find(|i| i.id == id).cloned();
        (i("0 5 6 1").unwrap().choices, i("0 5 6 6").unwrap(), i("sb.slow_speed").is_some())
    };
    let without = shown(false);
    assert!(!without.0.contains(&"Smart".to_string()) && without.1.kind == Kind::Readonly && without.1.note == "no GPS here" && !without.2);
    assert!(set(&s, &rec, &ex, "0 5 6 1", "Smart").is_err() && set(&s, &rec, &ex, "0 5 6 6", "Driving").is_err());
    let with = shown(true);
    assert_eq!(with.0[..with.0.len() - 1], without.0);
    assert!(with.0.last().unwrap() == "Smart" && with.1.kind == Kind::Pick && with.2);
    let on = set(&s, &rec, &ex, "0 5 6 1", "Smart").unwrap().0;
    let on = set(&s, &on, &ex, "0 5 6 6", "Driving").unwrap().0;
    assert_eq!((on[2] as usize, on[RECORD_LEN - 8]), (ferrite_app::aprs::SMART, 2));
    assert_eq!(shown(false), without);
}

/// A value the radio doesn't take (a file's) stays among the choices, in its place, and steps from there.
#[test]
fn a_value_it_does_not_take_is_kept() {
    let _none = no_receiver();
    let ex = Extras::new();
    for (stored, want) in [(8, "30 s, 60 s, 90 s, 120 s, 150 s, 180 s, 240 s"), (3, "30 s, 60 s, 90 s, 120 s, 150 s, 180 s"), (20, "30 s, 60 s, 90 s, 120 s, 150 s, 180 s, 600 s")] {
        let rec = record_of(&Settings { tx_timeout: stored, ..Settings::DEFAULT });
        assert_eq!(item(&rec, &ex, "0 8 1").choices.join(", "), want);
        assert_eq!(settings_of(&set(&rec, &ex, "0 8 1", "120 s").unwrap().0).tx_timeout, 4);
    }
}

/// Watch's Zones, the RT-880's own: offered last, kept when something else changes, sent as 3.
#[test]
fn watch_zones() {
    let _none = no_receiver();
    let rec = record_of(&Settings::DEFAULT);
    let ex: Extras = [("0 1 1", "A+B"), ("0 7 7 1", "Level 1"), ("0 7 5 5", "Packet")].map(|(k, v)| (k.to_string(), v.to_string())).into();
    assert_eq!(item(&rec, &ex, "0 1 1").choices.last().unwrap(), WATCH_ZONES);
    let (rec1, ex1) = set(&rec, &ex, "0 1 1", WATCH_ZONES).unwrap();
    assert_eq!(item(&rec1, &ex1, "0 1 1").value, WATCH_ZONES);
    let p = plan(&rec, &ex, &rec1, &ex1);
    assert!(p.problems.is_empty(), "{:?}", p.problems.iter().map(|p| &p.error).collect::<Vec<_>>());
    assert_eq!(radio_write(&ex, &ex1).unwrap()[..2], [3, 1]);
    let (_, ex2) = set(&rec, &ex1, "0 7 7 1", "Level 2").unwrap();
    assert_eq!((ex2["0 1 1"].as_str(), ex2["0 7 7 1"].as_str()), (WATCH_ZONES, "Level 2"));
    assert_eq!(crate::settings::extras_from_radio(&[3, 1, 0, 0])["0 1 1"], WATCH_ZONES);
}

/// APRS Settings over the RT-880's record: what it has is changed there, what it hasn't is read only with the reason, and
/// what comes out is a record the firmware takes (its acfg.rs refuses smart beacons, another power, FX.25).
#[test]
fn aprs_settings_are_the_radios() {
    let _none = no_receiver();
    use crate::aprs_settings::{set, view, RECORD_LEN};
    use ferrite_app::link::{APRS_REPLY_AT, APRS_RETRIES_AT};
    let s = record_of(&Settings::DEFAULT);
    let ex = Extras::new();
    let mut rec = vec![0u8; RECORD_LEN];
    (rec[4], rec[7], rec[26], rec[27], rec[28]) = (2, 7, 1, 30, 1);
    rec[RECORD_LEN - 7..].copy_from_slice(&ferrite_app::aprs::SB_PRESETS[0]);
    let v = view(&s, &rec, &ex);
    let of = |id: &str| v.items.iter().find(|i| i.id == id).unwrap_or_else(|| panic!("{id}: not shown"));
    for (id, why) in [("0 5 4", "the region's"), ("0 5 6 3", "always Low here"), ("0 5 6 6", "no GPS here"), ("0 5 9 5", "not built yet")] {
        let i = of(id);
        assert_eq!((i.kind, i.note.as_str(), i.choices.len()), (Kind::Readonly, why, 0), "{id}");
        assert!(set(&s, &rec, &ex, id, "1").unwrap_err().contains(why), "{id}");
    }
    assert!(!v.items.iter().any(|i| i.id.starts_with("sb.")));
    assert_eq!(of("0 5 6 1").choices, ["Off", "Manual", "Every 1 min", "Every 2 min", "Every 5 min", "Every 10 min", "Every 15 min", "Every 20 min", "Every 30 min", "Every 60 min"]);
    let mut now = rec.clone();
    for (id, value) in [("0 5 5 1", "9 Mobile"), ("0 5 5 3", "In the hills"), ("0 5 6 1", "Every 10 min"), ("0 5 6 2", "On"), ("0 5 6 4", "On"), ("0 5 7 1", "On"), ("0 5 7 2", "WIDE1-1, my call"), ("0 5 7 3", "2 s"), ("0 5 9 1", "WIDE1-1"), ("reply.text", "Back soon"), ("reply.delay", "the second"), ("retries", "2")] {
        let to = match id {
            "reply.delay" => of(id).choices[1].clone(),
            _ => value.to_string(),
        };
        now = set(&s, &now, &ex, id, &to).unwrap_or_else(|e| panic!("{id}: {e}")).0;
        assert_eq!(view(&s, &now, &ex).items.iter().find(|i| i.id == id).unwrap().value, to, "{id}");
    }
    assert_eq!((now[7], now[2], now[6], now[4], now[5], now[APRS_RETRIES_AT], now[APRS_REPLY_AT] >> 4), (9, 5, 1, 1, 0x23, 2, 1));
    assert_eq!((now[0], now[1], now[3], now[24], now[71]), (0, 0, 0, 0, 1), "the region's, Low, no FX.25; telemetry");
}
