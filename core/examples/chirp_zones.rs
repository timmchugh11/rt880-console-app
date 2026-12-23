//! A CHIRP CSV whose Comments name zones to a Ferrite Console channel file, the zones made first
//! (Console's CHIRP import only fills zones the table already has):
//! `cargo run -p ferrite-console-core --example chirp_zones -- IN.csv OUT.json`.
//! The zones are the Comments' names in first-use order; the import and the file are Console's own code.
use ferrite_console_core::{channels::ZoneView, chirp, plan};

fn main() {
    let mut a = std::env::args().skip(1);
    let (src, out) = (a.next().expect("usage: chirp_zones IN.csv OUT.json"), a.next().expect("OUT.json"));
    let text = std::fs::read_to_string(&src).expect("read the CSV");
    // the Comment column's names, in first-use order
    let mut lines = text.lines();
    let head: Vec<String> = lines.next().expect("a header").split(',').map(|s| s.trim().to_string()).collect();
    let ci = head.iter().position(|h| h == "Comment").expect("a Comment column");
    let mut names: Vec<String> = Vec::new();
    for l in lines {
        if let Some(c) = l.split(',').nth(ci).map(|s| s.trim().trim_matches('"').to_string()) {
            if !c.is_empty() && !names.contains(&c) {
                names.push(c);
            }
        }
    }
    let zones: Vec<ZoneView> = names.iter().enumerate().map(|(i, n)| ZoneView::new(i as u16 + 1, n)).collect();
    let imp = chirp::import(&text, &zones).expect("a CHIRP CSV");
    for n in &imp.notes {
        eprintln!("note: {n}");
    }
    let unzoned = imp.channels.iter().filter(|c| c.zone.is_none()).count();
    eprintln!("{} channels in {} zones, {} skipped, {} in no zone", imp.channels.len(), zones.len(), imp.skipped, unzoned);
    let set = plan::Set { zones, channels: imp.channels };
    let saved = std::env::var("SAVED").unwrap_or_default();
    let json = plan::backup(&set, &saved, Default::default()).expect("a channel file");
    let (back, _) = plan::restore(&json).expect("Console reads it back");
    assert_eq!((back.channels.len(), back.zones.len()), (set.channels.len(), set.zones.len()));
    std::fs::write(&out, json).expect("write the channel file");
}
