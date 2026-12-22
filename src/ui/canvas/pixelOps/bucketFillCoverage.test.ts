import { describe, expect, it, vi } from 'vitest';

import { createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask, type Selection } from '@/model/Selection';
import { fuzzySelect, selectByColor } from '@/tools/select/fuzzy';

import { applyBucketFillToDrawable, bucketFillCoverage, bucketFillCoverageToFullBytes, bucketFillCoverageToRectBytes } from './bucketFillCoverage';
import { coverageFromSelection, type DrawableTarget } from './coverage';
import { coverageBytesDirtyRect } from './regionTileHistory';

const WIDTH = 13;
const HEIGHT = 11;
const DOC = 16;

const GEOMETRIES = [
  {},
  { offset: { x: 2, y: 3 } },
  { offset: { x: -4, y: -2 } },
  { offset: { x: 1.5, y: 2.25 } },
  { offset: { x: 2, y: 1 }, rotation: Math.PI / 7 },
  { offset: { x: 1, y: 1 }, size: { w: 9, h: 14 } },
  { quad: { corners: [{ x: 9, y: 5 }, { x: 10, y: 5 }, { x: 18, y: 13 }, { x: 0, y: 13 }] } },
] satisfies Partial<Layer>[];

function targetFor(geometry: Partial<Layer>, kind: 'layer' | 'mask' = 'layer'): DrawableTarget {
  const layer = { ...createRasterLayer({ id: 'sample', name: 'Sample', width: WIDTH, height: HEIGHT }), ...geometry };
  return { layer, kind, width: WIDTH, height: HEIGHT, offset: layer.offset };
}

/** A deterministic soft-edged blob: values 0, fractional and 1, with empty margins. */
function blob(width: number, height: number, cx: number, cy: number, radius: number): Selection {
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const distance = Math.hypot(x - cx, y - cy);
      data[y * width + x] = Math.min(1, Math.max(0, (radius - distance) / 1.7));
    }
  }
  return createSelectionFromMask(width, height, data);
}

/** The whole-layer path Bucket Fill used before: the reference for every case. */
function reference(target: DrawableTarget, region: Selection, selection: Selection | null, documentSized: boolean) {
  const bytes = coverageFromSelection(target, region, selection, documentSized);
  return { bytes, dirtyRect: coverageBytesDirtyRect(bytes, target.width, target.height) };
}

function expectSameAsReference(target: DrawableTarget, region: Selection, selection: Selection | null, documentSized: boolean): boolean {
  const expected = reference(target, region, selection, documentSized);
  const actual = bucketFillCoverage(target, region, selection, documentSized);
  if (!expected.dirtyRect) {
    expect(actual).toBeNull();
    return false;
  }
  expect(actual).not.toBeNull();
  expect(actual!.dirtyRect).toEqual(expected.dirtyRect);
  expect(bucketFillCoverageToFullBytes(actual!, target.width, target.height)).toEqual(expected.bytes);
  return true;
}

