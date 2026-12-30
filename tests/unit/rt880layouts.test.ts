// The two places in which rt880-ui's versions keep their fonts and screens on the SPI flash (src/lib/rt880block.ts, rt880fonts.ts,
// rt880pages.ts; core/src/rt880boot.rs: Layout): v0.106's one block, over the stock firmware's voice prompts, and what was before it.
// From either to the other, stopped anywhere, over what each leaves there; the voice prompts told beforehand and written over only once
// a copy is saved, like any other data; and that copy put back (rt880voice.ts). The radio is a model: a whole SPI flash, of which its firmware lets be written what its
// version does (its app/src/flashmap.rs; before v0.106 overlay.rs: PLACES). rt880fonts.test.ts has the install around this.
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

type Area = [at: number, room: number];
type Version = { fonts: Area; pages: Area[] };
const V106: Version = { fonts: [0x3a3000, 0x8000], pages: [[0x343000, 0x60000]] };
const V090: Version = { fonts: [0x0f4000, 0x8000], pages: [[0x3dd000, 0x22000], [0x343000, 0xf000], [0x0c6000, 0xc000]] };
const V089: Version = { fonts: [0x0f4000, 0x8000], pages: [[0x0c6000, 0xc000]] };
const VOICE = [0x352000, 0x3dd000];
const SLOT = 251_904;
const u32 = (...v: number[]) => Buffer.from(Uint32Array.from(v).buffer);
const build16 = (b: string) => Buffer.concat([Buffer.from(b), Buffer.alloc(16)]).subarray(0, 16);

/** A version's file as rt880-ui's tools make it: `sizes` its pages, `far` how many of the last ones go to its second and to its third place. */
function make(version: Version, name: string, sizes: number[], far = [0, 0]) {
  const img = Buffer.alloc(SLOT, 0xff);
  img.fill(0, 0, 4096);
  u32(0x2000_b000, 0x0800_2a01).copy(img, 0);
  img.set([0x80, 0xb5], 0x200);
  img.write("rt880-radio v0.99", 100);
  Buffer.concat([Buffer.from("RT880FNT"), build16(name)]).copy(img, 300);
  const t = SLOT - 32;
  Buffer.concat([Buffer.from("RT880SLT"), u32(0x0800_2800, 4096, crc32(img.subarray(0, t))), Buffer.from("0.99\0\0\0\0\0\0\0\0")]).copy(img, t);
  const stamp = img.readUInt32LE(SLOT - 16);
  const letters = Buffer.from(Uint8Array.from({ length: 17_211 }, (_, i) => (i * (7 + name.length)) >> 3));
  const fonts = Buffer.concat([Buffer.from("FNMF\x01\0\0\0"), build16(name), u32(letters.length, crc32(letters)), letters]);
  const table: Buffer[] = [];
  const bodies: Buffer[][] = version.pages.map(() => []);
  const at = version.pages.map(([a], i) => a + (i ? 24 : 16 * sizes.length));
  sizes.forEach((n, k) => {
    const p = Buffer.from(Uint8Array.from({ length: n }, (_, i) => (i * 41) ^ n ^ (i >> 6) ^ k));
    const to = k >= sizes.length - far[1] ? 2 : k >= sizes.length - far[1] - far[0] ? 1 : 0;
    table.push(u32(stamp, crc32(p), at[to], n));
    bodies[to].push(p, Buffer.alloc(-n & 3, 0xff));
    at[to] += (n + 3) & ~3;
  });
  const parts = bodies.map((b, i) => {
    const c = Buffer.concat(b);
    return !i ? Buffer.concat([...table, c]) : c.length ? Buffer.concat([Buffer.from("RT880PG2"), u32(stamp, version.pages[i][0], c.length, crc32(c)), c]) : c;
  });
  const whole = Buffer.concat([img, fonts, Buffer.from("RT880PGS"), u32(parts[0].length, crc32(parts[0])), ...parts]);
  return { version, name, stamp, count: sizes.length, img, fonts, parts, whole, file: new File([whole as unknown as BlobPart], `${name}-slot.bin`) };
}
type Made = ReturnType<typeof make>;
const many = (n: number, size: number) => Array.from({ length: n }, (_, i) => size + ((i * 619) % 700));
/** 178 KB of pages, well into the voice prompts; one place's worth; three places'; and v0.89's. */
const NEW = make(V106, "new", many(60, 2700));
const OLD = make(V090, "old", many(17, 2000));
const OLD3 = make(V090, "older", many(20, 2000), [5, 4]);
const FIRST = make(V089, "first", many(14, 2000));

