// The block of the SPI flash where the RT-880's firmware from v0.106 on keeps its pages and, right
// after them, its fonts (rt880-ui's app/src/flashmap.rs), and what tells whose the data there is. Its first 60 KB were a further
// place of v0.90 to v0.105's pages; all after that is the stock firmware's voice prompts, until the first install there.
// Whether it may all be written is one question for both parts: the fonts go in first, and from then on their mark says that it may.
// tools/rt880_flash.py in the firmware's repository does the same (Block).
import type { PartLink, Place } from "./rt880fonts";

const SECTOR = 4096;
export const BLOCK = { pages: 0x343000, room: 0x60000, fonts: 0x3a3000, fontsRoom: 0x8000 };
/** The stock firmware's voice prompts. A file for this block says so before it is installed (Rt880Firmware.svelte), and nothing goes
 *  over them before a copy is saved (rt880voice.ts). */
export const VOICE = { at: 0x352000, end: 0x3dd000 };
export const inVoice = (at: number) => at >= VOICE.at && at < VOICE.end;
/** The place of v0.90 to v0.105's table, and that further place of theirs. */
const OLD = { at: 0x3dd000, room: 0x22000, more: 0x343000, moreRoom: 0xf000 };

/** What a further place starts with (core/src/rt880boot.rs: MORE). */
const MARK = "RT880PG2";
/** The pages' table: an entry a page (the build, the page's CRC-32, where it is, its length: u32 each), and how many of them are
 *  looked at. */
export const ENTRY = 16;
export const LOOK = 14;
const text = (b: Uint8Array) => new TextDecoder().decode(b);

/** What the table at `at` names, of any build of this firmware: where, how long; as far as it looks like one, or its first `LOOK`. */
export async function table(link: PartLink, at: number, all: boolean): Promise<[number, number][]> {
  const rows: [number, number][] = [];
  while (rows.length < 255) {
    const r = await link.dataRead(at + ENTRY * rows.length, ENTRY * LOOK);
    const d = new DataView(r.buffer, r.byteOffset);
    let good = true;
    for (let e = 0; e < r.length; e += ENTRY) {
      const [a, len] = [d.getUint32(e + 8, true), d.getUint32(e + 12, true)];
      rows.push([a, len]);
      good &&= len > 0 && len <= 0x2000;
    }
    if (!all || !good) break;
  }
  return rows;
}
export const leads = (rows: [number, number][], at: number, room: number) => rows.filter(([a, len]) => a >= at + ENTRY && a < at + room && len > 0 && len <= 0x2000).length;

/** What a further place starts with is at `at`. */
export async function marked(link: PartLink, at: number): Promise<boolean> {
  const h = await link.dataRead(at, 16);
  return text(h.slice(0, 8)) === MARK && new DataView(h.buffer, h.byteOffset).getUint32(12, true) === at;
}

/** The fonts' own mark is at `at`. */
export const fontsAt = async (link: PartLink, at: number) => text(await link.dataRead(at, 4)) === "FNMF";

/** The block is this firmware's: its fonts are there, or its pages' table. (Going back to v0.105 writes over that table and
 *  leaves the fonts.) */
export const blockOurs = async (link: PartLink) => (await fontsAt(link, BLOCK.fonts)) || leads(await table(link, BLOCK.pages, false), BLOCK.pages, BLOCK.room) >= LOOK / 2;

/** The pages' place in it, with its room as the radio says. */
export async function blockPages(link: PartLink, room = BLOCK.room): Promise<Place> {
  const at = BLOCK.pages;
  if (await blockOurs(link)) return { at, room, known: true, blank: at + SECTOR };
  const rows = await table(link, OLD.at, true);
  const old = (await marked(link, OLD.more)) || (leads(rows.slice(0, LOOK), OLD.at, OLD.room) > 0 && leads(rows, OLD.more, OLD.moreRoom) > 0);
  return { at, room, known: false, blank: old ? OLD.more + OLD.moreRoom : at + SECTOR };
}

/** The fonts' place in it: written first, so the pages' has to be free for that too. */
export async function blockFonts(link: PartLink, room: number): Promise<Place> {
  const pages = await blockPages(link);
  return { at: BLOCK.fonts, room, known: pages.known, blank: BLOCK.fonts + SECTOR, beside: pages };
}
