//! Ferrite Touch: the RM-08's remote head (an ESP32-P4 panel that is the radio's USB host) relays the radio's
//! 64-byte HID reports over a WebSocket, `ws://HOST/bridge?token=CODE`, in tools/bridge.py's "hid" protocol. The
//! webview could open that socket itself, but the desktop app's page is a secure origin on macOS and Linux
//! (tauri://localhost; wry registers its scheme as secure on WebKitGTK), where a `ws://` to the network is mixed
//! content. So the shell opens it here, natively (no Origin header: the panel lets those in, as it does scripts), and
//! moves whole reports both ways as hid.rs does for a radio on this computer's USB.
//!
//! Also here: finding panels on the network (mDNS). The panel advertises `_http._tcp` port 80 with the instance name
//! "RM-08 remote head" (no TXT records), and `_rm08head._tcp` port 80 (any instance of it is a panel) with TXT
//! records: `v=1`, `bridge=/bridge` (the relay's path), `token=1|0` (1: the access code is asked) and `radio=` the
//! radio's USB product on its USB ("Ferrite", "Custm HID" the stock app, "KD32 Custm HID" the bootloader, "none");
//! `radio=` and `token=` refresh every 5 s. The dedicated record wins over the web page's for the same host.
//! A `.local` name the system can't resolve (Linux without nss-mdns) is resolved over mDNS too.
//!
//! The panel's side: rm08remote's main/web.c (`h_bridge`), main/main.c (mDNS), main/access.c (the access code).

use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::net::{IpAddr, SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use ferrite_console_core::usbhid::{REPORT_ID, REPORT_LEN};
use serde::Serialize;
use tungstenite::{Message, WebSocket};

use crate::Event;

/// The panel's instance name on `_http._tcp` (rm08remote main/main.c, `mdns_instance_name_set`).
pub const INSTANCE: &str = "RM-08 remote head";
/// The service types browsed: the panel's web page, and the dedicated type it may advertise later.
pub const TYPES: [&str; 2] = ["_http._tcp.local.", "_rm08head._tcp.local."];

/// The relay's path when the panel doesn't say (rm08remote main/web.c).
pub const BRIDGE_PATH: &str = "/bridge";

/// One panel found on the network.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Found {
    /// The instance name as advertised ("RM-08 remote head", or the panel's own later).
    pub name: String,
    /// Its mDNS host name without the trailing dot ("rm08head.local").
    pub host: String,
    /// Its addresses, IPv4 first.
    pub addrs: Vec<String>,
    pub port: u16,
    /// The relay's path (`bridge=`, else [`BRIDGE_PATH`]).
    pub path: String,
    /// The radio on its USB as the panel reports it (`radio=`): None when it doesn't say (the `_http._tcp` record).
    pub radio: Option<String>,
    /// Whether it asks for its access code (`token=`): None when it doesn't say.
    pub code: Option<bool>,
    /// The list's line: "RM-08 remote head · Ferrite · code needed" ([`label`]).
    pub label: String,
}

/// What the `_rm08head._tcp` record's TXT says (`get`: a key's value, None when absent).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Txt {
    pub path: String,
    pub radio: Option<String>,
    pub code: Option<bool>,
}

/// Reads the TXT records: `bridge=` a path ("/..."; anything else is ignored for [`BRIDGE_PATH`]), `radio=` the
/// USB product (trimmed, empty is not said), `token=` 1 or 0. Unknown keys and `v=` (1 today) are left alone.
pub fn txt(get: impl Fn(&str) -> Option<String>) -> Txt {
    let path = get("bridge")
        .map(|p| p.trim().to_string())
        .filter(|p| p.starts_with('/') && p.len() <= 64 && p.chars().all(|c| c.is_ascii_graphic() && !matches!(c, '?' | '#')))
        .unwrap_or_else(|| BRIDGE_PATH.to_string());
    let radio = get("radio").map(|r| r.trim().to_string()).filter(|r| !r.is_empty());
    let code = match get("token").as_deref().map(str::trim) {
        Some("1") => Some(true),
        Some("0") => Some(false),
        _ => None,
    };
    Txt { path, radio, code }
}

