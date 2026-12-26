// What the RT-880 has from v0.90, through a full backup and back: a .ferrite v0.89's Console saved (fixtures/rt880-v0.89.ferrite,
// made by that version from the demo radio) opens whole and goes in, and a new one carries the new records to another radio. The radio is
// the demo radio of the RT-880's core.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import "./stores.ts";

const core = await import("../../src/lib/core.ts");
await core.loadCore();
const js = new URL("../../src/core-wasm/core-rt880.js", import.meta.url);
const skip = !existsSync(js) && "no RT-880 core build (npm run wasm)";
if (!skip) (await import(js.href)).initSync({ module: readFileSync(new URL("../../src/core-wasm/core-rt880_bg.wasm", import.meta.url)) });
const { modelById, P, pagerRecord } = core;
const { Link } = await import("../../src/lib/link.ts");
const { DemoTransport, demoRadio } = await import("../../src/lib/transport/demo.ts");
const { radio } = await import("../../src/lib/radio.svelte.ts");
const { channels } = await import("../../src/lib/channels.svelte.ts");
const { settings } = await import("../../src/lib/settings.svelte.ts");
const { aprsSettings } = await import("../../src/lib/aprsSettings.svelte.ts");
const { lists } = await import("../../src/lib/lists.svelte.ts");
const { contacts } = await import("../../src/lib/contacts.svelte.ts");
const { backUpAll, openFile } = await import("../../src/lib/codeplug.svelte.ts");
const { readCodeplug } = await import("../../src/lib/codeplug.ts");

const RT880 = 0xf8;
const W = P.what;
const STEP = "8.33 kHz";
const $snapshot = <T>(v: T): T => JSON.parse(JSON.stringify(v));
let link: InstanceType<typeof Link> | undefined;

/** Another RT-880, as delivered, its pages read. */
async function another() {
  link?.close();
  demoRadio.model = RT880;
  link = new Link(await DemoTransport.open());
  await link.open();
  // its contacts: the demo radio keeps none (it answers busy), so they are kept here, in callsign order
  const book = new Map<string, Uint8Array>();
  const { readMany } = link;
  link.readMany = async (what, from, to, ...a) =>
    what === 6 ? new Map([...book].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([, r], i) => [i, r] as const).filter(([i]) => i >= from && i < to)) : readMany.call(link, what, from, to, ...a);
  link.writeContacts = async (recs) => {
    for (const r of recs) {
      const call = Buffer.from(r.slice(0, 10)).toString("latin1");
      if (r[22] & 1) book.delete(call);
      else book.set(call, r);
    }
  };
  contacts.forget();
  const hello = await link.hello();
  Object.assign(radio, { phase: "connected", kind: "demo", label: "Test radio", model: modelById(RT880), hello: { ...hello, firmware: "rt880-ui v0.90.0" }, info: await link.info(), link });
  aprsSettings.forget();
  await Promise.all([channels.read()]);
  for (const p of [settings, aprsSettings, lists.quick, lists.dtmf, lists.pager]) await p.read();
  assert.equal([channels, settings, aprsSettings, lists.quick, lists.dtmf, lists.pager].map((p) => p.error).join(""), "");
}
after(() => link?.close());

let saved: Blob | undefined;
(globalThis as { window?: unknown }).window = {
  showSaveFilePicker: async () => ({ name: "x.ferrite", createWritable: async () => ({ write: async (b: Blob) => void (saved = b), close: async () => {} }) }),
};

type Page = { startWrite(): Promise<void>; commitWrite(): Promise<void>; write: unknown; error: string };
/** A page's Write, confirmed: done, read back the same. */
async function written(p: Page) {
  await p.startWrite();
  const { plan } = p.write as { plan?: { changes: unknown[]; problems?: unknown[] } };
  assert.deepEqual([p.error, plan?.problems ?? []], ["", []]);
  if (!plan!.changes.length) return void (p.write = null); // as the radio has it
  await p.commitWrite();
  const w = p.write as { step: string; verified?: boolean; error?: string } | null;
  assert.deepEqual([w?.step, w?.verified, w?.error, p.error], ["done", true, "", ""]);
  p.write = null;
}

