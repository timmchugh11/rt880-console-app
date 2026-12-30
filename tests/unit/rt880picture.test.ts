// The boot picture on an RT-880 (src/lib/bootpicture.svelte.ts, rt880picture.ts): where the radio says, and nowhere else.
// The radio is a model of rt880-ui's app/src/bootpic.rs and link.rs: DATA_READ's own op 83, and a flash of which only its picture's place
// can be written.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import "./stores.ts";

const core = await import("../../src/lib/core.ts");
await core.loadCore();
const { modelById } = core;
const { Link } = await import("../../src/lib/link.ts");
const { radio } = await import("../../src/lib/radio.svelte.ts");
const { bootPicture: B, canBoot } = await import("../../src/lib/bootpicture.svelte.ts");
const { BOOT_AT, bodyOf, headerOf, screenOf } = await import("../../src/lib/bootpic.ts");
const { askPicture } = await import("../../src/lib/rt880picture.ts");

const AT = 0x3ab000;
const ROOM = 0x26000;
const px = Uint8Array.from({ length: 240 * 320 * 2 }, (_, i) => (i * 13) >> 4);
const u32 = (...v: number[]) => Buffer.from(Uint32Array.from(v).buffer);

class Radio {
  /** What it answers to op 83; null: "bad argument", or `none`. */
  says: [number, number] | null = [AT, ROOM];
  none = 3;
  mem = Buffer.alloc(ROOM, 0x5a); // the stock firmware's
  asked = 0;
  writes = 0;
  /** It transmits: so many questions are answered "busy". */
  busy = 0;
  /** A byte lost in this write, with nobody the wiser. */
  damage = 0;
  good() {
    const len = this.mem.readUInt32LE(24);
    return this.mem.subarray(0, 4).toString() === "FPIC" && len <= ROOM - 32 && crc32(this.mem.subarray(32, 32 + len)) === this.mem.readUInt32LE(28);
  }
  private in(a: number, n: number) {
    assert.ok(a >= AT && a + n <= AT + ROOM, `its own place alone: 0x${a.toString(16)}`);
    return a - AT;
  }
  link = Object.assign(Object.create(Link.prototype) as InstanceType<typeof Link>, {
    ask: async (ty: number, p: Uint8Array) => {
      assert.deepEqual([ty, ...p], [0x61, 0x83]);
      this.asked++;
      if (this.busy) return this.busy--, { status: 7, rest: new Uint8Array() };
      return this.says ? { status: 0, rest: new Uint8Array(Buffer.concat([Buffer.from([+this.good()]), u32(...this.says)])) } : { status: this.none, rest: new Uint8Array() };
    },
    dataRead: async (a: number, n: number) => new Uint8Array(this.mem.subarray(this.in(a, n), this.in(a, n) + n)),
    dataCrc: async (a: number, n: number) => {
      if (n === 0 || n > 0x20000) throw new Error("bad argument"); // as link.rs's data_read: a picture is more than it sums at once
      return crc32(this.mem.subarray(this.in(a, n), this.in(a, n) + n));
    },
    data: async (ty: number, q: Uint8Array) => {
      assert.equal(ty, 0x62);
      const p = Buffer.from(q);
      const [a, d] = [p.readUInt32LE(1), p.subarray(5)];
      if (++this.writes === this.damage) d[0] ^= 1;
      if (p[0] === 0) this.mem.fill(0xff, this.in(a, 4096), this.in(a, 4096) + 4096);
      else d.forEach((v, i) => (this.mem[this.in(a, d.length) + i] &= v));
      return new Uint8Array();
    },
  });
}
let r: Radio;
const tick = () => new Promise((ok) => setTimeout(ok, 5));
function connect(model = 0xf8, firmware = "rt880-ui v0.107.0") {
  r = new Radio();
  Object.assign(radio, { phase: "connected", kind: "cable", label: "Test radio", model: modelById(model), hello: { firmware }, link: r.link, busy: "" });
}
beforeEach(() => connect());

test("written, read back and removed, at the place the radio gives", async () => {
  B.look(radio.connectedLink);
  await tick();
  assert.deepEqual([B.place, canBoot()], [AT, true]);
  await B.read();
  assert.deepEqual([B.stored, B.error, r.writes], [null, "", 0], "the stock firmware's data is no picture");
  r.busy = 2;
  await B.write(px);
  assert.equal(B.error, "");
  assert.ok(r.good());
  const body = bodyOf(px, screenOf([240, 320]));
  assert.ok(r.mem.subarray(0, 32 + body.length).equals(Buffer.concat([headerOf(body), body])), "Ferrite's own form");
  await B.read();
  assert.deepEqual(B.stored, px);
  await B.remove();
  assert.deepEqual([B.stored, B.error, r.mem.every((b) => b === 0xff)], [null, "", true]);
});

test("a firmware without one: said, and nothing is written, nor looked for in Ferrite's place", async () => {
  r.says = null;
  B.look(radio.connectedLink);
  await tick();
  assert.deepEqual([B.place, canBoot()], [null, false]);
  await B.write(px);
  assert.match(B.error, /^Nothing was written: this radio's firmware has no boot picture\.$/);
  await B.remove();
  await B.read();
  assert.match(B.error, /this radio's firmware has no boot picture/);
  assert.equal(r.writes, 0);
  // one that doesn't know the message; and one that says something else: not taken for "none"
  connect();
  [r.says, r.none] = [null, 2];
  assert.equal(await askPicture(r.link), null);
  r.none = 9;
  await assert.rejects(askPicture(r.link), /doesn't say/);
});

test("a write before the page has asked, and one after another radio came: asked first", async () => {
  await B.write(px);
  assert.deepEqual([B.error, r.good()], ["", true]);
  connect();
  r.says = null;
  await B.write(px);
  assert.deepEqual([r.writes, /no boot picture/.test(B.error)], [0, true]);
});

test("a place that isn't for a picture is refused, whatever the radio says", async () => {
  for (const says of [[BOOT_AT, ROOM], [0x342000, ROOM], [0x3da000, ROOM], [0xffffe000, ROOM], [AT + 1, ROOM], [AT, ROOM - 4096], [0, ROOM]] as [number, number][]) {
    connect();
    r.says = says;
    await assert.rejects(askPicture(r.link), /not a place for a picture/, says[0].toString(16));
    await B.write(px);
    assert.match(B.error, /not a place for a picture/);
    assert.equal(r.writes, 0);
  }
  for (const at of [0x343000, 0x3d9000]) {
    r.says = [at, ROOM];
    assert.equal((await askPicture(r.link))!.at, at, "the block's ends");
  }
});

test("a write that doesn't arrive whole leaves no picture, and says so", async () => {
  for (const damage of [100, 1000, 2430]) { // (the last one is past the first 128 KB)
    connect();
    r.damage = damage;
    await B.write(px);
    assert.match(B.error, /it read back differently: write it again/);
    assert.deepEqual([B.stored, r.good()], [null, false]);
  }
});

test("an RT-950 Pro goes by its version, as before, and is never asked", async () => {
  connect(1, "0.9.19");
  assert.equal(canBoot(), false);
  await B.write(px);
  assert.deepEqual([B.error, r.asked, r.writes], ["A boot picture needs Ferrite 0.9.20 or newer.", 0, 0]);
});
