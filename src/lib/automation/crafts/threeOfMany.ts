/**
 * Which three of very many photos a program is tried on: the three that together stand for the folder, so that a program
 * which is right for them is right for the others. Takes the place of `pictures.slice(0, 3)` in `firstThree` (programTask.ts).
 */
import { scaled } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

const THREE = 3;
/** So many are looked at, however many there are: each one costs a whole decoding. */
const MOST_READ = 48;
/** The limits below were set on pictures of this size: in a larger one an outline is a smaller share of its thing. */
const EDGE = 64;
/** Steps of 255 from the ground: up to the first it is ground, past the second it is surely the thing. */
const NEAR = 10, FAR = 34;
/** Under this light a pixel is dark; with a smaller share of sure pixels no thing was found. */
const DARK = 40, NO_THING = 0.004;
/** How much a difference in each trait counts: taken over from the old choice of three. Light and color spoil a program most often. */
const COUNTS = { light: 2, color: 1.6, shape: 0.6, busy: 1, faint: 1, fine: 0.6, dark: 0.8, runsOff: 0.5 };

/** Files worth a look, spread over the whole folder, in its order. */
export function spreadOver<T>(files: readonly T[]): T[] {
  if (files.length <= MOST_READ) return [...files];
  // Even steps would meet the same angle again and again where each product was shot in, say, eight: the golden share breaks the step.
  const at = Array.from({ length: MOST_READ }, (_, n) => Math.floor((n + (n * 0.618034) % 1) * files.length / MOST_READ));
  return [...new Set(at)].map((n) => files[n]!);
}

/** Null when it is too narrow to say anything. */
function traitsOf(picture: Pixels): readonly number[] | null {
  const { data, height, width } = scaled(picture, EDGE), count = width * height;
  if (width <= 4 || height <= 4) return null;
  let light = 0, color = 0, dark = 0;
  for (let at = 0; at < data.length; at += 4) {
    const a = data[at + 3]! / 255;
    for (let c = 0; c < 3; c += 1) data[at + c] = data[at + c]! * a + 255 * (1 - a);
    const r = data[at]!, g = data[at + 1]!, b = data[at + 2]!, y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    light += y; color += Math.max(r, g, b) - Math.min(r, g, b);
    if (y < DARK) dark += 1;
  }
  const rim: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) rim.push(y * width + x);
  const ground = [0, 1, 2].map((c) => rim.map((p) => data[p * 4 + c]!).sort((a, b) => a - b)[rim.length >> 1]!);
  const off = Uint8Array.from({ length: count }, (_, p) => Math.max(...ground.map((one, c) => Math.abs(data[p * 4 + c]! - one)))), isThing = (p: number): boolean => (off[p] ?? 0) > FAR;
  let left = width, right = -1, top = height, bottom = -1, solid = 0, outline = 0, pale = 0;
  for (let p = 0; p < count; p += 1) {
    if (!isThing(p)) continue;
    const x = p % width, y = (p - x) / width;
    solid += 1; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    if (![p - 1, p + 1, p - width, p + width].every(isThing)) outline += 1;
  }
  for (let y = top; y <= bottom; y += 1) for (let x = left; x <= right; x += 1) { const p = y * width + x; if (!isThing(p) && off[p]! > NEAR) pale += 1; }
  return [
    COUNTS.light * light / count / 255,
    COUNTS.color * color / count / 255,
    COUNTS.shape * Math.log2(picture.width / picture.height),
    COUNTS.busy * rim.filter((p) => off[p]! > NEAR * 2).length / rim.length,
    COUNTS.faint * (solid < count * NO_THING ? 1 : pale / (pale + solid)),
    COUNTS.fine * (solid ? outline / solid : 1),
    COUNTS.dark * dark / count,
    COUNTS.runsOff * Math.min(1, rim.filter(isThing).length / rim.length * 4),
  ];
}

/** Squared, so that a few photos of another kind count beside many that differ a little. */
const apart = (one: readonly number[], other: readonly number[]): number => one.reduce((sum, value, n) => sum + (value - other[n]!) ** 2, 0);

/**
 * Places in `pictures` of the three, in their order; the first three when all are alike. Straight sRGB bytes of any size, 64
 * pixels are enough. Null for a file of which there is no small picture: one such file is always among the three.
 */
export function threeOfMany(pictures: readonly (Pixels | null)[]): number[] {
  const read: { readonly at: number; readonly traits: readonly number[] }[] = [], unread: number[] = [], chosen: number[] = [];
  pictures.forEach((picture, at) => { const traits = picture && traitsOf(picture); if (traits) read.push({ at, traits }); else unread.push(at); });
  // How far each photo is from the nearest chosen one. The next is the one that leaves the least of that over all of them.
  let far = read.map(() => Infinity);
  for (let n = Math.min(read.length, unread.length ? THREE - 1 : THREE); n > 0; n -= 1) {
    let least = Infinity, next = -1, then = far;
    for (const { at, traits } of read) {
      if (chosen.includes(at)) continue;
      const now = read.map((one, k) => Math.min(far[k]!, apart(one.traits, traits))), sum = now.reduce((all, one) => all + one, 0);
      if (sum < least) { least = sum; next = at; then = now; }
    }
    chosen.push(next); far = then;
  }
  return [...chosen, ...unread].slice(0, THREE).sort((a, b) => a - b);
}
