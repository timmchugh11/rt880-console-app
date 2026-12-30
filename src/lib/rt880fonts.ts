// The parts of its firmware that the RT-880 keeps on the SPI flash, as Console puts them
// there, and the first of them: the channel-name fonts, there after v0.65 (rt880-ui's app/src/fonts.rs; core/src/rt880boot.rs;
// the other: rt880pages.ts). They come in the firmware's own file, and go in through the firmware once it runs: DATA_WRITE,
// which it takes for their own areas alone, reading back each write. Without the fonts the radio works, its channel names in
// the plain font.
import type { Rt880Part } from "./core";
import { RadioError, type Link } from "./link";
import { BLOCK, blockFonts, fontsAt } from "./rt880block";
import { sleep } from "./transport/types";

/** What the radio says of a part: `good` (whole, and for its own build), the place for it, the build it must be for, and
 *  how many of its first bytes tell it from any other. */
export type PartState = { good: boolean; at: number; room: number; build: string; head: number };
/** One of the places a part goes to. `known`: what is there is this firmware's own, of any build; if it isn't, from `blank` on
 *  there must be nothing. `last`: an older version's pages may be there, its way back: not touched before the rest is there and right.
 *  `beside`: another one that has to be free before this one is written (rt880block.ts). */
export type Place = { at: number; room: number; known: boolean; blank: number; last?: boolean; beside?: Place };
export type PartLink = Pick<Link, "ask" | "data" | "dataRead" | "dataCrc">;
export type Part = {
  kind: "fonts" | "pages";
  /** null: the firmware has it built in. It checks it anew after a write. */
  ask(link: PartLink): Promise<PartState | null>;
  /** Where the file's goes; `more`: the further places it has something for. */
  places(link: PartLink, state: PartState, more: number[]): Promise<Place[]>;
  /** All of the file's that goes elsewhere than `but` is on the radio, and right. */
  others?(link: PartLink, file: Rt880Part, but: Place): Promise<boolean>;
  /** What it is called; with "its" or "some of its"; that the radio lacks it; and what that means. */
  name: string;
  these: string;
  none: string;
  without: string;
};

/** DATA_READ and DATA_WRITE (LINK-59, LINK-60), and DATA_READ's own op on the RT-880: the state of the fonts. */
const DATA_READ = 0x61;
export const DATA_WRITE = 0x62;
const ASK = 0x80;
const UNKNOWN = 2;
const BAD_ARG = 3;
const BUSY = 7;
/** How long a radio that transmits is waited for, as `Link.data` does for the writes. */
const BUSY_MS = 20_000;
export const SECTOR = 4096;
/** The CRC-32 of a sector of erased flash (core/src/migrate.rs has it too). */
const BLANK_CRC = 0xf154670a;
/** The most bytes one DATA_READ answers. */
const READ_MAX = 232;

/** Where a part goes there is data already, and nothing says it is this firmware's own: `at`, the sectors. Only the owner can say
 *  that it may go (rt880update.svelte.ts). */
export class Taken extends Error {
  constructor(readonly at: number[]) {
    super("there is already some data where they go");
  }
}

export const PLAIN = "channel names are in the plain font";

/** What the radio answers DATA_READ's own op `op` with, `len` bytes (`each`: any number of times so many); null: a bad argument (or
 *  it doesn't know that message at all), so the firmware has that part built in, or no such thing. */
export async function askState(link: PartLink, op: number, len: number, each = false): Promise<Uint8Array | null> {
  const end = performance.now() + BUSY_MS;
  for (;;) {
    const { status, rest } = await link.ask(DATA_READ, new Uint8Array([op]));
    if (status === BAD_ARG || status === UNKNOWN) return null;
    if (status === 0 && (each ? rest.length % len === 0 : rest.length === len)) return rest;
    if (status !== BUSY) throw new Error(`the radio doesn't say what it has of them (${status})`);
    if (performance.now() > end) throw new Error("the radio is transmitting");
    await sleep(100);
  }
}

