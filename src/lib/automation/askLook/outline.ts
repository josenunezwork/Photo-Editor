/** Pieces along every edge that a change made, close enough to see a pixel of it: where a cut, a rest or a shadow goes wrong. */
import { whole, within } from '@/lib/automation/askChain/picture';
import { stepsTo } from '@/lib/automation/askChain/stepsTo';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { changedIn, groundOf, isPartlyClear } from './signs';

/** From here on a pixel is no longer the even ground. */
const OFF = 10;

/** What lies on an even or clear ground; null when there is no such ground. */
function onEven(of: Pixels): Uint8Array | null {
  const { data, height, width } = of, out = new Uint8Array(width * height);
  if (isPartlyClear(of)) { for (let p = 0; p < out.length; p += 1) if (data[p * 4 + 3]! > 20) out[p] = 1; return out; }
  const ground = groundOf(of);
  let off = 0, around = 0;
  for (let p = 0; p < out.length; p += 1) {
    const far = Math.max(...ground.map((one, c) => Math.abs(data[p * 4 + c]! - one))) > OFF, x = p % width, y = (p - x) / width;
    if (far) out[p] = 1;
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) { around += 1; if (far) off += 1; }
  }
  return off < around * 0.2 ? out : null;
}

/** Of a change in a photo that stayed: what changed. Of things on a new even ground: what lies on it, with its shadow. */
export function madeIn(before: Pixels | null, now: Pixels): Uint8Array | null {
  if (before && before.width === now.width && before.height === now.height && !isPartlyClear(now)) {
    const changed = changedIn(before, now), all = changed.reduce((sum, one) => sum + one, 0);
    // A whole ground in a new color: its edge is the edge of the things.
    if (all < changed.length * 0.9) return changed;
  }
  return onEven(now);
}

/** Square pieces, `side` wide, that cover the outline of what was made; the ones with most of it first. */
export function piecesAlong(is: Uint8Array, { height, width }: Pixels, side: number, most: number): Box[] {
  const near = stepsTo((p) => is[p] === 0, width, height, 3), cell = Math.max(4, Math.round(side / 12)), w = Math.ceil(width / cell), h = Math.ceil(height / cell), count = new Uint32Array(w * h);
  for (let p = 0; p < is.length; p += 1) if (near[p]! > 0 && near[p]! <= 2) { const x = p % width; count[Math.floor((p - x) / width / cell) * w + Math.floor(x / cell)]! += 1; }
  const found: Box[] = [], n = Math.round(side / cell) - 2;
  while (found.length < most) {
    let best = 0, at = -1;
    for (let y = 0; y < Math.max(1, h - n + 1); y += 1) for (let x = 0; x < Math.max(1, w - n + 1); x += 1) {
      let sum = 0;
      for (let v = y; v < Math.min(h, y + n); v += 1) for (let u = x; u < Math.min(w, x + n); u += 1) if (count[v * w + u]! > 0) sum += 1;
      if (sum > best) { best = sum; at = y * w + x; }
    }
    if (at < 0 || best < 2) break;
    const x = at % w, y = (at - x) / w;
    for (let v = y; v < Math.min(h, y + n); v += 1) for (let u = x; u < Math.min(w, x + n); u += 1) count[v * w + u] = 0;
    const left = (x - 1) * cell, top = (y - 1) * cell;
    found.push(within({ left, top, right: left + side, bottom: top + side }, { width, height }));
  }
  return found.length ? found : [whole({ width, height })];
}

/** Pieces over all of a picture that has no even ground, side by side. */
export function piecesOver({ height, width }: Pixels, side: number, most: number): Box[] {
  const along = (long: number): number[] => { const n = Math.ceil(long / side); return Array.from({ length: n }, (_, k) => Math.round(k * Math.max(0, long - side) / Math.max(1, n - 1))); };
  return along(height).flatMap((top) => along(width).map((left) => within({ left, top, right: left + side, bottom: top + side }, { width, height }))).slice(0, most);
}
