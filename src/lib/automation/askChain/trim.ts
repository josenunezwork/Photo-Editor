/** An outline drawn by hand has some of the ground in it. From its edge inwards, what looks like the ground just outside goes. */
import { patches } from './ground';
import { stepsTo } from './maskReport';
import { boxOf } from './picture';
import type { Pixels } from './types';

/** How far from the ground's color, and from one pixel to the next, it still is the ground; how much of an outline may go. */
const NEAR = 24, STEP = 12, LEAST = 0.02, MOST = 0.45, DEEP = 0.09, RING = 6;

/** The outline without the ground in it; null when there is hardly any, or so much that the thing itself looks like the ground. */
export function trimmed({ data, height, width }: Pixels, cover: Uint8Array): Uint8Array | null {
  const box = boxOf(cover, width);
  if (!box) return null;
  const isIn = (p: number): boolean => cover[p]! >= 128, deep = Math.max(6, Math.round(Math.max(box.right - box.left, box.bottom - box.top) * DEEP)), inside = stepsTo((p) => !isIn(p), width, height, deep + 1), ground = new Float32Array(cover.length * 3), out = cover.slice();
  let front: number[] = [], all = 0, gone = 0;
  for (let y = Math.max(0, box.top); y < Math.min(height, box.bottom); y += 1) for (let x = Math.max(0, box.left); x < Math.min(width, box.right); x += 1) {
    const p = y * width + x;
    if (!isIn(p)) continue;
    all += 1;
    if (inside[p] !== 1) continue;
    const sum = [0, 0, 0];
    let count = 0;
    for (let j = Math.max(0, y - RING); j <= Math.min(height - 1, y + RING); j += 1) for (let i = Math.max(0, x - RING); i <= Math.min(width - 1, x + RING); i += 1) { const q = j * width + i; if (isIn(q)) continue; for (let c = 0; c < 3; c += 1) sum[c]! += data[q * 4 + c]!; count += 1; }
    if (!count) continue;
    for (let c = 0; c < 3; c += 1) ground[p * 3 + c] = sum[c]! / count;
    if (off(p, ground, p * 3) < NEAR) { out[p] = 0; front.push(p); gone += 1; }
  }
  function off(p: number, of: Float32Array, at: number): number { return Math.max(...[0, 1, 2].map((c) => Math.abs(data[p * 4 + c]! - of[at + c]!))); }
  while (front.length) {
    const next: number[] = [];
    for (const p of front) {
      const x = p % width;
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) {
        if (q < 0 || q >= cover.length || out[q]! < 128 || inside[q]! > deep) continue;
        if ([0, 1, 2].some((c) => Math.abs(data[q * 4 + c]! - data[p * 4 + c]!) > STEP) || off(q, ground, p * 3) >= NEAR) continue;
        // The ground may slowly get lighter or darker.
        for (let c = 0; c < 3; c += 1) ground[q * 3 + c] = ground[p * 3 + c]! * 0.9 + data[q * 4 + c]! * 0.1;
        out[q] = 0; gone += 1; next.push(q);
      }
    }
    front = next;
  }
  if (gone < all * LEAST || gone > all * MOST) return null;
  // Crumbs of the ground that were left standing go as well.
  const { at, count } = patches(out, width), size = new Uint32Array(count + 1);
  at.forEach((n) => { size[n]! += 1; });
  at.forEach((n, p) => { if (n && size[n]! < all * 0.01) out[p] = 0; });
  return out;
}
