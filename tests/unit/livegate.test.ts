// src/lib/livegate.ts: Live View over Bluetooth starts paused and streams only on its page (console#224).
import { test } from "node:test";
import assert from "node:assert/strict";
import { liveAtConnect, liveStreams } from "../../src/lib/livegate.ts";

test("Bluetooth starts Live View paused; the cable and the others start it live", () => {
  assert.equal(liveAtConnect("bluetooth"), false);
  for (const k of ["cable", "bridge", "usb", "touch"]) assert.equal(liveAtConnect(k), true, k);
});

test("over Bluetooth Live View streams only while on and its page is open; the cable whatever page", () => {
  assert.equal(liveStreams("bluetooth", true, true), true);
  assert.equal(liveStreams("bluetooth", true, false), false, "left the page: the updates stop");
  assert.equal(liveStreams("bluetooth", false, true), false, "paused");
  assert.equal(liveStreams("cable", true, false), true, "the cable is unchanged");
  assert.equal(liveStreams("cable", false, true), false);
});
