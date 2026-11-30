import { expect, it } from 'vitest';
import type { PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { outsideWrites, removalMaskAtlas } from './removalMaskAtlas';

it('uses the oracle projection and independently protects touching native pixels', () => {
  const native = { width: 7, height: 3 }, working = { width: 3, height: 2 };
  const delegated = Uint8Array.of(42);
  const atlas: PartAtlas = {
    workingSize: working, nativeSize: native, getMask: () => delegated,
    isReliable: () => false, listPicks: () => [], listParts: () => [],
  };
  const support = new Uint8Array(21);
  const protectedPixels = new Uint8Array(21);
  support[1] = support[4] = support[5] = support[17] = support[20] = 255;
  protectedPixels[2] = protectedPixels[4] = protectedPixels[12] = 255;
  const result = removalMaskAtlas(atlas, 'mark', native, working, support, protectedPixels);
  expect(result.atlas.getMask({ part: 'other' }, 'working')).toBe(delegated);
  expect(result.atlas.isReliable({ part: 'other' })).toBe(false);
  expect(result.atlas.isReliable({ part: 'mark' })).toBe(true);
  expect([...result.work]).toEqual([0, 0, 0, 0, 255, 0]);
  expect(result.atlas.getWriteScope?.({ part: 'mark' })?.('native-roi', { x: 1, y: 0, width: 4, height: 1 }))
    .toEqual(Uint8Array.of(255, 0, 0, 0));
  expect(result.atlas.getWriteScope?.({ part: 'mark' })?.('working', { x: 0, y: 1, width: 3, height: 1 }))
    .toEqual(Uint8Array.of(0, 255, 0));
});

it('detects one-byte exterior and alpha writes separately from the allowed edit', () => {
  const raster: Raster = { width: 3, height: 1, data: new Uint8Array(12) };
  const after: Raster = { ...raster, data: raster.data.slice() };
  after.data[1] = 1;
  after.data[7] = 1;
  after.data[8] = 1;
  expect(outsideWrites(raster, after, Uint8Array.of(255, 0, 0))).toBe(2);
});
