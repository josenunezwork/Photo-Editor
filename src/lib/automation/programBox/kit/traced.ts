/** The writer's own outline, when no finder could cut a thing out: rough points round it, and the photo's colors on both sides of the line say where its edge lies. */
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { onPlain } from './clearGround';
import { evened } from './maskEven';
import type { CutThing } from './photoTools';
import { checkedPicture, inRange, type Picture } from './pictures';
import { MOST_OUTLINE } from './outline';
import { rememberLine } from './places';
import { pulledLine } from './pulledLine';
import { APART, far, mainOf, nearest, toneOf, type Tone } from './mainTones';

/** Of the longer side of the thing: so far from the pulled line the colors still decide. Both sides are read in a strip three times as wide. */
const OFF = 0.006, LEAST_OFF = 3;
const MOST_POINTS = MOST_OUTLINE;
/** Notches and steps smaller than this are of the pixels, not of the thing; in a small one less. */
const EVEN = 3, EVEN_SHARE = 0.025;

/** Cover of a polygon, by the middle of each pixel. */
export function inside(points: readonly (readonly [number, number])[], width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const at = y + 0.5, cross = points.flatMap(([x, v], n) => { const [u, w] = points[(n + 1) % points.length]!; return (v <= at) === (w <= at) ? [] : [x + (at - v) / (w - v) * (u - x)]; }).sort((a, b) => a - b);
    for (let n = 0; n + 1 < cross.length; n += 2) out.fill(1, y * width + Math.min(width, Math.max(0, Math.round(cross[n]!))), y * width + Math.min(width, Math.max(0, Math.round(cross[n + 1]!))));
  }
  return out;
}
/** Sums of a value over boxes: `sum(x, y, by)` over all within `by` of a pixel. */
function sums(of: Float32Array, width: number, height: number): (x: number, y: number, by: number) => number {
  const row = width + 1, all = new Float64Array(row * (height + 1));
  for (let y = 0; y < height; y += 1) for (let x = 0, line = 0; x < width; x += 1) { line += of[y * width + x]!; all[(y + 1) * row + x + 1] = all[y * row + x + 1]! + line; }
  return (x, y, by) => { const l = Math.max(0, x - by), r = Math.min(width, x + by + 1), t = Math.max(0, y - by) * row, b = Math.min(height, y + by + 1) * row; return all[b + r]! - all[t + r]! - all[b + l]! + all[t + l]!; };
}

/** What an outline by hand gave: it can lie a good way beside the thing. */
export const isByHand = (picture: Picture): boolean => (picture as { readonly byHand?: true }).byHand === true;