export const FONTS: Part = {
  kind: "fonts",
  // built in: v0.65 and before
  async ask(link) {
    const r = await askState(link, ASK, 25);
    if (!r) return null;
    const d = new DataView(r.buffer, r.byteOffset);
    return { good: r[0] === 1, at: d.getUint32(1, true), room: d.getUint32(5, true), build: new TextDecoder().decode(r.slice(9)).replace(/\0+$/, ""), head: 32 };
  },
  // the first sector may hold anything: the power went in its erase, or in the first write
  places: async (link, { at, room }) => [at === BLOCK.fonts ? await blockFonts(link, room) : { at, room, known: await fontsAt(link, at), blank: at + SECTOR }],
  name: "channel-name fonts",
  these: "its channel-name fonts",
  none: "It has no channel-name fonts",
  without: PLAIN,
};

/** The radio has this very part already. */
export async function hasPart(link: PartLink, state: PartState, file: Rt880Part): Promise<boolean> {
  if (!state.good) return false;
  const h = file.head(state.head);
  const r = await link.dataRead(state.at, state.head);
  return r.every((b, i) => b === h[i]);
}

/** The sectors with data in them where nothing says that a place is this firmware's own: they aren't erased unasked.
 *  The firmware doesn't look; tools/rt880_flash.py in its repository does the same. */
export async function taken(link: PartLink, { at, room, known, blank: from, beside }: Place, held: () => void): Promise<number[]> {
  const full: number[] = [];
  if (known) return full;
  for (let a = from; a < at + room; a += SECTOR) {
    held();
    if (!(await blank(link, a, held))) full.push(a);
  }
  // (what may be in the first one unasked, a write that stopped, is told and copied with the rest)
  if (full.length && from === at + SECTOR && !(await blank(link, at, held))) full.unshift(at);
  return beside ? [...full, ...(await taken(link, beside, held))] : full;
}

/** What is in those sectors, as the file that is saved before they are erased. */
export async function copyOf(link: PartLink, at: number[], progress: (done: number, total: number) => void): Promise<Blob> {
  const blocks: { at: string; data: string }[] = [];
  for (const s of at) {
    progress(blocks.length, at.length);
    let data = "";
    for (let a = s; a < s + SECTOR; a += READ_MAX) data += Array.from(await link.dataRead(a, Math.min(READ_MAX, s + SECTOR - a)), (b) => b.toString(16).padStart(2, "0")).join("");
    blocks.push({ at: `0x${s.toString(16).padStart(6, "0")}`, data });
  }
  progress(at.length, at.length);
  return new Blob([JSON.stringify({ format: "rt880-old-data", version: 1, blocks }, null, 1)], { type: "application/json" });
}

/** A sector with nothing in it, by its CRC-32 (firmware v0.90 on); an older one doesn't know that question ("bad argument") and
 *  is asked for its bytes, half a second a sector. */
export async function blank(link: PartLink, at: number, held: () => void): Promise<boolean> {
  try {
    return (await link.dataCrc(at, SECTOR)) === BLANK_CRC;
  } catch (e) {
    if (!(e instanceof RadioError) || e.status !== BAD_ARG) throw e;
  }
  for (let a = at; a < at + SECTOR; a += READ_MAX) {
    held();
    if ((await link.dataRead(a, Math.min(READ_MAX, at + SECTOR - a))).some((b) => b !== 0xff)) return false;
  }
  return true;
}

/** Writes it, place after place, and has the radio check it whole. `held` throws when the cable went away. */
export async function writePart(link: PartLink, part: Part, file: Rt880Part, places: Place[], progress: (done: number, total: number) => void, held: () => void) {
  const n = file.len();
  let last = places.find((x) => x.last);
  const damaged = () => new Error("written, but the radio finds them damaged");
  for (let i = 0; i < n; i++) {
    held();
    progress(i, n);
    const p = file.payload(i);
    const a = new DataView(p.buffer, p.byteOffset).getUint32(1, true);
    if (last && a >= last.at && a < last.at + last.room) {
      if (!(await part.others!(link, file, last))) throw damaged();
      last = undefined;
    }
    await link.data(DATA_WRITE, p);
  }
  progress(n, n);
  if (!(await part.ask(link))?.good) throw damaged();
}