const records = async (w: number, n: number) => [...(await link!.readMany(w, 0, n))].map(([i, r]) => `${i} ${Buffer.from(r).toString("hex")}`);

test("a backup v0.89's Console saved opens whole and goes into a v0.90", { skip }, async () => {
  const bytes = new Uint8Array(readFileSync(new URL("./fixtures/rt880-v0.89.ferrite", import.meta.url)));
  const { parts } = await readCodeplug(bytes);
  await another();
  // the radio has other channels and settings by now
  channels.setMany([channels.table.channels[0].number], { name: "Other", step: STEP, aprs: true });
  await written(channels);
  const clock = () => settings.view!.groups.flatMap((g) => g.items).find((i) => i.name === "Clock")!;
  const { id, value, choices } = clock();
  settings.change(id, choices.find((c) => c !== value)!);
  await written(settings);
  lists.dtmf.set(lists.dtmf.items.slice(1));
  await written(lists.dtmf);
  assert.notEqual(clock().value, value);
  const o = await openFile({ name: "old.ferrite", bytes });
  assert.deepEqual([o.parts, o.failed], [["channels", "settings", "dtmf"], []]);
  for (const p of [channels, settings, lists.dtmf]) await written(p);
  const was = JSON.parse(parts.channels!) as { channels: { number: number; record: string }[]; zones: { number: number; record: string }[] };
  assert.deepEqual(await records(W.CHANNEL, 1000), was.channels.map((c) => `${c.number - 1} ${c.record}`));
  assert.deepEqual(await records(W.ZONE, 24), was.zones.map((z) => `${z.number - 1} ${z.record}`));
  assert.equal(clock().value, value);
  assert.equal((await records(W.DTMF, 16)).length, JSON.parse(parts.dtmf!).memories.length);
});

test("a full backup of a v0.90 and back into another: a channel's step and APRS mark, a zone not shown on home, quick messages, telemetry and the digipeater, contacts, pager names", { skip }, async () => {
  await another();
  const n = channels.table.channels[0].number;
  channels.setMany([n], { step: STEP, aprs: true });
  channels.setZone(channels.table.zones[1].number, { ...$snapshot(channels.table.zones[1]), shown: false });
  await written(channels);
  const nine = lists.quick.items.map((q, i) => (i % 2 ? q : { own: true, text: `${i} `.padEnd(67, "x") }));
  lists.quick.set(nine);
  await written(lists.quick);
  for (const [id, v] of [["0 5 6 4", "On"], ["0 5 7 1", "On"], ["0 5 7 2", "WIDE1-1, my call"], ["0 5 7 3", "3 s"]]) aprsSettings.change(id, v);
  await written(aprsSettings);
  await link!.writeRecords(W.PAGER_NAME, [{ index: 3, record: pagerRecord({ capcode: 1_234_567, name: "Fire hall 3" }) }]);
  await lists.pager.read();
  await contacts.write([{ call: "Q1TST", name: "One" }, { call: "Q2TST", name: "Two" }]);
  assert.equal(contacts.error, "");
  const all = async () => [await records(W.CHANNEL, 1000), await records(W.ZONE, 24), await records(W.QUICK, 9), await records(W.PAGER_NAME, 16), await records(6, 24), Buffer.from((await link!.readRecord(W.APRS, 0))!).toString("hex")];
  const was = await all();
  assert.match(await backUpAll(), /contacts \(\d+\), quick messages \(\d your own\).*pager names \(\d+\)/);

  await another();
  assert.notDeepEqual(await all(), was);
  const o = await openFile({ name: "x.ferrite", bytes: new Uint8Array(await saved!.arrayBuffer()) });
  assert.deepEqual(o.failed, []);
  for (const p of [channels, settings, aprsSettings, lists.quick, lists.pager]) await written(p);
  await contacts.writePending();
  assert.deepEqual([contacts.error, contacts.pending, contacts.list], ["", null, [{ call: "Q1TST", name: "One" }, { call: "Q2TST", name: "Two" }]]);
  assert.deepEqual(await all(), was);
  assert.equal(lists.pager.nameOf(1_234_567), "Fire hall 3");
});
