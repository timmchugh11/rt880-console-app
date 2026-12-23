// The RM-08's stock-side jobs over USB, driven here, decided in the core (core/src/rm08stock.rs, a port of
// Ferrite's tools/rm08.py): the update (the radio into its bootloader with 'U', then the .binX through Radtel's
// bootloader) and the stock settings backup (SPI flash 0x0000-0xFFFF through CPS 'R', read only). Each job is a
// machine without I/O: it says which report to send and how long to wait; this sends it over a ReportPort (WebHID,
// the desktop shell's hidapi, or the bridge) and hands back the one reply, or the silence.
//
// Read only towards stock: nothing here or in the core builds a stock write, erase, picture or package command
// (core/tests/rm08usb.rs checks the source).
import { Rm08Task, binxProblems } from "./core.ts";
import { runJob, type Progress } from "./transport/hidjob.ts";
import type { ReportPort } from "./transport/hidpipe.ts";
import { sleep } from "./transport/types.ts";

export { runJob, type Progress };

/** The stock app's settings area (64 KB) and its description (what `tools/rm08.py backup` writes beside it). */
export async function backupStock(port: ReportPort, progress?: Progress): Promise<{ data: Uint8Array; info: string }> {
  const task = Rm08Task.backup();
  try {
    await runJob(port, task, progress);
    return { data: task.backup_data()!, info: task.backup_info() };
  } finally {
    task.free();
  }
}

/** Why a file can't go to an RM-08 (empty: it can). */
export const updateProblems = (file: Uint8Array): string[] => binxProblems(file);

/** How long the radio may take to come back as the bootloader after 'U' (it restarts and enumerates again). */
export const BOOT_BACK_MS = 15_000;

/**
 * The whole update: 'U' (skipped when the radio doesn't answer the handshake: it waits in its bootloader already),
 * then the device again (`reopen`: it restarts as the bootloader), then the .binX. `log` gets a line per stage.
 */
export async function updateRm08(
  port: ReportPort,
  file: Uint8Array,
  opts: { log?: (s: string) => void; progress?: Progress; backMs?: number } = {},
): Promise<void> {
  const log = opts.log ?? (() => {});
  const bad = updateProblems(file);
  if (bad.length) throw new Error(`Not an RM-08 update: ${bad.join("; ")}`);
  const flasher = Rm08Task.flash(file); // checks again, and throws before anything is sent
  const enter = Rm08Task.enter_bootloader();
  try {
    let boot = port;
    try {
      await runJob(port, enter);
      log("the radio acknowledged 'U': it restarts into its bootloader");
      await port.close().catch(() => {});
      boot = await again(port, opts.backMs ?? BOOT_BACK_MS);
    } catch (e) {
      if (!enter.silent()) throw e;
      log("no answer to the handshake: the radio waits in its bootloader already");
    }
    log("sending the update to the bootloader");
    await runJob(boot, flasher, opts.progress);
    log("the bootloader took every packet");
    await boot.close().catch(() => {});
  } finally {
    enter.free();
    flasher.free();
  }
}

/** The same device again once it is back (the bootloader enumerates after the restart). */
async function again(port: ReportPort, ms: number): Promise<ReportPort> {
  if (!port.reopen) throw new Error("This connection can't find the radio again by itself: connect it again, then resume.");
  const end = performance.now() + ms;
  let last: unknown = new Error("The radio didn't come back as its bootloader.");
  while (performance.now() < end) {
    await sleep(500);
    try {
      // a device that went while it opened may never settle: 5 s a try
      return await Promise.race([
        port.reopen(),
        new Promise<never>((_, no) => setTimeout(() => no(new Error("The RM-08's USB device didn't open.")), 5000)),
      ]);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}
