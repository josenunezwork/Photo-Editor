import { describe, expect, it } from 'vitest';

import type { ReadbackPixels } from '@/engine/Compositor';
import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { rawTextureTilesEqual } from '@/engine/gl/rawTextureTileSnapshot';
import { commitBoundedRegionPixelOpTransaction } from './boundedRegionPixelOpTransaction';
import type { SelectionEditCoverage } from './coverage';
import { imagePixelsRegion, type PixelRegionRect, type TileCaptureRect } from './regionTileHistory';
import { mergeInsideSelection } from './wholeLayerFilterMerge';
import type { WholeLayerFilterCoverage } from './wholeLayerFilterSelection';
import { planWholeLayerFilterUpload } from './wholeLayerFilterUploadPlan';
import { commitWholeLayerPixelOpTransaction } from './wholeLayerPixelOpTransaction';

describe('planWholeLayerFilterUpload', () => {
  const base = { width: 600, height: 500, regionSupported: true } as const;

  it('whole scope, no-overlap and unsupported layers keep the full-layer path', () => {
    expect(planWholeLayerFilterUpload({ ...base, coverage: 'whole' })).toEqual({ kind: 'full' });
    expect(planWholeLayerFilterUpload({ ...base, coverage: 'none' })).toEqual({ kind: 'full' });
    const coverage = { rect: { x: 10, y: 10, w: 20, h: 20 }, bytes: null };
    expect(planWholeLayerFilterUpload({ ...base, coverage, regionSupported: false })).toEqual({ kind: 'full' });
  });

  it('a rect equal to the layer, empty, degenerate or fully outside keeps the full-layer path', () => {
    for (const rect of [
      { x: 0, y: 0, w: 600, h: 500 },
      { x: 10, y: 10, w: 0, h: 20 },
      { x: 10, y: 10, w: 20, h: -3 },
      { x: 700, y: 10, w: 20, h: 20 },
      { x: -50, y: -50, w: 40, h: 40 },
    ]) {
      expect(planWholeLayerFilterUpload({ ...base, coverage: { rect, bytes: null } })).toEqual({ kind: 'full' });
    }
    expect(planWholeLayerFilterUpload({ ...base, width: 0, coverage: { rect: { x: 1, y: 1, w: 2, h: 2 }, bytes: null } }))
      .toEqual({ kind: 'full' });
  });

  it('a small selection gives a region plan with tile history', () => {
    const plan = planWholeLayerFilterUpload({ ...base, coverage: { rect: { x: 300, y: 260, w: 40, h: 30 }, bytes: null } });
    expect(plan).toEqual({
      kind: 'region',
      rect: { x: 300, y: 260, w: 40, h: 30 },
      tileRects: [{ x: 256, y: 256, width: 256, height: 244 }],
      history: 'tiles',
    });
  });

  it('a rect partly outside the layer is clamped to it', () => {
    const plan = planWholeLayerFilterUpload({ ...base, coverage: { rect: { x: 580, y: -5, w: 50, h: 15 }, bytes: null } });
    expect(plan.kind === 'region' && plan.rect).toEqual({ x: 580, y: 0, w: 20, h: 10 });
  });

  it('a large selection still uploads only its rect but keeps snapshot history', () => {
    const plan = planWholeLayerFilterUpload({ ...base, coverage: { rect: { x: 10, y: 10, w: 500, h: 400 }, bytes: null } });
    expect(plan.kind).toBe('region');
    expect(plan.kind === 'region' && plan.history).toBe('snapshots');
  });
});

/**
 * A fake drawable storing more than 8 bits per channel (float, like the RGBA16F layer texture).
 * Readback quantises to 8 bits; uploads write 8-bit values back, exactly as the GPU path does.
 */
