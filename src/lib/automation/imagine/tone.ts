/**
 * An image model gives the whole picture back a little warmer, darker or flatter. That is no change anybody wanted, and
 * it must go before what changed can be found: a line for each color with a slow slope over the picture, fitted on the
 * places that agree, however many others were drawn anew.
 */
import { solveLinearSystem } from '@/lib/linearSystem';
import { made, soft, under, type Plane, type Planes } from './plane';

/** Further off than this it is no drift of the model but another picture. */
const MOST_STRETCH = 0.2, MOST_SHIFT = 26;
/** Colors must be spread this far, in steps of 255, before they say much about a stretch. */
const HOLD = 45;

/** For a color `c` with the value `v`, at a place given in shares of the picture. */
export type Tone = (c: number, v: number, x: number, y: number) => number;
export const SAME_TONE: Tone = (_, v) => v;

/** What brings `now` to the colors of `was`. `isOut`: places known to have changed, which say nothing. */
export function toneOf(now: Planes, was: Planes, isOut?: (p: number) => boolean): Tone {
  const lines = now.map((from, c) => lineOf(from, was[c]!, isOut));
  return (c, v, x, y) => { const [stretch, shift, across, down] = lines[c]!; return Math.min(255, Math.max(0, stretch * v + shift + across * (x - 0.5) + down * (y - 0.5))); };
}
export const evened = (now: Planes, tone: Tone): Planes => now.map((from, c) => made(from, (p) => { const x = p % from.width; return tone(c, from.of[p]!, x / from.width, (p - x) / from.width / from.height); })) as unknown as [Plane, Plane, Plane];

type Line = readonly [number, number, number, number];
function lineOf(from: Plane, was: Plane, isOut?: (p: number) => boolean): Line {
  const { height, width } = was, by = Math.max(2, Math.round(Math.max(width, height) / 260)), step = Math.max(3, Math.round(Math.sqrt(width * height / 26_000))), same: Line = [1, 0, 0, 0];
  const a = soft(was, by), b = soft(from, by), some: { x: number; y: number; v: number; to: number }[] = [];
  for (let y = by; y < height - by; y += step) for (let x = by; x < width - by; x += step) { const p = y * width + x; if (!isOut?.(p)) some.push({ x: x / width - 0.5, y: y / height - 0.5, v: b.of[p]!, to: a.of[p]! }); }
  if (some.length < 200) return same;
  // Counted from the middle of the colors that are there: past them the line only goes on, and white must not turn blue for a gray wall.
  const mid = some.reduce((sum, { v }) => sum + v, 0) / some.length;
  for (const one of some) { one.v -= mid; one.to -= mid; }
  // From the middle of all differences on, so that a large part drawn anew does not pull the line to itself.
  let k: ArrayLike<number> = [1, under(some.map(({ to, v }) => to - v), 0.5), 0, 0];
  for (let round = 0; round < 12; round += 1) {
    const off = some.map(({ to, v, x, y }) => to - (k[0]! * v + k[1]! + k[2]! * x + k[3]! * y)), limit = Math.max(2.5, 3 * 1.48 * under(off.map(Math.abs), 0.4)), m = new Float64Array(16), t = new Float64Array(4);
    some.forEach(({ to, v, x, y }, n) => { const r = off[n]! / limit; if (Math.abs(r) >= 1) return; const w = (1 - r * r) ** 2, row = [v, 1, x, y]; for (let i = 0; i < 4; i += 1) { t[i]! += w * row[i]! * to; for (let j = 0; j < 4; j += 1) m[i * 4 + j]! += w * row[i]! * row[j]!; } });
    // Held at "nothing to do": over one even ground the slope of the line says nothing.
    const hold = m[5]! * HOLD * HOLD;
    m[0]! += hold; t[0]! += hold; m[10]! += m[5]! * 0.002; m[15]! += m[5]! * 0.002;
    const next = solveLinearSystem(m, t, 4);
    if (!next) break;
    k = next;
  }
  const line: Line = [k[0]!, k[1]! + mid * (1 - k[0]!), k[2]!, k[3]!], [stretch, shift] = line;
  return Math.abs(stretch - 1) > MOST_STRETCH || [0, 128, 255].some((v) => Math.abs(stretch * v + shift - v) > (v === 128 ? 1 : 2) * MOST_SHIFT) ? same : line;
}
