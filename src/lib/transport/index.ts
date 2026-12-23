// Picks the transports this platform has: the browser's own (Web Serial, Web Bluetooth) where they exist, the Tauri
// shell's native ones where they don't, and the demo radio everywhere.
import { DemoTransport } from "./demo";
import { HidTransport } from "./hidpipe";
import { isTauri, NativeHidPort, NativeTransport } from "./native";
import type { Transport, TransportKind, TransportProvider } from "./types";
import { RM08_BUILD } from "../rm08build";
import { RM08_SOON } from "../comingsoon";
import { OTHER_RADIOS } from "../edition";
import { WebBluetoothTransport, webBluetooth } from "./webbluetooth";
import { WebSerialTransport, webSerial } from "./webserial";
import { requestWebHid, webHid } from "./webhid";

export type { Transport, TransportKind } from "./types";

export const provider: TransportProvider = {
  available() {
    // RT880 Console: the RT-880 has its programming cable and nothing else
    if (!OTHER_RADIOS) {
      const no = "The RT-880 connects over its programming cable.";
      const cable = webSerial() || isTauri() ? true : "This browser has no Web Serial: use Chrome, Edge or Firefox on a desktop, from https or localhost.";
      return { cable, bluetooth: no, usb: no, demo: true };
    }
    // Web Serial: Chrome, Edge and Firefox (151 and later) on a desktop; Web Bluetooth: Chrome and Edge.
    const why = (web: boolean, what: string, browsers: string): true | string =>
      web || isTauri() ? true : `This browser has no ${what}: use ${browsers} on a desktop, from https or localhost.`;
    return {
      cable: why(!!webSerial(), "Web Serial", "Chrome, Edge or Firefox"),
      bluetooth: why(!!webBluetooth(), "Web Bluetooth", "Chrome or Edge"),
      // The RM-08's USB link: only in the RM-08 tester build (rm08build.ts); a release build doesn't look at USB.
      usb: RM08_BUILD ? why(!!webHid(), "WebHID", "Chrome or Edge") : RM08_SOON,
      demo: true,
    };
  },
  async open(kind: TransportKind): Promise<Transport> {
    if (kind === "demo") return DemoTransport.open();
    if (kind === "cable" && webSerial()) return WebSerialTransport.request();
    if (!OTHER_RADIOS && kind !== "cable") throw new Error(String(this.available()[kind]));
    if (OTHER_RADIOS && kind === "bluetooth" && webBluetooth()) return WebBluetoothTransport.request();
    if (kind === "usb" && !RM08_BUILD) throw new Error(String(this.available().usb));
    if (RM08_BUILD && kind === "usb" && webHid()) return requestWebHid();
    if (RM08_BUILD && kind === "usb" && isTauri()) return HidTransport.open(await NativeHidPort.open());
    if (isTauri()) return NativeTransport.open(kind);
    throw new Error(String(this.available()[kind]));
  },
};
