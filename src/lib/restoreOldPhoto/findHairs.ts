import type { Point } from '@/model/types';

import type { FoundLine } from './findLines';
import type { RestoreImage } from './restoreTypes';

/** Directions tried, and half the length over which one is felt, in pixels of the picture looked at: a hair curls, so the run is short. */
const TURNS = 12;
const HALF = 4;
/** How far beside its middle the ground of a hair is read. */
const BESIDE = 3;
/** The least a hair stands out by in levels, and in units of the noise around it, to be started; it is followed down to `FOLLOW` of that. */
const LEAST = 11;
const OVER_NOISE = 2;
const FOLLOW = 0.55;
const BLOCK = 16;
/** Shortest and longest hair as parts of the long edge, and the greatest breadth in pixels. */
const SHORTEST = 0.0065;
const LONGEST = 0.036;
const BROADEST = 4.2;

/** What tells a hair on the print from a hair, a stitch or a light in the photo. `crowd` is how many of its kind lie around it. */
interface HairLook { readonly length: number; readonly contrast: number; readonly noise: number; readonly white: number; readonly uneven: number; readonly broad: number; readonly crowd: number; readonly even: number }

/**
 * How sure a hair is, as the logarithm of its odds, by weights fitted on 215 prints made of 34 photos, each photo judged by
 * weights fitted without it. From `SURE` on it finds most hairs, and about one thing of the photo in each print.
 */
const SURE = 4.5;
/** With sides farther apart than this share of its contrast it is the gap between two things. */
const APART = 0.6;
const certaintyOf = ({ contrast, noise, white, uneven, crowd, broad, even, length }: HairLook): number => 2.64 + 4.63 * Math.log(contrast / (3 + noise)) - 0.54 * Math.log(contrast / 20) - 8.01 * Math.max(0, 0.75 - white)
  - 0.81 * Math.min(3, uneven) - 0.34 * Math.min(6, crowd) - 1.18 * (broad - 2.5) - 1.67 * even + 1.06 * Math.log(length / 0.015);

/**
 * The short light hairs and nicks of a print that is known to be scratched: thin, white as paper, curled, and alone on their
 * ground. They are too short and too bent for `findLines`, which sums the evidence of a line over a straight run.
 */