class Radio {
  flash = Buffer.alloc(0x400000, 0xff);
  runs: Made = OLD;
  writes = 0;
  touched: number[] = [];
  /** Each write's address. */
  log: number[] = [];
  stop: { at: number; how: "power" | "cable" } | null = null;
  private there() {
    if (radio.phase !== "connected" && radio.phase !== "updating") throw new Error("not connected");
  }
  private part([at]: Area, p: Buffer) {
    return this.flash.subarray(at, at + p.length).equals(p);
  }
  goodPages() {
    const { stamp, count, version } = this.runs;
    let n = 0;
    for (let k = 0; k < count; k++) {
      const [b, crc, a, len] = [0, 4, 8, 12].map((i) => this.flash.readUInt32LE(version.pages[0][0] + 16 * k + i));
      n += +(b === stamp && version.pages.some(([at, room]) => a >= at && a + len <= at + room) && crc32(this.flash.subarray(a, a + len)) === crc);
    }
    return n;
  }
  /** Every byte of the file's is where its version has it, and no more than that in those places. */
  has(f: Made) {
    return [[f.version.fonts, f.fonts] as const, ...f.version.pages.map((a, i) => [a, f.parts[i]] as const)].every(([[at, room], p]) => !p.length || (this.part([at, room], p) && this.flash.subarray(at + p.length, at + room).every((b) => b === 0xff)));
  }
  link = Object.assign(Object.create(Link.prototype) as InstanceType<typeof Link>, {
    ask: async (ty: number, q: Uint8Array) => {
      this.there();
      assert.equal(ty, 0x61);
      const { version: v, name, stamp, count, fonts } = this.runs;
      const ok = (...b: Uint8Array[]) => ({ status: 0, rest: new Uint8Array(Buffer.concat(b)) });
      if (q[0] === 0x80) return ok(Buffer.from([+this.part(v.fonts, fonts)]), u32(...v.fonts), build16(name));
      if (q[0] === 0x81) return ok(Buffer.from([this.goodPages(), count]), u32(...v.pages[0], stamp));
      if (q[0] === 0x82 && v === V090) return ok(u32(...v.pages.slice(1).flat()));
      return { status: 3, rest: new Uint8Array() };
    },
    dataRead: async (a: number, n: number) => (this.there(), new Uint8Array(this.flash.subarray(a, a + n))),
    dataCrc: async (a: number, n: number) => (this.there(), crc32(this.flash.subarray(a, a + n))),
    data: async (ty: number, q: Uint8Array) => {
      this.there();
      assert.equal(ty, 0x62);
      const p = Buffer.from(q);
      const [at, d] = [p.readUInt32LE(1), p.subarray(5)];
      const n = p[0] === 0 ? 4096 : d.length;
      assert.ok([this.runs.version.fonts, ...this.runs.version.pages].some(([a, room]) => at >= a && at + n <= a + room), `its firmware refuses ${at.toString(16)}`);
      this.log.push(at);
      const last = ++this.writes === this.stop?.at;
      const half = last && this.stop!.how === "power";
      if (p[0] === 0) {
        this.touched.push(at);
        for (let i = 0; i < 4096; i++) this.flash[at + i] = half ? (i * 97) ^ (i >> 3) : 0xff;
      } else d.subarray(0, half ? d.length >> 1 : d.length).forEach((v, i) => (this.flash[at + i] &= v));
      if (last) radio.phase = "idle";
      this.there();
      return new Uint8Array();
    },
  });
  /** What a version's install leaves there. */
  put(f: Made) {
    const lay = ([at, room]: Area, p: Buffer) => p.length && (this.flash.fill(0xff, at, at + room), p.copy(this.flash, at));
    lay(f.version.fonts, f.fonts);
    f.version.pages.forEach((a, i) => lay(a, f.parts[i]));
    this.runs = f;
  }
}

