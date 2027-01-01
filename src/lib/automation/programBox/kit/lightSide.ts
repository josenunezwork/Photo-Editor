/**
 * Where the light of a photo comes from, as far as a new shadow has to know it. Right at its outline a thing turns to one side with all of its surface, so where it is
 * lighter there on the left than on the right in the same row, its light comes from the left. A print or another cloth on one side says nothing, so only like is
 * held against like. The thing's own shadow in the photo, where there is one, tells it better.
 */
import { SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';

import type { Picture } from './pictures';

/** Rows and columns that are looked at on the long side. */
const ROWS = 160;
/** From the outline inward, in shares of the row: the rim itself has some of the old ground in it, and farther in the thing turns to whoever looks. */
const RIM = 0.02, BAND = 0.1, LEAST_WIDE = 0.12, LEAST_ROWS = 8;
/** The two sides have to be of one stuff, by the logarithms of red and of blue against green: the side in the shade is of a deeper color, too, and by more than one may think. Darker than this no color is told. */
const ALIKE = 1, DARK = 0.004;
/** A bowl that one looks into shows its far side above, which is lit from the other side: the lower part counts so many times as much. */
const LOWER = 0.45, COUNTS = 3;
/** So many of the rows have to agree, and by so much light: a tenth more on one side is nothing. And by no more than this: no lamp makes such a difference, one side is black or white by itself. */
const AGREE = 0.68, LEAST = 0.07, PAINT = 0.75;
/** From this difference on, as a share of both, the light comes from that side altogether. */
const ALTOGETHER = 0.45;

/** -1 for all from the left to 1 for all from the right; 0 where both sides are lit alike, or the thing does not tell. */
export function lightSide({ data, height, width }: Picture): number {
  const step = Math.max(1, Math.floor(Math.max(width, height) / ROWS)), rows: { readonly by: number; readonly counts: number }[] = [];
  let top = -1, bottom = 0, widest = 0;
  const ends: (readonly [y: number, left: number, right: number])[] = [];
  for (let y = 0; y < height; y += step) {
    let left = 0, right = width - 1;
    while (left < width && data[(y * width + left) * 4 + 3]! < 250) left += 1;
    if (left === width) continue;
    while (data[(y * width + right) * 4 + 3]! < 250) right -= 1;
    if (top < 0) top = y;
    bottom = y; widest = Math.max(widest, right - left + 1); ends.push([y, left, right]);
  }
  for (const [y, left, right] of ends) {
    const wide = right - left + 1, rim = Math.max(1, Math.round(wide * RIM)), band = Math.round(wide * BAND);
    if (wide < widest * LEAST_WIDE || band < 2) continue;
    const sides = [left + rim, right - rim - band + 1].map((from) => { const sum = [0, 0, 0]; let count = 0; for (let v = y; v < Math.min(height, y + step); v += 1) for (let x = from; x < from + band; x += 1) { const at = (v * width + x) * 4; if (data[at + 3]! < 250) continue; count += 1; for (let c = 0; c < 3; c += 1) sum[c]! += LINEAR[data[at + c]!]!; } return count ? sum.map((one) => Math.max(1e-5, one / count)) : null; });
    const [one, other] = sides;
    if (!one || !other) continue;
    const lights = [one, other].map(([r, g, b]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!) as [number, number];
    if (Math.max(...lights) < DARK || [0, 2].some((c) => Math.abs(Math.log(one[c]! / one[1]!) - Math.log(other[c]! / other[1]!)) > ALIKE)) continue;
    rows.push({ by: (lights[1] - lights[0]) / (lights[0] + lights[1]), counts: wide * ((y - top) / Math.max(1, bottom - top) >= LOWER ? COUNTS : 1) });
  }
  if (rows.length < LEAST_ROWS) return 0;
  const all = rows.reduce((sum, { counts }) => sum + counts, 0);
  let seen = 0;
  const middle = [...rows].sort((a, b) => a.by - b.by).find(({ counts }) => (seen += counts) >= all / 2)!.by;
  const agree = rows.reduce((sum, { by, counts }) => sum + (Math.sign(by) === Math.sign(middle) ? counts : 0), 0);
  return Math.abs(middle) < LEAST || Math.abs(middle) > PAINT || agree < all * AGREE ? 0 : Math.min(1, Math.max(-1, middle / ALTOGETHER));
}

/** How the shadow of a thing falls: to the right for each half of its height, below 0 to the left, and how far above its floor the thing hangs. */
export interface Falls { readonly toRight: number; readonly above: number }
/** A shadow that lies all on one side of its thing is one of a lamp from the other side, as wide as a studio has it; it falls so far. */
export const LEANS = 0.8;
/** As much of a shadow as counts, 0 to 255; and where a thing in the air ends and its shadow begins there is more free floor than this, in shares of its height. */
const SEEN = 4, FREE = 0.03;

/** Read off the shadow that the photo has. Both lie in the pixels of that photo. */
export function fallsAs(shadow: Picture, thing: Picture): Falls {
  let left = thing.width, right = 0, foot = 0, top = thing.height;
  for (let y = 0, at = 3; y < thing.height; y += 1) for (let x = 0; x < thing.width; x += 1, at += 4) if (thing.data[at]! >= 128) { left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); foot = y + 1; }
  if (!foot) return { toRight: 0, above: 0 };
  let from = Infinity, to = 0;
  for (let y = Math.max(0, foot - Math.max(2, Math.round((foot - top) * 0.02))); y < foot; y += 1) for (let x = left; x < right; x += 1) if (thing.data[(y * thing.width + x) * 4 + 3]! >= 128) { from = Math.min(from, x); to = Math.max(to, x + 1); }
  const x0 = Math.round(shadow.left - thing.left), y0 = Math.round(shadow.top - thing.top), middle = (from + to) / 2, sides = [0, 0];
  let begins = Infinity, sum = 0, down = 0;
  for (let y = 0; y < shadow.height; y += 1) for (let x = 0; x < shadow.width; x += 1) {
    const dark = shadow.data[(y * shadow.width + x) * 4 + 3]!, u = x + x0, v = y + y0;
    if (dark < SEEN || (u >= 0 && v >= 0 && u < thing.width && v < thing.height && thing.data[(v * thing.width + u) * 4 + 3]! >= 128)) continue;
    sides[u < middle ? 0 : 1]! += dark; sum += dark; down += dark * v; begins = Math.min(begins, v);
  }
  if (!sum) return { toRight: 0, above: 0 };
  // In the air its shadow lies right below it, wherever the lamp is.
  return begins > foot + (foot - top) * FREE ? { toRight: 0, above: down / sum - foot } : { toRight: LEANS * (sides[1]! - sides[0]!) / sum, above: 0 };
}
