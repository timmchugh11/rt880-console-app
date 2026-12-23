// The RT-880's channel-name fonts (src/lib/rt880fonts.ts) and the install around them
// (rt880update.svelte.ts): the bootloader gets the slot image alone, the firmware the fonts, and what is said when
// they are there already, missing, for another build, or don't go in; Recover and Try again; an install not read back. The
// bootloader and the firmware are models, the
// firmware's as rt880-ui's app/src/fonts.rs and link.rs answer (its own tests prove those).
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import "./stores.ts";

const core = await import("../../src/lib/core.ts");
await core.loadCore();
const { modelById, rt880Check } = core;
const { Link } = await import("../../src/lib/link.ts");
const { radio } = await import("../../src/lib/radio.svelte.ts");
const { rt880update: U } = await import("../../src/lib/rt880update.svelte.ts");

// the wait for a new firmware to start: this one is up at once
const { setTimeout: wait } = globalThis;
globalThis.setTimeout = ((f: () => void, ms = 0) => wait(f, ms / 50)) as typeof setTimeout;

const SLOT = 251_904;
const AT = 0x0f4000;
const ROOM = 0x8000;
const u32 = (...v: number[]) => Buffer.from(Uint32Array.from(v).buffer);
const build16 = (b: string) => Buffer.concat([Buffer.from(b), Buffer.alloc(16)]).subarray(0, 16);

/** A slot image as rt880-ui's tools/rt880_slot.py makes it; `build`: its fonts are on the SPI flash, for that one. */
function image(build: string | null) {
  const b = Buffer.alloc(SLOT, 0xff);
  b.fill(0, 0, 4096);
  u32(0x2000_b000, 0x0800_2a01).copy(b, 0);
  b.set([0x80, 0xb5], 0x200);
  b.write("rt880-radio v0.99", 100);
  if (build) Buffer.concat([Buffer.from("RT880FNT"), build16(build)]).copy(b, 300);
  const t = SLOT - 32;
  Buffer.concat([Buffer.from("RT880SLT"), u32(0x0800_2800, 4096, crc32(b.subarray(0, t))), Buffer.from("0.99\0\0\0\0\0\0\0\0")]).copy(b, t);
  return b;
}
function part(build: string, seed = 7) {
  const body = Buffer.from(Uint8Array.from({ length: 17_211 }, (_, i) => (i * seed) >> 3));
  return Buffer.concat([Buffer.from("FNMF\x01\0\0\0"), build16(build), u32(body.length, crc32(body)), body]);
}
const file = (...b: Buffer[]) => new File([Buffer.concat(b) as unknown as BlobPart], "x-slot.bin");

/** The radio: its bootloader on the raw cable, and the link of the firmware it runs. */
class Radio {
  kind = "cable" as const;
  label = "Test cable";
  slow = false;
  baud = 115200;
  onData: (b: Uint8Array) => void = () => {};
  onClose: (why?: string) => void = () => {};
  // the bootloader: what the slot holds
  sent: number[] = [];
  /** It runs (REBOOT, or PTT held at power-on); false: the radio is off, or its firmware runs: no answer to any of this. */
  boot = false;
  /** The blocks it has taken: only its own start, or the 246th, clears that. */
  frames = 0;
  /** From this block on its answers are lost. */
  deafAt = 999;
  /** The firmware doesn't say what its flash holds. */
  mute = false;
  bootloader() {
    [this.boot, this.frames] = [true, 0];
  }
  // the firmware
  build: string | null = "f4a1e85";
  mem = Buffer.alloc(ROOM, 0xff);
  installs = 0;
  erased = 0;
  programmed = 0;
  /** So many writes are answered "busy" (PTT held). */
  busy = 0;
  /** From this many programs on: one that doesn't take, the cable pulled, or a byte lost with nobody the wiser. */
  breaks: { after: number; how: "stuck" | "unplugged" | "damaged" } | null = null;
  link = Object.assign(Object.create(Link.prototype) as InstanceType<typeof Link>, {
    ask: async (ty: number, p: Uint8Array = new Uint8Array()) => this.answer(ty, Buffer.from(p)),
    dataRead: async (a: number, n: number) => new Uint8Array(this.mem.subarray(a - AT, a - AT + n)),
    data: async (ty: number, p: Uint8Array) => {
      for (;;) {
        const { status, rest } = this.answer(ty, Buffer.from(p));
        if (status === 0) return rest;
        if (status !== 7) throw new Error(new TextDecoder().decode(rest) || `status ${status}`);
      }
    },
    close: () => {},
  });

