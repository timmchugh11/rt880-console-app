// The RM-08's Firmware page (Rm08Firmware.svelte) as state: the stock settings backup and the update with a .binX
// through Radtel's bootloader (rm08usb.ts), over whatever carries the RM-08's USB (WebHID, the desktop shell's
// hidapi, the development bridge). The radio is the one Console knows: connected on Ferrite (the update takes the
// session's port: 'U', then the bootloader), or found over USB without Ferrite's link (radio.usbFound: its stock
// firmware, or silent in its bootloader), whose device opens again with no chooser.
import { binxPack, loadCore, RM08 } from "./core.ts";
import { saveDownload } from "./download.ts";
import { backupStock, updateProblems, updateRm08 } from "./rm08usb.ts";
import { radio } from "./radio.svelte";
import type { ReportPort } from "./transport/hidpipe.ts";

/** What the RM-08 runs, as far as Console knows: Ferrite (connected), its stock firmware, nothing that answers
 *  (its bootloader, or off), or no RM-08 seen. */
export type Rm08Firmware = "ferrite" | "stock" | "silent" | null;

export function rm08Firmware(): Rm08Firmware {
  if (radio.model?.id === RM08 && (radio.phase === "connected" || radio.phase === "outdated")) return "ferrite";
  return radio.usbFound?.firmware ?? null;
}

class Rm08Panel {
  busy = $state("");
  done = $state(0);
  total = $state(0);
  lines = $state<string[]>([]);
  error = $state("");
  /** The last backup's bytes and when it was saved (also for the tests). */
  lastBackup: Uint8Array | null = null;
  backedUp = $state("");

  private async run(what: string, f: () => Promise<void>) {
    if (this.busy) return;
    this.busy = what;
    this.error = "";
    this.lines = [];
    this.done = this.total = 0;
    try {
      await f();
    } catch (e) {
      this.error = (e as Error)?.message ?? String(e);
    } finally {
      this.busy = "";
    }
  }

  private progress = (d: number, t: number) => {
    this.done = d;
    this.total = t;
  };

  /** The device of an RM-08 found without Ferrite's link. */
  private async found(): Promise<ReportPort> {
    const f = radio.usbFound;
    if (!f) throw new Error("Connect the RM-08 with USB first.");
    await loadCore();
    return f.open();
  }

  /** Stock's settings area (64 KB) and its .json, saved as downloads. Read only: the backup's 'E' lets the radio
   *  go from its CPS mode again. */
  backup() {
    return this.run("backup", async () => {
      if (rm08Firmware() !== "stock") throw new Error("The backup reads the stock firmware's settings: this RM-08 isn't on its stock firmware.");
      const port = await this.found();
      try {
        const { data, info } = await backupStock(port, this.progress);
        this.lastBackup = data;
        const stamp = new Date().toISOString().slice(0, 10);
        await saveDownload(`rm08-stock-settings-${stamp}.bin`, new Blob([data as BlobPart]));
        await saveDownload(`rm08-stock-settings-${stamp}.json`, new Blob([info], { type: "application/json" }));
        this.backedUp = `rm08-stock-settings-${stamp}.bin`;
        this.lines.push(`Saved the stock settings: 64 KB (SHA-256 ${JSON.parse(info).sha256.slice(0, 16)}…) and their description, rm08-stock-settings-${stamp}.json.`);
      } finally {
        await port.close().catch(() => {});
      }
    });
  }

  /** A flat Ferrite RM-08 image (load 0x08004000) as a .binX (checked: the model tags, the vectors). */
  async pack(raw: Uint8Array): Promise<Uint8Array> {
    await loadCore();
    return binxPack(raw);
  }

  /** A .binX through the bootloader ('U' first when the radio answers), then Console connects again as it
   *  restarts. The power check is the page's, before this. */
  update(file: Uint8Array) {
    return this.run("update", async () => {
      await loadCore();
      const bad = updateProblems(file);
      if (bad.length) throw new Error(`Not an RM-08 update: ${bad.join("; ")}`);
      const fw = rm08Firmware();
      const port = fw === "ferrite" ? radio.takeUsbForUpdate() : fw ? await this.found() : null;
      if (!port) throw new Error("Connect the RM-08 with USB first.");
      try {
        await updateRm08(port, file, { log: (s) => this.lines.push(s), progress: this.progress });
      } catch (e) {
        await radio.usbUpdateDone(port, false, `The update stopped: ${(e as Error).message}`);
        throw e;
      }
      this.lines.push("Done: the radio restarts with the new firmware.");
      await radio.usbUpdateDone(port, true);
    });
  }
}

export const rm08panel = new Rm08Panel();
