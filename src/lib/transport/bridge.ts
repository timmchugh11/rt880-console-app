/// <reference types="vite/client" />
import { DEV_TOOLS } from "../devtools";
// The development bridge (tools/bridge.py): the link's bytes over a local WebSocket to a serial port or the
// simulator's TCP cable, so scripts can drive Console without the browser's port chooser. Developer builds only
// (devtools.ts: `npm run dev`, `npm run build:dev`, the e2e build); `?bridge=ws://127.0.0.1:PORT` picks another port.
//
// Binary frames are the bytes; text frames are JSON. The bridge says {"bridge":1,"target":"serial"|"tcp","name",
// "baud"} first; {"baud":N} asks it to set the serial port's rate (LINK-11) and it answers {"baud":N,"ok":...}.
//
// The RM-08's USB (`--hid`, a real radio through hidapi; `--fake-rm08`, a simulated one over the simulator): the
// target is "hid" and each binary frame is one whole 64-byte HID report (ID 0xF0 first), both ways, so Console's
// own framing (hidpipe.ts, the core's usbhid.rs) runs exactly as over WebHID, and the stock-side jobs (rm08usb.ts)
// can talk to the fake bootloader and stock app.
import { HidLink, UsbOpenError, type ReportPort } from "./hidpipe.ts";
import type { Transport } from "./types";

export const BRIDGE_URL = DEV_TOOLS ? "ws://127.0.0.1:8765" : "";

/** Whether this page offers the bridge: the dev server, or `?bridge` in the URL. */
export function bridgeEnabled(): boolean {
  return DEV_TOOLS;
}

/** The bridge's address: `?bridge=ws://...` or the default. */
export function bridgeUrl(): string {
  const v = new URLSearchParams(location.search).get("bridge");
  return v && /^wss?:\/\//.test(v) ? v : BRIDGE_URL;
}

type Hello = { bridge: number; target: "serial" | "tcp" | "bt" | "hid"; name: string; baud: number };
type Control = { baud?: number; ok?: boolean; error?: string; closed?: string } & Partial<Hello>;

export class BridgeTransport implements Transport {
  // Timing as on the cable (time-outs 2 s, polling with a gap): it is the cable, or the simulator's. A bridge to the
  // simulator's Bluetooth side (`--tcp-bt`, paced as the BT513 is) is Bluetooth: slow, Live View by events.
  kind: "cable" | "bluetooth" | "usb" = "cable";
  slow = false;
  label = "Bridge";
  baud = 115200;
  target: "serial" | "tcp" | "bt" | "hid" = "tcp";
  /** The RM-08's USB (target "hid"): the console pipe over the reports. */
  private hid: HidLink | null = null;
  onData: (b: Uint8Array) => void = () => {};
  onClose: (why: string) => void = () => {};
  private closing = false;
  private waitBaud: ((m: Control) => void) | null = null;

  private constructor(
    private ws: WebSocket,
    private url: string,
  ) {}

  /** The same bridge again (reconnecting). */
  reopen(): Promise<BridgeTransport> {
    return BridgeTransport.open(this.url);
  }

  /** Test hook (e2e): the WebSocket closes as if the cable were pulled. */
  dropForTest() {
    this.ws.close();
  }