describe('bucketFillCoverage', () => {
  it.each(GEOMETRIES)('matches the whole-layer coverage for geometry %j', (geometry) => {
    const target = targetFor(geometry);
    const layerRegion = blob(WIDTH, HEIGHT, 6, 5, 3.4);
    const documentRegion = blob(DOC, DOC, 8, 8, 4.3);
    const selections = [null, blob(DOC, DOC, 9, 7, 3.1), blob(DOC, DOC, 1, 1, 2.2), createSelectionFromMask(DOC, DOC, new Float32Array(DOC * DOC))];
    let covered = 0;
    for (const selection of selections) {
      if (expectSameAsReference(target, layerRegion, selection, false)) covered += 1;
      if (expectSameAsReference(target, documentRegion, selection, true)) covered += 1;
    }
    // Guards the guard: every geometry must reach the covered branch at least once.
    expect(covered).toBeGreaterThan(0);
  });

  it('matches for real flood and by-colour regions, antialiased and not', () => {
    const data = new Uint8Array(WIDTH * HEIGHT * 4);
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        const inside = Math.hypot(x - 6, y - 5) < 3.2;
        const edge = Math.hypot(x - 6, y - 5) < 4.2;
        data.set(inside ? [200, 40, 40, 255] : edge ? [205, 120, 110, 255] : [20, 200, 220, 255], (y * WIDTH + x) * 4);
      }
    }
    data.set([200, 40, 40, 255], (10 * WIDTH + 12) * 4);
    const pixels = { width: WIDTH, height: HEIGHT, data };
    const target = targetFor({ offset: { x: 2, y: 3 } });
    const selection = blob(DOC, DOC, 9, 8, 3.6);
    for (const antialias of [true, false]) {
      const options = { threshold: 40, criterion: 'composite' as const, antialias, diagonal: false };
      const flood = fuzzySelect(pixels, 6, 5, options);
      const byColour = selectByColor(pixels, 5 * WIDTH + 6, options);
      for (const region of [flood, byColour]) {
        expect(expectSameAsReference(target, region, null, false)).toBe(true);
        expect(expectSameAsReference(target, region, selection, false)).toBe(true);
      }
      expect(byColour.data[10 * WIDTH + 12]).toBeGreaterThan(0);
    }
  });

  it('visits only the filled area on a large layer', () => {
    const size = 2048;
    const layer = createRasterLayer({ id: 'large', name: 'Large', width: size, height: size });
    const target: DrawableTarget = { layer, kind: 'layer', width: size, height: size, offset: layer.offset };
    const data = new Float32Array(size * size);
    data[900 * size + 1200] = 1;
    data[901 * size + 1201] = 0.5;
    const coverage = bucketFillCoverage(target, createSelectionFromMask(size, size, data), null, false);
    expect(coverage?.rect).toEqual({ x: 1200, y: 900, w: 2, h: 2 });
    expect(coverage?.dirtyRect).toEqual({ x: 1200, y: 900, w: 2, h: 2 });
    // One byte per pixel, not four.
    expect(Array.from(coverage!.bytes!)).toEqual([255, 0, 0, 128]);
    expect(Array.from(bucketFillCoverageToRectBytes(coverage!))).toEqual([255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255, 128, 128, 128, 255]);
  });

  it('emits one byte per pixel and no bytes for a solid fill', () => {
    const target = targetFor({});
    const partial = bucketFillCoverage(target, blob(WIDTH, HEIGHT, 6, 5, 3.4), null, false);
    expect(partial!.bytes!.length).toBe(partial!.rect.w * partial!.rect.h);

    const solid = new Float32Array(WIDTH * HEIGHT);
    for (let y = 2; y < 6; y += 1) for (let x = 3; x < 9; x += 1) solid[y * WIDTH + x] = 1;
    const coverage = bucketFillCoverage(target, createSelectionFromMask(WIDTH, HEIGHT, solid), null, false);
    expect(coverage?.bytes).toBeNull();
    expect(coverage?.dirtyRect).toEqual({ x: 3, y: 2, w: 6, h: 4 });
    expect(coverage?.rect).toEqual(coverage?.dirtyRect);
    // The full-drawable expansion still matches the whole-layer reference.
    expect(bucketFillCoverageToFullBytes(coverage!, WIDTH, HEIGHT))
      .toEqual(coverageFromSelection(target, createSelectionFromMask(WIDTH, HEIGHT, solid), null, false));
  });

  it('keeps the integer-offset fast path identical when grids only partly overlap the layer', () => {
    for (const offset of [{ x: -5, y: 4 }, { x: 9, y: -3 }, { x: 12, y: 12 }, { x: 0, y: 0 }]) {
      const target = targetFor({ offset });
      const region = blob(DOC, DOC, 7, 8, 6);
      for (const selection of [null, blob(DOC, DOC, 5, 9, 5), blob(8, 8, 4, 4, 3)]) {
        expectSameAsReference(target, region, selection, true);
        expectSameAsReference(target, blob(WIDTH, HEIGHT, 6, 5, 4), selection, false);
      }
    }
  });

  it('hands the compact bytes and the fill opacity to the selection seam', () => {
    const target = targetFor({});
    const coverage = bucketFillCoverage(target, blob(WIDTH, HEIGHT, 6, 5, 3.4), null, false)!;
    const applySelectionCoverage = vi.fn(() => true);
    const color = [0.2, 0.4, 0.6, 1] as const;
    expect(applyBucketFillToDrawable({ applySelectionCoverage } as never, target, 'backup', coverage, color, 0.35)).toBe(true);
    expect(applySelectionCoverage).toHaveBeenCalledTimes(1);
    expect(applySelectionCoverage).toHaveBeenCalledWith(
      'sample', 'layer', 'backup', WIDTH, HEIGHT, coverage.rect, coverage.bytes, color, false, 0.35,
    );
    const mask = { ...target, kind: 'mask' as const };
    expect(applyBucketFillToDrawable({ applySelectionCoverage } as never, mask, 'backup', coverage, color, 1)).toBe(true);
    expect(applySelectionCoverage).toHaveBeenLastCalledWith(
      'sample', 'mask', 'backup', WIDTH, HEIGHT, coverage.rect, coverage.bytes, color, false, 1,
    );
    expect(applyBucketFillToDrawable({} as never, target, 'backup', coverage, color, 1)).toBe(false);
    expect(applyBucketFillToDrawable(null, target, 'backup', coverage, color, 1)).toBe(false);
  });
});
