import { LINEAR } from './patch';
import type { HandCover } from './shape';
import type { HandPhoto } from './snapPath';

/** Steps of light from black to white, as the eye sees it, and cells along the longer side of the place. */
const STEPS = 64, CELLS = 70;
/** Pale parts are light, clearly lighter than the rest, less of the place than the rest is, and there is little in between. */
const PALE = 42, APART = 12, LEAST = 0.03, MOST = 0.55, DIP = 0.6;

const lightAt = (data: ArrayLike<number>, p: number): number => Math.min(STEPS - 1, Math.sqrt(0.2126 * LINEAR[data[p]!]! + 0.7152 * LINEAR[data[p + 1]!]! + 0.0722 * LINEAR[data[p + 2]!]!) * STEPS);

/**
 * How much of a color each pixel of the place may get back, or null where nothing speaks against all of it. The white sole
 * of a gray shoe and the pale ground beside a bowl have no color either, but never had one: seen from afar, so that no
 * thread counts for itself, the light in the outline then falls into two heaps. Shine on one thing runs out evenly.
 */
export function withoutPale(photo: HandPhoto, { rect, data }: HandCover): ((i: number) => number) | null {
  const cell = Math.max(1, Math.max(rect.w, rect.h) / CELLS), w = Math.ceil(rect.w / cell), h = Math.ceil(rect.h / cell), step = Math.max(1, Math.floor(cell / 6)), light = new Float32Array(w * h).fill(-1), count = new Float64Array(STEPS);
  let all = 0;
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) {
    let sum = 0, own = 0, n = 0;
    for (let y = Math.floor(j * cell); y < Math.min(rect.h, (j + 1) * cell); y += step) for (let x = Math.floor(i * cell); x < Math.min(rect.w, (i + 1) * cell); x += step) { n += 1; if (data[y * rect.w + x]! > 0.6) { own += 1; sum += lightAt(photo.data, ((y + rect.y) * photo.width + x + rect.x) * 4); } }
    if (own < 0.7 * n) continue;
    light[j * w + i] = sum / own; count[Math.floor(sum / own)]! += 1; all += 1;
  }
  const calm = count.map((_, i) => { let sum = 0; for (let d = -2; d <= 2; d += 1) sum += count[Math.min(STEPS - 1, Math.max(0, i + d))]! / 5; return sum; });
  let best = 0, depth = DIP;
  for (let cut = 20; cut < STEPS - 3; cut += 1) {
    let dark = 0, pale = cut;
    for (let i = 0; i < cut; i += 1) if (calm[i]! > calm[dark]!) dark = i;
    for (let i = cut; i < STEPS; i += 1) if (calm[i]! > calm[pale]!) pale = i;
    const share = count.reduce((sum, v, i) => sum + (i >= cut ? v : 0), 0) / Math.max(1, all), dip = calm[cut]! / Math.max(1e-6, Math.min(calm[dark]!, calm[pale]!));
    if (pale >= PALE && pale - dark >= APART && share > LEAST && share < MOST && dip < depth) { best = cut; depth = dip; }
  }
  if (!best) return null;
  // Only cells at a pale part ask each pixel for its own light: a bright thread elsewhere gets its color.
  const near = new Uint8Array(w * h), seen = new Uint8Array(w * h), parts: number[][] = [];
  for (let at = 0; at < w * h; at += 1) {
    if (seen[at] || light[at]! < best) continue;
    const part = [at];
    seen[at] = 1;
    for (let k = 0; k < part.length; k += 1) { const i = part[k]!, x = i % w; for (const n of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (n >= 0 && n < w * h && !seen[n] && light[n]! >= best) { seen[n] = 1; part.push(n); } }
    // A bright fold is no part of its own.
    if (part.length > LEAST / 2 * all) parts.push(part);
  }
  for (const at of parts.flat()) { const i = at % w, j = (at - i) / w; for (let y = Math.max(0, j - 1); y <= Math.min(h - 1, j + 1); y += 1) for (let x = Math.max(0, i - 1); x <= Math.min(w - 1, i + 1); x += 1) near[y * w + x] = 1; }
  return (i) => {
    const x = i % rect.w, y = (i - x) / rect.w;
    if (!near[Math.min(h - 1, Math.floor(y / cell)) * w + Math.min(w - 1, Math.floor(x / cell))]) return 1;
    const t = Math.min(1, Math.max(0, (lightAt(photo.data, ((y + rect.y) * photo.width + x + rect.x) * 4) - best + 3) / 5));
    return 1 - t * t * (3 - 2 * t);
  };
}
