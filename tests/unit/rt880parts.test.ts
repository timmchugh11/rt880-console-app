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
const { modelById, P, pagerRecord, writePlan } = core;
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

/** The contacts' record (contacts.svelte.ts). */
const CONTACT = 6;
/** The RT-880's answers put over the demo radio's; `v090`: with positions, range presets, pager names, the APRS record, the quick messages
 *  and the contacts. */
function asRt880(link: LinkType, dtmf: boolean, v090: boolean) {
  const { info, readRecord, readMany, writeRecords, writeSession } = link;
  const more: number[] = v090 ? [W.POSITION, W.PRESET, W.PRESET_SKIPS, W.PAGER_NAME, W.QUICK, CONTACT] : [];
  if (!v090) link.info = async () => ({ ...(await info.call(link)), presets: 0 });
  link.readRecord = async (what, i) => {
    if (what !== W.SETTINGS && what !== W.RADIO && !(v090 && what === W.APRS)) throw new RadioError(READ, BAD_ARG);
    return readRecord.call(link, what, i);
  };
  link.readMany = async (what, ...a) => {
    if (v090 && (what === W.SAT || what === W.SAT_INFO)) return new Map(); // none on it yet
    if (!v090 && (what === W.POSITION || what === W.PRESET)) return new Map();
    if (what !== W.CHANNEL && what !== W.ZONE && !more.includes(what) && !(dtmf && what === W.DTMF)) throw new RadioError(READ_MANY, BAD_ARG);
    return readMany.call(link, what, ...a);
  };
  link.writeRecords = async (what, ...a) => {
    if (what !== W.CHANNEL && what !== W.ZONE && !more.includes(what) && !(dtmf && what === W.DTMF)) throw new RadioError(WRITE_MANY, REFUSED);
    return writeRecords.call(link, what, ...a);
  };
  link.writeSession = async (begin, ops, progress) => {
    const stop = ops.findIndex((o) => (!v090 && o.what === "preset") || (o.what === "zone" && o.kind === "write" && o.number > 24));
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
  if (model === RT880) asRt880(link, version !== "0.65.0", version >= "0.90");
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
  // from v0.90 it has the APRS record, the contacts, the quick messages, the pager names and range presets
  await connect(RT880, "0.90.0");
  assert.match(await backUpAll(), /APRS settings.*contacts.*quick messages.*pager names/);
  assert.deepEqual(Object.keys(await savedParts()).sort(), ["aprs", "channels", "contacts", "dtmf", "pager", "presets", "quick", "satellites", "settings"]);
});

test("the RT-880's APRS pages: its settings, contacts and quick messages from v0.90, 24 contacts at the most", async () => {
  const { hasPart } = await import("../../src/lib/radios.ts");
  const has = (v: string) => (["messages", "heard", "aprs", "contacts", "quick", "waypoints"] as const).map((p) => hasPart("rt880", p, `rt880-ui v${v}`));
  assert.deepEqual(has("0.89.0"), [true, true, false, false, false, false]);
  assert.deepEqual(has("0.90.0"), [true, true, true, true, true, true]);
  await connect(RT880, "0.90.0");
  assert.equal(radio.maxContacts(1016), 24);
  await connect(RT950);
  assert.equal(radio.maxContacts(1016), 1016);
});

