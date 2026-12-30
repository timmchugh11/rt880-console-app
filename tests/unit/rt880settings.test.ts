// The settings record of an RT-880 older than v0.105 (src/lib/rt880settings.ts): Ferrite 0.9.19's, two bytes shorter than
// this Console's. Radio Settings reads, writes and checks it as that of a new one; any other length stays read only. The radio is the demo
// radio of the RT-880's core, its record cut as that firmware has it.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import "./stores.ts";

const core = await import("../../src/lib/core.ts");
await core.loadCore();
const js = new URL("../../src/core-wasm/core-rt880.js", import.meta.url);
const skip = !existsSync(js) && "no RT-880 core build (npm run wasm)";
if (!skip) (await import(js.href)).initSync({ module: readFileSync(new URL("../../src/core-wasm/core-rt880_bg.wasm", import.meta.url)) });
const { modelById, P, settingsLen } = core;
const { Link } = await import("../../src/lib/link.ts");
const { DemoTransport, demoRadio } = await import("../../src/lib/transport/demo.ts");
const { radio } = await import("../../src/lib/radio.svelte.ts");
const { settings } = await import("../../src/lib/settings.svelte.ts");
const { cutSettings, NEW_0920, padSettings } = await import("../../src/lib/rt880settings.ts");

const RT880 = 0xf8;
let link: InstanceType<typeof Link> | undefined;
after(() => link?.close());

/** An RT-880 whose record is `cut` bytes shorter; what it keeps of a write past its own end is gone. */
async function connect(version: string, cut: number) {
  link?.close();
  demoRadio.model = RT880;
  link = new Link(await DemoTransport.open());
  await link.open();
  const { readRecord } = link;
  link.readRecord = async (what, i) => {
    const r = await readRecord.call(link, what, i);
    return what === P.what.SETTINGS && r && cut ? r.slice(0, -cut) : r;
  };
  const hello = await link.hello();
  Object.assign(radio, { phase: "connected", kind: "demo", label: "Test radio", model: modelById(RT880), hello: { ...hello, firmware: `rt880-ui v${version}` }, info: await link.info(), link });
  await settings.read();
  assert.equal(settings.error, "");
}
const value = (id: string) => settings.view!.groups.flatMap((g) => g.items).find((i) => i.id === id)!;

test("only a record that lacks 0.9.20's bytes is made longer, and only those bytes are cut", () => {
  const rec = Uint8Array.from({ length: 10 }, (_, i) => i + 1);
  assert.deepEqual([...padSettings(rec, 12)], [...rec, 0, 0]);
  for (const len of [9, 10, 11, 13]) assert.equal(padSettings(rec, len), rec, `${len}`);
  assert.deepEqual([...cutSettings(rec)], [1, 2, 3, 4, 5, 6, 7, 8, 0, 0]);
  assert.equal(rec[9], 10, "a copy");
});

test("settings of v0.104 and of v0.105: Boot screen read, changed, written and read back the same", { skip }, async () => {
  for (const [version, cut] of [["0.104.0", NEW_0920], ["0.105.0", 0]] as const) {
    await connect(version, cut);
    assert.deepEqual([settings.lengthOk, settings.base!.length, radio.settingsCut], [true, settingsLen(), cut > 0], version);
    assert.deepEqual(value("0 7 3 3").choices, ["Logo", "Owner card"], "no Picture there");
    const want = value("0 7 3 3").value === "Logo" ? "Owner card" : "Logo";
    settings.change("0 7 3 3", want);
    await settings.startWrite();
    const w = settings.write;
    assert.equal(w?.step, "review", settings.error);
    assert.deepEqual([w!.plan!.problems, w!.plan!.changes.map((c) => c.to)], [[], [want]], version);
    await settings.commitWrite();
    const d = settings.write as Extract<NonNullable<typeof settings.write>, { step: "done" }>;
    assert.deepEqual([d.step, d.verified, d.error, value("0 7 3 3").value], ["done", true, "", want], version);
  }
});

test("a record of any other length stays read only", { skip }, async () => {
  await connect("0.96.0", 3);
  assert.deepEqual([settings.lengthOk, settings.base!.length], [false, settingsLen() - 3]);
  assert.match(settings.lengthNote, /older than this Console/);
});
