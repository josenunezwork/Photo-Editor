/** Many small pictures on one sheet, each with its number: a sheet costs as much as one picture. Never wider than 1,000 pixels. */
import { scaled } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import { fill, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { numbered } from '@/lib/automation/programBox/kit/things';

const GAP = 4, BACK = '#808080';

/** On gray, so that a white photo and a black one both show where they end. */
export function sheet(cells: readonly { readonly picture: Pixels; readonly number: number | null }[], columns: number, cell: number): Pixels {
  const rows = Math.ceil(cells.length / columns), out: Picture = fill(Math.min(columns, cells.length) * (cell + GAP) - GAP, rows * (cell + GAP) - GAP, BACK);
  for (const [n, { number, picture }] of cells.entries()) {
    const small = scaled(picture, cell), plain: Picture = { ...small, left: 0, top: 0, data: small.data.slice() }, x0 = (n % columns) * (cell + GAP) + ((cell - small.width) >> 1), y0 = Math.floor(n / columns) * (cell + GAP) + ((cell - small.height) >> 1);
    // What is clear is shown on white.
    for (let p = 0; p < plain.data.length; p += 4) { const a = plain.data[p + 3]! / 255; if (a === 1) continue; for (let c = 0; c < 3; c += 1) plain.data[p + c] = plain.data[p + c]! * a + 255 * (1 - a); plain.data[p + 3] = 255; }
    const shown = number === null ? plain : numbered(plain, [{ left: 0, right: 0, top: 0, number }], 1, 3);
    for (let y = 0; y < shown.height; y += 1) out.data.set(shown.data.subarray(y * shown.width * 4, (y + 1) * shown.width * 4), ((y0 + y) * out.width + x0) * 4);
  }
  return { width: out.width, height: out.height, data: out.data };
}

/** A question takes pictures of up to 1000 (chainService.ts). */
const MOST = 996;
/** All of them, however many: the cells get smaller so that it stays within what a question takes. */
export const photosSheet = (photos: readonly Pixels[], numbers: readonly number[] = photos.map((_, n) => n + 1)): Pixels => { const columns = Math.max(4, Math.ceil(Math.sqrt(photos.length))); return sheet(photos.map((picture, n) => ({ picture, number: numbers[n]! })), columns, Math.floor((MOST + GAP) / columns) - GAP); };
/** Neither is a color that many things have; of the two the one that the product has less of. */
const STRONG = [[255, 0, 200], [0, 220, 70]] as const;
/** On a strong color a hole or a lost part shows, which nobody sees on the light ground of a shop. */
export function onStrong({ data, height, width }: Pixels): Pixels {
  const near = STRONG.map((color) => { let count = 0; for (let p = 0; p < data.length; p += 16) if (data[p + 3]! >= 128 && Math.hypot(...color.map((v, c) => v - data[p + c]!)) < 150) count += 1; return count; }), color = STRONG[near[0]! <= near[1]! ? 0 : 1], out = new Uint8ClampedArray(data.length).fill(255);
  for (let p = 0; p < data.length; p += 4) { const a = data[p + 3]! / 255; for (let c = 0; c < 3; c += 1) out[p + c] = data[p + c]! * a + color[c]! * (1 - a); }
  return { width, height, data: out };
}
/** In each row the photo, what was cut out of it on a strong color, and what came out; the number stands on all three. */
export const looksSheet = (rows: readonly (readonly [photo: Pixels, alone: Pixels, result: Pixels])[]): Pixels => sheet(rows.flatMap(([photo, alone, result], n) => [photo, onStrong(alone), result].map((picture) => ({ picture, number: n + 1 }))), 3, 330);
/** In each row a photo and what came out of it, with one number for both: two rows fit into what a question takes. */
export const pairsSheet = (pairs: readonly (readonly [photo: Pixels, result: Pixels])[], /** Numbers that stand on the sheets before it. */ before = 0): Pixels => sheet(pairs.flatMap(([photo, result], n) => [photo, result].map((picture) => ({ picture, number: before + n + 1 }))), 2, 490);
