import { expect, it } from 'vitest';

import { IDENTITY_HOMOGRAPHY } from '@/lib/align/photoAlign';
import type { Document } from '@/model/Document';

import { matchColorLutsFor, type CapturedLayer } from './lineUpPhotosJob';

const SIDE = 96;
/** One mug of a color on the same table, in a light of `gain` that falls off by `slope`. */
function photo(id: string, mug: readonly number[], gain: number, slope: number): CapturedLayer {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const inside = Math.hypot(x - SIDE / 2, y - SIDE / 2) < 30, table = 200 + (x + y - SIDE) * slope;
    (inside ? mug : [table, table, table - 8]).forEach((v, c) => { data[(y * SIDE + x) * 4 + c] = v * gain; });
    data[(y * SIDE + x) * 4 + 3] = 255;
  }
  return { id, name: id, locked: false, small: { width: SIDE, height: SIDE, data } };
}

it('matches the light of the shared table and leaves a mug in another color its own hue and depth', async () => {
  const layers = [photo('red', [178, 28, 34], 1, 0.1), photo('black', [40, 40, 40], 0.95, 0.4)];
  const luts = await matchColorLutsFor({ layers, source: { width: SIDE, height: SIDE } as Document }, 'red', new Map([['black', IDENTITY_HOMOGRAPHY]]));
  const cube = luts.get('black')!;
  // The gray line of the table stays gray: no red of the other mug got into it.
  const at = (n: number) => { const i = (n + n * cube.size + n * cube.size ** 2) * 3; return [cube.data[i]!, cube.data[i + 1]!, cube.data[i + 2]!]; };
  const [r, g, b] = at(Math.round((cube.size - 1) * 0.2));
  expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!)).toBeLessThan(0.02);
  // And black stays black, though the table of the red mug is lit more evenly.
  const step = 1 / (cube.size - 1);
  expect(at(1)[1]! / step).toBeLessThan(1.8);
});
