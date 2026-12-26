// The screens (pages) that the RT-880's firmware from v0.89 keeps on the SPI flash and runs from
// RAM (rt880-ui's app/src/overlay.rs). They come in the firmware's own file after its fonts, and go in as those do
// (rt880fonts.ts). Without them the radio works, but for those screens: they say "Page missing".
import { askState, SECTOR, type Part, type PartLink, type Place } from "./rt880fonts";

/** DATA_READ's own ops on the RT-880: the state of the pages, and where those go that don't fit in the first place (v0.90 on). */
const ASK = 0x81;
const ASK_MORE = 0x82;
/** What such a place starts with (core/src/rt880boot.rs: MORE). */
const MARK = "RT880PG2";
/** The last of those places: v0.89 had all of its own there, table and all. */
const V089 = 0x0c6000;
/** Their table: an entry a page (the build, the page's CRC-32, where it is, its length: u32 each), and how many of them are looked at. */
const ENTRY = 16;
const LOOK = 14;

/** What the table at `at` names, of any build of this firmware: where, how long; as far as it looks like one, or its first `LOOK`. */
async function table(link: PartLink, at: number, all: boolean): Promise<[number, number][]> {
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
const leads = (rows: [number, number][], at: number, room: number) => rows.filter(([a, len]) => a >= at + ENTRY && a < at + room && len > 0 && len <= 0x2000).length;

/** What a further place starts with is at `at`. */
async function marked(link: PartLink, at: number): Promise<boolean> {
  const h = await link.dataRead(at, 16);
  return new TextDecoder().decode(h.slice(0, 8)) === MARK && new DataView(h.buffer, h.byteOffset).getUint32(12, true) === at;
}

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
      const own = (await marked(link, a)) || (known && leads(rows, a, room) > 0) || (a === V089 && leads((await table(link, a, false)).slice(0, 1), a, room) > 0);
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
