// src/lib/rt880send.ts against the stock bootloader's behaviour, with faults on the cable (the same model
// and cases as rt880-ui's tools/test_flash.py, which follows the bootloader's own code).
import { test } from "node:test";
import assert from "node:assert/strict";
import { BootFailed, Rt880Boot, waitQuiet, type BootFrames, type BytePipe } from "../../src/lib/rt880send.ts";

const SLOT = 246 * 1024;
const TM = { ack: 0x06, nak: 0xff, connects: 3, connect_gap_ms: 250, erase_ms: 30_000, block_ms: 3_000, block_tries: 4 };
const HEAD = 4 * 5; // the connect frames and the update frame

class FakeBoot implements BytePipe {
  t = 0;
  flash = new Uint8Array(SLOT).fill(0xa5);
  out: number[] = [];
  buf: number[] = [];
  count = 0;
  page = 0;
  started = false;
  rx = 0;
  tx = 0;
  loseRx = new Set<number>();
  flipRx = new Set<number>();
  addRx = new Set<number>();
  loseAck = new Set<number>();
  now = () => this.t;
  async next(ms: number) {
    if (this.out.length) return this.out.shift()!;
    this.t += ms;
    return null;
  }
  async write(b: Uint8Array) {
    this.t += (b.length * 10) / 115.2;
    for (const x of b) {
      const i = this.rx++;
      if (this.loseRx.has(i)) continue;
      this.byte(this.flipRx.has(i) ? x ^ 0x10 : x);
      if (this.addRx.has(i)) this.byte(0);
    }
  }
  /** Switched off, or its firmware running: nothing answers. */
  off = false;
  private answer(x: number) {
    if (!this.loseAck.has(this.tx++)) this.out.push(x);
  }
  powerCycle() {
    this.buf = [];
    this.count = this.page = 0;
    this.started = false;
  }
  private byte(x: number) {
    if (this.started || this.off) return;
    this.buf.push(x);
    const b = this.buf;
    const sum = (n: number) => (b.slice(0, n).reduce((a, v) => a + v, 0) + 82) & 0xff;
    if (b[0] !== 0x57 && b[0] !== 0x39) {
      this.buf = [];
      this.answer(0xff);
    } else if (b[0] === 0x39 && b.length === 5) {
      this.buf = [];
      if (sum(4) !== b[4]) return this.answer(0xff);
      if (b[3] === 0x55) {
        this.flash.fill(0xff);
        this.t += 4000;
      }
      this.answer(0x06);
    } else if (b.length === 1028) {
      this.buf = [];
      if (sum(1027) !== b[1027]) return this.answer(0xff);
      const at = ((b[1] << 8) | b[2]) + this.page * 0x10000;
      for (let k = 0; k < 1024; k++) if (at + k < SLOT) this.flash[at + k] &= b[3 + k];
      this.count++;
      if ([64, 128, 192].includes(this.count)) this.page = this.count / 64;
      this.answer(0x06);
      if (this.count === 246) {
        this.count = this.page = 0;
        this.answer(0x06);
        this.started = true;
      }
    }
  }
}

const IMG = Uint8Array.from({ length: SLOT }, (_, k) => (k < 180_000 ? ((k * 37) ^ (k >> 8)) & 0xff : 0xff));
const FRAMES: BootFrames = {
  connect: Uint8Array.of(57, 51, 5, 16, 211),
  update: Uint8Array.of(57, 51, 5, 85, 24),
  end: Uint8Array.of(57, 51, 5, 238, 177),
  blocks: 246,
  block(i) {
    const p = new Uint8Array(1028);
    p.set([0x57, (i * 1024) >> 8, 0]);
    p.set(IMG.subarray(i * 1024, i * 1024 + 1024), 3);
    p[1027] = p.reduce((a, v) => a + v, 82);
    return p;
  },
};
const install = async (f: FakeBoot) => {
  const b = new Rt880Boot(f, FRAMES, TM);
  await b.connect(10_000);
  await b.erase();
  await b.send();
};
const good = async (f: FakeBoot) => {
  await install(f);
  assert.ok(f.started);
  assert.ok(Buffer.compare(f.flash, IMG) === 0, "the image as it is");
};
const at = (block: number, byte: number) => HEAD + block * 1028 + byte;

test("rt880 send: a clean cable", () => good(new FakeBoot()));

test("rt880 send: a damaged byte is sent again, an added one resynced", async () => {
  for (const block of [0, 63, 64, 200, 245]) {
    const f = new FakeBoot();
    f.flipRx.add(at(block, 500));
    await good(f);
    const g = new FakeBoot();
    g.addRx.add(at(block, 300));
    await good(g);
  }
});

test("rt880 send: a lost answer stops, and never says installed", async () => {
  for (const ack of [4, 5, 14, 100, 200, 249]) {
    const f = new FakeBoot();
    f.loseAck.add(ack);
    await assert.rejects(install(f), BootFailed, `answer ${ack}`);
  }
});

test("rt880 send: a lost byte stops", async () => {
  for (const block of [0, 20, 130]) {
    const f = new FakeBoot();
    f.loseRx.add(at(block, 77));
    await assert.rejects(install(f), BootFailed);
  }
});

test("rt880 send: after a stop with no power cycle it never says installed; after one it installs", async () => {
  for (const n of [1, 30, 63, 64, 150, 245]) {
    const f = new FakeBoot();
    f.count = n;
    f.page = Math.floor(n / 64);
    await assert.rejects(install(f), BootFailed, `after ${n}`);
    f.powerCycle();
    await good(f);
  }
});

test("rt880 send: random faults never end in a wrong image called good", async () => {
  let s = 1;
  const rnd = (n: number) => (s = (s * 48271) % 2147483647) % n;
  for (let k = 0; k < 60; k++) {
    const f = new FakeBoot();
    for (const set of [f.flipRx, f.addRx, f.loseRx]) for (let i = rnd(3); i > 0; i--) set.add(rnd(HEAD + 1028 * 246));
    if (rnd(2)) f.loseAck.add(rnd(255));
    try {
      await install(f);
    } catch (e) {
      assert.ok(e instanceof BootFailed);
      continue;
    }
    assert.ok(Buffer.compare(f.flash, IMG) === 0, `seed ${k}`);
  }
});

test("rt880 recover: a radio still waiting from a stopped install has to be switched off first", async () => {
  for (const n of [0, 1, 30, 64, 245]) {
    const f = new FakeBoot();
    f.count = n;
    f.page = Math.floor(n / 64);
    f.buf = n % 2 ? [0x57, 0, 0, 1, 2, 3] : []; // a block it had begun
    let told = 0;
    await assert.rejects(waitQuiet(f, 120_000, undefined, () => told++), /still on/, `after ${n}`);
    assert.ok(told > 0, "says it is on");
    // switched off while it waits, then on with PTT held
    const from = f.t;
    await waitQuiet(f, 120_000, () => void (f.off = f.t - from > 10_000));
    f.off = false;
    f.powerCycle();
    await good(f);
  }
});

test("rt880 recover: a radio that is off goes on within two seconds", async () => {
  const f = new FakeBoot();
  f.off = true;
  await waitQuiet(f, 120_000);
  assert.ok(f.t < 2000, String(f.t));
});

test("rt880 recover: stopped while it waits", async () => {
  await assert.rejects(waitQuiet(new FakeBoot(), 120_000, () => { throw new Error("stop"); }), /stop/);
});
