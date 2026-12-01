import { describe, expect, it } from 'vitest';
import type { PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { outsideWrites, removalMaskAtlas } from '../engine-eval/removalMaskAtlas';
import { continueCatalogueEdges } from './catalogueEdgeContinuation';

const seam = [36, 62, 86, 255];
const panel = [146, 154, 171, 255];
const mark = [225, 19, 28, 255];

function fixture(size: { width: number; height: number }, mask: Uint8Array, vertical = false) {
  const { width, height } = size;
  const center = Math.floor((vertical ? width : height) / 2);
  const clean = new Uint8Array(width * height * 4);
  const source = clean.slice(), draft = clean.slice();
  for (let i = 0; i < mask.length; i++) {
    const line = vertical ? i % width : Math.floor(i / width);
    const color = line < center ? seam : panel;
    clean.set(color, 4 * i);
    source.set(mask[i] ? mark : color, 4 * i);
    draft.set(mask[i] ? panel : color, 4 * i);
  }
  return { clean, source: { ...size, data: source }, draft: { ...size, data: draft } };
}

function crossingMask(width: number, height: number, vertical = false) {
  const mask = new Uint8Array(width * height);
  const x = Math.floor(width / 2), y = Math.floor(height / 2);
  for (let row = y - (vertical ? 5 : 2); row < y + (vertical ? 4 : 2); row++) {
    mask.fill(255, row * width + x - (vertical ? 2 : 5), row * width + x + (vertical ? 2 : 4));
  }
  return mask;
}

describe('cohort edge continuation', () => {
  it.each([false, true])('continues the source edge through the mask on both flanks, vertical=%s', vertical => {
    const size = { width: 65, height: 49 };
    const mask = crossingMask(size.width, size.height, vertical);
    const { source, draft, clean } = fixture(size, mask, vertical);
    const actual = continueCatalogueEdges(source, draft, mask);
    expect(actual.spans).toBeGreaterThan(0);
    expect(actual.confirmed).toBeGreaterThan(0);
    expect(actual.changed).toBe(18);
    expect(actual.raster.data).toEqual(clean);
    expect(outsideWrites(draft, actual.raster, mask)).toBe(0);
    const finished = continueCatalogueEdges(source, actual.raster, mask);
    expect(finished.confirmed).toBeGreaterThan(0);
    expect(finished.raster).toBe(actual.raster);
  });

  it.each(['misaligned', 'transparent', 'wide', 'protected'] as const)(
    'reaches the span checks and keeps the existing draft when the flank is %s', flaw => {
      const width = 97, height = 49, y = Math.floor(height / 2);
      const edge = Math.floor(width / 2) + 4;
      const mask = crossingMask(width, height);
      if (flaw === 'wide') {
        mask.fill(255, (y - 1) * width + 12, (y - 1) * width + 84);
        mask.fill(255, (y - 2) * width + 12, (y - 2) * width + 84);
      }
      const { source, draft } = fixture({ width, height }, mask);
      const protectedPixels = new Uint8Array(mask.length);
      for (let row = y - 5; row <= y + 4; row++) {
        for (let x = edge; x < width; x++) {
          const pixel = row * width + x;
          if (flaw === 'misaligned' && row === y - 1) source.data.set(panel, 4 * pixel);
          if (flaw === 'transparent') source.data[4 * pixel + 3] = 0;
          if (flaw === 'protected') protectedPixels[pixel] = 255;
        }
      }
      const actual = continueCatalogueEdges(source, draft, mask, protectedPixels);
      expect(actual.spans).toBeGreaterThan(0);
      const guard = {
        misaligned: 'disagreeingGeometry',
        transparent: 'transparentReads',
        wide: 'wideSpans',
        protected: 'protectedReads',
      } as const;
      expect(actual.rejected[guard[flaw]]).toBeGreaterThan(0);
      expect(actual.changed).toBe(0);
      expect(actual.raster).toBe(draft);
    },
  );

  it.each([{ side: seam }, { side: [90, 118, 173, 255] }])('keeps a draft edge within source alignment uncertainty (%j)', ({ side }) => {
    const width = 65, height = 49, y = Math.floor(height / 2);
    const mask = crossingMask(width, height);
    const { source, draft } = fixture({ width, height }, mask);
    for (let x = 27; x < 36; x++) {
      draft.data.set(side, 4 * ((y - 2) * width + x));
    }
    const actual = continueCatalogueEdges(source, draft, mask);
    expect(actual.confirmed).toBeGreaterThan(0);
    expect(actual.rejected.existingEdge).toBeGreaterThan(0);
    expect(actual.raster).toBe(draft);
  });

  it('executes on working and native grids and retains touching same-colour print across rounding', () => {
    const native = { width: 117, height: 91 };
    const working = { width: 61, height: 47 };
    const sourceMask = crossingMask(native.width, native.height);
    for (let y = 41; y < 43; y++) sourceMask.fill(255, y * native.width + 53, y * native.width + 62);
    const protectedPixels = new Uint8Array(sourceMask.length);
    const neighbor = 46 * native.width + 62;
    sourceMask[neighbor] = protectedPixels[neighbor] = 255;
    const atlas: PartAtlas = {
      workingSize: working, nativeSize: native, getMask: () => null,
      isReliable: () => false, listPicks: () => [], listParts: () => [],
    };
    const limit = removalMaskAtlas(atlas, 'mark', native, working, sourceMask, protectedPixels);
    const high = fixture(native, limit.limit);
    high.source.data.set(mark, 4 * neighbor);
    high.draft.data.set(mark, 4 * neighbor);
    const low = fixture(working, limit.work);
    const grids = [
      [low, limit.work, limit.workProtected],
      [high, limit.limit, protectedPixels],
    ] as const;
    expect(limit.workProtected?.some(Boolean)).toBe(true);
    for (const [input, mask, protect] of grids) {
      const actual = continueCatalogueEdges(input.source, input.draft, mask, protect);
      expect(actual.confirmed).toBeGreaterThan(0);
      expect(actual.changed).toBeGreaterThan(0);
      expect(outsideWrites(input.source, actual.raster, mask)).toBe(0);
      expect(outsideWrites(input.draft, actual.raster, mask)).toBe(0);
      expectAlpha(input.source, actual.raster);
    }
  });
});

function expectAlpha(before: Raster, after: Raster) {
  expect(after.data.every((value, i) => i % 4 !== 3 || before.data[i] === value)).toBe(true);
}