  static async open(url = bridgeUrl()): Promise<BridgeTransport> {
    const { ws, hello } = await connect(url);
    const t = new BridgeTransport(ws, url);
    t.target = hello.target;
    t.baud = hello.baud;
    t.label =
      hello.target === "bt"
        ? `Bridge (simulator Bluetooth ${hello.name})`
        : hello.target === "tcp"
          ? `Bridge (simulator ${hello.name})`
          : hello.target === "hid"
            ? `Bridge (RM-08 USB ${hello.name})`
            : `Bridge (cable ${hello.name})`;
    if (hello.target === "bt") {
      t.kind = "bluetooth";
      t.slow = true;
    } else if (hello.target === "hid") {
      t.kind = "usb";
      t.hid = new HidLink(async (r) => {
        if (ws.readyState !== WebSocket.OPEN) throw new Error("The bridge is closed.");
        ws.send(r);
      });
      t.hid.onData = (b) => t.onData(b);
    } else {
      t.setBaud = (rate) => t.applyBaud(rate);
    }
    ws.onerror = null;
    ws.onmessage = (m) => {
      if (typeof m.data === "string") t.control(JSON.parse(m.data) as Control);
      else if (t.hid) t.hid.report(new Uint8Array(m.data as ArrayBuffer));
      else t.onData(new Uint8Array(m.data as ArrayBuffer));
    };
    ws.onclose = (e) => {
      if (!t.closing) t.onClose(`The bridge closed${e.reason ? `: ${e.reason}` : ""}.`);
    };
    if (t.hid) {
      try {
        await t.hid.open();
      } catch (e) {
        t.closing = true;
        ws.close();
        if (e instanceof UsbOpenError) {
          e.reopen = () => BridgeHidPort.open(url);
          e.label = t.label;
        }
        throw e;
      }
    }
    return t;
  }

  /** The RM-08's USB (target "hid"): the bridge's reports handed over to a stock-side job (the update, rm08usb.ts);
   *  the link reads nothing more. */
  reports(): ReportPort {
    if (!this.hid) throw new Error("Not an RM-08's USB.");
    const ws = this.ws;
    const url = this.url;
    this.closing = true;
    this.hid.free();
    this.hid = null;
    let closed = false;
    const port: ReportPort = {
      label: this.label,
      onReport: () => {},
      onClose: () => {},
      send: async (r) => {
        if (ws.readyState !== WebSocket.OPEN) throw new Error("The bridge is closed.");
        ws.send(r);
      },
      close: async () => {
        closed = true;
        ws.close();
      },
      reopen: () => BridgeHidPort.open(url),
    };
    ws.onmessage = (m) => {
      if (typeof m.data !== "string") return port.onReport(new Uint8Array(m.data as ArrayBuffer));
      const c = JSON.parse(m.data) as Control;
      if (c.closed && !closed) port.onClose(`Bridge: ${c.closed}`);
    };
    ws.onclose = (e) => {
      if (!closed) port.onClose(`The bridge closed${e.reason ? `: ${e.reason}` : ""}.`);
    };
    return port;
  }

  private control(m: Control) {
    if (m.closed) {
      this.closing = true;
      this.onClose(`Bridge: ${m.closed}`);
    } else if (m.baud !== undefined && this.waitBaud) {
      this.waitBaud(m);
    }
  }

  async write(bytes: Uint8Array) {
    if (this.ws.readyState !== WebSocket.OPEN) throw new Error("The bridge is closed.");
    if (this.hid) return this.hid.write(bytes);
    this.ws.send(bytes);
  }

  /** The cable's rate (Bluetooth has none: no `setBaud`, so no BAUD is asked). */
  setBaud?: (rate: number) => Promise<void>;

  /** The serial port at `rate` (the bridge applies it after the bytes before; the simulator's TCP ignores it). */
  private async applyBaud(rate: number) {
    if (rate === this.baud) return;
    const ans = await new Promise<Control>((ok, fail) => {
      const timer = setTimeout(() => {
        this.waitBaud = null;
        fail(new Error("the bridge didn't set the rate"));
      }, 2000);
      this.waitBaud = (m) => {
        clearTimeout(timer);
        this.waitBaud = null;
        ok(m);
      };
      this.ws.send(JSON.stringify({ baud: rate }));
    });
    if (!ans.ok) throw new Error(`the bridge couldn't set ${rate}: ${ans.error ?? "refused"}`);
    this.baud = rate;
  }

  /** A control message to the bridge (its simulator test hooks: tools/bridge.py). */
  sendControl(msg: object) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  async close() {
    this.closing = true;
    this.ws.close();
  }
}

/** The bridge refused this client: its `{"error": ...}` in its own words (the Ferrite Touch panel's reasons). */
export class BridgeRefused extends Error {
  constructor(readonly reason: string) {
    super(`Bridge: ${reason}`);
    this.name = "BridgeRefused";
  }
}

