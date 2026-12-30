// The RT-880's core (scripts/build-wasm.mjs, Ferrite's crates built with `radio-rt880`): Radio Settings
// on one offers what its firmware acts on, by Ferrite's names, and shows the rest read only with the reason. That the
// two agree row by row is the core's own test (core/src/rt880menu.rs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import "./stores.ts";
import type { SettingItem, SettingsGroup } from "../../src/lib/core.ts";

const { present } = await import("../../src/lib/settingsNotes.ts");
const js = new URL("../../src/core-wasm/core-rt880.js", import.meta.url);
const skip = !existsSync(js) && "no RT-880 core build (npm run wasm)";
const core = skip ? null : await import(js.href);
core?.initSync({ module: readFileSync(new URL("../../src/core-wasm/core-rt880_bg.wasm", import.meta.url)) });

const extras = { "0 1 1": "A+B", "0 7 7 1": "Level 1", "0 7 5 5": "Packet" };
const view = (): SettingsGroup[] => JSON.parse(core.settings_view(new Uint8Array(core.settings_len()), JSON.stringify(extras))).groups;
const names = (items: { name: string }[]) => items.map((i) => i.name);

test("the settings the RT-880 acts on, by Ferrite's names, and no others", { skip }, () => {
  const items = present(view(), null).flatMap((g) => g.items);
  // read only on every radio, or until something else is set: not greyed for this radio
  const anywhere = /^(Set on the radio|receive only|Dim is off)/;
  assert.deepEqual(names(items.filter((i) => i.kind !== "readonly" || anywhere.test(i.note))), [
    "Watch", "Resume", "Priority check", "Range presets", "Skip list", "Pause time", "Direction", "Scan inputs", "Return to", "Channel shows", "Local zone", "Step", "AGC", "Radio monitor", "Sleep timer", "Bars", "Step", "Sweep speed", "Trigger", "Waterfall row", "Decode", "Frequency", "Capcode filter", "Named only", "DTMF decode", "Popups", "CW decode", "Message card", "APRS mode", "Position source", "Fixed position", "Mute speaker", "Coordinates", "Units", "Time zone", "Clock", "Fixed position", "Theme", "Colour", "Layout", "S-meter", "Power-on text", "Power-on text", "Boot screen", "Airband 8.33",
    "Timeout", "Brightness", "On transmit", "Wake on", "Key light", "Dim", "Dark after", "Key beep", "Beep volume", "Alert tones", "Message sound", "Message volume", "Talk permit", "Permit volume", "LEDs",
    "Battery Save", "Low Power Mode", "Auto below", "Auto power off", "Menu timeout", "Timeout", "Radio mic", "End tone", "Speed", "Sidetone", "Start delay", "DTMF memories", "Callsign", "CW ID",
    "Busy lockout default", "Subtone level", "Tail removal", "Phase", "Extend TX", "TX high-pass", "Pre-emphasis", "RX high-pass", "Auto lock", "PIN lock", "Change PIN", "Region", "Side 1", "Side 2", "Power", "Timeout", "Hang time", "Tone gate", "ID", "Speaker", "Name", "Phone", "E-mail",
  ]);
});

test("the rest: read only, with the reason, and no link to a page this radio hasn't got", { skip }, () => {
  const items = present(view(), null).flatMap((g) => g.items);
  assert.deepEqual(items.filter((i) => i.kind === "link").map((i) => i.id), ["0 1 4", "0 1 5", "dtmf-memories"]);
  const why = (id: string) => items.find((i) => i.id === id)!.note;
  assert.deepEqual(["0 5 9 5", "0 5 8", "0 6 1", "0 9 2 1", "acars.own.1"].map(why), ["not built yet", "the cable only", "no GPS here", "the cable only", "not on the RT-880"]);
});

test("Watch's Zones: the RT-880's core alone has it", { skip }, async () => {
  const watch = (groups: SettingsGroup[]): SettingItem => groups[0].items[0];
  assert.deepEqual([...watch(view()).choices].sort(), ["A+B", "A+B+C", "Off", "Zones (RT-880)"]);
  const { settingsLen, settingsView } = await import("../../src/lib/core.ts"); // the RT-950 Pro's
  assert.deepEqual([...watch(settingsView(new Uint8Array(settingsLen()), extras).groups).choices].sort(), ["A+B", "A+B+C", "Off"]);
});