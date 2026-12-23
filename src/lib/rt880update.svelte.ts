// Firmware Update and Recover for an RT-880 with rt880-ui's firmware, over
// the cable, through the RT-880's stock bootloader (core/src/rt880boot.rs; proven on a radio by rt880-ui's
// tools/rt880_flash.py, Dec 21, 2026).
// - Install: the REBOOT of a radio already running rt880-ui (LINK-24) takes it into the bootloader: no PTT.
// - First install and Recover: no session, so nothing can say which radio it is: the owner says so first
//   (`confirmRadio`). Then nothing may answer as a bootloader (one left waiting by an update that stopped has to be
//   switched off), then Console sends the connect frames until a radio switched on with PTT held answers them.
// How the blocks go, and when it must stop, is rt880send.ts. A stopped install starts again from a radio switched off
// and on (the bootloader counts blocks and forgets only then).
// Only the image's blocks go, from 0x08002800: never the bootloader (0x08000000), never the SPI flash (the
// calibration, the channels and settings).
// - Fonts: a firmware after v0.65 keeps its channel names' fonts on the SPI flash, and its file has them after the image.
//   Once it runs it takes them itself, in their own place alone (rt880fonts.ts), after an install and a Recover alike.
//   They can go by themselves too (a try that failed, a radio that says it has none).
import { debugLog } from "./debuglog";
import { loadCore, P, Rt880Fonts, Rt880Update, rt880Check, rt880Timing, statusText, type Rt880Check } from "./core";
import { TimeoutError } from "./link";
import { radio } from "./radio.svelte";
import { askFonts, hasFonts, lookFirst, NotOurs, PLAIN, writeFonts, type FontState } from "./rt880fonts";
import { SUPPORT_URL } from "./edition";
import { POWER, Rt880Boot, waitQuiet, type BytePipe } from "./rt880send";
import { sleep, type Transport } from "./transport/types";

export type Rt880Stage = "pick" | "ready" | "rebooting" | "waiting" | "erasing" | "sending" | "restarting" | "fonts" | "done" | "failed";

/** After REBOOT the bootloader answers within a second (fagci waits 0.7 s); this is plenty. */
const REBOOT_WAIT_MS = 10_000;
/** How long Console waits for a radio still in its bootloader to be switched off. */
const OFF_WAIT_MS = 2 * 60_000;
/** Recover: how long Console waits for the radio to be switched on with PTT held. */
const RECOVER_WAIT_MS = 10 * 60_000;
/** After the end frame: the new image starting before Console says HELLO. */
const START_MS = 2500;

class Stopped extends Error {}

/** The bootloader's single-byte answers as they arrive, and the bytes to it. */
class ByteReader implements BytePipe {
  private q: number[] = [];
  private wake: (() => void) | null = null;
  constructor(private t: Transport) {
    t.onData = (b) => {
      for (const x of b) this.q.push(x);
      this.wake?.();
    };
  }
  now() {
    return performance.now();
  }
  write(b: Uint8Array) {
    return this.t.write(b);
  }
  async next(ms: number): Promise<number | null> {
    const end = performance.now() + ms;
    for (;;) {
      if (this.q.length) return this.q.shift()!;
      const left = end - performance.now();
      if (left <= 0) return null;
      let timer: ReturnType<typeof setTimeout>;
      await new Promise<void>((ok) => {
        this.wake = ok;
        timer = setTimeout(ok, left);
      });
      clearTimeout(timer!);
      this.wake = null;
    }
  }
  detach() {
    this.t.onData = () => {};
  }
}

class Rt880Updater {
  stage = $state<Rt880Stage>("pick");
  fileName = $state("");
  check = $state<Rt880Check | null>(null);
  /** Another image (stock's, say) chosen on purpose: it replaces rt880-ui. */
  confirmOther = $state(false);
  /** The owner says the radio is an RT-880 without GPS: asked before every install with no session (`recover`), where
   *  only the bootloader answers, and that names no model. */
  confirmRadio = $state(false);
  message = $state("");
  error = $state("");
  done = $state(0);
  total = $state(246);
  /** This job holds the cable (also after a failure, so Try again goes on with it). */
  holding = $state(false);
  /** Installed, but not read back yet: the CRC-32 the radio's slot has to have, asked for once it is connected. */
  unchecked = $state<number | null>(null);
  /** What the connected radio says of its channel names' fonts; null: built into its firmware, or not known. */
  radioFonts = $state<FontState | null>(null);
  private t: Transport | null = null;
  private bytes: Uint8Array | null = null;
  private stopping = false;
  /** The last try had started to erase: only a radio switched off and on takes the image now. */
  private power = false;