class FakeDrawable {
  readonly data: Float32Array;
  constructor(readonly width: number, readonly height: number) {
    this.data = new Float32Array(width * height * 4);
    for (let index = 0; index < this.data.length; index += 1) {
      // 12-bit values, so most are not exactly representable at 8 bits.
      this.data[index] = ((index * 2654435761) >>> 0) % 4096 / 4095;
    }
  }
  readRegion8(rect: PixelRegionRect): ReadbackPixels {
    const out = new Uint8Array(rect.w * rect.h * 4);
    for (let row = 0; row < rect.h; row += 1) {
      for (let col = 0; col < rect.w * 4; col += 1) {
        out[row * rect.w * 4 + col] = Math.round(this.data[((rect.y + row) * this.width + rect.x) * 4 + col]! * 255);
      }
    }
    return { width: rect.w, height: rect.h, data: out };
  }
  read8(): ReadbackPixels { return this.readRegion8({ x: 0, y: 0, w: this.width, h: this.height }); }
  writeRegion8(rect: PixelRegionRect, pixels: Uint8Array): void {
    for (let row = 0; row < rect.h; row += 1) {
      for (let col = 0; col < rect.w * 4; col += 1) {
        this.data[((rect.y + row) * this.width + rect.x) * 4 + col] = pixels[row * rect.w * 4 + col]! / 255;
      }
    }
  }
  captureTiles(rects: readonly TileCaptureRect[]): RawTextureTileSnapshot[] {
    return rects.map((rect) => {
      const tile = new Float32Array(rect.width * rect.height * 4);
      for (let row = 0; row < rect.height; row += 1) {
        const start = ((rect.y + row) * this.width + rect.x) * 4;
        tile.set(this.data.subarray(start, start + rect.width * 4), row * rect.width * 4);
      }
      return {
        role: 'resource-color', storage: 'rgba16f-float32', ...rect, glY: this.height - (rect.y + rect.height), data: tile,
      };
    });
  }
  restoreTiles(tiles: readonly RawTextureTileSnapshot[]): void {
    for (const tile of tiles) {
      for (let row = 0; row < tile.height; row += 1) {
        this.data.set(
          (tile.data as Float32Array).subarray(row * tile.width * 4, (row + 1) * tile.width * 4),
          ((tile.y + row) * this.width + tile.x) * 4,
        );
      }
    }
  }
}

interface AppliedHistory { undo: () => void; redo: () => void; }

/**
 * Mirrors `runWholeLayerPixelOp`'s write-back in CanvasView.tsx: full 8-bit readback, filter,
 * merge inside the selection, then the plan decides between today's full upload and the region
 * upload (tile history through `commitBoundedRegionPixelOpTransaction`, or snapshot history
 * through `commitWholeLayerPixelOpTransaction` with a region upload).
 */
function applyFilter(drawable: FakeDrawable, coverage: WholeLayerFilterCoverage): { history: AppliedHistory; plan: string } {
  const { width, height } = drawable;
  const source = drawable.read8();
  const filtered = new Uint8ClampedArray(source.data.length);
  for (let index = 0; index < filtered.length; index += 1) filtered[index] = index % 4 === 3 ? source.data[index]! : 255 - source.data[index]!;
  const output = coverage === 'whole' || coverage === 'none'
    ? new Uint8Array(filtered.buffer)
    : new Uint8Array(mergeInsideSelection(new Uint8ClampedArray(source.data), filtered, width, coverage).buffer);
  const plan = planWholeLayerFilterUpload({ coverage, width, height, regionSupported: true });
  const witness = { documentId: 'doc', revision: 2 };
  let history = null as AppliedHistory | null;

  if (plan.kind === 'region' && plan.history === 'tiles') {
    const expected = { width: plan.rect.w, height: plan.rect.h, data: imagePixelsRegion(output, width, plan.rect) };
    commitBoundedRegionPixelOpTransaction({
      expectedDocumentId: 'doc',
      expectedRevision: 2,
      original: drawable.readRegion8(plan.rect),
      expected,
      rects: plan.tileRects,
      captureTiles: (rects) => drawable.captureTiles(rects),
      uploadReplaceRegion: () => { drawable.writeRegion8(plan.rect, expected.data); return true; },
      readbackRegion: () => drawable.readRegion8(plan.rect),
      restoreTilesChecked: (desired, current) => {
        if (!rawTextureTilesEqual(current, drawable.captureTiles(current))) throw new Error('stale tiles');
        drawable.restoreTiles(desired);
      },
      commit: (diff) => {
        history = { undo: () => drawable.restoreTiles(diff.before), redo: () => drawable.restoreTiles(diff.after) };
        return witness;
      },
    });
  } else {
    const snapshots = new Map<string, Float32Array>();
    const expected = { width, height, data: output };
    const regionExpected = plan.kind === 'region'
      ? { width: plan.rect.w, height: plan.rect.h, data: imagePixelsRegion(output, width, plan.rect) }
      : null;
    commitWholeLayerPixelOpTransaction({
      backupId: 'backup',
      finalId: 'final',
      layerId: 'layer',
      expectedDocumentId: 'doc',
      expectedRevision: 2,
      original: null,
      expected,
      copyLayer: (_source, target) => { snapshots.set(target, drawable.data.slice()); return true; },
      upload: () => drawable.writeRegion8({ x: 0, y: 0, w: width, h: height }, output),
      readback: () => drawable.read8(),
      uploadAndVerify: plan.kind === 'region' && regionExpected
        ? () => {
          drawable.writeRegion8(plan.rect, regionExpected.data);
          const back = drawable.readRegion8(plan.rect);
          return back.data.every((value, index) => value === regionExpected.data[index]);
        }
        : undefined,
      verifyRollback: () => true,
      restoreLayer: (source) => { drawable.data.set(snapshots.get(source)!); return true; },
      disposeBackup: () => undefined,
      commit: () => {
        history = {
          undo: () => drawable.data.set(snapshots.get('backup')!),
          redo: () => drawable.data.set(snapshots.get('final')!),
        };
        return witness;
      },
    });
  }
  return { history: history!, plan: plan.kind === 'region' ? `region-${plan.history}` : 'full' };
}

