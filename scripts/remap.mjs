// The source paths a program keeps (Rust's panic locations) without this machine's folders in them: the checkouts'
// parent becomes ".", the home folder (cargo's registry, rustup's sources) "~". The last matching prefix wins. Encoded, as
// a home folder may have a space in its name. For build-wasm.mjs and tauri.mjs.
import { homedir } from "node:os";
import { resolve } from "node:path";

export function remapPaths() {
  const env = process.env;
  const had = env.CARGO_ENCODED_RUSTFLAGS ? env.CARGO_ENCODED_RUSTFLAGS.split("\x1f") : (env.RUSTFLAGS ?? "").split(/\s+/).filter(Boolean);
  const remap = [`--remap-path-prefix=${homedir()}=~`, `--remap-path-prefix=${resolve(import.meta.dirname, "../..")}=.`];
  env.CARGO_ENCODED_RUSTFLAGS = [...had, ...remap.filter((x) => !had.includes(x))].join("\x1f");
}