  get running(): boolean {
    return ["rebooting", "waiting", "erasing", "sending", "restarting", "fonts"].includes(this.stage);
  }
  /** A file that passed its checks (and, when it isn't rt880-ui's, confirmed). */
  get canSend(): boolean {
    return !!this.check && this.check.problems.length === 0 && (this.check.ours || this.confirmOther);
  }

  /** The radio has no fonts, and the picked file's are the ones it wants. */
  get canFonts(): boolean {
    const r = this.radioFonts;
    return !this.running && !!r && !r.good && this.canSend && this.check!.fonts === "file" && this.check!.fonts_for === r.build;
  }

  /** The slot read back by the radio, against the file it was sent; says so and returns false when they differ. */
  private async readBack(want: number): Promise<boolean> {
    let crc: number | null = null;
    for (let k = 0; k < 3 && crc === null; k++) crc = await radio.rt880SlotCrc();
    debugLog(`rt880 update: the radio reads its slot back as ${crc?.toString(16) ?? "?"}, the image is ${want.toString(16)}`);
    this.unchecked = crc === null ? want : null;
    if (crc === null || crc === want) return true;
    this.stage = "failed";
    this.error = "The radio's firmware doesn't match the file. Install it again.";
    return false;
  }

  /** Asks the connected radio for what isn't known of it (the page does, once it is connected): an install not read back
   *  yet, then its fonts. */
  async lookFonts() {
    const link = radio.connectedLink;
    if (this.running || !link || radio.model?.update !== "rt880") return;
    if (this.unchecked !== null) {
      if (!(await this.readBack(this.unchecked))) return;
      if (this.unchecked === null && this.stage === "done") this.message = "Done: the radio's firmware was read back, and is the same as the file.";
    }
    const f = await askFonts(link).catch(() => null);
    if (!this.running && radio.connectedLink === link) this.radioFonts = f;
  }

  /** The picked file's fonts alone: the firmware stays as it is. */
  async installFonts() {
    if (this.canFonts) await this.fonts("");
  }

  async pick(f: File) {
    if (this.running) return;
    await loadCore();
    const b = new Uint8Array(await f.arrayBuffer());
    this.fileName = f.name;
    this.check = rt880Check(b);
    this.bytes = this.check.problems.length ? null : b;
    this.confirmOther = this.confirmRadio = false;
    this.error = "";
    if (!this.holding) this.stage = this.bytes ? "ready" : "pick";
    debugLog(`rt880 update: picked ${f.name}, ${b.length} bytes, ours ${this.check.ours} ${this.check.version ?? ""}, crc32 ${this.check.crc32}, problems ${this.check.problems.length}`);
  }

  /** From a connected radio running rt880-ui, on the cable: REBOOT, then the bootloader. */
  async install() {
    if (this.running || !this.canSend) return;
    const got = radio.takeForUpdate();
    if (!got) {
      this.error = "Connect the radio over the cable first.";
      return;
    }
    this.t = got.t;
    this.holding = true;
    this.error = "";
    this.stage = "rebooting";
    this.message = "Asking the radio to restart into its bootloader (REBOOT)…";
    let status: number;
    try {
      ({ status } = await got.link.ask(P.msg.REBOOT));
    } catch (e) {
      if (!(e instanceof TimeoutError)) return this.fail(e);
      status = 0; // gone before its answer got out: the connect frames tell
    }
    if (status !== 0) {
      this.stage = this.bytes ? "ready" : "pick";
      this.error = status === 7 ? "The radio is transmitting: it refused REBOOT. Let go of PTT, then try again." : `The radio refused REBOOT: ${statusText(status)}.`;
      this.holding = false;
      this.t = null;
      await radio.handBack(got.t);
      return;
    }
    got.link.close();
    await this.run(REBOOT_WAIT_MS, "Waiting for the bootloader…");
  }

  /** No session: the cable opened as it is, then the connect frames until the radio (PTT held at power-on) answers. */
  async recover(how: "cable" | "bridge") {
    if (this.running || !this.canSend || !this.confirmRadio) return;
    this.error = "";
    try {
      this.t = await radio.openForUpdate(how);
    } catch (e) {
      const msg = (e as Error).message;
      if (!/cancel|no port selected/i.test(msg)) this.error = msg;
      return;
    }
    this.holding = true;
    this.power = true; // it may be one that an install stopped on, whoever's
    if (!(await this.wentQuiet(this.t, "Making sure the radio is off…"))) return;
    this.power = false;
    await this.run(RECOVER_WAIT_MS, "Waiting for the radio: hold PTT and switch it on. You can let go once it says it is erasing.");
  }

