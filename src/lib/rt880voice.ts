// The stock firmware's voice prompts on an RT-880: whether the radio still has them, and a saved copy put back where it was, before the
// owner goes back to that firmware. rt880-ui from v0.106 on keeps its fonts and screens over most of them (rt880block.ts), and doesn't
// use them. The copy (rt880fonts.ts: copyOf) is made before anything goes over them (rt880update.svelte.ts). Putting it back goes through
// rt880-ui too, which takes writes for its own places alone; what lies after those it never wrote, so there the copy has to match.
import { BLOCK, blockOurs, VOICE } from "./rt880block";
import { blank, DATA_WRITE, FONTS, SECTOR, type PartLink } from "./rt880fonts";
import { PAGES } from "./rt880pages";
import { askPicture } from "./rt880picture";
import { BOOT_SECTORS } from "./bootpic";
import { erase, programs } from "./sstv";
import { crc32 } from "./zip";

/** All of their sectors. */
export const VOICE_SECTORS = Array.from({ length: (VOICE.end - VOICE.at) / SECTOR }, (_, i) => VOICE.at + SECTOR * i);

/** The radio has them still: nothing says that the block is rt880-ui's, and it isn't blank where they start. */
export const voiceThere = async (link: PartLink) => !(await blockOurs(link)) && !(await blank(link, VOICE.at, () => {}));

export type Copied = { at: number; data: Uint8Array };

/** What is in a saved copy, in the order of its places; or throws what is wrong with the file. */
export function readCopy(text: string): Copied[] {
  const no = new Error("this file isn't a copy that was saved here");
  let j: { format?: unknown; version?: unknown; blocks?: { at?: unknown; data?: unknown }[] };
  try {
    j = JSON.parse(text);
  } catch {
    throw no;
  }
  if (j?.format !== "rt880-old-data" || j.version !== 1 || !Array.isArray(j.blocks) || !j.blocks.length) throw no;
  return j.blocks
    .map((b) => {
      const at = Number(b?.at);
      if (!Number.isInteger(at) || at < 0 || at % SECTOR || at + SECTOR > 4 << 20 || typeof b.data !== "string" || !/^[0-9a-f]{8192}$/i.test(b.data)) throw new Error("this copy is damaged");
      return { at, data: Uint8Array.from({ length: SECTOR }, (_, i) => parseInt((b.data as string).slice(2 * i, 2 * i + 2), 16)) };
    })
    .sort((a, b) => a.at - b.at);
}

/** Puts `copy` back, only the sectors that differ, and has the radio check all of it: how many it wrote. What says that the block is
 *  rt880-ui's goes first; stopped anywhere, it can be done again. `start`: from here on the radio changes. */
export async function putBack(link: PartLink, copy: Copied[], start: () => void, progress: (done: number, total: number) => void, held: () => void): Promise<number> {
  const same = async (b: Copied) => (held(), (await link.dataCrc(b.at, SECTOR)) === crc32(b.data));
  const mine: [at: number, room: number][] = [];
  for (const p of [FONTS, PAGES]) {
    const has = await p.ask(link);
    if (has) mine.push([has.at, has.room]);
  }
  const picture = await askPicture(link);
  if (picture) mine.push([picture.at, BOOT_SECTORS * SECTOR]);
  const todo: Copied[] = [];
  for (const b of copy) if (!(await same(b))) todo.push(b);
  for (const { at } of todo)
    if (!mine.some(([a, room]) => at >= a && at < a + room))
      throw new Error(`it differs from the radio at 0x${at.toString(16)}, where the firmware that runs writes nothing: it is another radio's copy, or this firmware isn't the one that went over it`);
  if (!todo.length) return 0;
  // the start of the block, before the prompts: rt880-ui's alone when the copy has nothing for it
  const clear: number[] = [];
  if (todo.some((b) => b.at >= VOICE.at && b.at < VOICE.end))
    for (let a = BLOCK.pages; a < VOICE.at; a += SECTOR) if (!copy.some((b) => b.at === a) && !(await blank(link, a, held))) clear.push(a);
  todo.sort((a, b) => +(b.at === BLOCK.fonts) - +(a.at === BLOCK.fonts));
  const ops = [...clear.map(erase), ...todo.flatMap((b) => [erase(b.at), ...programs(b.at, b.data)])];
  start();
  for (const [i, op] of ops.entries()) {
    held();
    progress(i, ops.length);
    await link.data(DATA_WRITE, op.payload);
  }
  progress(ops.length, ops.length);
  for (const b of todo) if (!(await same(b))) throw new Error(`the radio reads something else at 0x${b.at.toString(16)}`);
  return todo.length;
}