/// The radio on the panel's USB in Console's words (its USB product: Ferrite, the stock app, the bootloader, none).
pub fn radio_words(product: &str) -> String {
    match product {
        "Ferrite" => "Ferrite".into(),
        "Custm HID" => "stock firmware".into(),
        "KD32 Custm HID" => "in its bootloader".into(),
        "none" => "no radio".into(),
        other => other.into(),
    }
}

/// The found-panels list's line: the name, then what the panel reports ("RM-08 remote head · Ferrite · code needed").
pub fn label(name: &str, t: &Txt) -> String {
    let mut parts = vec![name.to_string()];
    if let Some(r) = &t.radio {
        parts.push(radio_words(r));
    }
    if t.code == Some(true) {
        parts.push("code needed".into());
    }
    parts.join(" · ")
}

/// Whether a resolved service (its type and full name) is a Ferrite Touch panel: any instance of the dedicated type,
/// or on `_http._tcp` the panel's instance name (an mDNS name clash adds a suffix: "RM-08 remote head (2)", "-2").
pub fn is_panel(ty: &str, fullname: &str) -> bool {
    let ty = ty.trim_end_matches('.');
    let full = fullname.trim_end_matches('.');
    let Some(inst) = full.strip_suffix(ty).and_then(|s| s.strip_suffix('.')) else { return false };
    let inst = mdns_sd::instance_name_unescaped(&format!("{inst}.{ty}."));
    if ty.starts_with("_rm08head._tcp") {
        return !inst.is_empty();
    }
    match inst.strip_prefix(INSTANCE) {
        Some("") => true,
        Some(rest) => rest.starts_with(" (") || rest.starts_with('-') || rest.starts_with(" #"),
        None => false,
    }
}

