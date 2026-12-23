// Ferrite beside this checkout, as this app builds against it (Cargo.toml's paths, scripts/fonts.mjs): Alex Harvey's
// Ferrite at v0.9.17 with patches/ferrite-radio-rt880.patch, which adds the RT-880 to the radios its crates can be
// built for. Needs git and Node, nothing else.
//   node tools/setup-ferrite.mjs                 clones https://github.com/FerriteFW/ferrite into ../ferrite
//   node tools/setup-ferrite.mjs --from REPO     from another copy of it (a path or an address)
//   node tools/setup-ferrite.mjs --to DIR        somewhere else, to try it
// A ../ferrite that is there already is looked at and never changed.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TAG = "v0.9.17";
const COMMIT = "f4a1e8543c4e19a81db73f409346d8977e55b264";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const patch = join(root, "patches/ferrite-radio-rt880.patch");
const arg = (name, otherwise) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : otherwise;
};
const from = arg("--from", "https://github.com/FerriteFW/ferrite");
const to = resolve(root, arg("--to", "../ferrite"));
const git = (...a) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
const fail = (why) => {
  console.error(why);
  process.exit(1);
};
const patched = () => existsSync(join(to, "crates/ferrite-app/src/lacks.rs")) && /^radio-rt880\b/m.test(readFileSync(join(to, "crates/ferrite-core/Cargo.toml"), "utf8"));

if (existsSync(to)) {
  if (!patched()) fail(`${to} is there, but isn't Ferrite with the RT-880's patch. Move it away, or put the patch on yourself:\n  git checkout ${TAG} && git am ${patch}`);
  console.log(`${to}: Ferrite with the RT-880's patch is here already (${git("-C", to, "log", "-1", "--format=%h %s")})`);
} else {
  // LF whatever this computer's git is set to: the patch and Ferrite's own files are
  git("-c", "advice.detachedHead=false", "clone", "-q", "-c", "core.autocrlf=false", "--depth", "1", "--branch", TAG, from, to);
  const at = git("-C", to, "rev-parse", "HEAD");
  if (at !== COMMIT) fail(`${from}'s ${TAG} is ${at}, not ${COMMIT}: not the Ferrite this app was made with`);
  git("-C", to, "-c", "user.name=setup-ferrite", "-c", "user.email=setup-ferrite@localhost", "am", "-q", patch);
  if (!patched()) fail("the patch went on, but the RT-880 isn't there");
  console.log(`${to}: Ferrite ${TAG} (${COMMIT.slice(0, 8)}) with the RT-880's patch`);
}
