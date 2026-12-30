/** Separate patches of a mask, and the things that lie beside a hole. */
import { stepsTo } from './maskReport';

const SOLID = 128, NEAR = 4;

/** Which separate patch of `cover` each pixel belongs to, from 1; 0 for none. */
export function patches(cover: Uint8Array, width: number): { readonly at: Uint32Array; readonly count: number } {
  const at = new Uint32Array(cover.length);
  let count = 0;
  for (let start = 0; start < cover.length; start += 1) {
    if (at[start] || cover[start]! < SOLID) continue;
    const front = [start];
    count += 1;
    at[start] = count;
    while (front.length) { const p = front.pop()!, x = p % width; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < cover.length && !at[q] && cover[q]! >= SOLID) { at[q] = count; front.push(q); } }
  }
  return { at, count };
}

/** The things that reach to the edge of a hole or into it and are not themselves what goes; null when there is none. */
export function beside(hole: Uint8Array, stands: Uint8Array, width: number): Uint8Array | null {
  const { at, count } = patches(stands, width), all = new Uint32Array(count + 1), inside = new Uint32Array(count + 1), near = new Uint32Array(count + 1), far = stepsTo((p) => hole[p] === 1, width, hole.length / width, NEAR + 1);
  at.forEach((n, p) => { if (!n) return; all[n]! += 1; if (hole[p]) inside[n]! += 1; if (far[p]! <= NEAR) near[n]! += 1; });
  const isBeside = Array.from(all, (size, n) => n > 0 && inside[n]! < size / 2 && near[n]! > 40);
  return isBeside.some(Boolean) ? at.reduce((out, n, p) => { if (isBeside[n]) out[p] = 255; return out; }, new Uint8Array(hole.length)) : null;
}

