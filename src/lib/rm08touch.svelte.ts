// Ferrite Touch (rm08touch.ts): the panel's address and access code kept on this computer, the panels found on the
// network (the desktop app only: mDNS from the shell, src-tauri/src/touch.rs), the connect dialog's state, and the
// report port Console's USB code runs on (hidpipe.ts's HidTransport for the link, rm08usb.ts's jobs).
//
// The connection: in the desktop app the shell opens the panel's relay (its page is a secure origin on macOS and
// Linux, where a ws:// to the network is mixed content); in a browser (Console run on this computer) the bridge's own
// WebSocket port (transport/bridge.ts's BridgeHidPort) does. The access code is kept in this browser's or app's local
// storage, as Console's other per-computer choices are, and goes only into the relay's URL, which is never shown or
// logged (the address is).
import { BridgeHidPort, BridgeRefused } from "./transport/bridge";
import type { ReportPort } from "./transport/hidpipe";
import { isTauri, NativeHidPort } from "./transport/native";
import { debugLog } from "./debuglog";
import {
  nativeTouchError,
  parseAddress,
  shownAddress,
  TOUCH_DEFAULT,
  TOUCH_NAME,
  touchBlocked,
  touchClosed,
  touchRefusal,
  touchPath,
  touchUrl,
  TOUCH_PATH,
  unreachable,
  type TouchAddress,
} from "./rm08touch";

const KEY = "rt880-console-touch";
/** This tab reached the RM-08 through a panel (kept over a reload, as the wizard is): the RM-08 jobs find it again
 *  there, never through WebHID. */
const USED = "ferrite-console-touch-used";

/** A panel the desktop app found (touch.rs `Found`): from its `_rm08head._tcp` record, what it reports (the relay's
 *  path, the radio on its USB, whether it asks for the code) and the list's line ("RM-08 remote head · Ferrite ·
 *  code needed"); from the older `_http._tcp` one, the defaults and its name. */
export type FoundPanel = { name: string; host: string; addrs: string[]; port: number; path: string; radio: string | null; code: boolean | null; label: string };

function readSaved(): { address: string; code: string; path: string } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { address?: unknown; code?: unknown; path?: unknown };
    return {
      address: typeof v.address === "string" && v.address ? v.address : TOUCH_DEFAULT,
      code: typeof v.code === "string" ? v.code : "",
      path: touchPath(typeof v.path === "string" ? v.path : ""),
    };
  } catch {
    return { address: TOUCH_DEFAULT, code: "", path: TOUCH_PATH };
  }
}

class Rm08Touch {
  /** The connect dialog (Rm08Touch.svelte) is open. */
  open = $state(false);
  address = $state(readSaved().address);
  code = $state(readSaved().code);
  /** The relay's path: the found panel's `bridge=`, else /bridge. */
  path = $state(readSaved().path);
  /** The desktop app's search: the panels that answered, and whether it is looking. */
  found = $state<FoundPanel[]>([]);
  looking = $state(false);
  lookError = $state("");

  /** Why this page can't reach a panel ("" when it can). */
  get blocked(): string {
    return touchBlocked(location, isTauri());
  }

  /** Only the desktop app can look on the network (a browser has no mDNS). */
  get canLook(): boolean {
    return isTauri();
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ address: this.address.trim() || TOUCH_DEFAULT, code: this.code.trim(), path: touchPath(this.path) }));
    } catch {
      /* this session only */
    }
  }

  /** This tab's RM-08 is on a panel (rm08install's finds skip WebHID). */
  get used(): boolean {
    try {
      return sessionStorage.getItem(USED) === "1";
    } catch {
      return false;
    }
  }
  /** The radio is reached another way now (USB on this computer). */
  forget() {
    try {
      sessionStorage.removeItem(USED);
    } catch {
      /* nothing kept */
    }
  }
  private markUsed() {
    try {
      sessionStorage.setItem(USED, "1");
    } catch {
      /* this session only */
    }
  }

  /** The desktop app: panels on the network, for `ms`. */
  async look(ms = 2500) {
    if (!isTauri() || this.looking) return;
    this.looking = true;
    this.lookError = "";
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      this.found = await invoke<FoundPanel[]>("touch_find", { ms });
    } catch (e) {
      this.lookError = (e as Error)?.message ?? String(e);
    } finally {
      this.looking = false;
    }
  }

  /** The saved panel's report port (a page reload mid-job), or null when none is saved. */
  again(): (() => Promise<ReportPort>) | null {
    if (!this.used) return null;
    return () => this.port();
  }

  /** The panel's relay opened (the saved address and code unless given): the RM-08's reports, as over USB. */
  async port(address = this.address, code = this.code, path = this.path): Promise<ReportPort> {
    const blocked = this.blocked;
    if (blocked) throw new Error(blocked);
    const a = parseAddress(address);
    if ("error" in a) throw new Error(a.error);
    const c = code.trim() || a.code;
    const p = await openPort(a, c, path);
    this.markUsed();
    return p;
  }
}

async function openPort(a: TouchAddress, code: string, path: string): Promise<ReportPort> {
  const shown = shownAddress(a);
  const label = `${TOUCH_NAME} (${shown})`;
  const url = touchUrl(a, code, path);
  debugLog(`touch: opening ${shown}${code ? " with an access code" : ""}`);
  let p: ReportPort;
  if (isTauri()) {
    try {
      p = await NativeHidPort.openTouch(url, label, touchClosed);
    } catch (e) {
      throw new Error(nativeTouchError(String((e as Error)?.message ?? e), shown, !!code));
    }
  } else {
    try {
      p = await BridgeHidPort.open(url, { name: TOUCH_NAME, shown, label, closed: touchClosed });
    } catch (e) {
      if (e instanceof BridgeRefused) throw new Error(touchRefusal(e.reason, !!code));
      throw new Error(unreachable(shown));
    }
  }
  // the same panel again, its errors in the same words (a restart's wait, a reconnect)
  p.reopen = () => openPort(a, code, path);
  return p;
}

export const rm08touch = new Rm08Touch();
