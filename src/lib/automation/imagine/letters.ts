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

/** Ink on a ground: two kinds of light and little between them. Wood, cloth and leaves have all kinds. */
const APART = 0.78, CONTRAST = 24;
function isInked({ of, width }: Plane, left: number, top: number): boolean {
  const many = new Uint16Array(64), count = WINDOW * WINDOW;
  let sum = 0, square = 0;
  for (let y = top; y < top + WINDOW; y += 1) for (let x = left; x < left + WINDOW; x += 1) { const v = Math.min(63, Math.floor(of[y * width + x]! / 4)); many[v]! += 1; sum += v; square += v * v; }
  let n = 0, part = 0, best = 0, step = 0;
  for (let k = 0; k < 63; k += 1) { n += many[k]!; part += k * many[k]!; if (n < count * 0.06 || n > count * 0.94) continue; const low = part / n, high = (sum - part) / (count - n), between = n * (count - n) * (high - low) ** 2 / count; if (between > best) { best = between; step = high - low; } }
  return step * 4 > CONTRAST && best > APART * (square - sum * sum / count);
}

export function drawnLetters(now: Planes, wanted: Uint8Array, real: readonly Plane[]): Box[] {
  const { height, width } = now[0], light = lightOf(now), drew = linesOf(light, 8), cols = Math.floor(width / WINDOW), rows = Math.floor(height / WINDOW), is = new Uint8Array(cols * rows), share = new Float32Array(cols * rows);
  if (!real.some(({ of }) => of.some((much) => much > 0.5))) return [];
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    let own = 0, inside = 0, turns = 0;
    for (let y = r * WINDOW; y < (r + 1) * WINDOW; y += 1) {
      let last = 0;
      for (let x = c * WINDOW; x < (c + 1) * WINDOW; x += 1) { const p = y * width + x, v = drew.of[p]!; if (wanted[p]) inside += 1; if (real.some(({ of }) => of[p]! > 0.5)) own += 1; const sign = v > STRONG ? 1 : v < -STRONG ? -1 : 0; if (sign && sign !== last) { if (last) turns += 1; last = sign; } }
    }
    let down = 0;
    for (let x = c * WINDOW; x < (c + 1) * WINDOW; x += 2) { let last = 0; for (let y = r * WINDOW; y < (r + 1) * WINDOW; y += 1) { const v = drew.of[y * width + x]!, sign = v > STRONG ? 1 : v < -STRONG ? -1 : 0; if (sign && sign !== last) { if (last) down += 2; last = sign; } } }
    share[r * cols + c] = own / WINDOW ** 2;
    if (inside > WINDOW ** 2 * 0.7 && own < WINDOW ** 2 * 0.4 && turns / WINDOW > TURNS / 2 && down / WINDOW > TURNS / 4 && isInked(light, c * WINDOW, r * WINDOW)) is[r * cols + c] = 1;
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
