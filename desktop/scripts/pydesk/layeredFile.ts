/** A layered file (.psd, .psb) that a person gives: whether the desk can take it, and its copy without the notes that lie in it. */
import { open } from 'node:fs/promises';

import { isKeptResource, LINKED_PARTS } from '@/lib/automation/programBox/kit/container';

import { MOST_GIVEN_LAYERED, MOST_PIXELS } from './deskLimits';

export const LAYERED_FILE = /\.ps[db]$/iu;
const HEAD = 26, NOT_WHOLE = 'it is damaged or not whole.';

/** Why the desk cannot take it, as the end of a sentence, or null. Only the lengths that stand between its parts are read. */
export async function whyNotLayered(path: string): Promise<string | null> {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat(), read = async (at: number, length: number): Promise<Buffer | null> => { const bytes = Buffer.alloc(length); return at + length <= size && (await file.read(bytes, 0, length, at)).bytesRead === length ? bytes : null; };
    if (!size) return 'it is empty.';
    const head = await read(0, HEAD), version = head?.readUInt16BE(4);
    if (head?.toString('latin1', 0, 4) !== '8BPS' || (version !== 1 && version !== 2)) return 'it is no layered file.';
    if (size > MOST_GIVEN_LAYERED) return `it has ${Math.ceil(size / 1024 ** 2)} MB, and ${MOST_GIVEN_LAYERED / 1024 ** 2} MB is the most.`;
    const pixels = head.readUInt32BE(14) * head.readUInt32BE(18);
    if (pixels > MOST_PIXELS) return `it has ${Math.ceil(pixels / 1e6)} million pixels, and ${MOST_PIXELS / 1e6} million is the most.`;
    let at = HEAD;
    const ends: number[] = [];
    // The colors, the notes, and the layers, whose length is longer in a .psb.
    for (const wide of [4, 4, version === 2 ? 8 : 4]) { const length = await read(at, wide); if (!length) return NOT_WHOLE; at += wide + (wide === 8 ? Number(length.readBigUInt64BE()) : length.readUInt32BE()); ends.push(at); }
    const before = at <= size ? await read(0, ends[1]!) : null;
    return before && layeredWithoutNotes(before) ? null : NOT_WHOLE;
  } finally { await file.close(); }
}

/** Beside what the kit keeps, what says how the picture is to be seen: the light of effects, an untagged profile, the numbers of layers and channels, the shape of a pixel, the inks. */
const SEEN_BY: ReadonlySet<number> = new Set([1037, 1041, 1044, 1049, 1053, 1064, 1077]);
/** The same file without the notes on it (place, dates, names, camera, the small preview); its layers and its picture to the byte. Null where the notes cannot be told apart. What stands before the layers is enough to ask that. */
export function layeredWithoutNotes(file: Buffer): readonly Buffer[] | null {
  if (file.length < HEAD + 8) return null;
  const from = HEAD + 4 + file.readUInt32BE(HEAD);
  if (from + 4 > file.length) return null;
  const end = from + 4 + file.readUInt32BE(from), kept: Buffer[] = [];
  if (end > file.length) return null;
  for (let at = from + 4; at < end;) {
    if (at + 7 > end) return null;
    const sizeAt = at + 6 + 2 * Math.ceil((file[at + 6]! + 1) / 2);
    if (sizeAt + 4 > end) return null;
    const size = file.readUInt32BE(sizeAt), next = sizeAt + 4 + size + size % 2, id = file.readUInt16BE(at + 4);
    if (sizeAt + 4 + size > end) return null;
    if (isKeptResource(id) || SEEN_BY.has(id)) kept.push(file.subarray(at, Math.min(next, end)));
    at = next;
  }
  const length = Buffer.alloc(4);
  length.writeUInt32BE(kept.reduce((sum, one) => sum + one.length, 0));
  return [file.subarray(0, from), length, ...kept, file.subarray(end)];
}
/** Smart objects bring whole files along, with notes of their own. */
export const holdsFiles = (file: Buffer): boolean => [...LINKED_PARTS].some((key) => ['8BIM', '8B64'].some((sign) => file.includes(`${sign}${key}`, 0, 'latin1')));
