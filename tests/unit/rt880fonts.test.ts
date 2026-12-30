// The RT-880's channel-name fonts and pages (src/lib/rt880fonts.ts, rt880pages.ts) and the install around them
// (rt880update.svelte.ts): the bootloader gets the slot image alone, the firmware the fonts and the pages, and what is said
// when they are there already, missing, for another build, or don't go in; the cable or the power gone in any of it; Recover
// and Try again; an install not read back. The bootloader and the firmware are models, the firmware's as rt880-ui's
// app/src/fonts.rs, overlay.rs and link.rs answer (its own tests prove those).
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import "./stores.ts";

const core = await import("../../src/lib/core.ts");
await core.loadCore();
const { modelById, rt880Check } = core;
const { Link, RadioError } = await import("../../src/lib/link.ts");
const { radio } = await import("../../src/lib/radio.svelte.ts");
const { rt880update: U } = await import("../../src/lib/rt880update.svelte.ts");
const { FONTS } = await import("../../src/lib/rt880fonts.ts");
const { PAGES } = await import("../../src/lib/rt880pages.ts");

// the wait for a new firmware to start: this one is up at once
const { setTimeout: wait } = globalThis;
globalThis.setTimeout = ((f: () => void, ms = 0) => wait(f, ms / 50)) as typeof setTimeout;

const SLOT = 251_904;
const AT = 0x0f4000;
const ROOM = 0x8000;
const PAT = 0x3dd000;
const PROOM = 0x22000;
/** The pages' second place, for what the first has no room for. */
const PAT2 = 0x343000;
const PROOM2 = 0xf000;
/** And the third, for what the second has none for: where v0.89 had all of its own. */
const PAT3 = 0x0c6000;
const PROOM3 = 0xc000;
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
function part(build: string, seed = 7, length = 17_211) {
  const body = Buffer.from(Uint8Array.from({ length }, (_, i) => (i * seed) >> 3));
  return Buffer.concat([Buffer.from("FNMF\x01\0\0\0"), build16(build), u32(body.length, crc32(body)), body]);
}
/** The build an image's pages must be for: its own CRC-32. */
const stamp = (img: Buffer) => img.readUInt32LE(SLOT - 16);
const SIZES = Array.from({ length: 16 }, (_, i) => 1500 + ((i * 619) % 1900));
/** The pages' part as rt880-ui's build writes it: a table (the build, the page's CRC-32, where, how long), then the pages. */
const pages = (build: number, sizes = SIZES) => places(build, sizes, 0)[0];
/** The same with the last `last` of them in the third place and `more` before those in the second: the first's part, then the
 *  second's and the third's with their heads. `base`: another place for the first (v0.89's). */
