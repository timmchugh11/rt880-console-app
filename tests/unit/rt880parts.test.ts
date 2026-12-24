// What the RT-880 hasn't got (radios.ts), through the stores that read and write a radio: Back up
// everything, a write with more zones than it holds, and a write with positions and range presets. The radio is the
// demo radio (ferrite's own link session), with the RT-880's refusals over it as rt880-ui's app/src/link.rs and
// store.rs give them. Each test runs on a Ferrite radio too: nothing changes there.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import "./stores.ts";
import type { Link as LinkType } from "../../src/lib/link.ts";
import type { Preset } from "../../src/lib/core.ts";

const core = await import("../../src/lib/core.ts");
await core.loadCore();
const { modelById, P } = core;
const { Link, RadioError, WriteError } = await import("../../src/lib/link.ts");
const { DemoTransport } = await import("../../src/lib/transport/demo.ts");
const { radio } = await import("../../src/lib/radio.svelte.ts");
const { channels } = await import("../../src/lib/channels.svelte.ts");
const { aprsSettings } = await import("../../src/lib/aprsSettings.svelte.ts");
const { lists } = await import("../../src/lib/lists.svelte.ts");
const { backUpAll } = await import("../../src/lib/codeplug.svelte.ts");
const { readCodeplug } = await import("../../src/lib/codeplug.ts");

const RT950 = 1;
const RT880 = 0xf8;
const BAD_ARG = 3;
const REFUSED = 4;
const INVALID = 9;
const { READ, READ_MANY, WRITE_MANY } = P.msg;
const W = P.what;

/** The RT-880's answers put over the demo radio's. */
function asRt880(link: LinkType, dtmf: boolean) {
  const { info, readRecord, readMany, writeRecords, writeSession } = link;
  link.info = async () => ({ ...(await info.call(link)), presets: 0 });
  link.readRecord = async (what, i) => {
    if (what !== W.SETTINGS && what !== W.RADIO) throw new RadioError(READ, BAD_ARG);
    return readRecord.call(link, what, i);
  };
  link.readMany = async (what, ...a) => {
    if (what === W.POSITION || what === W.PRESET) return new Map();
    if (what !== W.CHANNEL && what !== W.ZONE && !(dtmf && what === W.DTMF)) throw new RadioError(READ_MANY, BAD_ARG);
    return readMany.call(link, what, ...a);
  };
  link.writeRecords = async (what, ...a) => {
    if (what !== W.CHANNEL && what !== W.ZONE && !(dtmf && what === W.DTMF)) throw new RadioError(WRITE_MANY, REFUSED);
    return writeRecords.call(link, what, ...a);
  };
  link.writeSession = async (begin, ops, progress) => {
    const stop = ops.findIndex((o) => o.what === "preset" || (o.what === "zone" && o.kind === "write" && o.number > 24));
    await writeSession.call(link, begin, stop < 0 ? ops : ops.slice(0, stop), progress);
    if (stop < 0) return;
    const why = ops[stop].what === "zone" ? new RadioError(WRITE_MANY, INVALID, new TextEncoder().encode("full: the RT-880 holds 24 zones")) : new RadioError(WRITE_MANY, REFUSED);
    throw new WriteError(ops[stop], stop, why);
  };
}

/** A radio connected (no Live View polling), its channels read, and every write to it counted. */
let link: LinkType | undefined;
async function connect(model: number, version = "0.66.0") {
  link?.close();
  link = new Link(await DemoTransport.open());
  await link.open();
  const hello = await link.hello();
  if (model === RT880) asRt880(link, version !== "0.65.0");
  const seen = { writes: 0 };
  const { writeRecords, writeSession } = link;
  link.writeRecords = (...a) => (seen.writes++, writeRecords.apply(link, a));
  link.writeSession = (...a) => (seen.writes++, writeSession.apply(link, a));
  Object.assign(radio, { phase: "connected", kind: "demo", label: "Test radio", model: modelById(model), hello: { ...hello, ...(model === RT880 && { firmware: `rt880-ui v${version}` }) }, info: await link.info(), link });
  aprsSettings.forget();
  await channels.read();
  assert.equal(channels.error, "");
  return seen;
}
after(() => link?.close());

/** What a backup saved, by the browser's save dialog. */
let saved: Blob | undefined;
(globalThis as { window?: unknown }).window = {
  showSaveFilePicker: async () => ({ name: "x.ferrite", createWritable: async () => ({ write: async (b: Blob) => void (saved = b), close: async () => {} }) }),
};
const savedParts = async () => (await readCodeplug(new Uint8Array(await saved!.arrayBuffer()))).parts;