function outsideRectChanged(before: Float32Array, after: Float32Array, width: number, rect: PixelRegionRect): number {
  let changed = 0;
  for (let index = 0; index < before.length; index += 1) {
    const pixel = index >> 2;
    const x = pixel % width, y = Math.floor(pixel / width);
    const inside = x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
    if (!inside && !Object.is(before[index], after[index])) changed += 1;
  }
  return changed;
}

describe('selection-scoped filter write-back keeps stored precision outside the selection', () => {
  const cases: { name: string; coverage: SelectionEditCoverage; plan: string }[] = [
    { name: 'small solid selection (tile history)', coverage: { rect: { x: 300, y: 260, w: 40, h: 30 }, bytes: null }, plan: 'region-tiles' },
    {
      name: 'small feathered selection (tile history)',
      coverage: { rect: { x: 20, y: 30, w: 8, h: 6 }, bytes: Uint8Array.from({ length: 48 }, (_, i) => (i * 37) % 256) },
      plan: 'region-tiles',
    },
    { name: 'large selection (snapshot history)', coverage: { rect: { x: 10, y: 10, w: 500, h: 400 }, bytes: null }, plan: 'region-snapshots' },
  ];

  for (const { name, coverage, plan } of cases) {
    it(`${name}: outside the rect is untouched, and undo/redo restore exactly`, () => {
      const drawable = new FakeDrawable(600, 500);
      const before = drawable.data.slice();
      const applied = applyFilter(drawable, coverage);
      const after = drawable.data.slice();

      expect(outsideRectChanged(before, after, 600, coverage.rect)).toBe(0);
      expect(applied.plan).toBe(plan);
      // The filter did run inside the selection.
      expect(after.some((value, index) => value !== before[index])).toBe(true);

      applied.history.undo();
      expect(drawable.data).toEqual(before);
      applied.history.redo();
      expect(drawable.data).toEqual(after);
      applied.history.undo();
      expect(drawable.data).toEqual(before);
    });
  }

  it('whole scope still rewrites the whole layer from the 8-bit result (unchanged path)', () => {
    const drawable = new FakeDrawable(64, 48);
    const before = drawable.data.slice();
    const applied = applyFilter(drawable, 'whole');
    expect(applied.plan).toBe('full');
    const after = drawable.data.slice();
    // Every texel now holds an 8-bit value: the full upload requantised the whole layer, as today.
    expect(Array.from(after).every((value) => Math.abs(value * 255 - Math.round(value * 255)) < 1e-4)).toBe(true);
    applied.history.undo();
    expect(drawable.data).toEqual(before);
    applied.history.redo();
    expect(drawable.data).toEqual(after);
  });
});