export function traced(photo: Picture, name: string, points: unknown): CutThing & { readonly byHand: true } {
  const place = '`traced(photo, \'the blouse\', seen(photo, [[x, y], [x, y], …]))`: ', { data: own, height: high, left: atX, top: atY, width: wide } = checkedPicture(photo), { picture } = onPlain(photo), { data } = picture;
  if (typeof name !== 'string' || name.trim().length < 3) throw new Error(`${place}it needs a name for the thing.`);
  if (!Array.isArray(points) || points.length < 3 || points.length > MOST_POINTS || points.some((one: unknown) => !Array.isArray(one) || one.length !== 2 || one.some((value) => !Number.isFinite(value)))) throw new Error(`${place}it needs 3 to ${MOST_POINTS.toString()} points [x, y] round the thing, one after the other.`);
  const all = (points as readonly (readonly [number, number])[]).map(([x, y]) => [Math.round(Math.min(wide, Math.max(0, x))), Math.round(Math.min(high, Math.max(0, y)))] as const), xs = all.map(([x]) => x), ys = all.map(([, y]) => y);
  const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), off = Math.max(LEAST_OFF, Math.round(inRange(size, 8, 30_000, `${place}the outline`, 'It is too small.') * OFF)), room = Math.max(off * 5, Math.round(size * 0.12));
  const left = Math.max(0, Math.min(...xs) - room), top = Math.max(0, Math.min(...ys) - room), width = Math.min(wide, Math.max(...xs) + room) - left, height = Math.min(high, Math.max(...ys) + room) - top;
  const mask = inside(pulledLine(picture, all).map(([x, y]) => [x - left, y - top] as const), width, height), full = sums(Float32Array.from(mask), width, height), pixels = new Uint8ClampedArray(width * height * 4);
  // Sure on one side of the line or the other; between them the colors decide.
  const side = new Int8Array(width * height), boxOf = (x: number, y: number, by: number): number => (Math.min(width, x + by + 1) - Math.max(0, x - by)) * (Math.min(height, y + by + 1) - Math.max(0, y - by)), box3 = (p: number): number => boxOf(p % width, Math.floor(p / width), off * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const has = full(x, y, off); side[y * width + x] = has >= boxOf(x, y, off) ? 1 : has === 0 ? -1 : 0; }
  const at = (p: number): number => ((Math.floor(p / width) + top) * wide + p % width + left) * 4;
  /** The main colors just within or just without the line in a part of the picture; `least`: fewer pixels tell nothing. */
  const tones = (which: 1 | -1, [l, t, r, b]: readonly [number, number, number, number], every: number): Tone[] => {
    const all: Tone[] = [];
    for (let y = Math.max(0, t); y < Math.min(height, b); y += every) for (let x = Math.max(0, l) + (y % (every * 2) ? 1 : 0); x < Math.min(width, r); x += every) { const p = y * width + x; if (side[p] !== which) continue; const has = full(x, y, off * 3); if (which === 1 ? has < box3(p) : has > 0) all.push(toneOf(data[at(p)]!, data[at(p) + 1]!, data[at(p) + 2]!)); }
    return all;
  };
  // Read stretch by stretch: what is thing here may be ground on the other side.
  const cell = Math.max(24, off * 4), whole = [0, 0, width, height] as const, allIn = mainOf(tones(1, whole, 1)), allOut = mainOf(tones(-1, whole, 1)), known = new Map<number, readonly Tone[]>(), rough = new Float32Array(width * height);
  const here = (p: number, which: 1 | -1): readonly Tone[] => {
    const u = Math.floor(p % width / cell), v = Math.floor(Math.floor(p / width) / cell), key = (v * width + u) * 2 + Number(which > 0);
    let got = known.get(key);
    if (!got) { const some = tones(which, [(u - 1) * cell, (v - 1) * cell, (u + 2) * cell, (v + 2) * cell], 2); got = some.length > 30 ? mainOf(some) : which > 0 ? allIn : allOut; known.set(key, got); }
    return got;
  };
  for (let p = 0; p < side.length; p += 1) {
    if (side[p]) { rough[p] = Number(side[p]! > 0); continue; }
    const line = Math.min(1, full(p % width, Math.floor(p / width), 1) / 9), tone = toneOf(data[at(p)]!, data[at(p) + 1]!, data[at(p) + 2]!);
    const ins = here(p, 1), outs = here(p, -1);
    if (!ins.length || !outs.length) { rough[p] = line; continue; }
    const own = ins[nearest(tone, ins)]!, other = outs[nearest(tone, outs)]!, sure = Math.min(1, far(own, other) / APART - 0.5), byColor = Math.min(1, Math.max(0, (far(tone, other) / Math.max(1e-6, far(tone, own) + far(tone, other)) - 0.35) / 0.3));
    rough[p] = sure <= 0 ? line : byColor * sure + line * (1 - sure);
  }
  // What hangs together with neither side of the line is a crumb of the other.
  for (const [is, from] of [[1, 0.1], [1, 0.5], [0, 0.5]] as const) {
    const { labels } = labelComponents(Uint8Array.from(rough, (one) => Number(Number(one >= from) === is)), width, height, 4), holds = new Set<number>();
    for (let p = 0; p < side.length; p += 1) if (side[p] === (is ? 1 : -1)) holds.add(labels[p]!);
    for (let p = 0; p < side.length; p += 1) if (Number(rough[p]! >= from) === is && !holds.has(labels[p]!)) rough[p] = 1 - is;
  }
  // A single pixel is not trusted against those around it.
  const soft = sums(rough, width, height), around = (x: number, y: number, by: number): number => soft(x, y, by) / boxOf(x, y, by);
  let left0 = width, top0 = height, right0 = 0, bottom0 = 0;
  /** Where something solid reaches the edge of the photo. */
  const ends = new Set<string>();
  const cut = new Uint8Array(width * height);
  for (let p = 0; p < cut.length; p += 1) {
    const mean = side[p] ? 0 : around(p % width, Math.floor(p / width), 2);
    cut[p] = 255 * (side[p] ? Number(side[p]! > 0) : mean < 0.25 ? 0 : mean > 0.75 ? 1 : Math.min(1, Math.max(0, (rough[p]! + mean) / 2)));
  }
  const covers = evened(cut, { width, height }, Math.min(EVEN, size * EVEN_SHARE));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const from = ((y + top) * wide + x + left) * 4, cover = covers[y * width + x]! / 255 * own[from + 3]! / 255;
    if (cover <= 0.02) continue;
    pixels.set([own[from]!, own[from + 1]!, own[from + 2]!, cover * 255], (y * width + x) * 4);
    if (cover >= 0.5) { if (x + left === 0) ends.add('left'); if (y + top === 0) ends.add('top'); if (x + left === wide - 1) ends.add('right'); if (y + top === high - 1) ends.add('bottom'); }
    left0 = Math.min(left0, x); right0 = Math.max(right0, x + 1); top0 = Math.min(top0, y); bottom0 = Math.max(bottom0, y + 1);
  }
  if (right0 <= left0) throw new Error(`${place}nothing lies inside that outline.`);
  const out = new Uint8ClampedArray((right0 - left0) * (bottom0 - top0) * 4);
  for (let y = top0; y < bottom0; y += 1) out.set(pixels.subarray((y * width + left0) * 4, (y * width + right0) * 4), (y - top0) * (right0 - left0) * 4);
  const cutOff = ['left', 'top', 'right', 'bottom'].filter((one) => ends.has(one));
  return rememberLine({ width: right0 - left0, height: bottom0 - top0, left: left + left0 + (atX || 0), top: top + top0 + (atY || 0), data: out, name: name.trim().slice(0, 60), foot: top + bottom0 + (atY || 0), cutOff, byHand: true as const }, all, photo);
}
