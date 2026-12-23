// Ferrite Touch, the RM-08's remote head: an ESP32-P4 touchscreen that is the radio's USB host and relays its HID
// reports over a WebSocket, `ws://HOST/bridge?token=CODE`, in tools/bridge.py's "hid" protocol (one whole 64-byte
// report per binary frame, ID 0xF0 first). Console reaches the RM-08 through it as through its own USB: the same
// handshake, console pipe and stock-side jobs (hidpipe.ts, rm08usb.ts). RM-08 tester build only (rm08build.ts).
//
// What the panel does (rm08remote main/web.c `h_bridge`, main/access.c, main/main.c):
// - its address: rm08head.local (mDNS), or its IP (Settings > Connect on the panel shows both, and its access code);
// - the access code: 8 letters and digits (no 0/O or 1/I) shown as XXXX-XXXX; either case, the dash and spaces
//   optional; when it is turned off on the panel, any code or none passes;
// - first text frame: the hello `{"bridge":1,"target":"hid","name":"rm08head <USB product>","baud":0}`, or
//   `{"error":...}` and the close (the reasons below); `{"closed":...}` when the radio drops mid-session;
// - Origin: none (the desktop app's shell, a script), localhost, 127.0.0.1, [::1], tauri.localhost, tauri://, or the
//   panel's own page. Any other web page is refused, and an https page can't open ws:// at all (mixed content).
//
// This file: the pure parts (the address, the code, the URL, the panel's words put plainly); the state, the saved
// address and the connect are rm08touch.svelte.ts's.

export const TOUCH_NAME = "Ferrite Touch";
/** The panel's mDNS name (CONFIG_RM08HEAD_HOSTNAME). */
export const TOUCH_DEFAULT = "rm08head.local";

/** An address as typed or pasted: `rm08head.local`, `192.168.1.40`, `host:8080`, `[fe80::1]`, or the panel's own
 *  link (`http://192.168.1.40/#t=K7MQ-29XD`, its QR code's), whose access code comes along. */
export type TouchAddress = { host: string; port: number | null; code: string };

