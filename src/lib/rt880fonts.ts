// The RT-880's channel-name fonts, which its firmware after v0.65 keeps on the SPI flash
// (rt880-ui's app/src/fonts.rs; core/src/rt880boot.rs). They come in the firmware's own file, and go in through the
// firmware once it runs: DATA_WRITE, which it takes for their own area alone, reading back each write. Without them the
// radio works, its channel names in the plain font.
import type { Link } from "./link";

/** What the radio says of them: `good` (whole, and for its own build), the place for them, and the build they must be for. */
export type FontState = { good: boolean; at: number; room: number; build: string };
/** A file's fonts, ready to go (core.ts Rt880Fonts): their header, and the writes. */
export type FontWrites = { header(): Uint8Array; len(): number; payload(i: number): Uint8Array };
type FontLink = Pick<Link, "ask" | "data" | "dataRead">;

/** DATA_READ and DATA_WRITE (LINK-59, LINK-60), and DATA_READ's own op on the RT-880: the state of the fonts. */
const DATA_READ = 0x61;
const DATA_WRITE = 0x62;
const ASK = 0x80;
const BAD_ARG = 3;

/** Somebody else's data is where the fonts go: trying again can't help. */
export class NotOurs extends Error {}

export const PLAIN = "channel names are in the plain font";

/** null: the firmware has them built in (v0.65 and before: a bad argument). It checks them anew after a write. */
export async function askFonts(link: FontLink): Promise<FontState | null> {
  const { status, rest } = await link.ask(DATA_READ, new Uint8Array([ASK]));
  if (status === BAD_ARG) return null;
  if (status !== 0 || rest.length !== 25) throw new Error(`the radio doesn't say what it has of them (${status})`);
  const d = new DataView(rest.buffer, rest.byteOffset, rest.length);
  return { good: rest[0] === 1, at: d.getUint32(1, true), room: d.getUint32(5, true), build: new TextDecoder().decode(rest.slice(9)).replace(/\0+$/, "") };
}

/** The radio has these very fonts already. */
export async function hasFonts(link: FontLink, state: FontState, file: FontWrites): Promise<boolean> {
  const h = file.header();
  if (!state.good) return false;
  const r = await link.dataRead(state.at, h.length);
  return r.every((b, i) => b === h[i]);
}

/** What is in their place is this firmware's own (its mark is there), or the whole place is blank: anybody else's data isn't erased.
 *  The firmware doesn't look; tools/rt880_flash.py in its repository does the same. */
export async function lookFirst(link: FontLink, state: FontState, held: () => void) {
  const mark = await link.dataRead(state.at, 4);
  if (new TextDecoder().decode(mark) === "FNMF") return;
  for (let a = state.at; a < state.at + state.room; a += 128) {
    held();
    if ((await link.dataRead(a, 128)).some((b) => b !== 0xff)) throw new NotOurs(`there is something at 0x${a.toString(16)} that this firmware didn't put there, so nothing was written over it`);
  }
}

/** Writes them, and has the radio check them whole. `held` throws when the cable went away. */
export async function writeFonts(link: FontLink, file: FontWrites, progress: (done: number, total: number) => void, held: () => void) {
  const n = file.len();
  for (let i = 0; i < n; i++) {
    held();
    progress(i, n);
    await link.data(DATA_WRITE, file.payload(i));
  }
  progress(n, n);
  if (!(await askFonts(link))?.good) throw new Error("written, but the radio finds them damaged");
}
