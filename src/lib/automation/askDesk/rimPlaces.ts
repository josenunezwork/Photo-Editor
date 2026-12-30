/** The whole rim of a cut in one view: our code walks along it and shows its worst places enlarged. Whoever chooses places by hand looks at a rim three pixels wide without enlarging it, and passes it over. */
import { blank, cut, scaled, sized } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { evened } from '@/lib/automation/programBox/kit/maskEven';
import { grown, holesFilled, shrunk } from '@/lib/automation/programBox/kit/maskPixels';

import { onGreen } from './ruled';

export interface RimPlace { readonly box: Box; readonly why: 'line' | 'step' | 'plain'; readonly by: number }
/** So many places in one view, each so large; in a photo a place is this share of its long side, within these pixels. */
const MOST = 8, ACROSS = 4, TILE = 300, SHARE = 1 / 14, SMALLEST = 56, LARGEST = 190, GAP = 6;
/** How far in and out of the rim the thing and its ground are read, and the rim itself. */
const IN = 7, OUT = 7, NEAR = [-3, -2, -1, 0, 1, 2, 3] as const;
/** From here on something is worth a name: off both colors, of 255; and off the evened line, in and out together, in pixels. */
const LINE = 16, STEP = 3.5;
/** Less apart than this are the two sides of a rim that nobody sees, as where a soft shadow fades out. */
const SEEN = 20;
/** What is smaller than that is no form of the thing. */
const EVEN = 12;
/** Larger pictures are searched in a smaller copy; so far from the photo a pixel is changed. */
const MOST_EDGE = 2400, CHANGED = 22;

/** Where the cover changes from in to out, with the way outward. */
function rimOf(cover: Uint8Array, width: number, height: number): { readonly x: number; readonly y: number; readonly u: number; readonly v: number }[] {
  const out: { x: number; y: number; u: number; v: number }[] = [], at = (x: number, y: number): number => cover[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))]!;
  for (let y = 2; y < height - 2; y += 1) for (let x = 2; x < width - 2; x += 1) {
    if (at(x, y) < 128 || (at(x - 1, y) >= 128 && at(x + 1, y) >= 128 && at(x, y - 1) >= 128 && at(x, y + 1) >= 128)) continue;
    let u = 0, v = 0;
    for (let b = -3; b <= 3; b += 1) for (let a = -3; a <= 3; a += 1) { const is = at(x + a, y + b); u -= a * is; v -= b * is; }
    const long = Math.hypot(u, v);
    if (long) out.push({ x, y, u: u / long, v: v / long });
  }
  return out;
}

