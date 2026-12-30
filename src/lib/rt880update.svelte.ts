// Firmware Update and Recover for an RT-880 with rt880-ui's firmware, over
// the cable, through the RT-880's stock bootloader (core/src/rt880boot.rs; proven on a radio by rt880-ui's
// tools/rt880_flash.py, Dec 21, 2026).
// - Install: the REBOOT of a radio already running rt880-ui (LINK-24) takes it into the bootloader: no PTT.
// - First install and Recover: no session, so nothing can say which radio it is: the owner says so first
//   (`confirmRadio`). Then nothing may answer as a bootloader (one left waiting by an update that stopped has to be
//   switched off), then Console sends the connect frames until a radio switched on with PTT held answers them.
// How the blocks go, and when it must stop, is rt880send.ts. A stopped install starts again from a radio switched off
// and on (the bootloader counts blocks and forgets only then).
// An image that isn't rt880-ui's goes in with PTT held at power-on alone (`needsPtt`), never after a REBOOT: that leaves PTT
// reading pressed until the radio is switched off, and rt880-ui alone puts that right when it starts. Another would start as
// if PTT were held, and may transmit.
// Only the image's blocks go, from 0x08002800: never the bootloader (0x08000000), never the SPI flash (the
// calibration, the channels and settings).
// - Fonts: a firmware after v0.65 keeps its channel names' fonts on the SPI flash, and its file has them after the image.
//   Once it runs it takes them itself, in their own place alone (rt880fonts.ts), after an install and a Recover alike.
//   They can go by themselves too (a try that failed, a radio that says it has none).
// - Pages: a firmware from v0.89 keeps some of its screens there as well. They come after the fonts in the file, and go in
//   the same way after them (rt880pages.ts), to one place or, when that is full, two; both are looked at before either is written.
// - From v0.106 on both are in one block, most of it the stock firmware's voice prompts (rt880block.ts). These are overwritten without
//   another question, as the page says so before the install (`overwritesVoice`); any other data there is asked about as ever.
import { debugLog } from "./debuglog";
import { loadCore, P, Rt880Part, Rt880Update, rt880Check, rt880Timing, statusText, type Rt880Check } from "./core";
import { TimeoutError } from "./link";
import { radio } from "./radio.svelte";
import { copyOf, FONTS, hasPart, SECTOR, Taken, taken, writePart, type Part, type PartState, type Place } from "./rt880fonts";
import { PAGES } from "./rt880pages";
import { inVoice } from "./rt880block";
import { putBack, readCopy, VOICE_SECTORS, voiceThere } from "./rt880voice";
import { stamp } from "./channels.svelte";
import { saveAs, type SaveResult } from "./download";
import { POWER, Rt880Boot, waitQuiet, type BytePipe } from "./rt880send";
import { sleep, type Transport } from "./transport/types";

export type Rt880Stage = "pick" | "ready" | "rebooting" | "waiting" | "erasing" | "sending" | "restarting" | Part["kind"] | "copying" | "putting" | "asking" | "done" | "failed";

/** In the order they go in. */
const PARTS = [FONTS, PAGES];

/** After REBOOT the bootloader answers within a second (fagci waits 0.7 s); this is plenty. */
const REBOOT_WAIT_MS = 10_000;
/** How long Console waits for a radio still in its bootloader to be switched off. */
const OFF_WAIT_MS = 2 * 60_000;
/** Recover: how long Console waits for the radio to be switched on with PTT held. */
const RECOVER_WAIT_MS = 10 * 60_000;
/** After the end frame: the new image starting before Console says HELLO. */
const START_MS = 2500;