let r: Radio;
const voice = Buffer.from(Uint8Array.from({ length: VOICE[1] - VOICE[0] }, (_, i) => (i * 31) ^ (i >> 7)));
/** A radio as one that ran `f`, over the stock firmware's voice prompts. */
function fresh(f: Made, copied = true) {
  U.voiceCopied = copied ? { status: "saved", name: "x" } : null;
  r = new Radio();
  voice.copy(r.flash, VOICE[0]);
  r.put(f);
  back();
}
function back() {
  Object.assign(radio, { phase: "connected", kind: "cable", label: "Test radio", model: modelById(0xf8), link: r.link, t: r });
  [r.stop, r.writes, r.touched, r.log] = [null, 0, [], []];
}
radio.handBack = async () => {
  if (radio.phase === "updating") radio.phase = "connected";
};
/** The slot's image goes in by the bootloader; then what Console does after it. */
async function to(f: Made, stop: Radio["stop"] = null) {
  back();
  await U.pick(f.file);
  await U.lookParts();
  const told = U.overwritesVoice;
  r.runs = f;
  await U.lookParts();
  r.stop = stop;
  if (U.canParts) await U.installParts();
  return told;
}
beforeEach(() => {
  Object.assign(U, { stage: "pick", check: null, holding: false, radioHas: {}, error: "", message: "", confirmOther: false, unchecked: null, old: null, copied: null, voice: null, voiceCopied: null, power: false });
});

test("the file says which layout it is, and whether the voice prompts go", () => {
  for (const [f, voice, more] of [[NEW, true, []], [OLD, false, []], [OLD3, false, [0x343000, 0x0c6000]], [FIRST, false, []]] as const) {
    const c = rt880Check(f.whole);
    assert.deepEqual([c.problems, c.voice_prompts, c.pages_more], [[], voice, more], f.name);
  }
});

test("up to the new block from each older layout: the voice prompts are told first, and with a copy saved nothing is asked; the older version's own stays", async () => {
  for (const from of [OLD, OLD3, FIRST]) {
    fresh(from);
    const was = Buffer.from(r.flash);
    assert.equal(await to(NEW), true, "told while the older one runs");
    assert.deepEqual([U.stage, U.error, U.old], ["done", "", null], from.name);
    assert.ok(r.has(NEW));
    // nothing else changed: the older version's table, fonts and third place, and the prompts after the block, are there still
    assert.ok(r.flash.subarray(0, 0x343000).equals(was.subarray(0, 0x343000)) && r.flash.subarray(0x3ab000).equals(was.subarray(0x3ab000)));
    assert.equal(U.overwritesVoice, false, "they are there now");
    assert.equal(await to(NEW), false);
    assert.equal(r.writes, 0, "not again");
  }
});

test("a stop anywhere on the way up, by the power or the cable: the next try goes in unasked", async () => {
  for (const from of [OLD, OLD3]) {
    fresh(from);
    await to(NEW);
    const all = r.writes;
    const erases = r.touched.length;
    assert.equal(erases, 8 + 96);
    // each erase of the fonts', the first writes, the pages' erases (theirs come after the fonts' writes), and some of the rest
    const pagesFrom = 8 + Math.ceil(NEW.fonts.length / 64);
    const at = [...Array.from({ length: 11 }, (_, i) => i + 1), 100, ...[1, 2, 50, 80, 81, 82, 83, 94, 95, 96, 97, 98, 99, 1000].map((k) => pagesFrom + k), all];
    for (const k of at)
      for (const how of ["power", "cable"] as const) {
        fresh(from);
        await to(NEW, { at: k, how });
        if (k < all || how === "power") assert.equal(U.stage, "failed", `${k} ${how}`);
        await to(NEW);
        assert.deepEqual([U.error, U.old, r.has(NEW)], ["", null, true], `${from.name}, ${how} at ${k} of ${all}`);
      }
  }
});