/** The worst places along the rim of `mask` in `now`, and between them others, so that every side is seen. `mask` as large as the picture. */
function found(now: Pixels, mask: Pixels, most: number): RimPlace[] {
  const { height, width } = now, cover = new Uint8Array(width * height);
  for (let p = 0; p < cover.length; p += 1) cover[p] = mask.data[p * 4]! * mask.data[p * 4 + 3]! / 255;
  const rim = rimOf(cover, width, height), side = Math.round(Math.min(LARGEST, Math.max(SMALLEST, Math.max(width, height) * SHARE)));
  if (!rim.length) return [];
  const even = evened(cover, { width, height }, EVEN), seen = onGreen(now).data;
  const color = (x: number, y: number, c: number): number => seen[(Math.min(height - 1, Math.max(0, Math.round(y))) * width + Math.min(width - 1, Math.max(0, Math.round(x)))) * 4 + c]!;
  const cells = new Map<number, { line: number; bite: number; bump: number; many: number; x: number; y: number }>(), cell = side / 2;
  for (const { u, v, x, y } of rim) {
    // How far the rim lies off everything between the thing and its ground: a line of the old one does.
    const from = [0, 1, 2].map((c) => color(x - u * IN, y - v * IN, c)), way = [0, 1, 2].map((c) => color(x + u * OUT, y + v * OUT, c) - from[c]!), long = way.reduce((sum, one) => sum + one * one, 0);
    let line = 0;
    if (Math.sqrt(long) < SEEN) continue;
    for (const d of NEAR) { const is = [0, 1, 2].map((c) => color(x + u * d, y + v * d, c) - from[c]!), t = long ? Math.min(1, Math.max(0, is.reduce((sum, one, c) => sum + one * way[c]!, 0) / long)) : 0; line = Math.max(line, Math.hypot(...is.map((one, c) => one - way[c]! * t))); }
    // Off the evened line, inward as a bite and outward as a bump: a true corner is off to one side only, a step to both.
    let bite = 0, bump = 0;
    for (let d = 1; d <= 9; d += 1) { if ((even[Math.round(y + v * d) * width + Math.round(x + u * d)] ?? 0) >= 128) bite = d; if ((even[Math.round(y - v * d) * width + Math.round(x - u * d)] ?? 255) < 128) bump = d; }
    const key = Math.floor(y / cell) * 100_000 + Math.floor(x / cell), one = cells.get(key) ?? { line: 0, bite: 0, bump: 0, many: 0, x: 0, y: 0 };
    one.line += line; one.bite = Math.max(one.bite, bite); one.bump = Math.max(one.bump, bump); one.many += 1; one.x += x; one.y += y;
    cells.set(key, one);
  }
  const all = [...cells.values()].filter(({ many }) => many >= 6).map(({ bite, bump, line, many, x, y }) => { const off = line / many / LINE, uneven = Math.min(bite, bump) ? (bite + bump) / STEP : 0; return { x: x / many, y: y / many, by: Math.max(off, uneven), why: Math.max(off, uneven) < 1 ? 'plain' as const : off >= uneven ? 'line' as const : 'step' as const }; }).sort((a, b) => b.by - a.by), taken: typeof all = [];
  const isFar = (one: (typeof all)[number], by: number): boolean => taken.every((other) => Math.max(Math.abs(one.x - other.x), Math.abs(one.y - other.y)) >= by);
  for (const one of all) if (taken.length < Math.ceil(most * 0.75) && one.why !== 'plain' && isFar(one, side * 0.8)) taken.push(one);
  // The rest where nobody has looked yet: the farthest from all that is taken.
  while (taken.length < most) {
    let best: (typeof all)[number] | null = null, far = side * 0.8;
    for (const one of all) { const near = Math.min(...taken.map((other) => Math.hypot(one.x - other.x, one.y - other.y)), 1e9); if (near > far) { far = near; best = one; } }
    if (!best) break;
    taken.push(best);
  }
  return taken.map(({ by, why, x, y }) => { const left = Math.min(Math.max(0, width - side), Math.max(0, Math.round(x - side / 2))), top = Math.min(Math.max(0, height - side), Math.max(0, Math.round(y - side / 2))); return { why, by, box: { left, top, right: Math.min(width, left + side), bottom: Math.min(height, top + side) } }; });
}

export function rimPlaces(now: Pixels, mask: Pixels, most = MOST): RimPlace[] {
  const by = Math.min(1, MOST_EDGE / Math.max(now.width, now.height));
  if (by === 1) return found(now, mask, most);
  const grow = (at: number, size: number): number => Math.min(size, Math.max(0, Math.round(at / by)));
  return found(scaled(now, MOST_EDGE), scaled(mask, MOST_EDGE), most).map(({ box, ...one }) => ({ ...one, box: { left: grow(box.left, now.width), top: grow(box.top, now.height), right: grow(box.right, now.width), bottom: grow(box.bottom, now.height) } }));
}