function places(build: number, sizes = SIZES, more = 5, last = 0, base = PAT) {
  const [table, first, second, third] = [[] as Buffer[], [] as Buffer[], [] as Buffer[], [] as Buffer[]];
  const at = [base + 16 * sizes.length, PAT2 + 24, PAT3 + 24];
  sizes.forEach((n, k) => {
    const p = Buffer.from(Uint8Array.from({ length: n }, (_, i) => (i * 41) ^ n ^ (i >> 6)));
    const to = +(k >= sizes.length - more - last) + +(k >= sizes.length - last);
    table.push(u32(build, crc32(p), at[to], n));
    [first, second, third][to].push(p, Buffer.alloc(-n & 3, 0xff));
    at[to] += (n + 3) & ~3;
  });
  const far = (a: number, p: Buffer[]) => {
    const b = Buffer.concat(p);
    return b.length ? Buffer.concat([Buffer.from("RT880PG2"), u32(build, a, b.length, crc32(b)), b]) : b;
  };
  return [Buffer.concat([...table, ...first]), far(PAT2, second), far(PAT3, third)];
}
/** An older build's, longer than those. */
const OLDER = pages(0x1234_5678, Array(17).fill(2700));
const framed = (p: Buffer) => Buffer.concat([Buffer.from("RT880PGS"), u32(p.length, crc32(p)), p]);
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
  /** Its pages: the build they must be for, how many; null: a firmware before v0.89. */
  pages: { build: number; count: number } | null = null;
  pmem = Buffer.alloc(PROOM, 0xff);
  pmem2 = Buffer.alloc(PROOM2, 0xff);
  pmem3 = Buffer.alloc(PROOM3, 0xff);
  /** It runs v0.89: the third place is the only one it knows. */
  old = false;
  installs = 0;
  erases: number[] = [];
  programmed = 0;
  get erased() {
    return this.erases.length;
  }
  /** What the page said at each write. */
  said: string[] = [];
  /** So many writes are answered "busy" (PTT held). */
  busy = 0;
  /** So many times it is asked for its pages, too. */
  busyAsk = 0;
  /** The power goes in this write (from 1 on), leaving it half done, or the cable right after it. */
  stops: { at: number; how: "power" | "cable" } | null = null;
  private gone = false;
  private there() {
    if (this.gone) throw new Error("not connected");
  }
  /** Connected again after that. */
  back() {
    [this.gone, this.stops] = [false, null];
    radio.phase = "connected";
    Object.assign(radio, { link: this.link });
  }
  /** From this many programs on: one that doesn't take, the cable pulled, or a byte lost with nobody the wiser. */
  breaks: { after: number; how: "stuck" | "unplugged" | "damaged" } | null = null;
  /** It answers DATA_READ's CRC (v0.90 on); how often it was asked for one, and for bytes. */
  crc = true;
  crcs = 0;
  reads = 0;
  link = Object.assign(Object.create(Link.prototype) as InstanceType<typeof Link>, {
    ask: async (ty: number, p: Uint8Array = new Uint8Array()) => (this.there(), this.answer(ty, Buffer.from(p))),
    dataRead: async (a: number, n: number) => {
      this.there();
      this.reads++;
      assert.ok(n >= 1 && n <= 232);
      // (any place can be read, not written: v0.106's fonts are looked for there, rt880block.ts; none here)
      if (a === 0x3a3000) return new Uint8Array(n).fill(0xff);
      const [mem, i] = this.area(a, n);
      return new Uint8Array(mem.subarray(i, i + n));
    },
    dataCrc: async (a: number, n: number) => {
      this.there();
      this.crcs++;
      if (!this.crc) throw new RadioError(0x61, 3);
      const [mem, i] = this.area(a, n);
      return crc32(mem.subarray(i, i + n));
    },
    data: async (ty: number, p: Uint8Array) => {
      for (;;) {
        this.there();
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

  goodPages() {
    let n = 0;
    for (let k = 0; k < this.pages!.count; k++) {
      const [b, crc, a, len] = [0, 4, 8, 12].map((i) => (this.old ? this.pmem3 : this.pmem).readUInt32LE(16 * k + i));
      if (b !== this.pages!.build) continue;
      const [mem, at] = a >= PAT ? [this.pmem, a - PAT] : a >= PAT2 ? [this.pmem2, a - PAT2] : [this.pmem3, a - PAT3];
      if (at >= 0 && at + len <= mem.length && crc32(mem.subarray(at, at + len)) === crc) n++;
    }
    return n;
  }

  /** The flash that `n` bytes at `a` are in, and where in it. */
  private area(a: number, n: number): [Buffer, number] {
    if (this.pages && !this.old && a >= PAT && a + n <= PAT + PROOM) return [this.pmem, a - PAT];
    if (this.pages && !this.old && a >= PAT2 && a + n <= PAT2 + PROOM2) return [this.pmem2, a - PAT2];
    if (this.pages && a >= PAT3 && a + n <= PAT3 + PROOM3) return [this.pmem3, a - PAT3];
    assert.ok(a >= AT && a + n <= AT + ROOM, "its own areas alone");
    return [this.mem, a - AT];
  }

  private answer(ty: number, p: Buffer): { status: number; rest: Uint8Array } {
    const ok = (rest: Uint8Array = new Uint8Array()) => ({ status: 0, rest: new Uint8Array(rest) });
    const no = (status: number, why = "") => ({ status, rest: new TextEncoder().encode(why) });
    if (ty === 0x21) return this.bootloader(), ok();
    if (ty === 0x7e) return this.mute ? no(3) : ok(u32(crc32(Buffer.from(this.sent))));
    if (ty === 0x61 && p.equals(Buffer.from([0x80]))) return this.build === null ? no(3) : ok(Buffer.concat([Buffer.from([+this.good()]), u32(AT, ROOM), build16(this.build)]));
    if (ty === 0x61 && p.equals(Buffer.from([0x81]))) {
      if (!this.pages) return no(3);
      if (this.busyAsk) return this.busyAsk--, no(7);
      return ok(Buffer.concat([Buffer.from([this.goodPages(), this.pages.count]), u32(this.old ? PAT3 : PAT, this.old ? PROOM3 : PROOM, this.pages.build)]));
    }
    if (ty === 0x61 && p.equals(Buffer.from([0x82]))) return this.pages && !this.old ? ok(u32(PAT2, PROOM2, PAT3, PROOM3)) : no(3);
    assert.equal(ty, 0x62, "nothing else is asked");
    if (this.busy) return this.busy--, no(7);
    this.said.push(U.message);
    const [op, at, d] = [p[0], p.readUInt32LE(1), p.subarray(5)];
    const [mem, a] = this.area(at, op === 0 ? 4096 : d.length);
    const last = this.erased + this.programmed + 1 === this.stops?.at;
    const half = last && this.stops!.how === "power";
    if (last) [this.gone, radio.phase] = [true, "idle"];
    if (op === 0) {
      assert.ok(a % 4096 === 0 && d.length === 0);
      for (let i = 0; i < 4096; i++) mem[a + i] = half ? (i * 97) ^ (i >> 3) : 0xff;
      this.erases.push(at);
      this.there();
      return ok();
    }
    assert.ok(op === 1 && d.length > 0 && d.length <= 64 && a >> 8 === (a + d.length - 1) >> 8);
    if (this.breaks && this.programmed >= this.breaks.after) {
      if (this.breaks.how === "stuck") return no(9, "flash: a write failed");
      if (this.breaks.how === "unplugged") radio.phase = "idle"; // what the store does when the cable goes
      else d[0] ^= 0x80;
    }
    this.programmed++;
    d.subarray(0, half ? d.length >> 1 : d.length).forEach((v, i) => (mem[a + i] &= v));
    this.there();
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
  Object.assign(U, { stage: "pick", check: null, holding: false, radioHas: {}, error: "", message: "", confirmOther: false, confirmRadio: false, unchecked: null, old: null, copied: null, power: false });
});

test("a file with its fonts, and what the page says of others", () => {
  const c = rt880Check(Buffer.concat([image("f4a1e85"), part("f4a1e85")]));
  assert.deepEqual([c.problems, c.fonts, c.fonts_for, c.blocks], [[], "file", "f4a1e85", 246]);
  assert.deepEqual([rt880Check(image("f4a1e85")).fonts, rt880Check(image(null)).fonts], ["missing", "built-in"]);
  assert.match(rt880Check(Buffer.concat([image("f4a1e85"), part("another")])).problems[0], /another build/);
});

test("a file with pages after its fonts: theirs must be this image's, whole and undamaged", () => {
  const img = image("f4a1e85");
  const p = pages(stamp(img));
  const check = (...more: Buffer[]) => rt880Check(Buffer.concat([img, part("f4a1e85"), ...more]));
  const c = check(framed(p));
  assert.deepEqual([c.problems, c.fonts, c.pages_for, c.blocks], [[], "file", stamp(img).toString(16).toUpperCase().padStart(8, "0"), 246]);
  assert.equal(check().pages_for, null);
  assert.deepEqual(check(framed(p).subarray(0, -1)).problems, ["its screens are cut short"]);
  assert.deepEqual(check(framed(OLDER)).problems, ["its screens are for another build of the firmware"]);
  const d = framed(p);
  d[9000] ^= 1;
  assert.deepEqual(check(d).problems, ["its screens are damaged"]);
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
  assert.deepEqual(r.erases, [AT], "all of it was blank: its first sector alone");
  assert.match(U.message, /^Done: the radio runs rt880-ui v0\.99\.0, read back and the same as the file\. Its channel-name fonts are written, and checked by the radio\.$/);
  assert.deepEqual([U.radioHas.fonts?.good, U.canParts, radio.phase], [true, false, "connected"]);

  await U.install();
  assert.deepEqual([U.stage, r.installs, r.erased], ["done", 2, 1], "not written again");
  assert.match(U.message, /were there already\.$/);
});

test("a file without fonts installs, and says what that means", async () => {
  await U.pick(file(image("f4a1e85")));
  await U.install();
  assert.deepEqual([U.stage, U.error, r.erased], ["done", "", 0]);
  assert.match(U.message, /no channel-name fonts and the file has none: channel names are in the plain font/);
  assert.equal(U.radioHas.fonts?.good, false);
  assert.equal(U.canParts, false, "nothing to write");
});

test("an older firmware has them built in: nothing is said or written", async () => {
  r.build = null;
  await U.pick(file(image(null)));
  await U.install();
  assert.deepEqual([U.stage, U.message, r.erased, U.radioHas.fonts], ["done", "Done: the radio runs rt880-ui v0.99.0, read back and the same as the file.", 0, null]);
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
    await U.lookParts();
    assert.equal(U.canParts, true);
    await U.installParts();
    assert.deepEqual([U.stage, U.error, r.installs, r.good()], ["done", "", 1, true]);
    assert.equal(U.message, "Its channel-name fonts are written, and checked by the radio.");
  }
});

test("somebody else's data in the fonts' place is left alone, wherever it is after the first sector; an older part of ours isn't", async () => {
  for (const [at, crc] of [4096, 5000, 17_300, 32_760].flatMap((a) => [[a, true], [a, false]] as const)) {
    r.crc = crc;
    radio.phase = "connected";
    Object.assign(radio, { link: r.link });
    r.mem.fill(0xff);
    r.mem.write("abc", at);
    const before = Buffer.from(r.mem);
    await U.pick(file(image("f4a1e85"), part("f4a1e85")));
    await U.install();
    assert.deepEqual([U.stage, r.erased, r.programmed], ["failed", 0, 0], `at ${at}`);
    assert.match(U.error, /^The firmware works, but its channel-name fonts didn't go in \(there is already some data where they go\): channel names are in the plain font\. See below\.$/);
    assert.ok(r.mem.equals(before));
    assert.equal(radio.phase, "connected", "the radio is given back");
    assert.deepEqual([U.old!.these, [...U.old!.at]], [["its channel-name fonts"], [AT + Math.floor(at / 4096) * 4096]]);
  }
  r.mem.fill(0xff);
  part("0000000", 11).copy(r.mem);
  await U.installParts();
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
  await U.lookParts();
  await U.installParts();
  assert.deepEqual([U.stage, U.error, r.good()], ["done", "", true]);
});

/** A radio whose firmware has pages, and the file it came in. */
function withPages() {
  const img = image("f4a1e85");
  const f = { img, fonts: part("f4a1e85"), pages: pages(stamp(img)) };
  r.pages = { build: stamp(img), count: 16 };
  return { ...f, file: file(img, f.fonts, framed(f.pages)) };
}
const areas = (f: { fonts: Buffer; pages: Buffer }) => {
  assert.ok(r.mem.subarray(0, f.fonts.length).equals(f.fonts) && r.mem.subarray(f.fonts.length).every((b) => b === 0xff), "the fonts, and nothing left after them");
  assert.ok(r.pmem.subarray(0, f.pages.length).equals(f.pages) && r.pmem.subarray(f.pages.length).every((b) => b === 0xff), "the pages, and nothing left after them");
  assert.deepEqual([r.good(), r.goodPages()], [true, 16]);
};
const sectors = (at: number, n: number) => Array.from({ length: n }, (_, i) => at + 4096 * (n - 1 - i));

test("a blank place is known by its CRC, a sector a question; a firmware without that is asked for the bytes", async () => {
  for (const crc of [true, false]) {
    const f = withPages();
    for (const m of [r.mem, r.pmem]) m.fill(0xff);
    [r.crc, r.crcs, r.reads] = [crc, 0, 0];
    await U.pick(f.file);
    await U.lookParts();
    await U.installParts();
    areas(f);
    // (and each look at the radio, two of them, asks whether the voice prompts are there)
    assert.deepEqual([r.crcs, r.reads], [7 + 33 + 2, 2 + 4 + (crc ? 0 : 40 * 18 + 2)], "7 sectors of the fonts' place and 33 of the pages'");
  }
});

test("an install with pages: after the fonts, a radio that transmits waited out; nothing is written the next time", async () => {
  const f = withPages();
  await U.pick(f.file);
  [r.busy, r.busyAsk] = [3, 3];
  await U.install();
  assert.deepEqual([U.stage, U.error], ["done", ""]);
  assert.ok(Buffer.from(r.sent).equals(f.img), "the slot's bytes and no more");
  areas(f);
  assert.deepEqual(r.erases, [AT, PAT], "blank: the first sector of each alone");
  assert.match(U.message, /read back and the same as the file\. Its channel-name fonts are written, and checked by the radio\. Its screens are written, and checked by the radio\.$/);
  assert.ok(r.said.some((s) => /^Writing some of its screens: 120 of 6\d\d$/.test(s)));
  assert.deepEqual([U.radioHas.pages?.good, U.canParts, handedBack], [true, false, 2], "one time for the image, one for both");

  const n = r.erased + r.programmed;
  await U.install();
  assert.deepEqual([U.stage, r.installs, r.erased + r.programmed], ["done", 2, n], "not written again");
  assert.match(U.message, /fonts were there already\. Its screens were there already\.$/);

  // over an older build's, longer: the whole of both places, the first sectors last
  r.erases = [];
  part("0000000", 11, 30_000).copy(r.mem);
  OLDER.copy(r.pmem);
  await U.install();
  assert.deepEqual([U.stage, U.error, r.erases], ["done", "", [...sectors(AT, 8), ...sectors(PAT, 34)]]);
  areas(f);
});

test("the cable or the power gone in any of it, on a first install and over older ones: written by themselves afterwards", async () => {
  const f = withPages();
  await U.pick(f.file);
  for (const older of [false, true]) {
    const before = () => {
      for (const m of [r.mem, r.pmem]) m.fill(0xff);
      if (older) part("0000000", 11, 30_000).copy(r.mem), OLDER.copy(r.pmem);
      [r.erases, r.programmed] = [[], 0];
    };
    before();
    await U.lookParts();
    await U.installParts();
    const all = r.erased + r.programmed;
    const fonts = (older ? 8 : 1) + Math.ceil(f.fonts.length / 64);
    areas(f);
    for (let at = 1; at <= all; at++) {
      if (at % 53 && at > 12 && Math.abs(at - fonts) > 16 && at !== all) continue; // the starts, the ends and some between
      for (const how of ["power", "cable"] as const) {
        before();
        await U.lookParts();
        r.stops = { at, how };
        await U.installParts();
        const what = `${older ? "older" : "blank"}, ${how} at ${at} of ${all}`;
        assert.equal(U.stage, "failed", what);
        assert.match(U.error, at <= fonts ? /fonts didn't go in \(the connection was lost\).* And some of its screens didn't go in/ : /^The firmware works, but some of its screens didn't go in \(the connection was lost\): they say "Page missing" until they do\. Once/, what);
        r.back();
        await U.lookParts();
        assert.equal(U.canParts, !(r.good() && r.goodPages() === 16), what);
        await U.installParts();
        areas(f);
        assert.ok(!U.canParts && !U.lacks(FONTS) && !U.lacks(PAGES), what);
      }
    }
  }
});

test("an older, longer part there and the power gone in the erase of its first sector: the install done again goes in", async () => {
  const f = withPages();
  // (the areas' last erases: 8 sectors of fonts, 34 of pages)
  for (const at of [8, PROOM / 4096]) {
    r.back();
    (at === 8 ? part("0000000", 11, 30_000) : f.fonts).copy(r.mem.fill(0xff));
    OLDER.copy(r.pmem.fill(0xff));
    [r.erases, r.programmed, r.stops] = [[], 0, { at, how: "power" }];
    await U.pick(f.file);
    await U.install();
    assert.deepEqual([U.stage, r.erases.at(-1)], ["failed", at === 8 ? AT : PAT]);
    const m = at === 8 ? r.mem : r.pmem;
    assert.ok(m.subarray(0, 4096).some((b) => b !== 0xff) && m.subarray(4096).every((b) => b === 0xff), "noise, and nothing after it");
    r.back();
    await U.install();
    assert.deepEqual([U.stage, U.error], ["done", ""]);
    areas(f);
  }
});

test("somebody else's data in the pages' place, or the fonts': left alone, and the other goes in", async () => {
  const f = withPages();
  for (const [other, own, at] of [["pages", "fonts", PAT + 4096], ["pages", "fonts", PAT + 30_000], ["pages", "fonts", PAT + PROOM - 1], ["fonts", "pages", AT + 5000]] as const) {
    r.back();
    for (const m of [r.mem, r.pmem]) m.fill(0xff);
    const m = other === "pages" ? r.pmem : r.mem;
    m[at - (other === "pages" ? PAT : AT)] = 0x41;
    const before = Buffer.from(m);
    r.erases = [];
    await U.pick(f.file);
    await U.install();
    assert.deepEqual([U.stage, r.erases], ["failed", [own === "fonts" ? AT : PAT]], other);
    assert.ok(m.equals(before));
    assert.deepEqual([r.good(), r.goodPages()], own === "fonts" ? [true, 0] : [false, 16]);
    assert.match(U.message, own === "fonts" ? /fonts are written, and checked by the radio\.$/ : /screens are written, and checked by the radio\.$/);
    assert.match(U.error, other === "pages" ? /^The firmware works, but some of its screens didn't go in \(there is already some data where they go\): they say "Page missing"\. See below\.$/ : /^The firmware works, but its channel-name fonts didn't go in \(there is already some data where they go\): channel names are in the plain font\. See below\.$/);
    assert.equal(radio.phase, "connected", "the radio is given back");
  }
});

/** The browser's save dialog: what was saved, or closed. */
function dialog(how: "save" | "cancel" | "full") {
  const saved: Blob[] = [];
  (globalThis as unknown as { window: unknown }).window = {
    showSaveFilePicker: async (o: { suggestedName: string }) => {
      if (how === "cancel") throw Object.assign(new Error("closed"), { name: "AbortError" });
      const write = async (b: Blob) => {
        if (how === "full") throw new Error("the disk is full");
        saved.push(b);
      };
      return { name: o.suggestedName, createWritable: async () => ({ write, close: async () => {} }), remove: async () => {} };
    },
  };
  return saved;
}

test("data that is there already: a copy first, then replaced, and only what was copied", async () => {
  const f = withPages();
  try {
    // three blocks of the pages' place, its first too, and one of the fonts'
    const put = () => {
      for (const m of [r.mem, r.pmem]) m.fill(0xff);
      for (const a of [0, 0x3000, 0x3ffe]) r.pmem.write("ab", a);
      r.mem.write("cd", 0x5000);
      [r.erases, r.programmed] = [[], 0];
    };
    put();
    const was = Buffer.concat([r.mem.subarray(0x5000, 0x6000), r.pmem.subarray(0, 0x1000), r.pmem.subarray(0x3000, 0x4000)]);
    await U.pick(f.file);
    await U.install();
    assert.deepEqual([U.stage, r.erases, [...U.old!.at], U.copied], ["failed", [], [AT + 0x5000, PAT, PAT + 0x3000], null]);
    const error = U.error;
    // not without the copy: not asked for, closed, or not written
    await U.replaceOld();
    dialog("cancel");
    await U.saveOld();
    assert.deepEqual([U.stage, U.error, U.copied], ["failed", error, null]);
    dialog("full");
    await U.saveOld();
    assert.deepEqual([U.stage, U.copied], ["failed", null]);
    assert.match(U.error, /^The copy couldn't be saved \(the disk is full\)\. Nothing was changed on the radio\.$/);
    await U.replaceOld();
    assert.deepEqual([r.erases, r.programmed], [[], 0]);
    // "Write what is missing" says the same again
    await U.installParts();
    assert.deepEqual([U.error, r.erases, U.old!.at.length], [error, [], 3]);
    const saved = dialog("save");
    await U.saveOld();
    assert.equal(U.copied!.status, "saved");
    assert.match(U.copied!.status === "saved" ? U.copied!.name : "", /^rt880-old-data-.*\.json$/);
    const j = JSON.parse(await saved[0].text()) as { format: string; blocks: { at: string; data: string }[] };
    assert.equal(j.format, "rt880-old-data");
    assert.deepEqual(j.blocks.map((b) => +b.at), [AT + 0x5000, PAT, PAT + 0x3000]);
    assert.ok(Buffer.concat(j.blocks.map((b) => Buffer.from(b.data, "hex"))).equals(was));
    // something that wasn't there when it was copied: not over that
    r.pmem.write("ef", 0x9000);
    await U.replaceOld();
    assert.deepEqual([U.stage, r.goodPages(), [...U.old!.at]], ["failed", 0, [PAT, PAT + 0x3000, PAT + 0x9000]]);
    assert.ok(r.good(), "the fonts' was copied whole");
    await U.saveOld();
    await U.replaceOld();
    assert.deepEqual([U.stage, U.error, U.old, U.copied], ["done", "", null, null]);
    areas(f);
    // the radio unplugged: nothing said about it is kept for the next
    put();
    await U.lookParts();
    await U.installParts();
    await U.saveOld();
    U.forget();
    await U.replaceOld();
    assert.deepEqual([U.old, U.copied, r.erases], [null, null, []]);
  } finally {
    delete (globalThis as unknown as { window?: unknown }).window;
  }
});

test("the power or the cable gone while old data is replaced: the next try asks for what is left, or finishes", async () => {
  const f = withPages();
  try {
    dialog("save");
    await U.pick(f.file);
    for (const at of [1, 2, 20, 30, 31, 32, 33, 34, 35, 36, 37, 60, 400])
      for (const how of ["power", "cable"] as const) {
        r.back();
        f.fonts.copy(r.mem.fill(0xff));
        r.pmem.fill(0xff);
        for (const a of [0x3000, 0x9000, PROOM - 9]) r.pmem.write("stored", a);
        [r.erases, r.programmed] = [[], 0];
        await U.lookParts();
        await U.installParts();
        await U.saveOld();
        r.stops = { at, how };
        await U.replaceOld();
        assert.deepEqual([U.stage, U.old], ["failed", null], `${how} at ${at}`);
        r.back();
        U.forget();
        await U.lookParts();
        await U.installParts();
        if (U.stage !== "done") {
          assert.ok(U.old, `${how} at ${at}: ${U.error}`);
          await U.saveOld();
          await U.replaceOld();
        }
        assert.deepEqual([U.stage, U.error], ["done", ""], `${how} at ${at}`);
        areas(f);
      }
  } finally {
    delete (globalThis as unknown as { window?: unknown }).window;
  }
});

/** A radio whose firmware has pages in two places, and the file it came in. */
function inTwo() {
  const f = withPages();
  const [first, second] = places(stamp(f.img));
  return { ...f, first, second, file: file(f.img, f.fonts, framed(first), second) };
}
const both = (f: { first: Buffer; second: Buffer }) => {
  for (const [m, p] of [[r.pmem, f.first], [r.pmem2, f.second]]) assert.ok(m.subarray(0, p.length).equals(p) && m.subarray(p.length).every((b) => b === 0xff), "the pages, and nothing left after them");
  assert.equal(r.goodPages(), 16);
};
/** An older build's, longer in both places. */
const OLD2 = places(0x1234_5678, Array(28).fill(4000), 9);

test("pages for two places: the check of the file", () => {
  const f = inTwo();
  const check = (...more: Buffer[]) => rt880Check(Buffer.concat([f.img, f.fonts, ...more]));
  assert.deepEqual([check(framed(f.first), f.second).problems, check(framed(f.first), f.second).pages_more, check(framed(f.pages)).pages_more], [[], [PAT2], []]);
  assert.deepEqual(check(framed(f.first)).problems, ["its screens and their list don't belong together"]);
  assert.deepEqual(check(framed(f.first), f.second.subarray(0, -1)).problems, ["its screens are cut short"]);
});

test("pages for two places: both written, known for its own by the next, and one that needs the first alone leaves the second", async () => {
  const f = inTwo();
  await U.pick(f.file);
  await U.install();
  assert.deepEqual([U.stage, U.error, r.erases], ["done", "", [AT, PAT, PAT2]]);
  both(f);
  const n = r.erased + r.programmed;
  await U.install();
  assert.deepEqual([U.stage, r.erased + r.programmed], ["done", n], "there already");
  // an older build's in both: all of both is erased
  [r.erases] = [[]];
  OLD2[0].copy(r.pmem.fill(0xff)), OLD2[1].copy(r.pmem2.fill(0xff));
  await U.install();
  assert.deepEqual([U.stage, r.erases], ["done", [...sectors(PAT, 34), ...sectors(PAT2, 15)]]);
  both(f);
  [r.erases] = [[]];
  const was = Buffer.from(r.pmem2);
  await U.pick(file(f.img, f.fonts, framed(pages(stamp(f.img)))));
  await U.lookParts();
  r.pmem[5000] ^= 1;
  await U.install();
  assert.deepEqual([U.stage, r.erases, r.pmem2.equals(was), r.goodPages()], ["done", sectors(PAT, 34), true, 16]);
});

test("pages for two places: the power gone in any erase of either, or the write after one: they go in the next time", async () => {
  const f = inTwo();
  await U.pick(f.file);
  for (const older of [false, true]) {
    const before = () => {
      for (const m of [r.pmem, r.pmem2]) m.fill(0xff);
      f.fonts.copy(r.mem.fill(0xff));
      if (older) OLD2[0].copy(r.pmem), OLD2[1].copy(r.pmem2);
      [r.erases, r.programmed] = [[], 0];
    };
    const first = (older ? 34 : 1) + Math.ceil(f.first.length / 64);
    const second = (older ? 15 : 1) + Math.ceil(f.second.length / 64);
    const ends = [1, 2, 3, 33, 34, 35, 36, 200, first - 1, first, first + 1, first + 2, first + 14, first + 15, first + 16, first + 17, first + 60, first + second];
    for (const at of ends) {
      before();
      await U.lookParts();
      r.stops = { at, how: "power" };
      await U.installParts();
      assert.equal(U.stage, "failed", `${older ? "older" : "blank"}, at ${at}`);
      r.back();
      await U.lookParts();
      await U.installParts();
      assert.deepEqual([U.stage, U.error], ["done", ""], `${older ? "older" : "blank"}, at ${at}`);
      both(f);
    }
  }
});

test("somebody else's data in the second place, its first sector too: neither place is written", async () => {
  const f = inTwo();
  for (const [mem, at] of [[r.pmem2, 0], [r.pmem2, 5000], [r.pmem2, PROOM2 - 1], [r.pmem, 4096]] as const) {
    r.back();
    for (const m of [r.pmem, r.pmem2]) m.fill(0xff);
    f.fonts.copy(r.mem);
    mem[at] = 0x41;
    [r.erases, r.programmed] = [[], 0];
    await U.pick(f.file);
    await U.install();
    assert.deepEqual([U.stage, r.erases, r.programmed], ["failed", [], 0], `${at}`);
    assert.match(U.error, /some of its screens didn't go in \(there is already some data where they go\)/);
    assert.equal(U.old!.at.length, 1);
  }
});

/** A radio whose firmware has pages in all three places, and the file it came in. */
function inThree() {
  const f = withPages();
  const [first, second, third] = places(stamp(f.img), SIZES, 4, 3);
  return { ...f, first, second, third, file: file(f.img, f.fonts, framed(first), second, third) };
}
/** v0.89's own, and a file with them. */
const V089 = places(0x0000_0089, Array(16).fill(2700), 0, 0, PAT3)[0];
const all = (f: { first: Buffer; second: Buffer; third: Buffer }) => {
  both(f);
  assert.ok(r.pmem3.subarray(0, f.third.length).equals(f.third) && r.pmem3.subarray(f.third.length).every((b) => b === 0xff), "and the third's");
};

test("pages for three places, over v0.89's in the third: that one is written last, once the others are right", async () => {
  const f = inThree();
  await U.pick(f.file);
  assert.deepEqual([U.check!.problems, U.check!.pages_more], [[], [PAT2, PAT3]]);
  const before = (old: Buffer[]) => {
    for (const m of [r.pmem, r.pmem2, r.pmem3]) m.fill(0xff);
    f.fonts.copy(r.mem.fill(0xff));
    old.forEach((p, i) => p.copy([r.pmem, r.pmem2, r.pmem3][i]));
    [r.erases, r.programmed] = [[], 0];
  };
  for (const old of [[], [Buffer.alloc(0), Buffer.alloc(0), V089], places(0x1234_5678, Array(36).fill(4000), 9, 6)]) {
    before(old);
    await U.lookParts();
    await U.installParts();
    assert.deepEqual([U.stage, U.error], ["done", ""]);
    all(f);
    const total = r.erased + r.programmed;
    assert.deepEqual(r.erases.filter((a) => a < PAT2), old.length ? sectors(PAT3, 12) : [PAT3]);
    // the power gone: v0.89's is whole until the third is begun, and all goes in the next time
    const third = (old.length ? 12 : 1) + Math.ceil(f.third.length / 64);
    for (const at of [1, 2, 200, total - third - 1, total - third, total - third + 1, total - third + 2, total - third + 11, total - third + 12, total - third + 13, total - third + 14, total - 1, total]) {
      before(old);
      await U.lookParts();
      r.stops = { at, how: "power" };
      await U.installParts();
      const what = `${old.length}, at ${at} of ${total}`;
      assert.equal(U.stage, "failed", what);
      if (old.length && at <= total - third) assert.ok(r.pmem3.subarray(0, old[2].length).equals(old[2]), what);
      r.back();
      await U.lookParts();
      await U.installParts();
      assert.deepEqual([U.stage, U.error], ["done", ""], what);
      all(f);
    }
  }
  // the second's go bad once written: the third isn't begun
  before([Buffer.alloc(0), Buffer.alloc(0), V089]);
  await U.lookParts();
  const ask = r.link.ask;
  r.link.ask = async (ty: number, p?: Uint8Array) => {
    if (ty === 0x61 && p?.length === 1 && p[0] === 0x81 && r.programmed) r.pmem2[1000] ^= 1;
    return ask(ty, p);
  };
  await U.installParts();
  r.link.ask = ask;
  assert.match(U.error, /some of its screens didn't go in \(written, but the radio finds them damaged\)/);
  assert.ok(r.pmem3.subarray(0, V089.length).equals(V089) && !r.erases.includes(PAT3));
  // one that needs two leaves it alone
  const two = inTwo();
  before([Buffer.alloc(0), Buffer.alloc(0), V089]);
  await U.pick(two.file);
  await U.install();
  both(two);
  assert.ok(r.pmem3.subarray(0, V089.length).equals(V089));
});

test("back to v0.89: its pages go over a later version's in the third place, and the others are left", async () => {
  const f = inThree();
  const img = image("f4a1e85");
  const own = places(stamp(img), Array(16).fill(2700), 0, 0, PAT3)[0];
  const v089 = file(img, f.fonts, framed(own));
  for (const there of [f.third, V089, Buffer.alloc(0)]) {
    for (const at of [0, 1, 5, 11, 12, 13, 14, 20, 500]) {
      r.back();
      r.old = true;
      for (const m of [r.pmem, r.pmem2, r.pmem3]) m.fill(0xff);
      there.copy(r.pmem3), f.fonts.copy(r.mem);
      [r.erases, r.programmed] = [[], 0];
      if (at) r.stops = { at, how: "power" };
      await U.pick(v089);
      await U.lookParts();
      await U.installParts();
      if (at) {
        assert.equal(U.stage, "failed", `${there.length}, at ${at}`);
        r.back();
        await U.lookParts();
        await U.installParts();
      }
      assert.deepEqual([U.stage, U.error, r.goodPages()], ["done", "", 16], `${there.length}, at ${at}`);
      assert.ok(r.pmem3.subarray(0, own.length).equals(own));
    }
  }
  r.old = false;
});

test("a stop anywhere in the third place, then v0.89 again, and up again: each knows what the other left", async () => {
  const f = inThree();
  const own = places(stamp(f.img), Array(16).fill(2700), 0, 0, PAT3)[0];
  const v089 = file(f.img, f.fonts, framed(own));
  const third = 12 + Math.ceil(f.third.length / 64);
  let total = 0;
  const go = async (old: boolean, what: File, at = 0) => {
    r.back();
    [r.old, r.erases, r.programmed] = [old, [], 0];
    if (at) r.stops = { at, how: "power" };
    await U.pick(what);
    await U.lookParts();
    // (stopped in the erase of a sector v0.89's don't reach: they are all there still)
    const whole = r.goodPages() === 16;
    await U.installParts();
    assert.equal(U.stage, at ? "failed" : whole ? "ready" : "done", `${old}, at ${at} of ${total}: ${U.error}`);
  };
  for (const k of [0, ...Array.from({ length: 20 }, (_, i) => third - i), 50, 20, 2, 1]) {
    for (const m of [r.pmem, r.pmem2, r.pmem3]) m.fill(0xff);
    own.copy(r.pmem3), f.fonts.copy(r.mem);
    await go(false, f.file, k && total - k + 1);
    if (!k) total = r.erased + r.programmed;
    await go(true, v089);
    assert.ok(r.goodPages() === 16 && r.pmem3.subarray(0, own.length).equals(own), `${k} before the end`);
    await go(false, f.file);
    all(f);
  }
  r.old = false;
});

test("somebody else's data in the third place: none of them is written", async () => {
  const f = inThree();
  for (const at of [0, 8, 24, 5000, PROOM3 - 1]) {
    r.back();
    for (const m of [r.pmem, r.pmem2, r.pmem3]) m.fill(0xff);
    f.fonts.copy(r.mem);
    r.pmem3[at] = 0x41;
    [r.erases, r.programmed] = [[], 0];
    await U.pick(f.file);
    await U.install();
    assert.deepEqual([U.stage, r.erases, r.programmed], ["failed", [], 0], `${at}`);
    assert.match(U.error, /some of its screens didn't go in \(there is already some data where they go\)/);
    assert.deepEqual([...U.old!.at], [PAT3 + Math.floor(at / 4096) * 4096]);
  }
});

test("a firmware with pages and a file without them: installed, and said; its own file puts them in", async () => {
  const f = withPages();
  await U.pick(file(f.img, f.fonts));
  await U.install();
  assert.deepEqual([U.stage, U.error, r.erases], ["done", "", [AT]]);
  assert.match(U.message, /Some of its screens can't be opened and the file has none: they say "Page missing"\. Install the build's own file to put them in\.$/);
  assert.deepEqual([U.lacks(PAGES), U.canParts], [true, false], "nothing to write");
  // another build's are never written to it, its own are; the radio transmitting as it is asked isn't one without them
  r.busyAsk = 2;
  await U.lookParts();
  const other = image("0000000");
  await U.pick(file(other, part("0000000"), framed(pages(stamp(other)))));
  assert.equal(U.canParts, false);
  await U.pick(f.file);
  assert.equal(U.canParts, true);
  await U.installParts();
  assert.deepEqual([U.stage, U.message], ["done", "Its channel-name fonts were there already. Its screens are written, and checked by the radio."]);
  areas(f);
  // one bit gone in one of them: written again
  r.pmem[5000] ^= 1;
  await U.lookParts();
  assert.equal(U.canParts, true);
  await U.installParts();
  areas(f);
  // the file without them, once they are there
  await U.pick(file(f.img, f.fonts));
  await U.install();
  assert.match(U.message, /Its screens are there\.$/);
});

test("a file with pages for a firmware that has none: nothing is said or written of them", async () => {
  const f = withPages();
  r.pages = null;
  await U.pick(f.file);
  await U.install();
  assert.deepEqual([U.stage, U.error, r.erases, U.radioHas.pages], ["done", "", [AT], null]);
  assert.match(U.message, /fonts are written, and checked by the radio\.$/);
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
  await U.lookParts();
  assert.equal(U.canParts, false);
  await U.installParts();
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

/** Not rt880-ui's: no mark, no trailer. Radtel's own, say. */
function another() {
  const b = Buffer.alloc(SLOT, 0xff);
  b.fill(0, 0, 4096);
  u32(0x2000_99c8, 0x0800_2a01).copy(b, 0);
  b.set([0x80, 0xb5], 0x200);
  return b;
}

test("another firmware never goes in after a REBOOT: PTT would still read pressed when it starts", async () => {
  await U.pick(file(another()));
  U.confirmOther = true;
  assert.deepEqual([U.check!.problems, U.canSend, U.needsPtt], [[], true, true]);
  await U.install();
  assert.deepEqual([U.stage, r.boot, r.installs, radio.phase], ["ready", false, 0, "connected"], "not even asked to restart");
  assert.match(U.error, /PTT held at power-on only/);
  await U.pick(file(image("f4a1e85"), part("f4a1e85")));
  assert.equal(U.needsPtt, false);
});

test("another firmware: with PTT held at power-on it goes in, and the owner is told to let go", async () => {
  await U.pick(file(another()));
  U.confirmOther = U.confirmRadio = true;
  Object.assign(radio, { phase: "idle" });
  radio.openForUpdate = async () => ((radio.phase = "updating"), r as never);
  radio.disconnect = async () => void (radio.phase = "idle");
  const going = U.recover("cable");
  await until(() => /hold PTT and switch it on\. Let go of PTT as soon as it says/.test(U.message), "told to switch it on, and to let go");
  r.bootloader();
  await going;
  assert.deepEqual([U.stage, U.error, r.installs], ["done", "", 1]);
  assert.ok(Buffer.from(r.sent).equals(another()));
});

test("another firmware, picked after an install that stopped in the bootloader: Try again wants the radio switched off first", async () => {
  Object.assign(radio, { phase: "updating" });
  radio.disconnect = async () => void (radio.phase = "idle");
  Object.assign(U, { stage: "failed", holding: true, t: r, power: false }); // nothing was erased: a REBOOT, then stopped
  r.bootloader();
  await U.pick(file(another()));
  U.confirmOther = true;
  const going = U.again();
  await until(() => /Switch it off now/.test(U.message), "told to switch it off");
  assert.equal(r.sent.length, 0);
  r.boot = false;
  await until(() => /switch it on\. Let go of PTT/.test(U.message), "told to switch it on");
  r.bootloader();
  await going;
  assert.deepEqual([U.stage, U.error, r.installs], ["done", "", 1]);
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
    await U.lookParts(); // still no answer
    assert.notEqual(U.unchecked, null);
    r.mute = false;
    if (!same) r.sent[5000] ^= 1;
    await U.lookParts();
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
  await U.lookParts();
  assert.deepEqual([U.stage, U.unchecked], ["done", null]);
  assert.match(U.message, /^Done: /);
});
