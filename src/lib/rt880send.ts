// A slot image into the RT-880 through its stock bootloader, by the rules read in the
// bootloader's own code (rt880-ui's tools/rt880_flash.py has the same, tested the same way: tests/unit/rt880send.test.ts):
// - A block carries only 16 bits of its offset; the 64 KB page comes from the bootloader's count of the blocks it took.
//   Only its start, or the 246th block, clears that count. So a block it has taken must never go twice, and an install
//   that stopped part way starts again only from a radio switched off and on.
// - 0xFF is a frame it refused (not counted): sent again. No answer means nothing is known: this stops.
// - At the 246th block it answers 0x06, then a second 0x06, and starts the image: its count and this one's agree.

/** The cable, as bytes: `next` is the next byte, or null after `ms` with none. */
export interface BytePipe {
  write(b: Uint8Array): Promise<void>;
  next(ms: number): Promise<number | null>;
  /** Milliseconds, the clock `next` waits by. */
  now(): number;
}

/** The frames (core/src/rt880boot.rs). */
export interface BootFrames {
  connect: Uint8Array;
  update: Uint8Array;
  end: Uint8Array;
  blocks: number;
  block(i: number): Uint8Array;
}

export type BootTiming = { ack: number; nak: number; connects: number; connect_gap_ms: number; erase_ms: number; block_ms: number; block_tries: number };

export const POWER = "Switch the radio off, press Wait for the radio, then hold PTT and switch it on.";

/** Waits until nothing answers as a bootloader, three times in a row: the radio is off, or runs its firmware. One that
 *  still waits from an install that stopped would take the next image's blocks after the ones it has counted. `on`: it
 *  answered, so it has to be switched off; throws after `ms` of that. */
export async function waitQuiet(p: BytePipe, ms: number, held: () => void = () => {}, on: () => void = () => {}) {
  const fill = new Uint8Array(1032); // more than a block: one it had begun is filled, then it refuses each byte
  const end = p.now() + ms;
  for (let quiet = 0; quiet < 3; ) {
    held();
    if (p.now() > end) throw new BootFailed("The radio is still on. " + POWER);
    await p.write(fill);
    quiet++;
    while ((await p.next(400)) !== null) quiet = 0;
    if (!quiet) on();
  }
}

/** An install that can't go on. */
export class BootFailed extends Error {}

export class Rt880Boot {
  /** The update frame went: the old firmware is (being) erased. */
  erased = false;
  private p: BytePipe;
  private f: BootFrames;
  private tm: BootTiming;
  /** Throws when the cable went away or the owner stopped it. */
  private held: () => void;
  constructor(p: BytePipe, f: BootFrames, tm: BootTiming, held: () => void = () => {}) {
    this.p = p;
    this.f = f;
    this.tm = tm;
    this.held = held;
  }

  private async wait(want: number[], ms: number): Promise<number | null> {
    const end = this.p.now() + ms;
    for (;;) {
      const left = end - this.p.now();
      if (left <= 0) return null;
      const x = await this.p.next(left);
      if (x !== null && want.includes(x)) return x;
    }
  }

  /** What is still coming in, until the line has been quiet: true when an ACK was in it. */
  private async drain(quiet = 150): Promise<boolean> {
    let ack = false;
    for (;;) {
      const x = await this.p.next(quiet);
      if (x === null) return ack;
      if (x === this.tm.ack) ack = true;
    }
  }

  async connect(ms: number) {
    const end = this.p.now() + ms;
    for (let acks = 0; acks < this.tm.connects; ) {
      this.held();
      if (this.p.now() > end) throw new BootFailed(`No answer from the bootloader in ${Math.round(ms / 1000)} s.`);
      await this.p.write(this.f.connect);
      if ((await this.wait([this.tm.ack], this.tm.connect_gap_ms)) !== null) acks++;
    }
    await this.drain(); // a late answer here must not pass for the erase's
  }

  async erase() {
    this.erased = true;
    for (let k = 0; k < 3; k++) {
      this.held();
      await this.p.write(this.f.update);
      const r = await this.wait([this.tm.ack, this.tm.nak], this.tm.erase_ms);
      if (r === this.tm.ack) {
        await this.drain();
        return;
      }
      if (r === null) break;
      await this.drain();
    }
    throw new BootFailed("The bootloader didn't take the update frame.");
  }

  /** After a refused frame: the bootloader back at the start of a frame, or this stops. A byte of the block may have
   *  opened a frame of its own there, which swallows what comes next: filled until it is refused too. */
  private async resync(size: number) {
    for (let k = 0; k < 3; k++) {
      if (await this.drain()) throw new BootFailed("The bootloader took something that wasn't a block.");
      await this.p.write(this.f.connect); // changes nothing there, answered only at the start of a frame
      if ((await this.wait([this.tm.ack, this.tm.nak], 300)) === this.tm.ack) {
        await this.drain();
        return;
      }
      await this.p.write(new Uint8Array(size));
    }
    throw new BootFailed("The bootloader doesn't answer as it should.");
  }

  /** Every block, then the bootloader's own word that it has them all. */
  async send(progress: (done: number) => void = () => {}) {
    const n = this.f.blocks;
    for (let i = 0; i < n; i++) {
      const frame = this.f.block(i);
      let ok = false;
      for (let k = 0; k < this.tm.block_tries && !ok; k++) {
        this.held();
        await this.p.write(frame);
        const r = await this.wait([this.tm.ack, this.tm.nak], this.tm.block_ms);
        if (r === null) {
          // taken or not? Sent again, a taken one would put everything after it in the wrong place.
          throw new BootFailed(`Block ${i + 1} of ${n} got no answer, and it can't be told whether it was written.`);
        }
        if (r === this.tm.ack) ok = true;
        else await this.resync(frame.length);
      }
      if (!ok) throw new BootFailed(`Block ${i + 1} of ${n} was refused ${this.tm.block_tries} times.`);
      progress(i + 1);
    }
    if ((await this.wait([this.tm.ack], 1000)) === null) throw new BootFailed(`All blocks were sent, but the bootloader didn't say it has all ${n}: its count is out of step.`);
    await this.p.write(this.f.end);
  }
}