  /** After a failure, on the cable still held. Once the erase had started, only with the radio off first (the page
   *  says so): a bootloader still waiting would answer at once and put the blocks in the wrong place. */
  async again() {
    if (this.running || !this.canSend || !this.t || !radio.holds(this.t)) return;
    this.error = "";
    if (this.power && !(await this.wentQuiet(this.t, "Switch the radio off now."))) return;
    this.power = false;
    await this.run(RECOVER_WAIT_MS, "Waiting for the radio: hold PTT and switch it on.");
  }

  /** The radio is off: its bootloader, asked for up to 2 minutes, no longer answers. */
  private async wentQuiet(t: Transport, hint: string): Promise<boolean> {
    this.stopping = false;
    this.stage = "waiting";
    this.message = hint;
    const rd = new ByteReader(t);
    try {
      // the bootloader talks at 115200, whatever the link had raised the cable to (LINK-11)
      if (t.setBaud && t.baud !== P.timing.cable_baud) await t.setBaud(P.timing.cable_baud);
      await waitQuiet(rd, OFF_WAIT_MS, () => this.held(t), () => (this.message = "The radio is on, waiting in its bootloader. Switch it off now."));
      return true;
    } catch (e) {
      if (e instanceof Stopped) {
        this.stage = "failed";
        this.error = "Stopped. " + POWER;
        this.holding = radio.holds(t);
      } else this.fail(e);
      return false;
    } finally {
      rd.detach();
    }
  }

  /** Stops waiting for the radio (only before anything is erased). */
  stop() {
    if (this.stage === "waiting") this.stopping = true;
  }

  /** Gives the cable back; the radio stays wherever it is. */
  async letGo() {
    if (this.running) return;
    this.t = null;
    this.holding = false;
    this.error = "";
    await radio.disconnect();
    this.stage = this.bytes ? "ready" : "pick";
  }

  private held(t: Transport) {
    if (!radio.holds(t)) throw new Error("The cable went away (unplugged or disconnected).");
    if (this.stopping) throw new Stopped();
  }

  private fail(e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    debugLog(`rt880 update: failed: ${msg}`);
    this.stage = "failed";
    this.error = msg;
    // the cable is still ours when it wasn't pulled: Try again goes on from there
    this.holding = !!this.t && radio.holds(this.t);
    if (!this.holding) this.t = null;
  }

  /** The file's fonts through the firmware that runs, if it needs them. `said`: what there is to say of the install
   *  before. The firmware works without them, so a failure here is about them alone. */
  private async fonts(said: string) {
    const end = (stage: "done" | "failed", s: string) => {
      this.stage = stage;
      this.message = stage === "done" ? `${said} ${s}`.trim() : said;
      this.error = stage === "failed" ? s : "";
      debugLog(`rt880 update: fonts: ${s}`);
    };
    let got: ReturnType<typeof radio.takeForUpdate> = null;
    let file: InstanceType<typeof Rt880Fonts> | null = null;
    this.error = "";
    this.done = this.total = 0;
    this.stage = "fonts";
    this.message = "Looking at the radio's channel-name fonts…";
    try {
      const link = radio.connectedLink;
      if (!link) throw new Error("the radio isn't connected");
      const has = await askFonts(link);
      if (!has) return end("done", ""); // built in
      if (this.check!.fonts !== "file") {
        return end("done", has.good ? "Its channel-name fonts are there." : `It has no channel-name fonts and the file has none: ${PLAIN}. Install the build's own file to put them in.`);
      }
      if (has.build !== this.check!.fonts_for) throw new Error("the file's are for another build than the firmware that runs");
      file = new Rt880Fonts(this.bytes!, has.at, has.room);
      if (await hasFonts(link, has, file)) return end("done", "Its channel-name fonts were there already.");
      got = radio.takeForUpdate();
      if (!got) throw new Error("the radio isn't on the cable");
      const t = got.t;
      const held = () => {
        if (!radio.holds(t)) throw new Error("the cable went away");
      };
      await lookFirst(got.link, has, held);
      await writeFonts(
        got.link,
        file,
        (d, n) => {
          [this.done, this.total] = [d, n];
          this.message = `Writing the channel-name fonts: ${d} of ${n}`;
        },
        held,
      );
      await radio.handBack(t);
      got = null;
      end("done", "Its channel-name fonts are written, and checked by the radio.");
    } catch (e) {
      const why = got && !radio.holds(got.t) ? "the connection was lost" : ((e as Error)?.message ?? e);
      if (got) await radio.handBack(got.t).catch(() => {});
      const then = e instanceof NotOurs ? `${PLAIN}. Trying again won't change that: please report it${SUPPORT_URL ? ` (${SUPPORT_URL})` : ""}.` : `${PLAIN} until they do. Once the radio is connected, press Write the fonts: the firmware isn't installed again.`;
      end("failed", `The firmware works, but its channel-name fonts didn't go in (${why}): ${then}`);
    } finally {
      file?.free();
      await this.lookFonts();
    }
  }

