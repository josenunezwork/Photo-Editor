import { expect, it } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { outsideWrites, removalMaskAtlas } from '../engine-eval/removalMaskAtlas';
import { harmoniseCatalogueTone } from './cohortToneHarmonise';

function unevenPanel(width: number, height: number) {
  const size = width * height;
  const source: Raster = { width, height, data: new Uint8Array(size * 4) };
  const draft: Raster = { ...source, data: source.data.slice() };
  const permission = new Uint8Array(size), protectedPixels = new Uint8Array(size);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const admitted = x >= 8 && x < width - 8 && y >= 11 && y < height - 11;
    const print = x === 10 && y >= 11 && y <= 14;
    const lock = x >= width - 11 && x <= width - 5 && y >= 8 && y <= 10;
    const rail = x === 23;
    const outsideRed = x === 7 && y === 14;
    const rgb = print || outsideRed ? [219, 30, 80] : lock ? [70, 70, 70] : rail ? [105, 105, 105] : [151, 151, 151];
    permission[i] = admitted ? 255 : 0;
    protectedPixels[i] = print ? 255 : 0;
    if (x === 11 && y === 15) permission[i] = 180;
    const alpha = x === 12 && y === 16 ? 180 : 255;
    source.data.set([...rgb, alpha], 4 * i);
    draft.data.set([...rgb.map(c => admitted && !print && alpha === 255 ? c + 9 + (y % 5) : c), alpha], 4 * i);
  }
  return { source, draft, permission, protectedPixels };
}

it('solves on a masked panel without dragging lock shadows across its rail', () => {
  const input = unevenPanel(51, 39);
  const rgba = Buffer.from(input.draft.data);
  const original = Buffer.from(rgba);
  const bufferBacked = { ...input, draft: { ...input.draft, data: rgba } };
  const stopped = harmoniseCatalogueTone(bufferBacked);
  const naive = harmoniseCatalogueTone(input, 'unweighted');
  expect(stopped.metrics.status).toBe('applied');
  expect(stopped.metrics.changed).toBeGreaterThan(0);
  expect(rgba).toEqual(original);
  expect(stopped.metrics.stoppedBoundary).toBeGreaterThan(0);
  expect(stopped.metrics.protectedBoundary).toBeGreaterThan(0);
  expect(stopped.metrics.iterations).toBeGreaterThan(0);
  expect(stopped.metrics.after.mean).toBeLessThan(stopped.metrics.before.mean / 2);
  expect(Math.abs(stopped.raster.data[4 * (11 * 51 + 42)]! - 151)).toBeLessThan(
    Math.abs(naive.raster.data[4 * (11 * 51 + 42)]! - 151),
  );
  expect(stopped.raster.data[4 * (18 * 51 + 22)]! - stopped.raster.data[4 * (18 * 51 + 23)]!).toBeGreaterThan(35);
  const limit = input.permission.map((v, i) => v === 255 && !input.protectedPixels[i] && input.source.data[4 * i + 3] === 255 ? 255 : 0);
  expect(outsideWrites(input.draft, stopped.raster, limit)).toBe(0);
  expect(stopped.raster.data.filter((_, i) => i % 4 === 3)).toEqual(input.draft.data.filter((_, i) => i % 4 === 3));
});

it('uses independent area-protected preview and native write planes on a fractional grid', () => {
  const input = unevenPanel(67, 49);
  const downsample = (raster: Raster) => ({ width: 41, height: 31,
    data: downsampleWholePhotoRgba(raster.data, raster.width, raster.height, 41, 31) });
  const working = downsample(input.source);
  const atlas = { workingSize: working, nativeSize: input.source, getMask: () => null, isReliable: () => true,
    listPicks: () => [], listParts: () => [] };
  const { limit, work, workProtected } = removalMaskAtlas(atlas, 'example', input.source, working, input.permission, input.protectedPixels);
  const workingDraft = downsample(input.draft);
  const preview = harmoniseCatalogueTone({ source: working, draft: workingDraft, permission: work, protectedPixels: workProtected });
  const native = harmoniseCatalogueTone({ ...input, permission: limit });
  expect(preview.metrics.status).toBe('applied');
  expect(native.metrics.status).toBe('applied');
  expect(preview.metrics.changed).toBeGreaterThan(0);
  expect(native.metrics.changed).toBeGreaterThan(0);
  expect(workProtected?.some(Boolean)).toBe(true);
  expect(outsideWrites(workingDraft, preview.raster, work)).toBe(0);
  expect(outsideWrites(input.draft, native.raster, limit)).toBe(0);
});

it('passes through exact and sub-threshold fills and refuses to invent a reference for enclosed surfaces', () => {
  const input = unevenPanel(51, 39);
  expect(harmoniseCatalogueTone({ ...input, draft: input.source }).raster).toBe(input.source);
  const size = 51 * 39;
  const source = { width: 51, height: 39, data: new Uint8Array(size * 4).fill(255) };
  const permission = new Uint8Array(size);
  for (let p = 0; p < size; p++) {
    source.data.fill(151, 4 * p, 4 * p + 3);
    if (p >= 51 && p < size - 51 && p % 51 !== 0 && p % 51 !== 50) permission[p] = 255;
  }
  const draft = { ...source, data: source.data.slice() };
  for (let p = 0; p < size; p++) if (permission[p]) draft.data.fill(152, 4 * p, 4 * p + 3);
  const smooth = harmoniseCatalogueTone({ source, draft, permission });
  expect(smooth.metrics.status).toBe('already-smooth');
  expect(smooth.raster).toBe(draft);
  const noBoundary = harmoniseCatalogueTone({ source, draft, permission: permission.fill(255) });
  expect(noBoundary.metrics.status).toBe('no-boundary');
  expect(noBoundary.raster).toBe(draft);
});
