/** How large a thing is to be so that it looks as large as others: it fills its frame, and what looks heavy, by its visible area, where a hole counts a good half and what is dark a little more, stays a little smaller. */
import { checkedPicture, type Box, type Picture, type Rgb } from './pictures';
import { lightOf } from './lettering/tones';
import type { Named } from './setting';

/** From this cover on one sees it, as `stand` reckons. */
const SEEN = 32;
/** So many places are looked at along the longer side. */
const PLACES = 240;
/** What a hole counts, and how much more black weighs than white. */
const HOLE = 0.6, DARK = 0.2;
/** The visible area, of the frame (of a long one less, or what is round would grow with it), and how far a thing goes from filling its frame to having that area. */
const AREA = 0.5, EVEN = 0.7, /** Smaller than this share of its frame it would look lost. */ LEAST = 0.85;
/** So near to the ground, of 255, an outline is not seen; and so much of it has to be. */
const NEAR = 14, FADES = 0.45;

export interface Heavy { /** What one sees of it, from its own corner. */ readonly seen: Box; readonly width: number; readonly height: number; /** Visible area as a share of that box. */ readonly body: number; /** Colors just inside its outline. */ readonly rim: readonly Rgb[] }

/** The box of all that has at least `least` cover; null when nothing has. */
function boxOf({ data, height, width }: Picture, least: number): Box | null {
  const isIn = (x: number, y: number): boolean => data[(y * width + x) * 4 + 3]! >= least, inRow = (y: number): boolean => { for (let x = 0; x < width; x += 1) if (isIn(x, y)) return true; return false; };
  let top = 0, bottom = height;
  while (top < height && !inRow(top)) top += 1;
  if (top === height) return null;
  while (!inRow(bottom - 1)) bottom -= 1;
  let left = width, right = 0;
  for (let y = top; y < bottom; y += 1) {
    for (let x = 0; x < left; x += 1) if (isIn(x, y)) left = x;
    for (let x = width - 1; x >= right; x -= 1) if (isIn(x, y)) right = x + 1;
  }
  return { left, top, right, bottom };
}

export function heavyOf(thing: Picture): Heavy {
  const { data, height: high, width: wide } = checkedPicture(thing), seen = boxOf(thing, SEEN);
  if (!seen) throw new Error(`“${(thing as Named).name ?? 'The thing'}” is empty: nothing of it can be seen. Look at what cutOut gave, and cut it out again.`);
  const width = seen.right - seen.left, height = seen.bottom - seen.top, step = Math.max(1, Math.max(width, height) / PLACES), across = Math.max(1, Math.floor(width / step)), down = Math.max(1, Math.floor(height / step));
  const cover = new Float32Array(across * down), rim: Rgb[] = [], first = new Int32Array(down).fill(across), last = new Int32Array(down).fill(-1), high0 = new Int32Array(across).fill(down), low0 = new Int32Array(across).fill(-1);
  const colorAt = (x: number, y: number): Rgb => { const at = (Math.min(high - 1, Math.max(0, y)) * wide + Math.min(wide - 1, Math.max(0, x))) * 4; return [data[at]!, data[at + 1]!, data[at + 2]!]; };
  let sum = 0, light = 0;
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) {
    const at = (Math.floor(seen.top + (y + 0.5) * height / down) * wide + Math.floor(seen.left + (x + 0.5) * width / across)) * 4, share = data[at + 3]! / 255;
    cover[y * across + x] = share; sum += share; light += share * Math.sqrt(lightOf([data[at]!, data[at + 1]!, data[at + 2]!]));
    if (share < 0.5) continue;
    first[y] = Math.min(first[y]!, x); last[y] = x; high0[x] = Math.min(high0[x]!, y); low0[x] = y;
  }
  let holes = 0;
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) if (x > first[y]! && x < last[y]! && y > high0[x]! && y < low0[x]!) holes += 1 - cover[y * across + x]!;
  // Two pixels in from the outline: on it lies some of the old ground.
  for (let y = 0; y < down; y += 1) {
    const row = Math.floor(seen.top + (y + 0.5) * height / down), start = row * wide;
    let from = seen.left, to = seen.right - 1;
    while (from < to && data[(start + from) * 4 + 3]! < 250) from += 1;
    while (to > from && data[(start + to) * 4 + 3]! < 250) to -= 1;
    if (to - from > 6) rim.push(colorAt(from + 3, row), colorAt(to - 3, row));
  }
  return { seen, width, height, body: Math.max(0.01, (sum + HOLE * holes) * (1 + DARK * (0.5 - light / Math.max(1e-6, sum))) / (across * down)), rim };
}

/** By how much the thing is to be enlarged for a frame of that size. It depends on nothing but the thing and the frame, so what comes later fits what is there. */
export function evenScale({ body, height, width }: Pick<Heavy, 'body' | 'height' | 'width'>, frame: { readonly width: number; readonly height: number }): number {
  const fills = Math.min(frame.width / width, frame.height / height), even = Math.sqrt(AREA * Math.min(frame.width, frame.height) ** 1.5 * Math.max(frame.width, frame.height) ** 0.5 / (body * width * height));
  return Math.min(fills, Math.max(fills * LEAST, fills ** (1 - EVEN) * even ** EVEN));
}

/** Whether its outline is lost on a ground of that color. */
export const fadesOn = ({ rim }: Heavy, ground: Rgb): boolean => rim.length > 0 && rim.filter((color) => color.every((value, c) => Math.abs(value - ground[c]!) < NEAR)).length >= rim.length * FADES;