const done = () => {
  const w = channels.write;
  assert.equal(w?.step, "done", channels.error);
  return w as Extract<typeof w, { step: "done" }>;
};
const problems = () => {
  const w = channels.write;
  assert.equal(w?.step, "review", channels.error);
  return (w as Extract<typeof w, { step: "review" }>).plan.problems.map((p) => p.error);
};

test("Back up everything on the RT-880: the parts it has, and the notice names those alone", async () => {
  await connect(RT880);
  const notice = await backUpAll();
  assert.deepEqual(Object.keys(await savedParts()).sort(), ["channels", "dtmf", "settings"]);
  assert.match(notice, /DTMF/);
  // before v0.66 it had no DTMF memories
  await connect(RT880, "0.65.0");
  const before = await backUpAll();
  assert.deepEqual(Object.keys(await savedParts()).sort(), ["channels", "settings"]);
  assert.match(before, /^Backed up channels \(\d+\) and zones \(\d+\), settings as x\.ferrite\.$/);
});

test("Back up everything on a Ferrite radio: every part, and one that can't be read is an error, not left out", async () => {
  await connect(RT950);
  await backUpAll();
  assert.deepEqual(Object.keys(await savedParts()).sort(), ["aprs", "channels", "dtmf", "presets", "quick", "settings", "waypoints"]);
  const { readRecord, readMany } = link!;
  link!.readRecord = async (what, i) => {
    if (what === W.APRS) throw new RadioError(READ, BAD_ARG);
    return readRecord.call(link, what, i);
  };
  await assert.rejects(backUpAll(), /no APRS record/);
  link!.readRecord = readRecord;
  link!.readMany = async (what, ...a) => {
    if (what === W.DTMF) throw new RadioError(READ_MANY, BAD_ARG);
    return readMany.call(link, what, ...a);
  };
  await assert.rejects(backUpAll(), RadioError);
});

test("the RT-880's lists aren't asked for: no error in place of a list it hasn't got", async () => {
  await connect(RT880, "0.65.0");
  assert.deepEqual(Object.values(lists).map((l) => l.supported), [false, false, false, false]);
  await connect(RT880);
  assert.deepEqual(Object.entries(lists).filter(([, l]) => l.supported).map(([k]) => k), ["dtmf"]);
  await connect(RT950);
  assert.deepEqual(Object.values(lists).map((l) => l.supported), [true, true, true, true]);
});

/** The table with `n` zones. */
function zones(n: number) {
  while (channels.table.zones.length < n) assert.equal(channels.addZone(`Z${channels.table.zones.length + 1}`, 512), "");
}

test("more zones than the RT-880 holds: refused with both numbers before anything is written", async () => {
  const seen = await connect(RT880);
  zones(27);
  await channels.startWrite();
  assert.deepEqual(problems(), ["this radio holds 24 zones and the table has 27: delete 3, then write again"]);
  await channels.commitWrite();
  assert.equal(channels.write?.step, "review");
  assert.equal(seen.writes, 0);
  channels.closeWrite();

  while (channels.table.zones.length > 24) channels.deleteZone(channels.table.zones.length);
  await channels.startWrite();
  assert.deepEqual(problems(), []);
  await channels.commitWrite();
  assert.deepEqual([done().error, done().verified], ["", true]);
  assert.equal(channels.base!.zones.length, 24);
});

test("a channel number past the RT-880's last: refused before anything is written; a Ferrite radio takes it", async () => {
  const seen = await connect(RT880);
  const last = () => channels.table.channels.length - 1;
  const at = (number: number) => (channels.table.channels[last()] = { ...channels.table.channels[last()], number });
  at(1001);
  await channels.startWrite();
  assert.deepEqual(problems(), ["this radio holds channels 1 to 1000 and the table has 1 above that: move or delete it, then write again"]);
  await channels.commitWrite();
  assert.equal(seen.writes, 0);
  channels.closeWrite();
  at(1000);
  await channels.startWrite();
  assert.deepEqual(problems(), []);
  channels.closeWrite();

  await connect(RT950);
  at(1001);
  await channels.startWrite();
  assert.deepEqual(problems(), []);
  channels.closeWrite();
});

test("a Ferrite radio takes them, as before", async () => {
  await connect(RT950);
  zones(27);
  await channels.startWrite();
  assert.deepEqual(problems(), []);
  await channels.commitWrite();
  assert.deepEqual([done().error, done().verified], ["", true]);
  assert.equal(channels.base!.zones.length, 27);
});

test("the zones editor's limit: the connected radio's, else Ferrite's", async () => {
  await connect(RT880);
  assert.equal(radio.maxZones, 24);
  zones(24);
  assert.equal(channels.addZone("One more"), "At most 24 zones.");
  await connect(RT950);
  assert.equal(radio.maxZones, P.limits.zones);
  radio.model = null;
  assert.equal(radio.maxZones, P.limits.zones);
});

