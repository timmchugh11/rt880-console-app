// What a build of RT880 Console may not have in it (src/lib/edition.ts): Ferrite's logo, its firmware or the other
// radios' ways in, a developer tool, or an address the app could ask by itself. npm run build, build:single and
// build:app end with it; it fails the build.
//   node scripts/check-release.mjs [dir]     default dist/
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const dir = process.argv[2] ?? "dist";
if (!existsSync(dir)) {
  console.error("usage: node scripts/check-release.mjs [dir]");
  process.exit(2);
}
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const files = walk(dir);
const rel = (p) => relative(dir, p).replaceAll("\\", "/");
const code = files.filter((p) => /\.(js|html|css)$/.test(p)).map((p) => readFileSync(p, "utf8")).join("\n");
const problems = [];

// 1. Firmware of any kind, and the other radios' cores
const no = files.map(rel).filter((f) => /(^|\/)firmware\/|\.(ffw|btf|binx|bin|minisig)$|core-rm08|core_bg/i.test(f));
if (no.length) problems.push(`files of Ferrite's or another radio's: ${no.join(", ")}`);
if (!code.includes("core-rt880") && !/single/.test(dir)) problems.push("missing: the RT-880's core");

// 2. Ferrite's logo: each of its files (when ../ferrite is here to compare with), and the drawing inside each
const logos = "../ferrite/assets/logo";
const sha = (b) => createHash("sha256").update(b).digest("hex");
if (existsSync(logos)) {
  const theirs = walk(logos).map((p) => ({ p, b: readFileSync(p) }));
  const known = new Map(theirs.map(({ p, b }) => [sha(b), p]));
  for (const f of files) if (known.has(sha(readFileSync(f)))) problems.push(`Ferrite's logo: ${rel(f)} is ${known.get(sha(readFileSync(f)))}`);
  const text = code + files.filter((p) => /\.svg$/.test(p)).map((p) => readFileSync(p, "utf8")).join("\n");
  for (const { p, b } of theirs.filter(({ p }) => p.endsWith(".svg")))
    for (const [, d] of b.toString("utf8").matchAll(/\sd="([^"]{40,})"/g)) if (text.includes(d.slice(0, 40))) problems.push(`Ferrite's logo, drawn: ${p}`);
}

// 3. Texts only the other radios' pages, Ferrite's update feed or the developer tools carry
const MARKS = ["rm08-wizard", "EXIT and BAND", "Install Ferrite", "Update to Ferrite", "Ferrite Touch", "support is coming soon", "Connect with Bluetooth", "Connect with USB", "feed.json", "latest.json", "readback-harness", "A simulated radio"];
for (const m of MARKS) if (code.includes(m)) problems.push(`text in the build: "${m}"`);

// 4. Addresses: only these, each a link to click or a name in the standards. An address of the builder's own
//    (.env.example) is said, not refused.
const LINKS = [/^https:\/\/ferritefw\.dev$/, /^https:\/\/github\.com\/timmchugh11\/rt880-(firmware|console-app)\/(releases|issues)$/, /^https:\/\/polyformproject\.org\//, /^http:\/\/www\.w3\.org\//, /^http:\/\/www\.topografix\.com\/GPX\/1\/1$/, /^https:\/\/svelte\.dev\/e\//];
const found = [...new Set([...code.matchAll(/(?:https?|wss?):\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s"'`<>\\)}]*/gi)].map((m) => m[0]))];
const own = ["VITE_RELEASES_URL", "VITE_SUPPORT_URL", "VITE_DATA_URL", "VITE_TILES_URL"].map((n) => process.env[n]?.replace(/\/+$/, "")).filter(Boolean);
if (existsSync(".env")) own.push(...[...readFileSync(".env", "utf8").matchAll(/^VITE_\w+_URL=(\S+)/gm)].map((m) => m[1].replace(/\/+$/, "")));
const others = found.filter((u) => !LINKS.some((l) => l.test(u)));
for (const u of others) if (!own.some((o) => u.startsWith(o) || o.startsWith(u))) problems.push(`an address in the build: ${u}`);
for (const o of own) console.log(`the builder's own address: ${o}`);

// 5. The name
const html = readFileSync(files.find((f) => /index\.html$/.test(f)) ?? files.find((f) => /\.html$/.test(f)), "utf8");
if (!/<title>RT880 Console<\/title>/.test(html)) problems.push("the page's title isn't RT880 Console");
if (!code.includes("Required Notice: Copyright 2026 Alex Harvey (https://ferritefw.dev)")) problems.push("missing: Ferrite's required notice");

// 6. A page whose own script doesn't parse stays empty (vite-plugin-singlefile 2.3.3 with Vite 8.4 did that, and the build passed)
for (const [, script] of html.matchAll(/<script type="module"[^>]*>([\s\S]+?)<\/script>/g)) {
  const tmp = mkdtempSync(join(tmpdir(), "rt880-check-"));
  writeFileSync(join(tmp, "page.mjs"), script);
  const r = spawnSync(process.execPath, ["--check", join(tmp, "page.mjs")], { encoding: "utf8" });
  rmSync(tmp, { recursive: true });
  if (r.status !== 0) problems.push(`the page's script doesn't parse: ${r.stderr.match(/^\w*Error: .*$/m)?.[0] ?? r.stderr.slice(-300)}`);
}

if (problems.length) {
  console.error(`${dir}: not a build to give out:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`${dir}: ${files.length} files: no Ferrite logo or firmware, no other radio, no address of its own to ask`);