  good() {
    const [n, crc] = [this.mem.readUInt32LE(24), this.mem.readUInt32LE(28)];
    return this.mem.subarray(0, 6).equals(Buffer.from("FNMF\x01\0")) && this.mem.subarray(8, 24).equals(build16(this.build!)) && n <= ROOM - 32 && crc32(this.mem.subarray(32, 32 + n)) === crc;
  }

  private answer(ty: number, p: Buffer): { status: number; rest: Uint8Array } {
    const ok = (rest: Uint8Array = new Uint8Array()) => ({ status: 0, rest: new Uint8Array(rest) });
    const no = (status: number, why = "") => ({ status, rest: new TextEncoder().encode(why) });
    if (ty === 0x21) return this.bootloader(), ok();
    if (ty === 0x7e) return this.mute ? no(3) : ok(u32(crc32(Buffer.from(this.sent))));
    if (ty === 0x61 && p.equals(Buffer.from([0x80]))) return this.build === null ? no(3) : ok(Buffer.concat([Buffer.from([+this.good()]), u32(AT, ROOM), build16(this.build)]));
    assert.equal(ty, 0x62, "nothing else is asked");
    if (this.busy) return this.busy--, no(7);
    const [op, a, d] = [p[0], p.readUInt32LE(1) - AT, p.subarray(5)];
    assert.ok(a >= 0 && a + Math.max(d.length, 1) <= ROOM, "its own area alone");
    if (op === 0) {
      assert.ok(a % 4096 === 0 && d.length === 0);
      this.mem.fill(0xff, a, a + 4096);
      this.erased++;
      return ok();
    }
    assert.ok(op === 1 && d.length > 0 && d.length <= 64);
    if (this.breaks && this.programmed >= this.breaks.after) {
      if (this.breaks.how === "stuck") return no(9, "flash: a write failed");
      if (this.breaks.how === "unplugged") radio.phase = "idle"; // what the store does when the cable goes
      else d[0] ^= 0x80;
    }
    this.programmed++;
    d.forEach((v, i) => (this.mem[a + i] &= v));
    return ok();
  }

  /** The stock bootloader's side, on a good cable. */
  async write(b: Uint8Array) {
    const say = (...x: number[]) => setImmediate(() => this.onData(new Uint8Array(x)));
    if (!this.boot) return;
    if (b.length === 5 && b[3] === 16) return void say(6);
    if (b.length === 5 && b[3] === 85) return (this.sent = []), void say(6);
    if (b.length !== 1028) return void say(0xff);
    this.sent.push(...b.subarray(3, 1027));
    if (++this.frames >= this.deafAt) return;
    if (this.frames < 246) return void say(6);
    this.boot = false;
    this.installs++;
    say(6, 6);
  }
}

let r: Radio;
let handedBack = 0;
beforeEach(() => {
  r = new Radio();
  handedBack = 0;
  Object.assign(radio, { phase: "connected", kind: "cable", label: "Test radio", model: modelById(0xf8), info: { firmware: "rt880-ui v0.99.0" }, link: r.link, t: r });
  radio.handBack = async (t) => {
    assert.equal(t, r);
    if (radio.phase !== "updating") return; // pulled
    handedBack++;
    radio.phase = "connected";
    Object.assign(radio, { link: r.link });
  };
  Object.assign(U, { stage: "pick", check: null, holding: false, radioFonts: null, error: "", message: "", confirmOther: false, confirmRadio: false, unchecked: null, power: false });
});

test("a file with its fonts, and what the page says of others", () => {
  const c = rt880Check(Buffer.concat([image("f4a1e85"), part("f4a1e85")]));
  assert.deepEqual([c.problems, c.fonts, c.fonts_for, c.blocks], [[], "file", "f4a1e85", 246]);
  assert.deepEqual([rt880Check(image("f4a1e85")).fonts, rt880Check(image(null)).fonts], ["missing", "built-in"]);
  assert.match(rt880Check(Buffer.concat([image("f4a1e85"), part("another")])).problems[0], /another build/);
});

