import { expect, it } from 'vitest';

import type { Picture } from './pictures';
import { seeThrough } from './seeThrough';

const W = 200, H = 200, OLD = [246, 242, 234] as const, NEW = [70, 110, 150] as const;
/** What was laid: a clear jar with a gray wall, faint darkening inside, and a solid red print. */
const laid = (x: number, y: number): readonly [number, number, number, number] | null => (x < 60 || x >= 140 || y < 40 || y >= 160 ? null : x < 63 || x >= 137 ? [60, 60, 62, 0.4] : x >= 80 && x < 110 && y >= 80 && y < 110 ? [190, 40, 40, 1] : [150, 150, 146, 0.12]);
const on = (ground: readonly number[], x: number, y: number): number[] => { const one = laid(x, y); return ground.map((b, c) => (one ? one[c]! * one[3] + b * (1 - one[3]) : b)); };
const photo: Picture = { width: W, height: H, left: 0, top: 0, data: Uint8ClampedArray.from({ length: W * H * 4 }, (_, n) => (n % 4 === 3 ? 255 : on(OLD, (n >> 2) % W, Math.floor((n >> 2) / W))[n % 4]!)) };
/** Cut out as a finder does it: all solid. */
const thing = { width: 80, height: 120, left: 60, top: 40, data: new Uint8ClampedArray(80 * 120 * 4) };
for (let y = 0; y < 120; y += 1) thing.data.set(photo.data.subarray(((y + 40) * W + 60) * 4, ((y + 40) * W + 140) * 4), y * 320);

it('opens a clear jar where it is said to be clear: the old ground is out of it, the new one shines through, and its print stays solid', () => {
  const { share, thing: made } = seeThrough(photo, thing, [60, 40, 140, 160]), mixed = (ground: readonly number[], x: number, y: number): number[] => { const at = ((y - 40) * 80 + x - 60) * 4, a = made.data[at + 3]! / 255; return ground.map((b, c) => made.data[at + c]! * a + b * (1 - a)); };
  expect(share).toBeGreaterThan(0.6);
  for (const [x, y] of [[61, 100], [70, 60], [95, 95], [125, 140]] as const) {
    on(OLD, x, y).forEach((was, c) => { expect(Math.abs(mixed(OLD, x, y)[c]! - was)).toBeLessThan(2.5); });
    on(NEW, x, y).forEach((truth, c) => { expect(Math.abs(mixed(NEW, x, y)[c]! - truth)).toBeLessThan(18); });
  }
});

it('leaves a thing as it is where nobody said that it is clear, however much it is like its ground', () => {
  expect(seeThrough(photo, thing)).toEqual({ thing, share: 0 });
  expect(seeThrough(photo, thing).thing).toBe(thing);
});