test("back to an older layout and up again, stopped anywhere where the two meet: each knows what the other left", async () => {
  for (const old of [OLD3, OLD, FIRST]) {
    fresh(old);
    await to(NEW);
    assert.equal(await to(old), false);
    const { writes: all, log } = r;
    assert.deepEqual([U.error, U.old, r.has(old)], ["", null, true], old.name);
    await to(NEW);
    assert.deepEqual([U.error, U.old, r.has(NEW)], ["", null, true], `${old.name} and up`);
    // (OLD3's second place is the start of the new block: its 15 erases, then its writes)
    const from = log.findIndex((a) => a >= 0x343000 && a < 0x352000);
    const near = from < 0 ? [] : [...Array.from({ length: 21 }, (_, i) => from - 1 + i), from + 100];
    if (old === OLD3) assert.deepEqual(log.slice(from, from + 15), Array.from({ length: 15 }, (_, i) => 0x351000 - 4096 * i));
    for (const k of new Set([1, 2, 30, ...near, all].filter((k) => k > 0 && k <= all))) {
      fresh(old);
      await to(NEW);
      await to(old, { at: k, how: "power" });
      await to(old);
      assert.deepEqual([U.error, U.old, r.has(old)], ["", null, true], `${old.name}, at ${k} of ${all}`);
      await to(old, null);
      await to(NEW);
      assert.deepEqual([U.error, U.old, r.has(NEW)], ["", null, true], `${old.name}, at ${k} of ${all}, and up`);
      // up again straight from the stop
      await to(old);
      r.flash.fill(0xff, 0x343000, 0x344000); // (what makes it write there again)
      await to(old, { at: k, how: "power" });
      await to(NEW);
      assert.deepEqual([U.error, U.old, r.has(NEW)], ["", null, true], `${old.name}, at ${k}, straight up`);
    }
  }
});

test("somebody else's data before the voice prompts: neither part is written until it may go; the prompts aren't in that question", async () => {
  for (const at of [0x344000, 0x34a123, 0x351fff]) {
    fresh(OLD);
    r.flash.fill(0xff, 0x343000, 0x352000);
    r.flash[at] = 0x42;
    const was = Buffer.from(r.flash);
    await to(NEW);
    assert.equal(U.stage, "failed");
    assert.match(U.error, /its channel-name fonts didn't go in \(there is already some data where they go\).*And some of its screens didn't go in/);
    assert.deepEqual([U.old, r.writes], [{ at: [at & ~0xfff], these: ["its channel-name fonts", "some of its screens"] }, 0]);
    assert.ok(r.flash.equals(was));
    U.copied = { status: "saved", name: "x" } as unknown as typeof U.copied;
    await U.replaceOld();
    assert.deepEqual([U.stage, U.error, U.old, r.has(NEW)], ["done", "", null, true]);
  }
});

test("a file without its screens doesn't tell of the voice prompts: they are asked about all the same", async () => {
  fresh(OLD, false);
  const bare = { ...NEW, file: new File([Buffer.concat([NEW.img, NEW.fonts]) as unknown as BlobPart], "x-slot.bin") };
  assert.equal(await to(bare), false);
  assert.deepEqual([U.stage, r.writes, U.old!.at.includes(0x352000), U.old!.at.includes(0x3a3000)], ["asking", 0, true, true]);
});

test("a blank flash, no voice prompts there: the first sector of each is erased, no more", async () => {
  r = new Radio();
  r.runs = NEW;
  await to(NEW);
  assert.deepEqual([U.stage, r.has(NEW), r.touched], ["done", true, [0x3a3000, 0x343000]]);
});

/** The browser's save dialog, and what was saved through it. */
function saves<T>(f: (saved: Blob[]) => Promise<T>) {
  const saved: Blob[] = [];
  const g = globalThis as unknown as { window?: unknown };
  g.window = { showSaveFilePicker: async (o: { suggestedName: string }) => ({ name: o.suggestedName, createWritable: async () => ({ write: async (b: Blob) => void saved.push(b), close: async () => {} }) }) };
  return f(saved).finally(() => delete g.window);
}
const all = Array.from({ length: (VOICE[1] - VOICE[0]) / 4096 }, (_, i) => VOICE[0] + 4096 * i);
type Saved = { blocks: { at: string; data: string }[] };
const asFile = (b: Blob | string) => new File([b], "copy.json");

test("a first install: the voice prompts are asked about after it, all of them saved, and only then written over", () =>
  saves(async (saved) => {
    fresh(NEW, false); // its firmware runs, nothing of it on the SPI flash yet
    r.flash.fill(0xff, 0x343000, 0x3ab000);
    voice.copy(r.flash, VOICE[0]);
    const was = Buffer.from(r.flash);
    await U.pick(NEW.file);
    await U.lookParts();
    assert.deepEqual([U.voice, U.overwritesVoice], [true, true]);
    await U.installParts();
    assert.deepEqual([U.stage, U.error, r.writes, U.old!.at.includes(0x352000)], ["asking", "", 0, true]);
    assert.match(U.message, /One more step, below/);
    await U.replaceOld();
    assert.ok(r.flash.equals(was), "not without the copy");
    await U.saveOld();
    const j = JSON.parse(await saved[0].text()) as Saved;
    assert.deepEqual(j.blocks.map((b) => +b.at), all, "all of them, where a boot picture goes too");
    assert.ok(Buffer.concat(j.blocks.map((b) => Buffer.from(b.data, "hex"))).equals(voice));
    await U.replaceOld();
    assert.deepEqual([U.stage, U.error, U.old, r.has(NEW), U.voice, U.overwritesVoice], ["done", "", null, true, false, false]);
  }));

