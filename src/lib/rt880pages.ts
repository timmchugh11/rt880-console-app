// The screens (pages) that the RT-880's firmware from v0.89 keeps on the SPI flash and runs from
// RAM (rt880-ui's app/src/overlay.rs). They come in the firmware's own file after its fonts, and go in as those do
// (rt880fonts.ts). Without them the radio works, but for those screens: they say "Page missing".
import { BLOCK, blockOurs, blockPages, ENTRY, leads, LOOK, marked, table } from "./rt880block";
import { askState, SECTOR, type Part, type Place } from "./rt880fonts";

/** DATA_READ's own ops on the RT-880: the state of the pages, and where those go that don't fit in the first place (v0.90 to v0.105;
 *  from v0.106 on they are all in one, rt880block.ts). */
const ASK = 0x81;
const ASK_MORE = 0x82;
/** The last of those places: v0.89 had all of its own there, table and all. */
const V089 = 0x0c6000;
export const PAGES: Part = {
  kind: "pages",
  async ask(link) {
    const r = await askState(link, ASK, 14);
    if (!r) return null;
    const d = new DataView(r.buffer, r.byteOffset);
    const build = d.getUint32(10, true).toString(16).toUpperCase().padStart(8, "0");
    return { good: r[0] === r[1], at: d.getUint32(2, true), room: d.getUint32(6, true), build, head: ENTRY * Math.min(r[1], LOOK) };
  },
  // the first has no mark: at least half of its entries point into it. A further one is known by its own, or when that table
  // leads there: it is written after the table, so a stop in it leaves one of the two. The last is where v0.89 had all of its
  // own: that version's table there is ours too, and with v0.89 running it is the first, where a later version's mark is
  async places(link, { at, room, head }, more) {
    if (at === BLOCK.pages) return [await blockPages(link, room)];
    const rows = await table(link, at, more.length > 0);
    const known = leads(rows.slice(0, LOOK), at, room) >= head / ENTRY / 2 || (at === V089 && (await marked(link, at)));
    const out: Place[] = [{ at, room, known, blank: at + SECTOR }];
    if (!more.length) return out;
    const r = (await askState(link, ASK_MORE, 8, true)) ?? new Uint8Array();
    const d = new DataView(r.buffer, r.byteOffset);
    const rooms = new Map(Array.from({ length: r.length / 8 }, (_, i) => [d.getUint32(8 * i, true), d.getUint32(8 * i + 4, true)]));
    for (const a of more) {
      const room = rooms.get(a);
      if (!room) throw new Error("the file's are for another build than the firmware that runs");
      const own = (await marked(link, a)) || (known && leads(rows, a, room) > 0) || (a === V089 && leads((await table(link, a, false)).slice(0, 1), a, room) > 0) || (a === BLOCK.pages && (await blockOurs(link)));
      out.push({ at: a, room, known: own, blank: a, last: a === V089 });
    }
    return out;
  },
  async others(link, file, but) {
    const r = await askState(link, ASK, 14);
    if (!r) return false;
    const t = file.head(ENTRY * r[1]);
    const d = new DataView(t.buffer, t.byteOffset);
    let n = 0;
    for (let e = 0; e < t.length; e += ENTRY) n += +(d.getUint32(e + 8, true) < but.at || d.getUint32(e + 8, true) >= but.at + but.room);
    return r[0] >= n;
  },
  name: "screens",
  these: "some of its screens",
  none: "Some of its screens can't be opened",
  without: 'they say "Page missing"',
};
