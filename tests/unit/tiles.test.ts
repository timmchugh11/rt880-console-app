// Every map asks for its tiles with the page's site named (src/lib/leaflet.ts TILE_REFERRER): OpenStreetMap refuses a request that names
// none, and a server may give the page `Referrer-Policy: no-referrer`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { TILE_REFERRER } from "../../src/lib/leaflet.ts";

const SRC = join(import.meta.dirname, "../../src");

test("a tile request names the site and never the path", () => {
  assert.equal(TILE_REFERRER, "strict-origin");
});

test("every tile layer is made with it", () => {
  const made = readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(svelte|ts)$/.test(f))
    .flatMap((f) => [...readFileSync(join(SRC, f), "utf8").matchAll(/\.tileLayer\([^)]*\)/g)].map((m) => `${f}: ${m[0]}`));
  assert.equal(made.length, 3, made.join("\n"));
  for (const m of made) assert.match(m, /referrerPolicy: TILE_REFERRER/, m);
});
