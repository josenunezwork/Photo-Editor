/** Many small pictures on one sheet, each with its number: a sheet costs as much as one picture. Never wider than 1,000 pixels. */
import { scaled } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import { fill, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { numbered } from '@/lib/automation/programBox/kit/things';

const GAP = 4, BACK = '#808080';

/** On gray, so that a white photo and a black one both show where they end. */
function sheet(cells: readonly { readonly picture: Pixels; readonly number: number | null }[], columns: number, cell: number): Pixels {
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

export const photosSheet = (photos: readonly Pixels[]): Pixels => sheet(photos.map((picture, n) => ({ picture, number: n + 1 })), 4, 246);
/** Before on the left, after on the right; the number stands on both. */
export const pairsSheet = (pairs: readonly (readonly [Pixels, Pixels])[]): Pixels => sheet(pairs.flatMap(([before, after], n) => [{ picture: before, number: n + 1 }, { picture: after, number: n + 1 }]), 2, 330);