test("Back up everything on a Ferrite radio: every part, and one that can't be read is said, never left out in silence", async () => {
  await connect(RT950);
  await backUpAll();
  assert.deepEqual(Object.keys(await savedParts()).sort(), ["aprs", "channels", "contacts", "dtmf", "pager", "presets", "quick", "satellites", "settings", "waypoints"]);
  const { readRecord, readMany } = link!;
  link!.readRecord = async (what, i) => {
    if (what === W.APRS) throw new RadioError(READ, BAD_ARG);
    return readRecord.call(link, what, i);
  };
  assert.match(await backUpAll(), /Not in it, the radio didn't give: APRS settings \(/);
  assert.ok(!("aprs" in (await savedParts())));
  link!.readRecord = readRecord;
  link!.readMany = async (what, ...a) => {
    if (what === W.DTMF) throw new RadioError(READ_MANY, BAD_ARG);
    return readMany.call(link, what, ...a);
  };
  assert.match(await backUpAll(), /Not in it, the radio didn't give: DTMF memories \(/);
  assert.ok(!("dtmf" in (await savedParts())));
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

/** The radio's own menus change a channel, behind the table's back. */
async function onRadio(number: number, name: string) {
  const was = (await channels.readRadio()).set;
  const plan = writePlan(was, { ...was, channels: was.channels.map((c) => (c.number === number ? { ...c, name } : c)) });
  await Object.getPrototypeOf(link!).writeSession.call(link, new Uint8Array(plan.begin), plan.ops, () => {});
}
const review = () => {
  const w = channels.write;
  assert.equal(w?.step, "review", channels.error);
  return w as Extract<typeof w, { step: "review" }>;
};
const named = async (...n: number[]) => {
  const { channels: l } = (await channels.readRadio()).set;
  return n.map((k) => l.find((c) => c.number === k)!.name);
};

test("a channel changed on the RT-880 since the read stays, written beside the table's edits; changed on both, Write asks", async () => {
  for (const version of ["0.66.0", "0.96.0"]) {
    await connect(RT880, version);
    const [a, b] = channels.table.channels.map((c) => c.number);
    await onRadio(a, "By the radio");
    channels.setMany([b], { name: "By Console" });
    await channels.startWrite();
    assert.deepEqual([review().since.kept.map((c) => `${c.number} ${c.name}`), review().since.lost, review().since.unsure], [[`${a} By the radio`], [], false]);
    await channels.commitWrite();
    assert.deepEqual([done().error, done().verified], ["", true]);
    assert.deepEqual(await named(a, b), ["By the radio", "By Console"]);
    assert.equal(channels.pending, 0);

    for (const [take, theirs, name] of [["radio", "Theirs", "Theirs"], ["mine", "Theirs again", "Mine"]] as const) {
      await onRadio(a, theirs);
      channels.setMany([a], { name: "Mine" });
      await channels.startWrite();
      assert.deepEqual(review().since.conflicts.map((c) => c.number), [a]);
      await channels.commitWrite(); // not settled: nothing goes
      assert.equal(channels.write?.step, "review");
      channels.settle(take);
      await channels.commitWrite();
      assert.deepEqual([done().error, done().verified], ["", true]);
      assert.deepEqual(await named(a), [name]);
    }
  }
});

test("the RT-880's limits with the radio's own changes kept: the merged table counts, not only this one", async () => {
  await connect(RT880, "0.96.0");
  zones(23);
  await channels.startWrite();
  await channels.commitWrite();
  assert.deepEqual([done().error, done().verified], ["", true]);
  const was = (await channels.readRadio()).set;
  const [n, m] = channels.table.channels.map((c) => c.number);
  zones(24); // here: one more, and a channel changed on the radio
  await onRadio(n, "By the radio");
  await channels.startWrite();
  assert.deepEqual([problems(), review().since.kept.map((c) => c.number)], [[], [n]]);
  channels.closeWrite();
  zones(25);
  channels.setMany([m], { name: "Mine" });
  await channels.startWrite();
  assert.deepEqual(problems(), ["this radio holds 24 zones and the table has 25: delete 1, then write again"]);
  assert.equal(was.zones.length, 23);
});

test("the RT-880 doesn't say which one it is: another connection and other channels, and Write asks before it replaces any", async () => {
  await connect(RT880, "0.96.0");
  const id = radio.info!.uid;
  const [a, b] = channels.table.channels.map((c) => c.number);
  try {
    radio.info = { ...radio.info!, uid: new Array(12).fill(0) };
    await channels.read();
    const held = $snapshot(channels.table);
    // the same channels: nothing to ask
    const { link: l } = radio as unknown as { link: LinkType };
    const other = Object.create(l) as LinkType;
    channels.setMany([b], { name: "By Console" });
    Object.assign(radio, { link: other });
    await channels.startWrite();
    assert.deepEqual([review().since.unsure, review().since.lost, review().since.kept], [false, [], []]);
    channels.closeWrite();
    // others: it asks, naming what goes
    await onRadio(a, "By the radio");
    await channels.startWrite();
    assert.deepEqual([review().since.unsure, review().since.other, review().since.lost.map((c) => `${c.number} ${c.name}`)], [true, null, [`${a} By the radio`]]);
    await channels.commitWrite();
    assert.equal(channels.write?.step, "review");
    // the owner says it's the same radio: its change stays
    channels.sameRadio();
    assert.deepEqual([review().since.unsure, review().since.lost, review().since.kept.map((c) => c.number)], [false, [], [a]]);
    channels.closeWrite();
    // another connection again; this time the table goes in whole
    Object.assign(radio, { link: Object.create(l) });
    await channels.startWrite();
    assert.equal(review().since.unsure, true);
    channels.agree(true);
    await channels.commitWrite();
    assert.deepEqual([done().error, done().verified], ["", true]);
    assert.deepEqual(await named(a, b), [held.channels[0].name, "By Console"]);
  } finally {
    radio.info = { ...radio.info!, uid: id };
  }
});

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

test("a write with positions and range presets to a Ferrite radio, or the RT-880 from v0.90: all of it, nothing stays", async () => {
  for (const [model, version] of [[RT950], [RT880, "0.90.0"]] as [number, string?][]) {
    await connect(model, version);
    const home = extras();
    await channels.startWrite();
    await channels.commitWrite();
    assert.deepEqual([done().error, done().verified], ["", true]);
    assert.equal(channels.baseHome, home);
    assert.deepEqual(channels.base!.channels[0].pos, [45.4215, -75.6972]);
    assert.deepEqual((channels.basePresets as Preset[]).at(-1)!.skips, [14_600_000]);
    assert.equal(channels.pending, 0);
    assert.ok(!channels.stays);
  }
});

test("what a channel, Live View and the Event Log leave out: each from the version that has it", async () => {
  const { hasPart, rt880Version } = await import("../../src/lib/radios.ts");
  assert.deepEqual(["rt880-ui v0.65.0", "ferrite v0.9.17"].map(rt880Version), ["0.65.0", ""]);
  // the receive-only build and the bench's are the same firmware, and have what their version has
  assert.deepEqual(["rt880-ui v0.82.0", "rt880-ui v0.82.0-rx", "rt880-ui v0.82.0-bench"].map(rt880Version), ["0.82.0", "0.82.0", "0.82.0"]);
  assert.ok((["channel extras", "slot groups", "events", "positions", "slot letters", "slot bands"] as const).every((p) => hasPart("rt880", p, "rt880-ui v0.82.0-rx") === hasPart("rt880", p, "rt880-ui v0.82.0")));
  assert.equal(hasPart("rt880", "slot letters", "rt880-ui v0.69.0-rx"), false);
  const has = (v: string) => (["channel extras", "slot groups", "events", "positions", "slot letters", "slot bands", "presets", "hidden channels"] as const).map((p) => hasPart("rt880", p, `rt880-ui v${v}`));
  assert.deepEqual(has("0.69.0"), [false, false, false, false, false, false, false, false]);
  assert.deepEqual(has("0.70.0"), [false, false, false, false, true, false, false, false]);
  assert.deepEqual(has("0.90.0"), [true, true, true, true, true, false, true, true]);
  assert.ok((["channel extras", "slot groups", "events", "positions", "slot letters", "slot bands"] as const).every((p) => hasPart("rt950", p) && hasPart("", p)));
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

test("the published v0.92 is v0.88 with two faults put right: nothing of v0.90's is asked of it", async () => {
  const { hasPart } = await import("../../src/lib/radios.ts");
  const parts = ["dtmf", "messages", "heard", "events", "satellites", "aprs", "contacts", "quick", "positions", "presets", "pager"] as const;
  const has = (v: string) => parts.map((p) => hasPart("rt880", p, `rt880-ui v${v}`));
  for (const v of ["0.92.0", "0.92.0-rx"]) assert.deepEqual(has(v), has("0.88.0"), v);
  assert.deepEqual(has("0.92.0").slice(0, 4), [true, true, true, false]);
  assert.ok(has("0.95.0-rx").every(Boolean));
});

test("the decoders: the pager's pages, settings and names are there, the names from v0.90; ACARS's own frequencies aren't", async () => {
  const { hasPart, RT880_NO_SECTION } = await import("../../src/lib/radios.ts");
  assert.ok(!["decoders", "decoders-pager", "decoders-pager-names"].some((p) => RT880_NO_SECTION.includes(p)));
  assert.deepEqual(["0.89.0", "0.90.0"].map((v) => hasPart("rt880", "pager", `rt880-ui v${v}`)), [false, true]);
  // the names' store never asks an older one for them (Decoders › Pager has it look), and reads and writes a v0.90's
  const look = async (version: string) => {
    await connect(RT880, version);
    const { readMany } = link!;
    let asked = 0;
    link!.readMany = async (what, ...a) => (asked++, readMany.call(link, what, ...a));
    lists.pager.ensure();
    await new Promise((r) => setTimeout(r, 50));
    return asked;
  };
  assert.deepEqual([await look("0.89.0"), lists.pager.error, lists.pager.nameOf(1_234_567)], [0, "", undefined]);
  assert.ok((await look("0.90.0")) > 0);
  assert.equal(lists.pager.error, "");
  await link!.writeRecords(W.PAGER_NAME, [{ index: 3, record: pagerRecord({ capcode: 1_234_567, name: "Fire hall 3" }) }]);
  await lists.pager.read();
  assert.equal(lists.pager.nameOf(1_234_567), "Fire hall 3");
});

test("the APRS messages on a radio that sends no events: its newest asked for, the list read again only when it changed", async () => {
  const { aprs } = await import("../../src/lib/aprs.svelte.ts");
  const { hasPart, RT880_NO_SECTION } = await import("../../src/lib/radios.ts");
  assert.deepEqual(["0.83.0", "0.84.0"].map((v) => hasPart("rt880", "messages", `rt880-ui v${v}`)), [false, true]);
  assert.deepEqual(["0.87.0", "0.88.0"].map((v) => hasPart("rt880", "heard", `rt880-ui v${v}`)), [false, true]);
  assert.ok(!["aprs-messages", "aprs-heard", "aprs-map", "aprs-contacts", "aprs-quick", "aprs-settings"].some((p) => RT880_NO_SECTION.includes(p)));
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
  assert.deepEqual(tabs, ["aprs-messages", "aprs-quick", "aprs-heard", "aprs-map", "aprs-waypoints", "aprs-contacts", "aprs-settings"]);
  const out = /\|pages\/\(\?:([^)]*)\)/.exec(vite)![1].split("|");
  assert.ok(out.includes("Terminal"));
  for (const p of [...tabs, "satellites", "decoders-pager", "decoders-pager-names"]) {
    // (the map: only in a build with tiles to draw it on)
    assert.ok(app.includes(`{:else if ${p === "aprs-map" ? "HAS_MAP && " : ""}page === "${p}"}`), `${p} isn't drawn for the RT-880`);
    const file = p.replace("decoders-pager-names", "pagerNames").replace("decoders-pager", "pager").replace(/(^|-)(\w)/g, (_, _d, c) => c.toUpperCase());
    assert.ok(!out.includes(file), `${p} is left out of the build`);
  }
});

test("Satellites on the RT-880: the page and the sync from the firmware that has them; the clock on every firmware", async () => {
  const { satellites } = await import("../../src/lib/satellites.svelte.ts");
  const { sites } = await import("../../src/lib/sites.svelte.ts");
  const { hasPart, RT880_NO_SECTION } = await import("../../src/lib/radios.ts");
  const { readFileSync } = await import("node:fs");
  assert.deepEqual(["0.89.0", "0.90.0"].map((v) => hasPart("rt880", "satellites", `rt880-ui v${v}`)), [false, true]);
  assert.ok(!RT880_NO_SECTION.includes("satellites") && RT880_NO_SECTION.includes("sstv"));
  const text = readFileSync(new URL("../e2e/fixtures/satellites/sats.json", import.meta.url), "utf8");
  sites.client.sats = async () => ({ text, kept: false }) as Awaited<ReturnType<typeof sites.client.sats>>;
  for (const [v, on] of [["0.89.0", false], ["0.90.0", true]] as const) {
    await connect(RT880, v);
    // its places for them, none written yet (the records themselves: rt880-ui's linktest/tests/sats.rs)
    const places = new Map<number, Uint8Array>();
    let info: Uint8Array | null = null;
    let clock = new Uint8Array(4);
    const { readMany, writeRecords, ok } = link!;
    const seen = { reads: 0, writes: 0, clocks: 0 };
    const sat = (what: number) => what === W.SAT || what === W.SAT_INFO;
    link!.readMany = async (what, ...a) => {
      if (!sat(what)) return readMany.call(link, what, ...a);
      seen.reads++;
      return what === W.SAT ? new Map(places) : new Map(info ? [[0, info]] : []);
    };
    link!.writeRecords = async (what, ...a) => {
      if (!sat(what)) return writeRecords.call(link, what, ...a);
      seen.writes++;
      for (const { index, record } of a[0] as { index: number; record: Uint8Array }[])
        if (what === W.SAT_INFO) info = record;
        else if (index === P.satAll) places.clear();
        else places.set(index, record);
      return undefined as never;
    };
    link!.ok = async (ty, p, ms) => {
      if (ty !== P.msg.CLOCK) return ok.call(link, ty, p, ms);
      if (p) (seen.clocks++, (clock = p));
      return new Uint8Array([...clock, p || seen.clocks ? 2 : 0]);
    };
    satellites.toast = "";
    assert.equal(satellites.supported, on);
    await satellites.connected(link!);
    assert.ok(seen.clocks > 0, "the radio's clock set");
    assert.deepEqual([seen.reads > 0, seen.writes], [on, on ? 2 : 0]);
    assert.equal(/held no satellites: put your \d+ picks? on it/.test(satellites.toast), on, satellites.toast);
  }
  assert.deepEqual(satellites.held!.map((s) => s.id), satellites.toWrite.map((s) => s.id));
});

function $snapshot<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

test("the RT-880G: waypoints and GPS once the radio has shown a receiver, 63 of them at most; a standard RT-880 as before", async () => {
  const { hasPart, RT880_NO_SECTION } = await import("../../src/lib/radios.ts");
  const { settingsView, settingsLen, useCoreFor } = await import("../../src/lib/core.ts");
  const { readFileSync } = await import("node:fs");
  const own = await import("../../src/core-wasm/core-rt880.js");
  own.initSync({ module: readFileSync(new URL("../../src/core-wasm/core-rt880_bg.wasm", import.meta.url)) });
  assert.deepEqual(["0.89.0", "0.90.0"].map((v) => hasPart("rt880", "waypoints", `rt880-ui v${v}`)), [false, true]);
  assert.ok(!RT880_NO_SECTION.includes("aprs-waypoints"), "the page goes by radio.has");
  const row = () => settingsView(new Uint8Array(settingsLen()), {}).groups.flatMap((g) => g.items).find((i) => i.id === "0 6 1")!;
  /** The demo radio as an RT-880 with a receiver (its waypoints given out, 63 places) or without. */
  const as = async (gps: boolean, version = "0.90.0") => {
    await connect(RT880, version);
    await useCoreFor(RT880); // (the demo radio put its own in use)
    const { readMany, writeRecords } = link!;
    const asked: number[] = [];
    const [read, write] = [Link.prototype.readMany.bind(link!), Link.prototype.writeRecords.bind(link!)];
    link!.readMany = async (what, ...a) => {
      if (what === W.WAYPOINT) asked.push(a[1]);
      return what === W.WAYPOINT && gps ? read(what, ...a) : readMany.call(link, what, ...a);
    };
    link!.writeRecords = async (what, ...a) => (what === W.WAYPOINT && gps ? write(what, ...a) : writeRecords.call(link, what, ...a));
    await radio.lookGps(link!);
    return asked;
  };
  const w = lists.waypoints;
  try {
    // before v0.90 it isn't even asked
    assert.deepEqual([await as(true, "0.89.0"), radio.gps, radio.has("waypoints")], [[], false, false]);
    assert.deepEqual([await as(false), radio.gps, radio.has("waypoints"), w.supported], [[1], false, false, false]);
    assert.deepEqual([row().kind, row().note], ["readonly", "no GPS here"]);
    await assert.rejects(w.readRadio(), /has no waypoints/);
    await backUpAll();
    assert.ok(!("waypoints" in (await savedParts())));
    // a receiver
    await as(true);
    assert.deepEqual([radio.gps, radio.has("waypoints"), w.supported, w.max], [true, true, true, 63]);
    assert.deepEqual([row().kind, row().note, row().choices.join(" ")], ["pick", "", "Off Auto On"]);
    await w.read();
    assert.equal(w.error, "");
    const had = w.items.length;
    w.add("Test hill", [10.5, 20.25]);
    await w.startWrite();
    await w.commitWrite();
    const done = w.write as Extract<typeof w.write, { step: "done" }>;
    assert.deepEqual([done.step, done.error, done.verified, w.items.length, w.items[0].name], ["done", "", true, had + 1, "Test hill"]);
    w.write = null;
    await backUpAll();
    assert.match((await savedParts()).waypoints!, /Test hill/);
    // the 64th is said before anything is sent
    while (w.items.length < 64) w.add(`P${w.items.length}`, [1, w.items.length]);
    await w.startWrite();
    assert.ok(w.write?.step === "review" && w.write.plan.problems.some((p) => p === "64 waypoints: the radio keeps 63"));
    w.write = null;
    w.revert();
    // what the radio's screen says later counts too (a receiver found after the connect)
    await as(false);
    const see = (text: string) => (radio as unknown as { setUi(u: unknown): void }).setUi(core.parseUi(text));
    see("bar lock=0 battery=80 clock=\"\"\n");
    assert.equal(radio.gps, false, "a standard radio says nothing of a GPS");
    see("bar lock=0 gps=searching battery=80 clock=\"\"\n");
    assert.deepEqual([radio.gps, radio.has("waypoints"), row().kind], [true, true, "pick"]);
  } finally {
    await as(false);
    await useCoreFor(RT950);
  }
  // a Ferrite radio: all of it, 2,032
  await connect(RT950);
  assert.deepEqual([radio.has("waypoints"), w.max], [true, 2032]);
});
