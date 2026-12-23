// The Tauri CLI (npm run tauri), without this machine's folders in the program it builds (remap.mjs).
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { remapPaths } from "./remap.mjs";

remapPaths();
const cli = createRequire(import.meta.url).resolve("@tauri-apps/cli/tauri.js");
process.exit(spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { stdio: "inherit" }).status ?? 1);