export function findHairs({ width: w, height: h, data }: RestoreImage): FoundLine[] {
  const white = new Float32Array(w * h), long = Math.max(w, h);
  for (let i = 0; i < white.length; i += 1) white[i] = Math.min(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
  // The usual step between neighbors around each pixel.
  const columns = Math.ceil(w / BLOCK), rows = Math.ceil(h / BLOCK), noise = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) for (let column = 0; column < columns; column += 1) {
    let sum = 0, count = 0;
    for (let y = Math.max(BESIDE, (row - 1) * BLOCK); y < Math.min(h - BESIDE, (row + 2) * BLOCK); y += 2) for (let x = Math.max(BESIDE, (column - 1) * BLOCK); x < Math.min(w - BESIDE, (column + 2) * BLOCK); x += 2) {
      const i = y * w + x;
      sum += Math.min(30, Math.abs(white[i]! - (white[i - BESIDE]! + white[i + BESIDE]!) / 2)) + Math.min(30, Math.abs(white[i]! - (white[i - BESIDE * w]! + white[i + BESIDE * w]!) / 2)); count += 2;
    }
    noise[row * columns + column] = count ? sum / count : 0;
  }
  const noiseAt = (i: number): number => noise[Math.floor(Math.floor(i / w) / BLOCK) * columns + Math.floor((i % w) / BLOCK)]!;
  const runs = Array.from({ length: TURNS }, (_, turn) => {
    const angle = (turn * Math.PI) / TURNS, dx = Math.cos(angle), dy = Math.sin(angle);
    return Array.from({ length: 2 * HALF + 1 }, (__, k) => { const t = k - HALF, on = Math.round(dy * t) * w + Math.round(dx * t), left = Math.round(dy * t + dx * BESIDE) * w + Math.round(dx * t - dy * BESIDE), right = Math.round(dy * t - dx * BESIDE) * w + Math.round(dx * t + dy * BESIDE); return [on, left, right] as const; });
  });
  const stands = new Float32Array(w * h), edge = HALF + BESIDE + 1;
  for (let y = edge; y < h - edge; y += 1) for (let x = edge; x < w - edge; x += 1) {
    const i = y * w + x, own = white[i]!, least = FOLLOW * Math.max(LEAST, OVER_NOISE * noiseAt(i));
    // Lighter than both its sides across, down or aslant, or it is no ridge at all.
    if (own < Math.max(white[i - BESIDE]!, white[i + BESIDE]!) + least && own < Math.max(white[i - BESIDE * w]!, white[i + BESIDE * w]!) + least
      && own < Math.max(white[i - 2 * w - 2]!, white[i + 2 * w + 2]!) + least && own < Math.max(white[i - 2 * w + 2]!, white[i + 2 * w - 2]!) + least) continue;
    let best = 0;
    for (const run of runs) {
      let on = 0, left = 0, right = 0;
      for (const [a, b, c] of run) { on += white[i + a]!; left += white[i + b]!; right += white[i + c]!; }
      best = Math.max(best, (on - Math.max(left, right)) / run.length);
    }
    stands[i] = best;
  }

  const seen = new Uint8Array(w * h), found: { readonly pixels: number[]; readonly points: Point[]; readonly long: number; readonly contrast: number }[] = [];
  for (let start = 0; start < stands.length; start += 1) {
    if (seen[start] || stands[start]! < Math.max(LEAST, OVER_NOISE * noiseAt(start))) continue;
    const least = FOLLOW * Math.max(LEAST, OVER_NOISE * noiseAt(start)), pixels = [start];
    seen[start] = 1;
    for (let k = 0; k < pixels.length; k += 1) for (const by of [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]) { const to = pixels[k]! + by; if (!seen[to] && stands[to]! > least) { seen[to] = 1; pixels.push(to); } }
    if (pixels.length < SHORTEST * long || pixels.length > LONGEST * long * BROADEST) continue;
    const points = wayThrough(pixels, w), length = points.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y) : 0), 0);
    if (length < SHORTEST * long || length > LONGEST * long || pixels.length / length > BROADEST) continue;
    found.push({ pixels, points, long: length, contrast: middleOf(pixels.map((at) => stands[at]!)) });
  }
  const middles = found.map(({ points }) => points[points.length >> 1]!);
  return found.flatMap(({ pixels, points, long: length, contrast }, n) => {
    const own: number[] = [], steps: number[] = [];
    points.forEach((p, i) => {
      const a = points[Math.max(0, i - 1)]!, b = points[Math.min(points.length - 1, i + 1)]!, far = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / far, ny = (b.x - a.x) / far;
      const at = (off: number): number => white[Math.max(0, Math.min(h - 1, Math.round(p.y + ny * off))) * w + Math.max(0, Math.min(w - 1, Math.round(p.x + nx * off)))]!;
      own.push(Math.max(at(-1), at(0), at(1))); steps.push(Math.abs(at(-4) + at(-5) - at(4) - at(5)) / 2);
    });
    const crowd = middles.filter((m, k) => k !== n && Math.hypot(m.x - middles[n]!.x, m.y - middles[n]!.y) < long / 16 && found[k]!.contrast > 0.4 * contrast).length;
    const strong = pixels.map((at) => stands[at]!).sort((a, b) => a - b);
    const uneven = middleOf(steps) / Math.max(4, contrast);
    if (uneven > APART) return [];
    const certainty = certaintyOf({ length: length / long, contrast, noise: noiseAt(pixels[0]!), white: middleOf(own) / 255, uneven, broad: pixels.length / length, crowd, even: strong[Math.floor(strong.length * 0.2)]! / Math.max(1, contrast) });
    return certainty >= SURE ? [{ points, halfWidth: 1.5, certainty: 0, among: 1, weighed: 1 }] : [];
  });
}

const middleOf = (values: readonly number[]): number => values.slice().sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** The longest way through connected pixels, a point every few of them, smoothed. */
function wayThrough(pixels: readonly number[], w: number): Point[] {
  const steps = new Map<number, number>();
  const farthest = (from: number): { readonly last: number; readonly before: Map<number, number> } => {
    const before = new Map<number, number>([[from, -1]]), queue = [from];
    for (let k = 0; k < queue.length; k += 1) for (const by of [-w, -1, 1, w, -w - 1, -w + 1, w - 1, w + 1]) { const to = queue[k]! + by; if (steps.has(to) && !before.has(to)) { before.set(to, queue[k]!); queue.push(to); } }
    return { last: queue.at(-1)!, before };
  };
  for (const at of pixels) steps.set(at, 0);
  const { last, before } = farthest(farthest(pixels[0]!).last), way: Point[] = [];
  for (let at = last; at >= 0; at = before.get(at)!) way.push({ x: at % w, y: Math.floor(at / w) });
  const calm = way.map((_, i) => { const near = way.slice(Math.max(0, i - 2), i + 3); return { x: near.reduce((sum, p) => sum + p.x, 0) / near.length, y: near.reduce((sum, p) => sum + p.y, 0) / near.length }; });
  return calm.filter((_, i) => i % 3 === 0 || i === calm.length - 1);
}
