// Closing Console while it writes a radio's flash (console#256): an install, an update, the data move after one, or
// Back to stock. The browser asks before the page goes; the desktop app's window and Quit ask the page first
// (src-tauri: `close_guard`), which shows CloseGuard.svelte.
import { OTHER_RADIOS } from "./edition";
import { firmware } from "./firmware.svelte";
import { install } from "./install.svelte";
import { migrate } from "./migrate.svelte";
import { RM08_BUILD } from "./rm08build";
import { rm08install } from "./rm08install.svelte";
import { rt880update } from "./rt880update.svelte";

/** What is being written to the radio's flash now, in words ("" nothing: closing is safe). */
export function flashing(): string {
  if (rt880update.running) return "installing the firmware"; // the RT-880's own way
  if (!OTHER_RADIOS) return ""; // (the rest isn't in the build: vite.config.js, oneRadio)
  if (firmware.running) return "updating the radio";
  if (migrate.running) return "moving the radio's data";
  if (install.installStep === "running") return "installing Ferrite";
  if (install.restoreStep === "running") return "putting the stock firmware back";
  if (RM08_BUILD) {
    const job = rm08install.running;
    if (job === "update") return "updating the radio";
    if (job === "install") return "installing Ferrite";
    if (job === "restore") return "putting the stock firmware back";
  }
  return "";
}

window.addEventListener("beforeunload", (e) => {
  if (!flashing()) return;
  e.preventDefault();
  e.returnValue = "";
});