export function parseAddress(input: string): TouchAddress | { error: string } {
  let s = input.trim();
  if (!s) return { error: "Type the panel's address: rm08head.local, or its IP address." };
  let code = "";
  const hash = s.indexOf("#");
  if (hash >= 0) {
    const t = /(?:^|[#&])t=([^&]*)/.exec(s.slice(hash));
    if (t) code = decodeURIComponent(t[1]);
    s = s.slice(0, hash);
  }
  s = s.replace(/^(?:https?|wss?):\/\//i, "");
  s = s.split(/[/?]/)[0];
  let host = s;
  let port: string | null = null;
  if (s.startsWith("[")) {
    const end = s.indexOf("]");
    if (end < 0) return { error: "That address is missing its closing ]." };
    host = s.slice(1, end);
    const rest = s.slice(end + 1);
    if (rest.startsWith(":")) port = rest.slice(1);
    else if (rest) return { error: `Not an address: ${input.trim()}` };
  } else if ((s.match(/:/g) ?? []).length > 1) {
    host = s; // a bare IPv6 address
  } else if (s.includes(":")) {
    [host, port] = s.split(":");
  }
  host = host.toLowerCase();
  if (!host || !/^[a-z0-9.\-:%]+$/.test(host)) return { error: `Not an address: ${input.trim()}` };
  let p: number | null = null;
  if (port !== null && port !== "") {
    p = Number(port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) return { error: `Not a port: ${port}` };
    if (p === 80) p = null;
  }
  return { host, port: p, code: code ? normaliseCode(code) : "" };
}

/** The address as Console shows it (and logs it): host and port, never the code. */
export function shownAddress(a: TouchAddress): string {
  const h = a.host.includes(":") ? `[${a.host}]` : a.host;
  return a.port ? `${h}:${a.port}` : h;
}

/** The access code as the panel shows it: upper case, the dash after four; what isn't 8 characters stays as typed
 *  (upper case, no spaces or dashes), for the panel to judge. */
export function normaliseCode(input: string): string {
  const c = input.replace(/[\s-]/g, "").toUpperCase();
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}

/** Why a typed code can't be the panel's, or "" (empty is fine: a panel with its code turned off). */
export function codeProblem(input: string): string {
  const c = input.replace(/[\s-]/g, "");
  if (!c) return "";
  if (!/^[A-Za-z0-9]{8}$/.test(c)) return "The access code is 8 letters and digits, like K7MQ-29XD (on the panel: Settings, Connect).";
  return "";
}

/** The relay's path when the panel doesn't say (its `_rm08head._tcp` record's `bridge=`, touch.rs). */
export const TOUCH_PATH = "/bridge";

/** A relay path as the panel announced it, or TOUCH_PATH for anything that isn't one ("/...", no query). */
export function touchPath(p: string | null | undefined): string {
  const v = (p ?? "").trim();
  return /^\/[\x21-\x7e]{0,63}$/.test(v) && !/[?#]/.test(v) ? v : TOUCH_PATH;
}

/** The relay's URL: `ws://HOST[:PORT]/bridge` (or the path the panel announced), `?token=` the code when there is
 *  one. Carries the code: never shown or logged (shownAddress is). */
export function touchUrl(a: TouchAddress, code: string, path: string = TOUCH_PATH): string {
  const c = normaliseCode(code);
  return `ws://${shownAddress(a)}${touchPath(path)}${c ? `?token=${encodeURIComponent(c)}` : ""}`;
}

/** Why this page can't reach a panel, or "": the desktop app always can; a browser page only from this computer
 *  (http on localhost: the panel's Origin rule), never from https (no ws:// from a secure page) or a file. */
export function touchBlocked(loc: { protocol: string; hostname: string }, tauri: boolean): string {
  if (tauri) return "";
  const local = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(loc.hostname);
  if (loc.protocol === "http:" && local) return "";
  return "Ferrite Touch needs the desktop app, or Console run on this computer (localhost): a web page can't open the panel's connection.";
}

/** The panel's refusal (its `{"error":...}`) in Console's words. `codeGiven`: the owner typed an access code. */
export function touchRefusal(reason: string, codeGiven: boolean): string {
  const r = reason.trim();
  const other = /another Console \(([^)]*)\) has the radio/i.exec(r);
  if (other) return `Another Console (${other[1] || "on the network"}) has the radio. Disconnect it there first.`;
  if (/access code/i.test(r))
    return codeGiven
      ? "The panel didn't take that access code. Check it on the panel: Settings, Connect."
      : "The panel asks for its access code: it's on the panel under Settings, Connect.";
  if (/no radio on the head's USB/i.test(r)) return "No radio on the panel's USB. Check the cable from the panel to the RM-08's USB-C DATA port, and that the radio is on.";
  if (/isn't free|not free/i.test(r)) return "The panel couldn't hand the radio over just now (it may be updating it). Try again in a moment.";
  if (/only pages from localhost/i.test(r)) return "The panel only lets Console in from the desktop app or from Console run on this computer.";
  return `The panel said no: ${r}`;
}

/** The panel's `{"closed":...}` (the radio dropped mid-session), or "" when the connection just closed. */
export function touchClosed(why: string): string {
  const w = why.replace(/^closed:\s*/, "").trim();
  if (/left USB/i.test(w)) return "The radio left the panel's USB (it restarted, or its cable came out).";
  if (/didn't reach the radio/i.test(w)) return "The panel couldn't pass Console's data to the radio.";
  if (!w || /closed the connection/i.test(w)) return "The panel closed the connection.";
  return `The panel's connection ended: ${w}.`;
}

/** The desktop shell's open error (src-tauri/src/touch.rs: "refused: ", "unreachable: ", "closed: " first) in
 *  Console's words. */
export function nativeTouchError(msg: string, shown: string, codeGiven: boolean): string {
  if (msg.startsWith("refused: ")) return touchRefusal(msg.slice(9), codeGiven);
  if (msg.startsWith("closed: ")) return touchClosed(msg);
  if (msg.startsWith("unreachable: ")) return unreachable(shown, msg.slice(13));
  return msg;
}

/** No panel answered at the address. */
export function unreachable(shown: string, detail = ""): string {
  return `No answer from a Ferrite Touch panel at ${shown}. Check the address (on the panel: Settings, Connect) and that this computer is on the same network.${detail ? ` (${detail})` : ""}`;
}
