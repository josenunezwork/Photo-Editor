import { describe, expect, it } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createRasterLayer } from '@/model/Layer';
import { keepMaskBounds, maskBoxIn } from './keptMaskBounds';

/** A mask sample, one number for each pixel, as the four equal bytes the compositor hands back. */
function sample(rows: readonly (readonly number[])[]) {
  return { data: new Uint8Array(rows.flat().flatMap((value) => [value, value, value, 255])), height: rows.length, width: rows[0]!.length };
}

describe('the box of what a mask leaves', () => {
  it('ends at the thing, not at the breath of shadow below it', () => {
    expect(maskBoxIn(sample([
      [0, 0, 0, 0],
      [0, 255, 200, 0],
      [0, 0, 255, 0],
      [0, 12, 12, 12],
    ]))).toEqual({ x: 1, y: 1, w: 2, h: 2 });
  });

  it('is nothing for a mask that hides everything', () => {
    expect(maskBoxIn(sample([[0, 0], [0, 3]]))).toBeNull();
  });
});

it('reads a mask once for each change of it, and never while the photos change', () => {
  let token = 'a', reads = 0, changing = false;
  const compositor = {
    resources: { isLayerResourcePaged: () => false },
    getMaskPixelRevisionToken: () => token,
    captureEffectiveMaskSample: () => { reads += 1; return sample([[0, 0], [255, 255]]); },
  } as unknown as Compositor;
  const boxOf = keepMaskBounds(compositor, () => false, () => changing), layer = createRasterLayer({ id: 'cup', name: 'cup', width: 200, height: 100 });
  expect([boxOf(layer), boxOf(layer), reads]).toEqual([{ x: 0, y: 50, w: 200, h: 50 }, { x: 0, y: 50, w: 200, h: 50 }, 1]);
  changing = true; token = 'b';
  expect(boxOf(layer)).toEqual({ x: 0, y: 50, w: 200, h: 50 });
  changing = false;
  expect([boxOf(layer), reads]).toEqual([{ x: 0, y: 50, w: 200, h: 50 }, 1]);
  token = 'c'; boxOf(layer);
  expect(reads).toBe(2);
});
