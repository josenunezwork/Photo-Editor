/**
 * Lettering next to what the photo's own pixels were laid back on, but drawn by the image model: the end of a line on a
 * label, a word that lay under a finger. It looks right and may say something else, so whoever looks must compare it.
 */
import type { Box } from '@/lib/automation/askChain/types';
import { away, linesOf, lightOf, type Plane, type Planes } from './plane';

/** In a window of this many pixels the light must go up and down so often, by so much, to be lettering. */
const WINDOW = 28, TURNS = 5, STRONG = 9;
/** So near to a real part, in windows; and at least so many windows. */
const NEAR = 5, LEAST = 2;

export function drawnLetters(was: Planes, now: Planes, wanted: Uint8Array, real: readonly Plane[]): Box[] {
  const { height, width } = now[0], drew = linesOf(lightOf(now), 8), cols = Math.floor(width / WINDOW), rows = Math.floor(height / WINDOW), is = new Uint8Array(cols * rows), share = new Float32Array(cols * rows);
  void was;
  if (!real.some(({ of }) => of.some((much) => much > 0.5))) return [];
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    let own = 0, inside = 0, turns = 0;
    for (let y = r * WINDOW; y < (r + 1) * WINDOW; y += 1) {
      let last = 0;
      for (let x = c * WINDOW; x < (c + 1) * WINDOW; x += 1) { const p = y * width + x, v = drew.of[p]!; if (wanted[p]) inside += 1; if (real.some(({ of }) => of[p]! > 0.5)) own += 1; const sign = v > STRONG ? 1 : v < -STRONG ? -1 : 0; if (sign && sign !== last) { if (last) turns += 1; last = sign; } }
    }
    share[r * cols + c] = own / WINDOW ** 2;
    if (inside > WINDOW ** 2 * 0.7 && own < WINDOW ** 2 * 0.4 && turns / WINDOW > TURNS / 2) is[r * cols + c] = 1;
  }
  const far = away((cell) => share[cell]! > 0.6, cols, rows, NEAR + 1), out: Box[] = [], seen = new Uint8Array(is.length);
  for (let start = 0; start < is.length; start += 1) {
    if (!is[start] || seen[start] || far[start]! > NEAR) continue;
    const place = [start];
    let left = cols, right = 0, top = rows, bottom = 0;
    seen[start] = 1;
    for (let n = 0; n < place.length; n += 1) { const cell = place[n]!, c = cell % cols, r = (cell - c) / cols; left = Math.min(left, c); right = Math.max(right, c + 1); top = Math.min(top, r); bottom = Math.max(bottom, r + 1); for (let j = Math.max(0, r - 1); j <= Math.min(rows - 1, r + 1); j += 1) for (let i = Math.max(0, c - 1); i <= Math.min(cols - 1, c + 1); i += 1) { const next = j * cols + i; if (is[next] && !seen[next] && far[next]! <= NEAR) { seen[next] = 1; place.push(next); } } }
    if (place.length >= LEAST) out.push({ left: left * WINDOW, top: top * WINDOW, right: right * WINDOW, bottom: bottom * WINDOW });
  }
  return out;
}