/** With an image that isn't rt880-ui's: the bootloader starts it by itself after the last block. */
const LET_GO = "Let go of PTT as soon as it says it is erasing: this file starts by itself, and transmits if PTT is still held.";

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
  /** What the connected radio says of its channel names' fonts and its pages; nothing: built into its firmware, or not known. */
  radioHas = $state<{ [k in Part["kind"]]?: PartState | null }>({});
  /** The sectors with data in them already where parts of the firmware go, and what those are; nothing is written over them
   *  before a copy is saved (`copied`: how that went) and the owner says so. */
  old = $state<{ at: number[]; these: string[] } | null>(null);
  copied = $state<Exclude<SaveResult, { status: "cancelled" }> | null>(null);
  /** The connected radio still has the stock firmware's voice prompts, where the newer versions' fonts and screens go; null: not known. */
  voice = $state<boolean | null>(null);
  /** A copy of them was saved from this radio: they aren't asked about any more. */
  voiceCopied = $state<Exclude<SaveResult, { status: "cancelled" }> | null>(null);
  private t: Transport | null = null;
  private bytes: Uint8Array | null = null;
  private stopping = false;
  /** The last try had started to erase: only a radio switched off and on takes the image now. */
  private power = false;

  get running(): boolean {
    return ["rebooting", "waiting", "erasing", "sending", "restarting", "fonts", "pages", "copying", "putting"].includes(this.stage);
  }
  /** A file that passed its checks (and, when it isn't rt880-ui's, confirmed). */
  get canSend(): boolean {
    return !!this.check && this.check.problems.length === 0 && (this.check.ours || this.confirmOther);
  }

  /** This file may only go into a radio switched on with PTT held: rt880-ui from v0.46 on (it has the trailer) finds PTT
   *  locked as pressed after a REBOOT and restarts once, which frees it. No other image does. */
  get needsPtt(): boolean {
    return !!this.check && !this.check.sealed;
  }

  /** The build that this part of the picked file is for; null: the file hasn't got it. */
  private inFile(p: Part): string | null {
    const c = this.check;
    return !c || (p.kind === "fonts" && c.fonts !== "file") ? null : c[`${p.kind}_for`];
  }
  /** The radio lacks this part, or has a damaged one. */
  lacks(p: Part): boolean {
    return this.radioHas[p.kind]?.good === false;
  }
  /** The radio lacks it, and the picked file's is the one it wants. */
  fits(p: Part): boolean {
    return this.lacks(p) && this.canSend && this.inFile(p) === this.radioHas[p.kind]!.build;
  }
  /** The picked file's fonts and screens go where the stock firmware has its voice prompts; false once the connected radio has none there. */
  get overwritesVoice(): boolean {
    return !!this.check?.voice_prompts && !this.check.problems.length && this.voice !== false;
  }
  get canParts(): boolean {
    return !this.running && PARTS.some((p) => this.fits(p));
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
   *  yet, then its fonts and its pages. */
  async lookParts() {
    const link = radio.connectedLink;
    if (this.running || !link || radio.model?.update !== "rt880") return;
    if (this.unchecked !== null) {
      if (!(await this.readBack(this.unchecked))) return;
      if (this.unchecked === null && this.stage === "done") this.message = "Done: the radio's firmware was read back, and is the same as the file.";
    }
    const has: typeof this.radioHas = {};
    for (const p of PARTS) has[p.kind] = await p.ask(link).catch(() => null);
    const voice = await voiceThere(link).catch(() => null);
    if (!this.running && radio.connectedLink === link) [this.radioHas, this.voice] = [has, voice];
  }

  /** The picked file's fonts and pages alone, what the radio lacks of them: the firmware stays as it is. */
  async installParts() {
    if (this.canParts) await this.parts("");
  }

  /** Saves what is there already (`old`) as a file. Straight from the click: the browser's save dialog needs that. */
  async saveOld() {
    if (!this.old) return;
    // of the voice prompts always all: a boot picture goes over some too, later
    const voice = this.old.at.some(inVoice);
    const r = await this.save("rt880-old-data", voice ? [...this.old.at.filter((a) => !inVoice(a)), ...VOICE_SECTORS].sort((a, b) => a - b) : this.old.at);
    if (!r) return;
    this.copied = r;
    if (voice) this.voiceCopied = r;
  }

  /** The same of the stock firmware's voice prompts, before an install that goes over them. */
  async saveVoice() {
    if (this.voice) this.voiceCopied = (await this.save("rt880-voice-prompts", VOICE_SECTORS)) ?? this.voiceCopied;
  }

  /** Those sectors as a file; null: closed, or it couldn't be (`error`), or the radio went away. */
  private async save(name: string, at: number[]): Promise<typeof this.copied> {
    const link = radio.connectedLink;
    if (this.running || !link) return null;
    const [stage, message] = [this.stage, this.message];
    let why = "";
    let got: typeof this.copied = null;
    try {
      const r = await saveAs(`${name}-${stamp()}.json`, () => {
        this.stage = "copying";
        return copyOf(link, at, (d, n) => {
          [this.done, this.total] = [d, n];
          this.message = `Reading it from the radio: block ${d} of ${n}`;
        });
      });
      if (r.status !== "cancelled" && radio.connectedLink === link) got = r;
    } catch (e) {
      why = `The copy couldn't be saved (${(e as Error)?.message ?? String(e)}). Nothing was changed on the radio.`;
    }
    [this.stage, this.message] = [stage, message];
    if (why) this.error = why;
    return got;
  }

  /** A saved copy back where it was, through the firmware that runs: before going back to the stock one, whose voice prompts it has. */
  async putBack(f: File) {
    if (this.running) return;
    this.error = this.message = "";
    this.old = this.copied = null;
    let got: ReturnType<typeof radio.takeForUpdate> = null;
    let begun = false;
    try {
      const copy = readCopy(await f.text());
      if (!(got = radio.takeForUpdate())) throw new Error("connect the radio over the cable first");
      const { t, link } = got;
      this.stage = "putting";
      this.done = this.total = 0;
      this.message = "Comparing the copy with the radio…";
      const n = await putBack(
        link,
        copy,
        () => (begun = true),
        (d, all) => {
          [this.done, this.total] = [d, all];
          this.message = `Putting it back: ${d} of ${all}`;
        },
        () => {
          if (!radio.holds(t)) throw new Error("the cable went away");
        },
      );
      this.stage = "done";
      this.message = n
        ? "Done: the copy is back on the radio, and checked. This firmware's fonts and some of its screens were there, so they are missing now, and so is a boot picture. The stock firmware can go in next: First install and Recover, below."
        : "The radio has all of it already: nothing was written.";
    } catch (e) {
      this.stage = "failed";
      this.message = "";
      this.error = `The copy wasn't put back: ${(e as Error)?.message ?? String(e)}. ${begun ? "Do it again before the stock firmware goes in." : "Nothing was changed on the radio."}`;
    }
    debugLog(`rt880 update: a copy put back: ${this.message} ${this.error}`);
    if (got) await radio.handBack(got.t).catch(() => {});
    await this.lookParts();
  }

  /** With the copy saved, the owner says that it may go: those parts go in, over exactly what was copied. */
  async replaceOld() {
    if (this.canParts && this.old && this.copied) await this.parts("", [...this.old.at]);
  }

  /** The radio went away: what was asked about it may not be true of the next one. */
  forget() {
    this.radioHas = {};
    this.old = this.copied = null;
    this.voice = null;
    if (!this.running) this.voiceCopied = null; // (an install restarts the radio: the same one, on the cable all along)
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
    if (this.needsPtt) {
      this.error = "This file goes in with PTT held at power-on only: disconnect, then use First install and Recover below.";
      return;
    }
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
    await this.run(RECOVER_WAIT_MS, `Waiting for the radio: hold PTT and switch it on. ${this.needsPtt ? LET_GO : "You can let go once it says it is erasing."}`);
  }

  /** After a failure, on the cable still held. Once the erase had started, only with the radio off first (the page
   *  says so): a bootloader still waiting would answer at once and put the blocks in the wrong place. So with an image
   *  that needs PTT: the one waiting may be there by a REBOOT. */
  async again() {
    if (this.running || !this.canSend || !this.t || !radio.holds(this.t)) return;
    this.error = "";
    if ((this.power || this.needsPtt) && !(await this.wentQuiet(this.t, "Switch the radio off now."))) return;
    this.power = false;
    await this.run(RECOVER_WAIT_MS, `Waiting for the radio: hold PTT and switch it on.${this.needsPtt ? ` ${LET_GO}` : ""}`);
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

  /** What the file has after its image, through the firmware that runs, if it needs it: the fonts, then the pages, the one
   *  also when the other doesn't go in. `said`: what there is to say of the install before. The firmware works without
   *  them, so a failure here is about them alone. `may`: the sectors with data in them that may be written over. */
  private async parts(said: string, may: number[] = []) {
    const link = radio.connectedLink;
    let got: ReturnType<typeof radio.takeForUpdate> = null;
    const jobs: { p: Part; places: Place[]; file: Rt880Part }[] = [];
    const cut = (p: Part, places: Place[]) => Rt880Part[p.kind](this.bytes!, Uint32Array.from(places.flatMap((x) => [x.at, x.room, +x.known])));
    const good: { [k in Part["kind"]]?: string } = {};
    const bad: { p: Part; why: string; full: number[] }[] = [];
    const failed = (p: Part, e: unknown) => bad.push({ p, why: got && !radio.holds(got.t) ? "the connection was lost" : ((e as Error)?.message ?? String(e)), full: e instanceof Taken ? e.at : [] });
    this.old = this.copied = null;
    this.error = "";
    this.done = this.total = 0;
    for (const p of PARTS) {
      this.stage = p.kind;
      this.message = `Looking at the radio's ${p.name}…`;
      try {
        if (!link) throw new Error("the radio isn't connected");
        const has = await p.ask(link);
        if (!has) continue; // built in
        if (!this.inFile(p)) {
          good[p.kind] = has.good ? `Its ${p.name} are there.` : `${p.none} and the file has none: ${p.without}. Install the build's own file to put them in.`;
          continue;
        }
        if (has.build !== this.inFile(p)) throw new Error("the file's are for another build than the firmware that runs");
        const places = await p.places(link, has, this.check!.pages_more);
        const file = cut(p, places);
        if (await hasPart(link, has, file)) {
          good[p.kind] = `Its ${p.name} were there already.`;
          file.free();
        } else jobs.push({ p, places, file });
      } catch (e) {
        if (this.inFile(p)) failed(p, e);
      }
    }
    if (jobs.length) got = radio.takeForUpdate();
    const held = () => {
      if (!got) throw new Error("the radio isn't on the cable");
      if (!radio.holds(got.t)) throw new Error("the cable went away");
    };
    for (const job of jobs) {
      const { p, places } = job;
      let { file } = job;
      this.stage = p.kind;
      this.done = this.total = 0;
      try {
        held();
        const full: number[][] = [];
        for (const x of places) full.push(await taken(got!.link, x, held));
        const others = full.flat().filter((a) => !(this.voiceCopied && inVoice(a)));
        if (others.some((a) => !may.includes(a))) throw new Taken(others);
        // all of such a place is erased, as one of ours is; and one of which only the start is ours
        const all = places.map((x, i) => !x.known && (full[i].length > 0 || x.blank > x.at + SECTOR));
        if (all.includes(true)) {
          places.forEach((x, i) => (x.known ||= all[i]));
          file.free();
          file = cut(p, places);
        }
        await writePart(
          got!.link,
          p,
          file,
          places,
          (d, n) => {
            [this.done, this.total] = [d, n];
            this.message = `Writing ${p.these}: ${d} of ${n}`;
          },
          held,
        );
        good[p.kind] = `Its ${p.name} are written, and checked by the radio.`;
      } catch (e) {
        failed(p, e);
      } finally {
        file.free();
      }
    }
    if (got) await radio.handBack(got.t).catch(() => {});
    // the voice prompts alone in the way, as after every first install: a step more, not a failure
    const asks = bad.length > 0 && bad.every((b) => b.full.length > 0 && b.full.every(inVoice));
    this.stage = asks ? "asking" : bad.length ? "failed" : "done";
    this.message = [said, good.fonts, good.pages, asks ? "One more step, below: its fonts and some of its screens aren't in yet." : ""].filter(Boolean).join(" ");
    if (bad.length && !asks) {
      const each = bad.map(({ p, why, full }) => `${p.these} didn't go in (${why}): ${p.without}${full.length ? ". See below." : " until they do."}`);
      this.error = `The firmware works, but ${each.join(" And ")}`;
      if (bad.some((b) => !b.full.length)) this.error += " Once the radio is connected, press Write what is missing: the firmware isn't installed again.";
    }
    debugLog(`rt880 update: fonts and pages: ${good.fonts ?? ""} ${good.pages ?? ""} ${this.error}`);
    await this.lookParts();
    const full = bad.filter((b) => b.full.length);
    if (full.length && radio.connectedLink) this.old = { at: [...new Set(full.flatMap((b) => b.full))], these: full.map((b) => b.p.these) };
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
          await this.parts(
            this.unchecked === null
              ? `Done: the radio runs ${now || "the new firmware"}, read back and the same as the file.`
              : `The radio runs ${now || "the new firmware"}, but it didn't answer when asked to read its firmware back, so it isn't checked against the file. Connect it again to check it.`,
          );
          return;
        }
        this.unchecked = this.check!.slot_crc32;
        this.message = "Sent, not checked yet: the radio hasn't answered. Console keeps trying, or connect again; it is read back then.";
        const more = PARTS.filter((p) => this.inFile(p)).map((p) => p.name);
        if (more.length) this.message += ` Its ${more.join(" and ")} aren't in yet: once it is connected, this page says if they are needed.`;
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
    if (["rebooting", "erasing", "sending", "restarting", "fonts", "pages", "putting"].includes(rt880update.stage)) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
}
