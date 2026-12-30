// The settings record of an RT-880 whose firmware is older than its v0.105. That record is
// Ferrite 0.9.17's to 0.9.19's, and 0.9.20 put two bytes after it: Picture time (0 7 3 4) and Dual scan (0 1 6), both 0
// unless set, and neither of them a setting that firmware has. With those two zeros it is today's record, so Console reads and
// writes such a radio's settings as before. The firmware takes the longer record and leaves what it doesn't know. Boot screen
// (0 7 3 3) needs nothing: 0 and 1 mean the same in both. A record of any other length is left as it is, and so read only.
export const NEW_0920 = 2;

/** `rec` as long as this Console's (`len`), when only 0.9.20's bytes are missing. */
export function padSettings(rec: Uint8Array, len: number): Uint8Array {
  if (rec.length !== len - NEW_0920) return rec;
  const out = new Uint8Array(len);
  out.set(rec);
  return out;
}

/** `want` for a radio without those bytes: they can't be kept there (a file from another radio may set them). */
export function cutSettings(want: Uint8Array): Uint8Array {
  const out = want.slice();
  out.fill(0, Math.max(0, out.length - NEW_0920));
  return out;
}
