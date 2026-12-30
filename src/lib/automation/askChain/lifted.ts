/** A thing taken off the ground it was photographed on. */
import { cut, cutCover } from './picture';
import type { Box, Pixels } from './types';

/** From this cover on a pixel is the thing alone; how far around a mixed one its color is looked for. */
const SOLID = 250, REACH = 3;

/** A thing without its ground: where its edge is mixed with the old ground, it takes the color of the thing next to it. */
export function lifted(all: Pixels, box: Box, cover: Uint8Array): Pixels {
  const part = cut(all, box), mask = cutCover(cover, all.width, box), { height, width } = part, data = part.data.slice();
  for (let p = 0; p < mask.length; p += 1) {
    const a = mask[p]!;
    // A mask is a little generous: what is hardly the thing is the ground.
    data[p * 4 + 3] = Math.round(part.data[p * 4 + 3]! * Math.min(1, Math.max(0, (a - 50) / 180)));
    if (!a || a >= SOLID) continue;
    const x = p % width, y = (p - x) / width, sum = [0, 0, 0];
    let near = 0;
    for (let j = Math.max(0, y - REACH); j <= Math.min(height - 1, y + REACH); j += 1) for (let i = Math.max(0, x - REACH); i <= Math.min(width - 1, x + REACH); i += 1) { const q = j * width + i; if (mask[q]! < SOLID) continue; const by = 1 / (1 + (i - x) ** 2 + (j - y) ** 2); near += by; for (let c = 0; c < 3; c += 1) sum[c]! += part.data[q * 4 + c]! * by; }
    if (near) for (let c = 0; c < 3; c += 1) data[p * 4 + c] = sum[c]! / near;
  }
  return { width, height, data };
}
