// Builds the Rust core for the browser, once per radio: cargo (wasm32), then wasm-bindgen's JS glue into src/core-wasm/ (not in git).
// Needs the wasm32-unknown-unknown target (rust-toolchain.toml adds it) and wasm-bindgen-cli at the exact version
// wasm/Cargo.toml pins: `cargo install wasm-bindgen-cli --version 0.2.129 --locked`.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { remapPaths } from "./remap.mjs";

const want = readFileSync("wasm/Cargo.toml", "utf8").match(/wasm-bindgen = "=([^"]+)"/)[1];
let have = "";
try {
  have = execFileSync("wasm-bindgen", ["--version"], { encoding: "utf8" }).trim().split(" ")[1];
} catch {
  console.error(`wasm-bindgen not found: cargo install wasm-bindgen-cli --version ${want} --locked`);
  process.exit(1);
}
if (have !== want) {
  console.error(`wasm-bindgen ${have}, the crate pins ${want}: cargo install wasm-bindgen-cli --version ${want} --locked`);
  process.exit(1);
}
const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });
// The `wasm` profile (Cargo.toml): release, cut for size.
remapPaths();
// Three cores, one a radio (core/src/model.rs): Ferrite's crates are compiled for one radio, so the RT-950 Pro's
// (core.js, the default: the dev server, the tests, the apps load it first), the RM-08's (core-rm08.js, the
// `radio-rm08` feature; src/lib/core.ts loads it once HELLO names an RM-08) and the RT-880's
// (core-rt880.js, `radio-rt880`). The RM-08's and the RT-880's build in target folders of their own: in one, cargo
// would unify the features and the RT-950's core would come out an RM-08's.
// Where cargo puts them: CARGO_TARGET_DIR when set (the Linux build box uses its own), not always target/. Reading
// target/ there took the last Windows build's core: Linux 0.8.5 shipped 0.8.4's, and failed on an older radio.
const targetDir = process.env.CARGO_TARGET_DIR || "target";
// This app needs the RT-880's alone (npm run wasm: `build-wasm.mjs rt880`); the tests use all three (npm run wasm:all).
const only = process.argv.slice(2);
const cores = [
  { out: "core", dir: targetDir, features: [] },
  { out: "core-rm08", dir: `${targetDir}/rm08`, features: ["--features", "radio-rm08"] },
  { out: "core-rt880", dir: `${targetDir}/rt880`, features: ["--features", "radio-rt880"] },
].filter((c) => !only.length || only.includes(c.out.replace(/^core-?/, "") || "rt950"));
for (const c of cores) {
  run("cargo", ["build", "-p", "ferrite-console-wasm", "--target", "wasm32-unknown-unknown", "--profile", "wasm", "--target-dir", c.dir, ...c.features]);
  run("wasm-bindgen", [
    `${c.dir}/wasm32-unknown-unknown/wasm/ferrite_console_wasm.wasm`,
    "--target", "web", "--out-dir", "src/core-wasm", "--out-name", c.out,
    // A third of the file, only for stack traces. Stripped here, not by cargo (strip = "symbols"), which would drop
    // target_features too and turn wasm-bindgen's returns back to the slower, larger glue without multivalue.
    "--remove-name-section", "--remove-producers-section",
  ]);
}