/** Another bridge than tools/bridge.py speaking its protocol (the Ferrite Touch panel's relay): its name in the
 *  messages, the address shown (never the URL, which may carry an access code), and its close reasons in words. */
export type BridgeOpts = { name: string; shown: string; label: string; closed: (why: string) => string };

/** Opens the bridge's WebSocket and waits for its hello. */
async function connect(url: string, o?: BridgeOpts): Promise<{ ws: WebSocket; hello: Hello }> {
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  const where = o ? o.shown : url;
  const hello = await new Promise<Hello>((ok, fail) => {
    const timer = setTimeout(() => {
      ws.close();
      fail(new Error(o ? `${o.name} at ${where} didn't answer.` : `The bridge at ${url} didn't answer.`));
    }, 4000);
    // the first answer wins: a refusal's close (and the error a browser reports with it) come after it
    ws.onerror = () => {
      clearTimeout(timer);
      fail(new Error(o ? `No answer from ${o.name} at ${where}.` : `No bridge at ${url}: start tools/bridge.py (--tcp for the simulator, --serial for the radio).`));
    };
    ws.onclose = (e) => {
      clearTimeout(timer);
      fail(new Error(`${o ? o.name : "The bridge"} closed (${e.code}${e.reason ? `: ${e.reason}` : ""}).`));
    };
    ws.onmessage = (m) => {
      if (typeof m.data !== "string") return;
      const msg = JSON.parse(m.data) as Control;
      clearTimeout(timer);
      if (msg.bridge) ok(msg as Hello);
      else if (msg.error) fail(new BridgeRefused(msg.error));
      else fail(new Error(`Bridge: ${m.data}`));
    };
  });
  return { ws, hello };
}

/** The bridge's raw HID reports (target "hid" only): for the RM-08's stock-side jobs (rm08usb.ts). */
export class BridgeHidPort implements ReportPort {
  onReport: (r: Uint8Array) => void = () => {};
  onClose: (why: string) => void = () => {};
  private closing = false;

  private constructor(
    private ws: WebSocket,
    private url: string,
    readonly label: string,
    private o?: BridgeOpts,
  ) {}

  /** `o`: another bridge speaking this protocol (the Ferrite Touch panel's relay, rm08touch.svelte.ts). */
  static async open(url = bridgeUrl(), o?: BridgeOpts): Promise<BridgeHidPort> {
    const { ws, hello } = await connect(url, o);
    if (hello.target !== "hid") {
      ws.close();
      throw new Error(`The bridge is to ${hello.target} ${hello.name}, not an RM-08's USB (tools/bridge.py --hid or --fake-rm08).`);
    }
    const p = new BridgeHidPort(ws, url, o ? o.label : `Bridge (RM-08 USB ${hello.name})`, o);
    const closed = (why: string) => (o ? o.closed(why) : `Bridge: ${why}`);
    ws.onerror = null;
    ws.onmessage = (m) => {
      if (typeof m.data === "string") {
        const c = JSON.parse(m.data) as Control;
        if (c.closed && !p.closing) {
          p.closing = true; // the close that follows is the same news
          p.onClose(closed(c.closed));
        }
      } else p.onReport(new Uint8Array(m.data as ArrayBuffer));
    };
    ws.onclose = (e) => {
      if (!p.closing) p.onClose(o ? o.closed("") : `The bridge closed${e.reason ? `: ${e.reason}` : ""}.`);
    };
    return p;
  }

  reopen(): Promise<BridgeHidPort> {
    return BridgeHidPort.open(this.url, this.o);
  }

  async send(report: Uint8Array) {
    if (this.ws.readyState !== WebSocket.OPEN) throw new Error(`${this.o ? this.o.name : "The bridge"} is closed.`);
    this.ws.send(report);
  }

  /** A control message to the bridge (its fake radio's test hooks: tools/bridge.py). */
  sendControl(msg: object) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  async close() {
    this.closing = true;
    this.ws.close();
  }
}