/// Looks for panels for `ms` milliseconds: every panel that answered, by host name.
pub fn find(ms: u64) -> Result<Vec<Found>, String> {
    let mdns = mdns_sd::ServiceDaemon::new().map_err(|e| format!("Couldn't look on the network: {e}"))?;
    let rx: Vec<_> = TYPES.iter().filter_map(|t| mdns.browse(t).ok().map(|r| (*t, r))).collect();
    let end = Instant::now() + Duration::from_millis(ms.clamp(200, 10_000));
    let mut found: BTreeMap<String, Found> = BTreeMap::new();
    while Instant::now() < end {
        for (ty, r) in &rx {
            while let Ok(ev) = r.try_recv() {
                if let mdns_sd::ServiceEvent::ServiceResolved(s) = ev {
                    if !is_panel(ty, s.get_fullname()) {
                        continue;
                    }
                    let mut ips: Vec<IpAddr> = s.get_addresses().iter().map(|a| a.to_ip_addr()).collect();
                    ips.sort_by_key(|ip| (ip.is_ipv6(), *ip));
                    let host = s.get_hostname().trim_end_matches('.').to_string();
                    let name = mdns_sd::instance_name_unescaped(s.get_fullname())
                        .trim_end_matches('.')
                        .trim_end_matches(ty.trim_end_matches('.'))
                        .trim_end_matches('.')
                        .to_string();
                    // the web page's record has no TXT: the defaults
                    let t = txt(|k| s.get_property_val_str(k).map(str::to_string));
                    let f = Found {
                        label: label(&name, &t),
                        name,
                        host: host.clone(),
                        addrs: ips.iter().map(|ip| ip.to_string()).collect(),
                        port: s.get_port(),
                        path: t.path,
                        radio: t.radio,
                        code: t.code,
                    };
                    // the dedicated type wins over the web page's entry for the same panel
                    if ty.starts_with("_rm08head") || !found.contains_key(&host) {
                        found.insert(host, f);
                    }
                }
            }
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = mdns.shutdown();
    Ok(found.into_values().collect())
}

/// `ws://HOST[:PORT]/...`: the host and port to dial (an IPv6 literal in brackets).
pub fn host_port(url: &str) -> Result<(String, u16), String> {
    let rest = url.strip_prefix("ws://").ok_or("Ferrite Touch's address must start with ws://.")?;
    let auth = rest.split(['/', '?', '#']).next().unwrap_or("");
    let (host, port) = if let Some(v6) = auth.strip_prefix('[') {
        let (h, after) = v6.split_once(']').ok_or("A bracketed address needs its closing ].")?;
        (h.to_string(), after.strip_prefix(':').map(str::to_string))
    } else {
        match auth.rsplit_once(':') {
            Some((h, p)) => (h.to_string(), Some(p.to_string())),
            None => (auth.to_string(), None),
        }
    };
    if host.is_empty() {
        return Err("No panel address.".into());
    }
    let port = match port {
        Some(p) => p.parse::<u16>().map_err(|_| format!("Not a port: {p}"))?,
        None => 80,
    };
    Ok((host, port))
}

/// The URL as it may be logged: without the query (the access code).
pub fn shown(url: &str) -> &str {
    url.split(['?', '#']).next().unwrap_or(url)
}

/// The panel's addresses: the system's resolver first, then mDNS for a `.local` name it doesn't know.
fn resolve(host: &str, port: u16) -> Result<Vec<SocketAddr>, String> {
    if let Ok(a) = (host, port).to_socket_addrs() {
        let a: Vec<_> = a.collect();
        if !a.is_empty() {
            return Ok(a);
        }
    }
    let name = host.trim_end_matches('.');
    if !name.to_ascii_lowercase().ends_with(".local") {
        return Err(format!("unreachable: couldn't find {host} on the network"));
    }
    let mdns = mdns_sd::ServiceDaemon::new().map_err(|e| format!("unreachable: {e}"))?;
    let rx = mdns.resolve_hostname(&format!("{name}."), Some(3000)).map_err(|e| format!("unreachable: {e}"))?;
    let end = Instant::now() + Duration::from_secs(3);
    let mut out = Vec::new();
    while let Some(left) = end.checked_duration_since(Instant::now()) {
        match rx.recv_timeout(left) {
            Ok(mdns_sd::HostnameResolutionEvent::AddressesFound(_, ips)) => {
                out.extend(ips.iter().map(|ip| SocketAddr::new(ip.to_ip_addr(), port)));
                break;
            }
            Ok(mdns_sd::HostnameResolutionEvent::SearchTimeout(_)) | Err(_) => break,
            Ok(_) => {}
        }
    }
    let _ = mdns.shutdown();
    out.sort_by_key(|a| a.is_ipv6());
    if out.is_empty() {
        Err(format!("unreachable: no answer from {host} on the network"))
    } else {
        Ok(out)
    }
}

/// How long one read waits: a write waits at most this long for the I/O thread.
const READ_MS: u64 = 10;

enum Cmd {
    Write(Vec<u8>, mpsc::Sender<Result<(), String>>),
}

/// The panel's relay, open.
pub struct TouchLink {
    cmds: mpsc::Sender<Cmd>,
    stop: Arc<AtomicBool>,
    io: Option<JoinHandle<()>>,
    /// The hello's name: "rm08head " and the radio's USB product ("Ferrite", "Custm HID", "KD32 Custm HID").
    pub label: String,
}

/// What the panel said first: its hello, or why it refused.
#[derive(Debug, PartialEq, Eq)]
pub enum First {
    Hello(String),
    Refused(String),
    Other(String),
}

/// The panel's first text frame: `{"bridge":1,"target":"hid","name":...}` or `{"error":...}`.
pub fn first(text: &str) -> First {
    let v: serde_json::Value = match serde_json::from_str(text) {
        Ok(v) => v,
        Err(_) => return First::Other(text.to_string()),
    };
    if let Some(e) = v.get("error").and_then(|e| e.as_str()) {
        return First::Refused(e.to_string());
    }
    if v.get("bridge").is_some() {
        if v.get("target").and_then(|t| t.as_str()) != Some("hid") {
            return First::Other(format!("not an RM-08's relay ({text})"));
        }
        return First::Hello(v.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string());
    }
    First::Other(text.to_string())
}

impl TouchLink {
    /// Dials the panel, upgrades to its relay and waits for the hello. Errors start "refused: " (the panel's own
    /// words follow, for the webview to put plainly), "unreachable: " or "closed: ".
    pub fn open(url: &str, sink: impl Fn(Event) + Send + 'static) -> Result<Self, String> {
        let (host, port) = host_port(url)?;
        let addrs = resolve(&host, port)?;
        let mut last = String::new();
        let mut stream = None;
        for a in &addrs {
            match TcpStream::connect_timeout(a, Duration::from_secs(4)) {
                Ok(s) => {
                    stream = Some(s);
                    break;
                }
                Err(e) => last = e.to_string(),
            }
        }
        let stream = stream.ok_or_else(|| format!("unreachable: {host} didn't answer ({last})"))?;
        let _ = stream.set_nodelay(true);
        stream.set_read_timeout(Some(Duration::from_secs(4))).map_err(|e| e.to_string())?;
        let (mut ws, _) = tungstenite::client(url, stream).map_err(|e| match e {
            tungstenite::HandshakeError::Failure(tungstenite::Error::Http(r)) => {
                format!("unreachable: {host} answered HTTP {} (not a Ferrite Touch panel, or an old one)", r.status())
            }
            e => format!("unreachable: {host}: {e}"),
        })?;
        let label = loop {
            match ws.read() {
                Ok(Message::Text(t)) => match first(t.as_str()) {
                    First::Hello(name) => break name,
                    First::Refused(why) => {
                        let _ = ws.close(None);
                        return Err(format!("refused: {why}"));
                    }
                    First::Other(what) => return Err(format!("unreachable: {host}: {what}")),
                },
                Ok(Message::Close(_)) => return Err("closed: the panel closed the connection".into()),
                Ok(_) => {}
                Err(e) => return Err(format!("unreachable: {host} didn't answer ({e})")),
            }
        };
        ws.get_ref().set_read_timeout(Some(Duration::from_millis(READ_MS))).map_err(|e| e.to_string())?;
        Self::start(ws, label, sink)
    }

    fn start(
        mut ws: WebSocket<TcpStream>,
        label: String,
        sink: impl Fn(Event) + Send + 'static,
    ) -> Result<Self, String> {
        let (cmds, todo) = mpsc::channel::<Cmd>();
        let stop = Arc::new(AtomicBool::new(false));
        let quit = stop.clone();
        let io = std::thread::Builder::new()
            .name("touch-io".into())
            .spawn(move || {
                let gone = |why: String| {
                    if !quit.load(Ordering::Relaxed) {
                        sink(Event::Closed(why));
                    }
                };
                while !quit.load(Ordering::Relaxed) {
                    while let Ok(Cmd::Write(r, done)) = todo.try_recv() {
                        let _ = done.send(
                            ws.send(Message::Binary(r.into())).map_err(|e| format!("The panel's connection: {e}")),
                        );
                    }
                    match ws.read() {
                        Ok(Message::Binary(b)) => sink(Event::Data(b.to_vec())),
                        Ok(Message::Text(t)) => {
                            // {"closed":...}: the radio dropped (Console's 'U', unplugged); the panel closes next
                            let v: serde_json::Value = serde_json::from_str(t.as_str()).unwrap_or_default();
                            if let Some(c) = v.get("closed").and_then(|c| c.as_str()) {
                                gone(format!("closed: {c}"));
                                let _ = ws.close(None);
                                return;
                            }
                        }
                        Ok(Message::Close(_)) => {
                            gone("closed: the panel closed the connection".into());
                            return;
                        }
                        Ok(_) => {}
                        Err(tungstenite::Error::Io(e))
                            if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
                        Err(e) => {
                            gone(format!("closed: the panel's connection dropped ({e})"));
                            return;
                        }
                    }
                }
                let _ = ws.close(None);
                let _ = ws.flush();
            })
            .map_err(|e| e.to_string())?;
        Ok(Self { cmds, stop, io: Some(io), label })
    }

    /// One whole report (64 bytes, ID 0xF0 first), as the webview built it.
    pub fn write(&self, report: &[u8]) -> Result<(), String> {
        if report.len() != REPORT_LEN || report[0] != REPORT_ID {
            return Err(format!("Not a 64-byte 0xF0 report ({} bytes).", report.len()));
        }
        let (done, result) = mpsc::channel();
        self.cmds.send(Cmd::Write(report.to_vec(), done)).map_err(|_| "The panel's connection stopped.".to_string())?;
        result.recv().map_err(|_| "The panel's connection stopped.".to_string())?
    }

    pub fn close(mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(t) = self.io.take() {
            let _ = t.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_panels_instance_on_http_and_any_on_its_own_type() {
        assert!(is_panel("_http._tcp.local.", "RM-08 remote head._http._tcp.local."));
        assert!(is_panel("_http._tcp.local.", "RM-08 remote head (2)._http._tcp.local."));
        assert!(is_panel("_http._tcp.local.", "RM-08 remote head-2._http._tcp.local."));
        assert!(is_panel("_rm08head._tcp.local.", "Shack panel._rm08head._tcp.local."));
        assert!(!is_panel("_http._tcp.local.", "Printer._http._tcp.local."));
        assert!(!is_panel("_http._tcp.local.", "RM-08 remote headless._http._tcp.local."));
        assert!(!is_panel("_http._tcp.local.", "RM-08 remote head._ipp._tcp.local."));
        assert!(!is_panel("_rm08head._tcp.local.", "._rm08head._tcp.local."));
    }

    fn txt_of(pairs: &[(&str, &str)]) -> Txt {
        txt(|k| pairs.iter().find(|(key, _)| *key == k).map(|(_, v)| v.to_string()))
    }

    #[test]
    fn the_panels_txt_records() {
        let t = txt_of(&[("v", "1"), ("bridge", "/bridge"), ("token", "1"), ("radio", "Ferrite")]);
        assert_eq!(t, Txt { path: "/bridge".into(), radio: Some("Ferrite".into()), code: Some(true) });
        let t = txt_of(&[("bridge", "/relay/v2"), ("token", "0"), ("radio", "KD32 Custm HID")]);
        assert_eq!(t, Txt { path: "/relay/v2".into(), radio: Some("KD32 Custm HID".into()), code: Some(false) });
        // the web page's record (no TXT), or values Console can't use: the defaults, nothing said
        assert_eq!(txt_of(&[]), Txt { path: BRIDGE_PATH.into(), radio: None, code: None });
        for bad in ["bridge", "", "/a?token=1", "/a b", "http://x/bridge"] {
            assert_eq!(txt_of(&[("bridge", bad)]).path, BRIDGE_PATH, "{bad:?}");
        }
        assert_eq!(txt_of(&[("token", "yes"), ("radio", "  ")]), Txt { path: BRIDGE_PATH.into(), radio: None, code: None });
    }

    #[test]
    fn the_found_lists_line() {
        let l = |pairs: &[(&str, &str)]| label(INSTANCE, &txt_of(pairs));
        assert_eq!(l(&[("radio", "Ferrite"), ("token", "1")]), "RM-08 remote head · Ferrite · code needed");
        assert_eq!(l(&[("radio", "Custm HID"), ("token", "0")]), "RM-08 remote head · stock firmware");
        assert_eq!(l(&[("radio", "KD32 Custm HID"), ("token", "1")]), "RM-08 remote head · in its bootloader · code needed");
        assert_eq!(l(&[("radio", "none"), ("token", "0")]), "RM-08 remote head · no radio");
        assert_eq!(l(&[("radio", "Other HID")]), "RM-08 remote head · Other HID");
        assert_eq!(l(&[]), "RM-08 remote head");
    }

    #[test]
    fn host_and_port_from_the_url() {
        assert_eq!(host_port("ws://rm08head.local/bridge?token=AB").unwrap(), ("rm08head.local".into(), 80));
        assert_eq!(host_port("ws://192.168.1.9:8080/bridge").unwrap(), ("192.168.1.9".into(), 8080));
        assert_eq!(host_port("ws://[fe80::1]:81/bridge").unwrap(), ("fe80::1".into(), 81));
        assert_eq!(host_port("ws://[fe80::1]/bridge").unwrap(), ("fe80::1".into(), 80));
        assert!(host_port("wss://rm08head.local/bridge").is_err());
        assert!(host_port("ws:///bridge").is_err());
    }

    #[test]
    fn the_logged_url_has_no_access_code() {
        assert_eq!(shown("ws://rm08head.local/bridge?token=K7MQ-29XD"), "ws://rm08head.local/bridge");
    }

    #[test]
    fn the_first_frame() {
        assert_eq!(
            first(r#"{"bridge":1,"target":"hid","name":"rm08head Ferrite","baud":0}"#),
            First::Hello("rm08head Ferrite".into())
        );
        assert_eq!(
            first(r#"{"error":"another Console (192.168.1.20) has the radio"}"#),
            First::Refused("another Console (192.168.1.20) has the radio".into())
        );
        assert!(matches!(first(r#"{"bridge":1,"target":"serial","name":"x","baud":115200}"#), First::Other(_)));
        assert!(matches!(first("hello"), First::Other(_)));
    }

    /// Against a relay (`tools/bridge.py --fake-rm08 HOST:PORT --touch CODE`, or a panel):
    /// `FERRITE_TOUCH_URL=ws://127.0.0.1:PORT/bridge?token=CODE cargo test -p ferrite-console-app -- --ignored touch`.
    /// Opens, sends Ferrite's USB handshake, and wants a report back; then a wrong code is refused in the panel's words.
    #[test]
    #[ignore = "needs a relay: FERRITE_TOUCH_URL"]
    fn a_relay_end_to_end() {
        let url = std::env::var("FERRITE_TOUCH_URL").expect("FERRITE_TOUCH_URL");
        let (tx, rx) = mpsc::channel();
        let link = TouchLink::open(&url, move |e| {
            let _ = tx.send(e);
        })
        .expect("open");
        assert!(link.label.starts_with("rm08head "), "{}", link.label);
        let hello = ferrite_console_core::usbhid::Pipe::new().hello();
        link.write(&hello).expect("write");
        match rx.recv_timeout(Duration::from_secs(3)) {
            Ok(Event::Data(r)) => assert_eq!(r.len(), REPORT_LEN),
            other => panic!("no report back: {other:?}"),
        }
        link.close();
        let bad = format!("{}?token=AAAA-BBBB", shown(&url));
        let e = TouchLink::open(&bad, |_| {}).err().expect("refused");
        assert!(e.starts_with("refused: the panel's access code"), "{e}");
    }

    #[test]
    fn only_whole_f0_reports_go_to_the_panel() {
        // no panel needed: the check comes before the I/O thread
        let (cmds, _todo) = mpsc::channel();
        let link = TouchLink { cmds, stop: Arc::new(AtomicBool::new(false)), io: None, label: String::new() };
        assert!(link.write(&[0xF0; 63]).is_err());
        assert!(link.write(&[0x00; 64]).is_err());
    }
}