  private async run(waitMs: number, hint: string) {
    const t = this.t!;
    this.stopping = false;
    this.unchecked = null;
    const up = new Rt880Update(this.bytes!);
    const rd = new ByteReader(t);
    const boot = new Rt880Boot(
      rd,
      { connect: Rt880Update.connect(), update: Rt880Update.update(), end: Rt880Update.end(), blocks: up.blocks(), block: (i) => up.block(i) },
      rt880Timing(),
      () => this.held(t),
    );
    try {
      this.total = up.blocks();
      this.done = 0;
      // the bootloader talks at 115200, whatever the link had raised the cable to (LINK-11)
      if (t.setBaud && t.baud !== P.timing.cable_baud) await t.setBaud(P.timing.cable_baud);
      this.stage = "waiting";
      this.message = hint;
      await boot.connect(waitMs);
      this.held(t); // Stop pressed as the last answer came: nothing is erased yet
      this.stage = "erasing";
      this.message = "The bootloader is erasing the old firmware…";
      debugLog("rt880 update: connected, update frame sent (the bootloader erases)");
      this.stopping = false; // from here Stop would leave it half done
      await boot.erase();
      this.stage = "sending";
      const t0 = performance.now();
      await boot.send((n) => {
        this.done = n;
        this.message = `Sent block ${n} of ${this.total}`;
      });
      await sleep(200);
      const secs = Math.round((performance.now() - t0) / 1000);
      debugLog(`rt880 update: ${this.total} blocks sent in ${secs} s`);
      rd.detach();
      this.stage = "restarting";
      const ours = !!this.check?.ours;
      this.message = `Sent in ${secs} s. The radio starts the new firmware${ours ? "; connecting again…" : "."}`;
      await sleep(START_MS);
      this.t = null;
      this.holding = false;
      if (ours) {
        await radio.handBack(t);
        const now = radio.info?.firmware ?? radio.hello?.firmware ?? "";
        if (radio.phase === "connected") {
          if (!(await this.readBack(this.check!.slot_crc32))) return;
          await this.fonts(
            this.unchecked === null
              ? `Done: the radio runs ${now || "the new firmware"}, read back and the same as the file.`
              : `The radio runs ${now || "the new firmware"}, but it didn't answer when asked to read its firmware back, so it isn't checked against the file. Connect it again to check it.`,
          );
          return;
        }
        this.unchecked = this.check!.slot_crc32;
        this.message = "Sent, not checked yet: the radio hasn't answered. Console keeps trying, or connect again; it is read back then.";
        if (this.check?.fonts === "file") this.message += " Its channel-name fonts aren't in yet: once it is connected, this page says if they are needed.";
      } else {
        await radio.disconnect();
        this.message = `Sent in ${secs} s. That image doesn't speak Console's link, so the cable is let go.`;
      }
      this.stage = "done";
    } catch (e) {
      rd.detach();
      if (e instanceof Stopped) {
        this.stage = "failed";
        this.error = "Stopped. Nothing was erased.";
        this.holding = radio.holds(t);
      } else {
        this.fail(e);
        this.power = boot.erased;
        if (boot.erased) this.error += " The radio has no firmware now and must be switched off before the next try: " + (this.holding ? "press Try again and follow the steps." : "use First install and Recover below.");
      }
    } finally {
      up.free();
    }
  }
}

export const rt880update = new Rt880Updater();

// A page closed while the radio is being written asks first: the radio would be left with no firmware (Recover).
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (e) => {
    if (["rebooting", "erasing", "sending", "restarting", "fonts"].includes(rt880update.stage)) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
}
