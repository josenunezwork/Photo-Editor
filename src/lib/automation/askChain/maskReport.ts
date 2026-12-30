/** What a program can say about a mask before anybody uses it. */
import { boxOf, cutCover, wider, within } from './picture';
import { stepsTo } from './stepsTo';
import type { Box, MaskReport, Pixels, Size } from './types';

const SOLID = 128, CLEAR = 25, FULL = 230;

/** `cover`, larger by `by` pixels on every side, solid. */
export const grown = (cover: Uint8Array, width: number, by: number): Uint8Array => Uint8Array.from(stepsTo((p) => cover[p]! >= 40, width, cover.length / width, by + 1), (d) => (d <= by ? 255 : 0));

function piecesIn(cover: Uint8Array, width: number, least: number): number {
  const seen = new Uint8Array(cover.length);
  let count = 0;
  for (let start = 0; start < cover.length; start += 1) {
    if (seen[start] || cover[start]! < SOLID) continue;
    const front = [start];
    let size = 0;
    seen[start] = 1;
    while (front.length) {
      const p = front.pop()!, x = p % width;
      size += 1;
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < cover.length && !seen[q] && cover[q]! >= SOLID) { seen[q] = 1; front.push(q); }
    }
    if (size >= least) count += 1;
  }
  return count;
}

/** What can be measured of an outline alone. `looked`: the part of the picture the thing was looked for in. */
export function outlineOn({ height, width }: Size, cover: Uint8Array, looked: Box): MaskReport | null {
  const box = boxOf(cover, width, SOLID);
  if (!box) return null;
  const area = within(wider(box, 2), { height, width }), part = cutCover(cover, width, area), wide = area.right - area.left, high = area.bottom - area.top;
  const deep = Math.max(5, Math.round(Math.max(wide, high) / 90)), far = stepsTo((p) => part[p]! < CLEAR, wide, high, deep + 1);
  let solid = 0, inside = 0, unsure = 0;
  for (let p = 0; p < part.length; p += 1) { if (part[p]! >= SOLID) solid += 1; if (far[p]! > deep) { inside += 1; if (part[p]! < FULL) unsure += 1; } }
  return {
    box, share: solid / (width * height), pieces: piecesIn(part, wide, Math.max(20, solid * 0.01)), unsureInside: inside ? unsure / inside : 0,
    touches: [box.left <= looked.left && 'left' as const, box.top <= looked.top && 'top' as const, box.right >= looked.right && 'right' as const, box.bottom >= looked.bottom && 'bottom' as const].filter((side) => side !== false),
  };
}
