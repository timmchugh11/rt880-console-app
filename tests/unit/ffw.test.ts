// The update file through the browser's core (wasm `FfwFile`, core/src/ffw.rs): a ferrite-update-2 file made by
// Ferrite's own packer (core/tests/fixtures/ffw/make-v2.py) read for each radio, its language packs, its refusals.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const js = new URL("../../src/core-wasm/core.js", import.meta.url);
const skip = !existsSync(js) && "no core build (npm run wasm)";
const v2 = () => new Uint8Array(readFileSync(new URL("../../core/tests/fixtures/ffw/v2-unsigned.ffw", import.meta.url)));

async function core() {
  const m = await import(js.href);
  m.initSync({ module: readFileSync(new URL("../../src/core-wasm/core_bg.wasm", import.meta.url)) });
  return m;
}

test("ffw v2: each radio's entry, its image's type, the shared parts", { skip }, async () => {
  const { FfwFile } = await core();
  const rm = new FfwFile(v2(), true, 2, undefined, 4 << 20);
  const s = JSON.parse(rm.summary());
  assert.equal(s.format, "ferrite-update-2");
  assert.equal(s.model, "rm08");
  assert.deepEqual(s.mcu, { file: "firmware/rm08.binX", type: ".binX", size: rm.mcu().length });
  assert.equal(rm.mcu_type(), ".binX");
  assert.equal(rm.btf().length, 0, "no .btf for the RM-08");
  assert.deepEqual(s.models.map((m: { name: string }) => m.name), ["RT-950 Pro", "RM-08"]);
  assert.deepEqual(s.parts.map((p: { file: string }) => p.file), ["spi/text-en.bin", "spi/logo.bin", "spi/airlines.bin"]);
  assert.ok(s.shared.includes("spi/logo.bin"));
  assert.deepEqual(s.languages, [{ option: "de", name: "Deutsch" }, { option: "fr", name: "Francais" }]);
  assert.equal(rm.kind(rm.len() - 1), "stamp");
  const rt = new FfwFile(v2(), true, 1, undefined, undefined);
  assert.equal(rt.mcu_type(), ".btf");
  assert.ok(rt.btf().length > 0);
});

test("ffw v2: the language pack chosen is the only one written, and is told from the radio's header", { skip }, async () => {
  const { FfwFile } = await core();
  const f = new FfwFile(v2(), true, 2, "fr", undefined);
  const s = JSON.parse(f.summary());
  assert.equal(s.language, "fr");
  assert.deepEqual(s.parts.at(-1), { file: "spi/lang-fr", addr: 0x210000, size: s.parts.at(-1).size });
  f.choose_language(undefined);
  assert.equal(JSON.parse(f.summary()).parts.length, 3);
  f.choose_language("de");
  const de = f.payload(0); // the first part mark: proof the plan was made again
  assert.ok(de.length > 0);
  assert.throws(() => f.choose_language("xx"), /no language pack "xx"/);
  assert.equal(f.language_of(new Uint8Array(32).fill(0xff)), undefined);
});

test("ffw v2: refused unsigned, on too small a chip, for a radio it hasn't", { skip }, async () => {
  const { FfwFile } = await core();
  assert.throws(() => new FfwFile(v2(), false, 2, undefined, undefined), /unsigned/);
  assert.throws(() => new FfwFile(v2(), true, 2, undefined, 2 << 20), /2048 KB; this update needs 4096 KB/);
  assert.throws(() => new FfwFile(v2(), true, 9, undefined, undefined), /radio 9/);
});