/** A position, a range preset with a skipped frequency and another home channel in the table. The home channel. */
function extras(): number {
  const [a, b] = channels.table.channels;
  channels.table.channels[0] = { ...a, name: "Renamed", pos: [45.4215, -75.6972] };
  assert.equal(channels.addPreset(), channels.presets.length);
  channels.setPresetSkips(channels.presets.length, [14_600_000]);
  return (channels.home = channels.baseHome === b.number ? a.number : b.number);
}

test("a write with positions and range presets to the RT-880: the rest goes in, home channel too; they stay in Console", async () => {
  await connect(RT880);
  const home = extras();
  const presets = $snapshot(channels.presets);
  await channels.startWrite();
  await channels.commitWrite();
  assert.deepEqual([done().error, done().verified], ["", true]);
  assert.equal(channels.base!.channels[0].name, "Renamed");
  assert.equal(channels.baseHome, home);
  assert.equal(channels.stays, "Kept in Console only: 1 channel position and 1 range preset. This radio doesn't store those.");
  // Still in the table, and still counted as not on the radio (so a read asks before dropping them)
  assert.deepEqual(channels.table.channels[0].pos, [45.4215, -75.6972]);
  assert.deepEqual($snapshot(channels.presets), presets);
  assert.equal(channels.pending, 2);

  // Again: nothing left that this radio takes
  await channels.startWrite();
  const w = channels.write as { plan: { ops: unknown[]; changes: unknown[]; positions: number[] }; presets: unknown };
  assert.deepEqual([w.plan.ops, w.plan.changes, w.plan.positions, w.presets], [[], [], [], null]);
});

test("a write with positions and range presets to a Ferrite radio: all of it, nothing stays", async () => {
  await connect(RT950);
  const home = extras();
  await channels.startWrite();
  await channels.commitWrite();
  assert.deepEqual([done().error, done().verified], ["", true]);
  assert.equal(channels.baseHome, home);
  assert.deepEqual(channels.base!.channels[0].pos, [45.4215, -75.6972]);
  assert.deepEqual((channels.basePresets as Preset[]).at(-1)!.skips, [14_600_000]);
  assert.equal(channels.pending, 0);
  assert.ok(!channels.stays);
});

test("what a channel, Live View and the Event Log leave out: each from the version that has it", async () => {
  const { hasPart, rt880Version } = await import("../../src/lib/radios.ts");
  assert.deepEqual(["rt880-ui v0.65.0", "ferrite v0.9.17"].map(rt880Version), ["0.65.0", ""]);
  // the receive-only build and the bench's are the same firmware, and have what their version has
  assert.deepEqual(["rt880-ui v0.82.0", "rt880-ui v0.82.0-rx", "rt880-ui v0.82.0-bench"].map(rt880Version), ["0.82.0", "0.82.0", "0.82.0"]);
  assert.ok((["channel extras", "slot groups", "events", "positions", "slot letters"] as const).every((p) => hasPart("rt880", p, "rt880-ui v0.82.0-rx") === hasPart("rt880", p, "rt880-ui v0.82.0")));
  assert.equal(hasPart("rt880", "slot letters", "rt880-ui v0.69.0-rx"), false);
  const has = (v: string) => (["channel extras", "slot groups", "events", "positions", "slot letters"] as const).map((p) => hasPart("rt880", p, `rt880-ui v${v}`));
  assert.deepEqual(has("0.69.0"), [false, false, false, false, false]);
  assert.deepEqual(has("0.70.0"), [false, false, false, false, true]);
  assert.ok((["channel extras", "slot groups", "events", "positions", "slot letters"] as const).every((p) => hasPart("rt950", p) && hasPart("", p)));
});

test("the Event Log on a radio that sends no events: asked for its newest record, read again only when there is one", async () => {
  const { activity } = await import("../../src/lib/activity.svelte.ts");
  await connect(RT880, "0.70.0");
  // a log of `next` records, its reads counted
  let next = 3;
  let reads = 0;
  const { ok } = link!;
  link!.log = async () => (reads++, { next, held: next, records: [] });
  link!.ok = async (ty, p, ms) => {
    if (ty !== P.msg.LOG_READ) return ok.call(link, ty, p, ms);
    assert.deepEqual([...p!], [255, 255, 255, 255, 1], "the newest alone");
    const b = new Uint8Array(8);
    new DataView(b.buffer).setUint32(0, next, true);
    return b;
  };
  await activity.look();
  assert.equal(reads, 0, "not before the page has read it");
  await activity.refresh();
  await activity.look();
  assert.equal(reads, 1);
  next = 4;
  await activity.look();
  await activity.look();
  assert.deepEqual([reads, activity.held, activity.error], [2, 4, ""]);
});

