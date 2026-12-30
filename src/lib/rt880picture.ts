// Where an RT-880 keeps its boot picture (rt880-ui's app/src/bootpic.rs). The picture and the writes
// are Ferrite's (bootpic.ts); the place is the radio's own, and only the radio says it: Ferrite's (0x250000) is the stock firmware's data
// there. A firmware without one knows no such question ("bad argument"), and nothing is written to it.
import { BOOT_SECTORS } from "./bootpic";
import { askState, SECTOR, type PartLink } from "./rt880fonts";
import { crc32 } from "./zip";

/** DATA_READ's own op on the RT-880: 1 when a good picture is stored, else 0, then its place and its room (u32 each). */
export const ASK = 0x83;
/** The block of the SPI flash that the firmware keeps such things in: no place outside it is taken, whatever a radio says. */
const BLOCK = [0x343000, 0x3ff000];
const ROOM = BOOT_SECTORS * SECTOR;

/** The most bytes an RT-880 sums at once (app/src/link.rs, `data_read`); for more it says "bad argument", and a picture is more. */
const CRC_MAX = 0x20000;

/** Whether the radio has `b` at `at`, asked a part at a time. */
export async function arrived(link: Pick<PartLink, "dataCrc">, at: number, b: Uint8Array): Promise<boolean> {
  for (let o = 0; o < b.length; o += CRC_MAX) {
    const part = b.subarray(o, o + CRC_MAX);
    if ((await link.dataCrc(at + o, part.length)) !== crc32(part)) return false;
  }
  return true;
}

export type PicturePlace = { good: boolean; at: number };

/** Null: its firmware has no boot picture. */
export async function askPicture(link: PartLink): Promise<PicturePlace | null> {
  const r = await askState(link, ASK, 9);
  if (!r) return null;
  const d = new DataView(r.buffer, r.byteOffset);
  const [at, room] = [d.getUint32(1, true), d.getUint32(5, true)];
  if (at % SECTOR || room < ROOM || at < BLOCK[0] || at + room > BLOCK[1]) throw new Error(`the radio gives ${room} bytes at 0x${at.toString(16)} for it: not a place for a picture`);
  return { good: r[0] === 1, at };
}