test("an install: the slot image to the bootloader, then the fonts to the firmware; there already the next time", async () => {
  const img = image("f4a1e85");
  await U.pick(file(img, part("f4a1e85")));
  r.busy = 3;
  await U.install();
  assert.equal(U.error, "");
  assert.equal(U.stage, "done");
  assert.ok(Buffer.from(r.sent).equals(img), "the slot's bytes and no more");
  assert.ok(r.good());
  assert.equal(r.erased, 8, "the whole place");
  assert.match(U.message, /^Done: the radio runs rt880-ui v0\.99\.0, read back and the same as the file\. Its channel-name fonts are written, and checked by the radio\.$/);
  assert.deepEqual([U.radioFonts?.good, U.canFonts, radio.phase], [true, false, "connected"]);

  await U.install();
  assert.deepEqual([U.stage, r.installs, r.erased], ["done", 2, 8], "not written again");
  assert.match(U.message, /were there already\.$/);
});

test("a file without fonts installs, and says what that means", async () => {
  await U.pick(file(image("f4a1e85")));
  await U.install();
  assert.deepEqual([U.stage, U.error, r.erased], ["done", "", 0]);
  assert.match(U.message, /no channel-name fonts and the file has none: channel names are in the plain font/);
  assert.equal(U.radioFonts?.good, false);
  assert.equal(U.canFonts, false, "nothing to write");
});

test("an older firmware has them built in: nothing is said or written", async () => {
  r.build = null;
  await U.pick(file(image(null)));
  await U.install();
  assert.deepEqual([U.stage, U.message, r.erased, U.radioFonts], ["done", "Done: the radio runs rt880-ui v0.99.0, read back and the same as the file.", 0, null]);
});

