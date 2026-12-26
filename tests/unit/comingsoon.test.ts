// src/lib/comingsoon.ts and radios.ts: a release build's RM-08 (HELLO's model byte 2) gets only the coming-soon line; the tester
// build (no text passed) and an unknown model get "update Console".
import { test } from "node:test";
import assert from "node:assert/strict";
import { RM08_SOON, RM08_SOON_LINE, unknownModel } from "../../src/lib/comingsoon.ts";
import { RADIOS, RM08_CARD, hasFirmwareTab, radioCard, rm08Locked } from "../../src/lib/radios.ts";

test("an RM-08 in a release build: support is coming, nothing else", () => {
  assert.equal(unknownModel(2, RM08_SOON), "RM-08 support is coming soon in Console.");
});

test("the tester build, or a model Console doesn't know: update Console", () => {
  assert.equal(unknownModel(2, ""), "This radio (model 2) is newer than this Console: update Console.");
  assert.equal(unknownModel(9, RM08_SOON), "This radio (model 9) is newer than this Console: update Console.");
});

test("the radio choice's line says it's coming, and offers nothing", () => {
  assert.match(RM08_SOON_LINE, /^Coming soon: /);
  assert.doesNotMatch(RM08_SOON_LINE + RM08_SOON, /install|update|connect/i);
});


test("the radios: the RT-950 Pro, then the RM-08; the tester build's RM-08 has its ways", () => {
  // The RT-880's card last (its Firmware page's Recover with nothing connected)
  assert.deepEqual(RADIOS.map((r) => r.slug), ["rt950", "rm08", "rt880"]); // node --test: RM08_BUILD on
  assert.deepEqual(radioCard("rt880")?.ways, ["cable"]);
  assert.deepEqual(radioCard("rt950")?.ways, ["cable", "bluetooth"]);
  assert.equal(radioCard("rm08"), RM08_CARD);
  assert.deepEqual(RM08_CARD.ways, ["usb", "bluetooth", "touch"]);
  assert.equal(RM08_CARD.soon, "");
});

test("the RT-880's Firmware section is its Update tab alone", () => {
  const tabs = ["firmware", "install", "restore"];
  assert.deepEqual(tabs.filter((t) => hasFirmwareTab("rt880", t)), ["firmware"]);
  for (const slug of ["", "rt950", "rm08"]) assert.deepEqual(tabs.filter((t) => hasFirmwareTab(slug, t)), tabs);
});

test("a release build's RM-08: locked, its coming-soon line, no ways, no other text", () => {
  const r = rm08Locked(RM08_SOON_LINE);
  assert.equal(r.name, "RM-08");
  assert.equal(r.soon, RM08_SOON_LINE);
  assert.equal(r.about, "");
  assert.deepEqual(r.ways, []);
});