test("a copy saved before the install: it goes through unasked, unless another radio came between", () =>
  saves(async (saved) => {
    fresh(OLD, false);
    await U.pick(NEW.file);
    await U.lookParts();
    await U.saveVoice();
    assert.deepEqual([saved.length, U.voiceCopied?.status, r.writes], [1, "saved", 0]);
    // the radio restarts in an install: the same one
    U.stage = "restarting";
    U.forget();
    assert.equal(U.voiceCopied?.status, "saved");
    U.stage = "ready";
    assert.equal(await to(NEW), true);
    assert.deepEqual([U.stage, U.old, r.has(NEW)], ["done", null, true]);
    // nothing to save any more
    await U.saveVoice();
    assert.equal(saved.length, 1);
    U.forget();
    assert.deepEqual([U.voice, U.voiceCopied], [null, null]);
  }));

test("the copy put back: the prompts as they were, nothing of ours before them; stopped anywhere, it can be done again", () =>
  saves(async (saved) => {
    const start = async () => {
      fresh(OLD3, false);
      await U.pick(NEW.file);
      await U.lookParts();
      await U.saveVoice();
      await to(NEW);
      assert.ok(r.has(NEW));
      back();
    };
    const right = () => assert.ok(r.flash.subarray(...VOICE).equals(voice) && r.flash.subarray(0x343000, VOICE[0]).every((b) => b === 0xff));
    await start();
    const copy = asFile(saved[0]);
    await U.putBack(copy);
    assert.deepEqual([U.stage, U.error, U.voice, U.radioHas.fonts?.good, U.radioHas.pages?.good, radio.phase], ["done", "", true, false, false, "connected"]);
    right();
    const { writes } = r;
    // again: nothing to do
    back();
    await U.putBack(copy);
    assert.deepEqual([U.stage, r.writes], ["done", 0]);
    assert.match(U.message, /nothing was written/);
    // and rt880-ui over them once more: asked about again
    U.voiceCopied = null;
    await to(NEW);
    assert.equal(U.stage, "asking");
    for (const at of [1, 2, 14, 15, 16, 17, 18, 40, 700, writes - 1])
      for (const how of ["power", "cable"] as const) {
        await start();
        r.stop = { at, how };
        await U.putBack(copy);
        assert.equal(U.stage, "failed", `${how} at ${at}`);
        assert.match(U.error, /Do it again before the stock firmware goes in\.$/);
        back();
        await U.putBack(copy);
        assert.deepEqual([U.stage, U.error], ["done", ""], `${how} at ${at}`);
        right();
      }
  }));

test("a copy that isn't this radio's, or no copy at all: nothing is written", () =>
  saves(async (saved) => {
    fresh(OLD, false);
    await U.lookParts();
    await U.saveVoice();
    const text = await saved[0].text();
    await to(OLD);
    back();
    // the firmware that runs doesn't write there; and nothing differs there yet
    await U.putBack(asFile(text));
    assert.deepEqual([U.stage, r.writes], ["done", 0]);
    U.voiceCopied = { status: "saved", name: "x" };
    await to(NEW);
    const was = Buffer.from(r.flash);
    const j = JSON.parse(text) as Saved;
    const other = structuredClone(j);
    other.blocks.at(-1)!.data = "42" + other.blocks.at(-1)!.data.slice(2);
    const short = structuredClone(j);
    short.blocks[3].data = short.blocks[3].data.slice(2);
    for (const [f, why] of [
      [JSON.stringify(other), /it differs from the radio at 0x3dc000, where the firmware that runs writes nothing/],
      [JSON.stringify(short), /this copy is damaged/],
      ["{}", /isn't a copy that was saved here/],
      ["not JSON", /isn't a copy that was saved here/],
    ] as const) {
      back();
      await U.putBack(asFile(f));
      assert.equal(U.stage, "failed");
      assert.match(U.error, why);
      assert.match(U.error, /Nothing was changed on the radio\.$/);
      assert.ok(r.writes === 0 && r.flash.equals(was));
    }
  }));