test("the APRS messages on a radio that sends no events: its newest asked for, the list read again only when it changed", async () => {
  const { aprs } = await import("../../src/lib/aprs.svelte.ts");
  const { hasPart, RT880_NO_SECTION } = await import("../../src/lib/radios.ts");
  assert.deepEqual(["0.83.0", "0.84.0"].map((v) => hasPart("rt880", "messages", `rt880-ui v${v}`)), [false, true]);
  assert.deepEqual(["0.87.0", "0.88.0"].map((v) => hasPart("rt880", "heard", `rt880-ui v${v}`)), [false, true]);
  assert.ok(!["aprs-messages", "aprs-heard"].some((p) => RT880_NO_SECTION.includes(p)) && RT880_NO_SECTION.includes("aprs-map"));
  await connect(RT880, "0.84.0");
  const msg = (text: string, state = "pending", inbound = false) => ({ inbound, state, state_n: 0, tries: 0, ago_s: 5, peer: "Q0ABC-9", text });
  let list = [msg("one")];
  let reads = 0;
  link!.heard = async () => ({ count: 0, stations: [] });
  link!.msgs = async () => (reads++, { count: list.length, messages: list });
  link!.newestMsgs = async () => ({ count: list.length, messages: list.slice(0, 2) });
  await aprs.look();
  assert.equal(reads, 0, "not before the page has read it");
  await aprs.refresh();
  await aprs.look();
  assert.equal(reads, 1);
  list = [msg("one", "acked")];
  await aprs.look();
  await aprs.look();
  assert.deepEqual([reads, aprs.messages[0].state], [2, "acked"]);
  list = [msg("two", "unread", true), ...list];
  await aprs.look();
  assert.deepEqual([reads, aprs.messages.map((m) => m.text)], [3, ["two", "one"]]);
  // read here: not taken for a change while the radio hasn't heard of it
  await aprs.markRead("Q0ABC-9");
  await aprs.look();
  assert.deepEqual([reads, aprs.messages[0].state], [3, "read"]);
});

test("the stations heard on a radio that sends no events: the same, from the firmware that has them on", async () => {
  const { aprs } = await import("../../src/lib/aprs.svelte.ts");
  const st = (call: string, times = 1) => ({ call, times, symbol: 0, symbol_name: "Car", ago_s: 5, lat: null, lon: null, course: null, speed: null, alt_m: null, path: "", comment: "" });
  let list = [st("Q1AAA")];
  let [reads, asked] = [0, 0];
  for (const v of ["0.87.0", "0.88.0"]) {
    [reads, asked] = [0, 0];
    list = [st("Q1AAA")];
    await connect(RT880, v);
    link!.msgs = link!.newestMsgs = async () => ({ count: 0, messages: [] });
    link!.heard = async () => (reads++, { count: list.length, stations: list });
    link!.newestHeard = async () => (asked++, { count: list.length, stations: list.slice(0, 2) });
    await aprs.refresh();
    await aprs.look();
    assert.deepEqual([reads, asked], [1, v === "0.88.0" ? 1 : 0]);
  }
  list = [st("Q1BBB"), ...list];
  await aprs.look();
  list = [st("Q1BBB", 2), list[1]];
  await aprs.look();
  await aprs.look();
  assert.deepEqual([reads, aprs.stations.map((s) => `${s.call} ${s.times}`)], [3, ["Q1BBB 2", "Q1AAA 1"]]);
});

test("every APRS page this radio is shown is in this app's build: App.svelte draws it, and vite.config.js doesn't leave it out", async () => {
  const { readFileSync } = await import("node:fs");
  const { RT880_NO_SECTION } = await import("../../src/lib/radios.ts");
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
  const [app, vite] = [read("src/App.svelte"), read("vite.config.js")];
  const tabs = [...app.matchAll(/id: "(aprs-\w+)"/g)].map((m) => m[1]).filter((p) => !RT880_NO_SECTION.includes(p));
  assert.deepEqual(tabs, ["aprs-messages", "aprs-heard"]);
  const out = new RegExp(`^${/\|(Aprs\(\?![^)]*\)\\\\w\+)/.exec(vite)![1].replace("\\\\", "\\")}$`);
  assert.ok(out.test("AprsMap"));
  for (const p of tabs) {
    assert.ok(app.includes(`{:else if page === "${p}"}`), `${p} isn't drawn for the RT-880`);
    assert.ok(!out.test(p.replace(/(^|-)(\w)/g, (_, _d, c) => c.toUpperCase())), `${p} is left out of the build`);
  }
});

function $snapshot<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}
