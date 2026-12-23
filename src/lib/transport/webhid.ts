// The RM-08 over USB through the browser's WebHID (Chrome and Edge on a desktop, from https or localhost). The
// radio keeps stock's identity, 2E3C:5745 (CONSOLE-RM08.md 1): the chooser shows only those. Reports are sent with
// sendReport(0xF0, the other 63 bytes) and arrive as `inputreport` events (ID apart, 63 bytes); the port puts the
// ID back so the core sees whole 64-byte reports.
import { HidTransport, PID, REPORT_ID, REPORT_LEN, VID, type ReportPort } from "./hidpipe.ts";

// Minimal WebHID types (not in TypeScript's DOM library).
type HIDInputReportEventLike = { device: HIDDeviceLike; reportId: number; data: DataView };
export type HIDDeviceLike = {
  opened: boolean;
  vendorId: number;
  productId: number;
  productName: string;
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(reportId: number, data: BufferSource): Promise<void>;
  addEventListener(t: "inputreport", f: (e: HIDInputReportEventLike) => void): void;
  removeEventListener(t: "inputreport", f: (e: HIDInputReportEventLike) => void): void;
};
export type HIDLike = {
  requestDevice(o: { filters: { vendorId: number; productId: number }[] }): Promise<HIDDeviceLike[]>;
  getDevices(): Promise<HIDDeviceLike[]>;
  addEventListener(t: "disconnect", f: (e: { device: HIDDeviceLike }) => void): void;
  removeEventListener(t: "disconnect", f: (e: { device: HIDDeviceLike }) => void): void;
};

export const FILTERS = [{ vendorId: VID, productId: PID }];

export const webHid = (): HIDLike | undefined =>
  typeof navigator !== "undefined" ? (navigator as unknown as { hid?: HIDLike }).hid : undefined;

/** One opened HID device carrying 0xF0 reports. */
export class WebHidPort implements ReportPort {
  readonly label: string;
  onReport: (r: Uint8Array) => void = () => {};
  onClose: (why: string) => void = () => {};
  private closing = false;
  private onInput = (e: HIDInputReportEventLike) => {
    if (e.reportId !== REPORT_ID) return;
    const body = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    const r = new Uint8Array(REPORT_LEN);
    r[0] = REPORT_ID;
    r.set(body.subarray(0, REPORT_LEN - 1), 1);
    this.onReport(r);
  };
  private onGone = (e: { device: HIDDeviceLike }) => {
    if (e.device !== this.device) return;
    this.detach();
    if (!this.closing) this.onClose("The RM-08's USB cable was unplugged, or the radio restarted.");
  };

  private hid: HIDLike;
  readonly device: HIDDeviceLike;

  private constructor(hid: HIDLike, device: HIDDeviceLike) {
    this.hid = hid;
    this.device = device;
    this.label = "USB (RM-08)";
  }

  /** The browser's chooser (2E3C:5745 only), then the device opened. Must run from a click. */
  static async request(hid = webHid()): Promise<WebHidPort> {
    if (!hid) throw new Error("This browser has no WebHID: use Chrome or Edge on a desktop, from https or localhost.");
    const picked = await hid.requestDevice({ filters: FILTERS });
    if (!picked.length) throw new Error("No device selected.");
    return WebHidPort.from(hid, picked[0]);
  }

  static async from(hid: HIDLike, device: HIDDeviceLike): Promise<WebHidPort> {
    const p = new WebHidPort(hid, device);
    if (!device.opened) {
      await device.open().catch((e: Error) => {
        throw new Error(
          `Couldn't open the RM-08's USB device: another program (another Console tab, Radtel's CPS) may have it. (${e.message})`,
        );
      });
    }
    device.addEventListener("inputreport", p.onInput);
    hid.addEventListener("disconnect", p.onGone);
    return p;
  }

  /** The same radio again from the devices this page was granted (no chooser): after a restart it comes back as
   *  a new device object, so the one 2E3C:5745 there is. Throws while none is. */
  async reopen(): Promise<WebHidPort> {
    const all = (await this.hid.getDevices()).filter((d) => d.vendorId === VID && d.productId === PID);
    // A device that came since is the radio back (the old object can still be listed for a moment after it went,
    // and an open of it never settles: the bench, Dec 15, 2026, the stock wait after Back to stock).
    const fresh = all.filter((d) => d !== this.device);
    const d = fresh.length === 1 ? fresh[0] : fresh.length === 0 && all.length === 1 ? all[0] : undefined;
    if (!d) throw new Error(fresh.length ? "More than one RM-08 is connected: pick one." : "The RM-08 isn't back yet.");
    return WebHidPort.from(this.hid, d);
  }

  send(report: Uint8Array): Promise<void> {
    if (report.length !== REPORT_LEN || report[0] !== REPORT_ID) return Promise.reject(new Error("not a 0xF0 report"));
    return this.device.sendReport(REPORT_ID, report.slice(1));
  }

  private detach() {
    this.device.removeEventListener("inputreport", this.onInput);
    this.hid.removeEventListener("disconnect", this.onGone);
  }

  async close() {
    this.closing = true;
    this.detach();
    try {
      if (this.device.opened) await this.device.close();
    } catch {
      /* unplugged */
    }
  }
}

/** The link over WebHID: chooser, open, Ferrite's handshake. */
export async function requestWebHid(): Promise<HidTransport> {
  return HidTransport.open(await WebHidPort.request());
}
