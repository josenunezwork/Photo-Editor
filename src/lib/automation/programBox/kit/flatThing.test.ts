import { expect, it } from 'vitest';

import { shadow } from './castShadow';
import type { Named } from './setting';

/** A wide plate on a ring, seen from a little above: its round rim, and under it the belly down to the foot. */
function plate(width: number, height: number): Named {
  const data = new Uint8ClampedArray(width * height * 4), rim = height * 0.52, foot = 0.5;
  for (let p = 0; p < width * height; p += 1) { const x = Math.abs((p % width + 0.5) / width * 2 - 1), y = Math.floor(p / width) + 0.5, isRim = x * x + (y / rim * 2 - 1) ** 2 <= 1, lower = rim / 2 + (height - rim / 2) * (x < foot ? 1 - 0.06 * (x / foot) ** 2 : 0.92 * (1 - ((x - foot) / (1 - foot)) ** 1.6)); if (isRim || (y > rim / 2 && y < lower)) data.set([150, 80, 50, 255], p * 4); }
  return { width, height, left: 0, top: 0, data, name: 'plate' };
}

it.each([[840, 150], [840, 110], [600, 240]])('the shadow of a plate of %i by %i does not show above it', (width, height) => {
  const made = shadow(plate(width, height), { toRight: 0 });
  let above = 0;
  for (let y = made.top; y < -4; y += 1) for (let x = made.left; x < made.left + made.width; x += 1) above = Math.max(above, made.data[((y - made.top) * made.width + x - made.left) * 4 + 3]!);
  expect(above).toBeLessThan(20);
});