const asMask = (cover: Uint8Array, { height, width }: Pixels): Pixels => { const out = blank(width, height); for (let p = 0; p < cover.length; p += 1) out.data.set([255, 255, 255, cover[p]!], p * 4); return out; };
/** What was changed in a picture of the photo's own size, without its crumbs; null where nothing or all of it was: there is no rim then. */
function changedIn(now: Pixels, photo: Pixels): Pixels | null {
  const size = { width: now.width, height: now.height }, is = new Uint8Array(size.width * size.height), seen = onGreen(now).data;
  let all = 0;
  for (let p = 0; p < is.length; p += 1) if (Math.max(Math.abs(seen[p * 4]! - photo.data[p * 4]!), Math.abs(seen[p * 4 + 1]! - photo.data[p * 4 + 1]!), Math.abs(seen[p * 4 + 2]! - photo.data[p * 4 + 2]!)) > CHANGED) { is[p] = 255; all += 1; }
  if (all < 60 || all > is.length * 0.995) return null;
  const least = Math.max(40, Math.round(all / 200)), closed = shrunk(grown(is, size, 2), size, 2), inverse = (one: Uint8Array): Uint8Array => one.map((value) => 255 - value);
  return asMask(inverse(holesFilled(inverse(holesFilled(closed, size, least)), size, least)), now);
}
/** What a cut lies in: the photo whose pixels it has, laid out as large as that. */
function cutIn(cut: Pixels, { left, top }: { readonly left: number; readonly top: number }, photo: Pixels): Pixels | null {
  if (left < 0 || top < 0 || left + cut.width > photo.width || top + cut.height > photo.height) return null;
  const out = blank(photo.width, photo.height);
  let full = 0, own = 0, clear = 0;
  for (let y = 0; y < cut.height; y += 1) {
    out.data.set(cut.data.subarray(y * cut.width * 4, (y + 1) * cut.width * 4), ((y + top) * photo.width + left) * 4);
    for (let x = y % 7; x < cut.width; x += 7) { const p = (y * cut.width + x) * 4, q = ((y + top) * photo.width + x + left) * 4; if (cut.data[p + 3] === 0) clear += 1; if (cut.data[p + 3]! < 255) continue; full += 1; own += Number(Math.abs(cut.data[p]! - photo.data[q]!) + Math.abs(cut.data[p + 1]! - photo.data[q + 1]!) + Math.abs(cut.data[p + 2]! - photo.data[q + 2]!) < 12); }
  }
  return full > 20 && clear > 0 && own > full * 0.6 ? out : null;
}
/** The rim view of something that was just kept: a finished picture where it is other than its photo, a cut or a mask along its edge. Null where there is no rim to see. */
export function rimView(one: Pixels, facts: { readonly left: number; readonly top: number; readonly isMask?: boolean }, photo: Pixels): { readonly pixels: Pixels; readonly shows: string } | null {
  const isSame = one.width === photo.width && one.height === photo.height;
  let now: Pixels | null = one, mask: Pixels | null;
  if (facts.isMask) { if (!isSame) return null; now = { ...photo, data: photo.data.slice() }; for (let p = 0; p < now.width * now.height; p += 1) now.data[p * 4 + 3] = one.data[p * 4]! * one.data[p * 4 + 3]! / 255; mask = one; }
  else { const laid = cutIn(one, facts, photo); if (laid) { now = laid; mask = blank(laid.width, laid.height); for (let p = 0; p < laid.width * laid.height; p += 1) mask.data.set([255, 255, 255, laid.data[p * 4 + 3]!], p * 4); } else mask = isSame ? changedIn(one, photo) : null; }
  if (!mask) return null;
  const places = rimPlaces(now, mask);
  return places.length ? { pixels: rimSheet(now, places, photo), shows: rimSaid(places, true) } : null;
}

/** These places enlarged, row by row; with the photo of the same size each as a pair, the photo on the left. */
export function rimSheet(now: Pixels, places: readonly RimPlace[], before: Pixels | null): Pixels {
  const pair = before !== null && before.width === now.width && before.height === now.height ? before : null, columns = pair ? 2 : Math.min(ACROSS, places.length), wide = pair ? TILE * 2 : TILE, rows = Math.ceil(places.length / columns), out = blank(columns * (wide + GAP) - GAP, rows * (TILE + GAP) - GAP);
  for (let p = 0; p < out.data.length; p += 4) out.data.set([40, 40, 40, 255], p);
  places.forEach(({ box }, n) => {
    const left = n % columns * (wide + GAP), top = Math.floor(n / columns) * (TILE + GAP);
    [...(pair ? [pair] : []), now].forEach((one, k) => { const tile = sized(onGreen(cut(one, box)), { width: TILE, height: TILE }); for (let y = 0; y < TILE; y += 1) out.data.set(tile.data.subarray(y * TILE * 4, (y + 1) * TILE * 4), ((top + y) * out.width + left + k * TILE) * 4); });
  });
  return out;
}
const SAID = { line: 'a line that is neither the thing nor its ground', step: 'a step, bump or bite', plain: '' } as const;
/** What the sheet shows, for whoever looks at it. */
export const rimSaid = (places: readonly RimPlace[], isPair: boolean): string => `the rim enlarged, ${places.length.toString()} places row by row${isPair ? ', each as in the photo on the left and as it is now on the right' : ''}, where a program finds it worst first: ${places.map(({ box, why }, n) => `${(n + 1).toString()} [${[box.left, box.top, box.right, box.bottom].join(', ')}]${SAID[why] && ` ${SAID[why]}`}`).join('; ')}`;
