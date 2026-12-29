/**
 * An image model gives the whole picture back a little warmer, darker or flatter. That is no change anybody wanted, and
 * it must go before what changed can be found: a line for each color with a slow slope over the picture, fitted on the
 * places that agree, however many others were drawn anew.
 */
import { solveLinearSystem } from '@/lib/linearSystem';
import { made, soft, under, type Plane, type Planes } from './plane';

/** Further off than this it is no drift of the model but another picture. */
const MOST_STRETCH = 0.2, MOST_SHIFT = 26;

/** `now` in the colors of `was`. `isOut`: places known to have changed, which say nothing. */
export function evened(now: Planes, was: Planes, isOut?: (p: number) => boolean): Planes {
  const { height, width } = was[0], by = Math.max(2, Math.round(Math.max(width, height) / 260)), step = Math.max(3, Math.round(Math.sqrt(width * height / 26_000)));
  return now.map((from, c) => {
    const a = soft(was[c]!, by), b = soft(from, by), some: { x: number; y: number; v: number; to: number }[] = [];
    for (let y = by; y < height - by; y += step) for (let x = by; x < width - by; x += step) { const p = y * width + x; if (!isOut?.(p)) some.push({ x: x / width - 0.5, y: y / height - 0.5, v: b.of[p]!, to: a.of[p]! }); }
    if (some.length < 200) return from;
    // From the middle of all differences on, so that a large part drawn anew does not pull the line to itself.
    const middle = under(some.map(({ to, v }) => to - v), 0.5);
    let k = [1, middle, 0, 0];
    for (let round = 0; round < 12; round += 1) {
      const off = some.map(({ to, v, x, y }) => to - (k[0]! * v + k[1]! + k[2]! * x + k[3]! * y)), limit = Math.max(2.5, 3 * 1.48 * under(off.map(Math.abs), 0.4)), m = new Float64Array(16), t = new Float64Array(4);
      some.forEach(({ to, v, x, y }, n) => { const r = off[n]! / limit; if (Math.abs(r) >= 1) return; const w = (1 - r * r) ** 2, row = [v, 1, x, y]; for (let i = 0; i < 4; i += 1) { t[i]! += w * row[i]! * to; for (let j = 0; j < 4; j += 1) m[i * 4 + j]! += w * row[i]! * row[j]!; } });
      // Held softly at "nothing to do": over one even ground the slope of the line says nothing.
      m[0]! += 40; t[0]! += 40; m[10]! += 2; m[15]! += 2;
      const next = solveLinearSystem(m, t, 4);
      if (!next) break;
      k = [...next];
    }
    const [stretch, shift, across, down] = k as [number, number, number, number];
    if (Math.abs(stretch - 1) > MOST_STRETCH || [0, 128, 255].some((v) => Math.abs(stretch * v + shift - v) > MOST_SHIFT * 2) || Math.abs(stretch * 128 + shift - 128) > MOST_SHIFT) return from;
    return made(from, (p) => { const x = p % width; return Math.min(255, Math.max(0, stretch * from.of[p]! + shift + across * (x / width - 0.5) + down * ((p - x) / width / height - 0.5))); });
  }) as unknown as [Plane, Plane, Plane];
}