test("fonts that don't go in: the firmware stays, and they go in by themselves later", async () => {
  for (const how of ["stuck", "unplugged", "damaged"] as const) {
    r.mem.fill(0xff);
    radio.phase = "connected";
    [r.breaks, r.installs, r.programmed] = [{ after: 100, how }, 0, 0];
    await U.pick(file(image("f4a1e85"), part("f4a1e85")));
    await U.install();
    assert.equal(U.stage, "failed");
    assert.match(U.error, /^The firmware works, but its channel-name fonts didn't go in \((flash: a write failed|the connection was lost|written, but the radio finds them damaged)\): channel names are in the plain font until they do\./);
    assert.match(U.message, /^Done: the radio runs/);
    assert.ok(!r.good());
    // the cable back in: the page asks, and the fonts can be written alone
    r.breaks = null;
    radio.phase = "connected";
    Object.assign(radio, { link: r.link });
    await U.lookFonts();
    assert.equal(U.canFonts, true);
    await U.installFonts();
    assert.deepEqual([U.stage, U.error, r.installs, r.good()], ["done", "", 1, true]);
    assert.equal(U.message, "Its channel-name fonts are written, and checked by the radio.");
  }
});

test("somebody else's data in the fonts' place is left alone, wherever it is; an older part of ours isn't", async () => {
  for (const at of [0, 40, 5000, 17_300, 32_760]) {
    radio.phase = "connected";
    Object.assign(radio, { link: r.link });
    r.mem.fill(0xff);
    r.mem.write("abc", at);
    const before = Buffer.from(r.mem);
    await U.pick(file(image("f4a1e85"), part("f4a1e85")));
    await U.install();
    assert.deepEqual([U.stage, r.erased, r.programmed], ["failed", 0, 0], `at ${at}`);
    assert.match(U.error, /^The firmware works, but its channel-name fonts didn't go in \(there is something at 0x[0-9a-f]+ that this firmware didn't put there.*Trying again won't change that: please report it/);
    assert.ok(r.mem.equals(before));
    assert.equal(radio.phase, "connected", "the radio is given back");
  }
  r.mem.fill(0xff);
  part("0000000", 11).copy(r.mem);
  await U.installFonts();
  assert.deepEqual([U.stage, U.error, r.good()], ["done", "", true]);
});

test("fonts longer than the new ones, and a stop right after the erase: the next try finds nobody else's", async () => {
  r.mem.fill(0x55);
  r.mem.write("FNMF", 0);
  r.breaks = { after: 0, how: "stuck" };
  await U.pick(file(image("f4a1e85"), part("f4a1e85")));
  await U.install();
  assert.equal(U.stage, "failed");
  r.breaks = null;
  await U.lookFonts();
  await U.installFonts();
  assert.deepEqual([U.stage, U.error, r.good()], ["done", "", true]);
});

test("Stop pressed as the bootloader's last answer comes: nothing is erased", async () => {
  await U.pick(file(image("f4a1e85"), part("f4a1e85")));
  const [write, kinds] = [r.write.bind(r), [] as number[]];
  r.write = async (b: Uint8Array) => {
    kinds.push(b[3]);
    await write(b);
    if (kinds.length === 3) setTimeout(() => U.stop(), 30);
  };
  await U.install();
  assert.deepEqual([U.stage, U.error, U.power], ["failed", "Stopped. Nothing was erased.", false]);
  assert.deepEqual(kinds, [16, 16, 16], "the connect frames and no other");
});

test("another build's fonts are never written to it", async () => {
  await U.pick(file(image("f4a1e85"), part("f4a1e85")));
  r.build = "0000000";
  await U.lookFonts();
  assert.equal(U.canFonts, false);
  await U.installFonts();
  assert.equal(r.erased, 0);
  await U.install(); // (a firmware that isn't the file's can't be, but if it were)
  assert.deepEqual([U.stage, r.erased], ["failed", 0]);
  assert.match(U.error, /another build/);
});

const until = async (f: () => boolean, what: string) => {
  for (let k = 0; k < 2000; k++) {
    if (f()) return;
    await new Promise((ok) => wait(ok, 5));
  }
  assert.fail(`${what}: ${U.stage}, ${U.message} ${U.error}`);
};
const readBack = /^Done: the radio runs rt880-ui v0\.99\.0, read back and the same as the file\./;

test("Recover: a radio still in its bootloader from a stopped install is sent nothing until it was switched off", async () => {
  const img = image("f4a1e85");
  await U.pick(file(img, part("f4a1e85")));
  Object.assign(radio, { phase: "idle" });
  radio.openForUpdate = async () => ((radio.phase = "updating"), r as never);
  [r.boot, r.frames] = [true, 100];
  await U.recover("cable");
  assert.deepEqual([U.stage, radio.phase], ["ready", "idle"], "nothing, not even the cable, before the owner says which radio it is");
  U.confirmRadio = true;
  const going = U.recover("cable");
  await until(() => /Switch it off now/.test(U.message), "told to switch it off");
  await new Promise((ok) => wait(ok, 1500));
  assert.deepEqual([U.stage, r.frames, r.sent.length], ["waiting", 100, 0], "no block to it");
  r.boot = false;
  await until(() => /hold PTT and switch it on/.test(U.message), "told to switch it on");
  r.bootloader();
  await going;
  assert.deepEqual([U.stage, U.error, r.installs], ["done", "", 1]);
  assert.ok(Buffer.from(r.sent).equals(img));
  assert.match(U.message, readBack);
});

test("an install that stops part way: Try again only from a radio switched off and on", async () => {
  const img = image("f4a1e85");
  await U.pick(file(img, part("f4a1e85")));
  r.deafAt = 40;
  await U.install();
  assert.deepEqual([U.stage, U.holding], ["failed", true]);
  assert.match(U.error, /Block 40 of 246 got no answer.*must be switched off/);
  r.deafAt = 999;
  const going = U.again();
  await until(() => /Switch it off now/.test(U.message), "told to switch it off");
  r.boot = false;
  await until(() => /hold PTT and switch it on/.test(U.message), "told to switch it on");
  r.bootloader();
  await going;
  assert.deepEqual([U.stage, U.error, r.installs], ["done", "", 1]);
  assert.ok(Buffer.from(r.sent).equals(img));
});

test("an install the radio didn't read back is never called done; it is once it was, later", async () => {
  for (const same of [true, false]) {
    [r.mute, r.build] = [true, null];
    radio.phase = "connected";
    await U.pick(file(image(null)));
    await U.install();
    assert.equal(U.stage, "done");
    assert.match(U.message, /isn't checked against the file/);
    assert.notEqual(U.unchecked, null);
    await U.lookFonts(); // still no answer
    assert.notEqual(U.unchecked, null);
    r.mute = false;
    if (!same) r.sent[5000] ^= 1;
    await U.lookFonts();
    assert.equal(U.unchecked, null);
    assert.deepEqual([U.stage, U.error], same ? ["done", ""] : ["failed", "The radio's firmware doesn't match the file. Install it again."]);
    assert.match(U.message, same ? /^Done: .*read back, and is the same as the file\.$/ : /isn't checked/);
  }
});

test("a radio slow to come back is read back once it is connected", async () => {
  r.build = null;
  const back = radio.handBack;
  radio.handBack = async () => void (radio.phase = "idle");
  await U.pick(file(image(null)));
  await U.install();
  assert.deepEqual([U.stage, U.unchecked !== null], ["done", true]);
  assert.match(U.message, /^Sent, not checked yet/);
  radio.handBack = back;
  radio.phase = "connected";
  await U.lookFonts();
  assert.deepEqual([U.stage, U.unchecked], ["done", null]);
  assert.match(U.message, /^Done: /);
});
