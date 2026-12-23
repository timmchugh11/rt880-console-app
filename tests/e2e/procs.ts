// The processes the tests talk to: a headless simulator (from ../ferrite, or FERRITE_DIR) and the bridge in front of it or of the
// radio's cable, each on a free port. global-setup builds the simulator and starts the cable's bridge; each worker
// starts its own simulator and bridge (helpers.ts), so tests on two workers never share a radio.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
/** Ferrite's checkout: FERRITE_DIR (relative to this checkout, or absolute), else ../ferrite beside it. */
export const ferriteDir = process.env.FERRITE_DIR ? resolve(root, process.env.FERRITE_DIR) : fileURLToPath(new URL("../../../ferrite", import.meta.url));
const ferrite = ferriteDir;
const simExe = `${ferrite}/target/debug/ferrite-sim`;

const freePort = () =>
  new Promise<number>((ok, fail) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => ok(p));
    });
    s.on("error", fail);
  });

/** Waits until the process prints `want` (on stdout or stderr). */
const waitFor = (p: ChildProcess, want: RegExp, what: string, ms = 15_000) =>
  new Promise<void>((ok, fail) => {
    let seen = "";
    const timer = setTimeout(() => fail(new Error(`${what} didn't start: ${seen}`)), ms);
    const look = (b: Buffer) => {
      seen += b.toString();
      if (process.env.FERRITE_E2E_VERBOSE) process.stderr.write(b);
      if (want.test(seen)) {
        clearTimeout(timer);
        ok();
      }
    };
    p.stdout?.on("data", look);
    p.stderr?.on("data", look);
    p.on("exit", (c) => fail(new Error(`${what} exited (${c}): ${seen}`)));
  });

function python(): string {
  if (process.env.FERRITE_PYTHON) return process.env.FERRITE_PYTHON;
  const venv = fileURLToPath(new URL("../../../.venv/bin/python", import.meta.url));
  return existsSync(venv) ? venv : "python3";
}

/** Builds ferrite-sim when it is missing (or FERRITE_E2E_BUILD_SIM is set). */
export function buildSim() {
  if (existsSync(simExe) && !process.env.FERRITE_E2E_BUILD_SIM) return;
  const b = spawnSync("cargo", ["build", "-q", "-p", "ferrite-sim"], { cwd: ferrite, stdio: "inherit" });
  if (b.status !== 0) throw new Error("cargo build -p ferrite-sim failed");
}

/** A bridge on `target`'s arguments; its URL. */
async function bridgeOn(target: string[], procs: ChildProcess[]): Promise<string> {
  const wsPort = await freePort();
  const bridge = spawn(python(), [`${root}/tools/bridge.py`, ...target, "--port", String(wsPort)], { stdio: ["ignore", "pipe", "pipe"] });
  procs.push(bridge);
  await waitFor(bridge, /ws:\/\/127\.0\.0\.1/, "the bridge");
  return `ws://127.0.0.1:${wsPort}`;
}

export type Bridges = {
  url: string;
  stop: () => void;
  fakeboot?: string;
  /** The simulator only: a second bridge to its Bluetooth side (BT513-paced), Bluetooth turned on first. */
  bluetooth?: () => Promise<string>;
  /** The simulator only: its cable's and its Bluetooth side's TCP ports (the radio journey's oracle uses them). */
  ports?: { term: number; bt: number };
};

/** Starts the bridge (and, without `serial`, a simulator behind it). Returns its ws:// URL and a stop function. */
/** On the simulator the bridge also runs the fake bootloader (tools/fakeboot.py), its mode file in `fakeboot`. */
/** `simArgs`: more of the simulator's arguments (`--flash FILE`: a radio whose flash holds FILE, migrate.spec). */
export async function startBridge(serial?: string, simArgs: string[] = []): Promise<Bridges> {
  const procs: ChildProcess[] = [];
  const stop = () => {
    for (const p of procs.reverse()) p.kill();
  };
  try {
    if (serial) return { url: await bridgeOn(["--serial", serial], procs), stop };
    const [simPort, btPort] = [await freePort(), await freePort()];
    const sim = spawn(simExe, ["--term-headless", "3600", "--term-tcp", String(simPort), "--bt-tcp", String(btPort), ...simArgs], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    procs.push(sim);
    await waitFor(sim, /nc 127\.0\.0\.1/, "the simulator");
    const fakeboot = join(mkdtempSync(join(tmpdir(), "ferrite-fakeboot-")), "mode.json");
    const url = await bridgeOn(["--tcp", `127.0.0.1:${simPort}`, "--fakeboot", fakeboot], procs);
    let bt: Promise<string> | null = null;
    // MENU 0 9 2 1 on (the simulator's radio answers Bluetooth only then), over the cable while no test holds it.
    const bluetooth = () =>
      (bt ??= (async () => {
        const on = spawnSync(python(), [`${ferrite}/tools/ferrite_link.py`, `tcp:127.0.0.1:${simPort}`, "term", "set 0 9 2 1 On"], { encoding: "utf8" });
        if (on.status !== 0) throw new Error(`Bluetooth on: ${on.stdout}${on.stderr}`);
        return bridgeOn(["--tcp-bt", `127.0.0.1:${btPort}`], procs);
      })());
    return { url, stop, fakeboot, bluetooth, ports: { term: simPort, bt: btPort } };
  } catch (e) {
    stop();
    throw e;
  }
}

/** The RM-08's simulator (ferrite-sim built with --features radio-rm08): FERRITE_E2E_RM08_SIM, else ../ferrite's
 *  RM-08 build when there is one (`just sim rm08` builds it in target/rm08; target-rm08 as before), else the
 *  RT-950's (the USB tests check the transport, not the radio's UI; its battery's volts are under the RM-08's
 *  supply guard, so the update test needs the RM-08's). */
export function rm08SimExe(): string {
  const own = process.env.FERRITE_E2E_RM08_SIM;
  if (own) return own;
  const rm08 = [`${ferrite}/target/rm08/debug/ferrite-sim`, `${ferrite}/target-rm08/debug/ferrite-sim`].find((p) => existsSync(p));
  return rm08 ?? simExe;
}

/** A simulator behind a fake RM-08 on USB (tools/bridge.py --fake-rm08, tools/fakerm08.py) starting as `mode`;
 *  `state`: the fake's chip, stock image, icons and timing (--fake-rm08-state), its results beside it. */
/** `extra`: more of the bridge's arguments (`--touch CODE`: answer as a Ferrite Touch panel's relay, touch.spec). */
export async function startRm08Bridge(mode: "ferrite" | "stock" | "bootloader" = "ferrite", state?: string, extra: string[] = []): Promise<Bridges> {
  const procs: ChildProcess[] = [];
  const stop = () => {
    for (const p of procs.reverse()) p.kill();
  };
  try {
    const simPort = await freePort();
    const sim = spawn(rm08SimExe(), ["--term-headless", "3600", "--term-tcp", String(simPort)], { stdio: ["ignore", "pipe", "pipe"] });
    procs.push(sim);
    await waitFor(sim, /nc 127\.0\.0\.1/, "the simulator");
    const url = await bridgeOn(["--fake-rm08", `127.0.0.1:${simPort}`, "--fake-rm08-mode", mode, ...(state ? ["--fake-rm08-state", state] : []), ...extra], procs);
    return { url, stop, ports: { term: simPort, bt: 0 } };
  } catch (e) {
    stop();
    throw e;
  }
}
