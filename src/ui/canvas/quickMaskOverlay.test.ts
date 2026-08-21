import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSelectionFromMask, type Selection } from '@/model/Selection';
import { composeQuickMaskSelection } from '@/tools/paint/quickMaskStroke';

import {
  QUICK_MASK_TINT_MAX_RASTER_PIXELS,
  rasterizeQuickMaskTint,
  rasterizeQuickMaskTintPixels,
  refreshQuickMaskTintRegion,
  refreshQuickMaskTintRegionPixels,
} from './quickMaskOverlay';

const IDENTITY = { zoom: 1, panX: 0, panY: 0 };

function alphaAt(tint: { data: Uint8ClampedArray; width: number }, x: number, y: number): number {
  return tint.data[(y * tint.width + x) * 4 + 3] ?? -1;
}

function redAt(tint: { data: Uint8ClampedArray; width: number }, x: number, y: number): number {
  return tint.data[(y * tint.width + x) * 4] ?? -1;
}

function selectionWith(width: number, height: number, entries: Record<number, number>): Selection {
  const data = new Float32Array(width * height);

  for (const [index, value] of Object.entries(entries)) {
    data[Number(index)] = value;
  }

  return createSelectionFromMask(width, height, data);
}

function installCanvasDouble(contextAvailable = true) {
  const putImageData = vi.fn();
  const createImageData = vi.fn((width: number, height: number): ImageData => ({
    colorSpace: 'srgb',
    data: new Uint8ClampedArray(width * height * 4),
    height,
    width,
  } as ImageData));
  const context = { createImageData, putImageData } as unknown as CanvasRenderingContext2D;
  const getContext = vi.fn(() => contextAvailable ? context : null);
  const canvas = { getContext, height: 0, width: 0 } as unknown as HTMLCanvasElement;
  const createElement = vi.fn(() => canvas);

  vi.stubGlobal('document', { createElement });
  return { canvas, context, createElement, createImageData, getContext, putImageData };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('rasterizeQuickMaskTintPixels', () => {
  it('maps coverage to alpha as 0.5 x (1 - v): 0 -> 128, 1 -> 0, 0.5 -> 64', () => {
    const docSize = { width: 8, height: 4 };
    const selection = selectionWith(8, 4, { 1: 1, 2: 0.5 });
    const tint = rasterizeQuickMaskTintPixels(selection, docSize, IDENTITY, { width: 8, height: 4 });

    expect(tint).not.toBeNull();
    if (!tint) return;
    expect(alphaAt(tint, 0, 0)).toBe(128);
    expect(alphaAt(tint, 1, 0)).toBe(0);
    expect(alphaAt(tint, 2, 0)).toBe(64);
    expect(redAt(tint, 0, 0)).toBe(255);
    expect(redAt(tint, 2, 0)).toBe(255);
  });

  it('tints the whole document rect when nothing is selected (null selection)', () => {
    const tint = rasterizeQuickMaskTintPixels(null, { width: 4, height: 4 }, IDENTITY, { width: 4, height: 4 });

    expect(tint).not.toBeNull();
    if (!tint) return;

    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 4; x += 1) {
        expect(alphaAt(tint, x, y)).toBe(128);
        expect(redAt(tint, x, y)).toBe(255);
      }
    }
  });

  it('never tints outside the document rect (the pasteboard stays clear)', () => {
    // Document footprint on screen: [5,25) x [5,25) (zoom 2, pan 5).
    const viewport = { zoom: 2, panX: 5, panY: 5 };
    const tint = rasterizeQuickMaskTintPixels(null, { width: 10, height: 10 }, viewport, { width: 40, height: 40 });

    expect(tint).not.toBeNull();
    if (!tint) return;
    expect(alphaAt(tint, 4, 10)).toBe(0);
    expect(redAt(tint, 4, 10)).toBe(0);
    expect(alphaAt(tint, 5, 10)).toBe(128);
    expect(alphaAt(tint, 24, 10)).toBe(128);
    expect(alphaAt(tint, 25, 10)).toBe(0);
    expect(alphaAt(tint, 10, 4)).toBe(0);
    expect(alphaAt(tint, 10, 25)).toBe(0);
  });

  it('sizes the raster from the canvas, not the document (Print-preset safe)', () => {
    // A 145M-px Print-preset document must never drive the allocation.
    const tint = rasterizeQuickMaskTintPixels(null, { width: 12000, height: 12094 }, { zoom: 0.05, panX: 0, panY: 0 }, { width: 800, height: 600 });

    expect(tint).not.toBeNull();
    if (!tint) return;
    expect(tint.width).toBe(800);
    expect(tint.height).toBe(600);
    expect(tint.rasterScale).toBe(1);
    expect(tint.drawWidth).toBe(800);
    expect(tint.drawHeight).toBe(600);
  });

  it('caps the raster near 4M pixels for an oversized canvas and keeps the blit size full', () => {
    const canvasSize = { width: 4000, height: 2000 };
    const tint = rasterizeQuickMaskTintPixels(null, { width: 100, height: 100 }, IDENTITY, canvasSize);

    expect(tint).not.toBeNull();
    if (!tint) return;
    expect(tint.rasterScale).toBeLessThan(1);
    expect(tint.width).toBeLessThan(canvasSize.width);
    expect(tint.height).toBeLessThan(canvasSize.height);
    // ceil() may overshoot the cap by strictly less than one row + one column.
    expect(tint.width * tint.height).toBeLessThan(QUICK_MASK_TINT_MAX_RASTER_PIXELS + tint.width + tint.height + 1);
    expect(tint.drawWidth).toBe(4000);
    expect(tint.drawHeight).toBe(2000);
  });

  it('returns null for degenerate geometry', () => {
    expect(rasterizeQuickMaskTintPixels(null, { width: 0, height: 4 }, IDENTITY, { width: 4, height: 4 })).toBeNull();
    expect(rasterizeQuickMaskTintPixels(null, { width: 4, height: 4 }, IDENTITY, { width: 0, height: 4 })).toBeNull();
    expect(rasterizeQuickMaskTintPixels(null, { width: 4, height: 4 }, { zoom: 0, panX: 0, panY: 0 }, { width: 4, height: 4 })).toBeNull();
  });
});

describe('refreshQuickMaskTintRegionPixels', () => {
  it('recomputes exactly the commit-rule result inside the region and touches nothing else', () => {
    const docSize = { width: 8, height: 8 };
    const base = selectionWith(8, 8, { 0: 0.25, 27: 0.75 });
    const coverage = new Float32Array(8 * 8);
    coverage[27] = 1;
    const dirtyRect = { x: 3, y: 3, w: 1, h: 1 };

    const live = rasterizeQuickMaskTintPixels(base, docSize, IDENTITY, { width: 8, height: 8 });
    expect(live).not.toBeNull();
    if (!live) return;
    const untouchedBefore = alphaAt(live, 0, 0);

    const touched = refreshQuickMaskTintRegionPixels(live, base, docSize, IDENTITY, coverage, dirtyRect, 1, 'brush', 100);
    expect(touched).not.toBeNull();

    // The refreshed raster must equal a from-scratch rasterize of the composed
    // selection: the preview may never disagree with what the commit will do.
    const composed = composeQuickMaskSelection(base, 8, 8, coverage, 1, 'brush', 100, dirtyRect);
    expect(composed).not.toBeNull();
    const expected = rasterizeQuickMaskTintPixels(composed, docSize, IDENTITY, { width: 8, height: 8 });
    expect(expected).not.toBeNull();
    if (!expected) return;
    expect([...live.data]).toEqual([...expected.data]);
    expect(alphaAt(live, 0, 0)).toBe(untouchedBefore);
    expect(alphaAt(live, 3, 3)).toBe(0);
  });

  it('honors the eraser rule and opacity through the shared compose', () => {
    const docSize = { width: 4, height: 4 };
    const base = selectionWith(4, 4, { 5: 1 });
    const coverage = new Float32Array(4 * 4);
    coverage[5] = 1;
    const live = rasterizeQuickMaskTintPixels(base, docSize, IDENTITY, { width: 4, height: 4 });
    if (!live) return;

    refreshQuickMaskTintRegionPixels(live, base, docSize, IDENTITY, coverage, { x: 1, y: 1, w: 1, h: 1 }, 0, 'eraser', 50);
    // v' = 1 x (1 - 0.5) = 0.5 -> alpha 64.
    expect(alphaAt(live, 1, 1)).toBe(64);
  });

  it('returns null when the dirty rect misses the visible tint', () => {
    const docSize = { width: 4, height: 4 };
    const live = rasterizeQuickMaskTintPixels(null, docSize, IDENTITY, { width: 4, height: 4 });
    if (!live) return;

    expect(refreshQuickMaskTintRegionPixels(live, null, docSize, { zoom: 1, panX: -100, panY: 0 }, new Float32Array(16), { x: 0, y: 0, w: 2, h: 2 }, 1, 'brush', 100)).toBeNull();
    expect(refreshQuickMaskTintRegionPixels(live, null, docSize, IDENTITY, new Float32Array(16), { x: 0, y: 0, w: 0, h: 0 }, 1, 'brush', 100)).toBeNull();
  });
});

describe('canvas-backed quick-mask tint', () => {
  it('uploads the pure tint bytes into one same-sized offscreen image', () => {
    const recording = installCanvasDouble();
    const selection = selectionWith(2, 1, { 1: 1 });
    const selectionBefore = selection.data.slice();

    const tint = rasterizeQuickMaskTint(selection, { width: 2, height: 1 }, IDENTITY, { width: 2, height: 1 });

    expect(tint).not.toBeNull();
    if (!tint) return;
    expect(recording.createElement).toHaveBeenCalledExactlyOnceWith('canvas');
    expect(recording.canvas.width).toBe(2);
    expect(recording.canvas.height).toBe(1);
    expect(recording.createImageData).toHaveBeenCalledExactlyOnceWith(2, 1);
    expect(recording.putImageData).toHaveBeenCalledExactlyOnceWith(tint.image, 0, 0);
    expect(tint.canvas).toBe(recording.canvas);
    expect(tint.context).toBe(recording.context);
    expect(tint.data).toBe(tint.image.data);
    expect([...tint.data]).toEqual([
      255, 0, 0, 128,
      255, 0, 0, 0,
    ]);
    expect([...selection.data]).toEqual([...selectionBefore]);
  });

  it('does not allocate for degenerate geometry and returns null when 2D canvas is unavailable', () => {
    const degenerate = installCanvasDouble();
    expect(rasterizeQuickMaskTint(
      null,
      { width: 2, height: 2 },
      IDENTITY,
      { width: 0, height: 2 },
    )).toBeNull();
    expect(degenerate.createElement).not.toHaveBeenCalled();

    const unavailable = installCanvasDouble(false);
    expect(rasterizeQuickMaskTint(
      null,
      { width: 2, height: 2 },
      IDENTITY,
      { width: 2, height: 2 },
    )).toBeNull();
    expect(unavailable.getContext).toHaveBeenCalledExactlyOnceWith('2d');
    expect(unavailable.createImageData).not.toHaveBeenCalled();
    expect(unavailable.putImageData).not.toHaveBeenCalled();
  });

  it('re-uploads only the touched dirty rectangle using the original image identity', () => {
    const recording = installCanvasDouble();
    const tint = rasterizeQuickMaskTint(null, { width: 4, height: 4 }, IDENTITY, { width: 4, height: 4 });
    expect(tint).not.toBeNull();
    if (!tint) return;
    recording.putImageData.mockClear();
    const coverage = new Float32Array(16);
    coverage[5] = 1;

    refreshQuickMaskTintRegion(
      tint,
      null,
      { width: 4, height: 4 },
      IDENTITY,
      coverage,
      { x: 1, y: 1, w: 1, h: 1 },
      1,
      'brush',
      100,
    );

    expect(recording.putImageData).toHaveBeenCalledExactlyOnceWith(tint.image, 0, 0, 0, 0, 3, 3);
    expect(alphaAt(tint, 1, 1)).toBe(0);
  });

  it('skips the canvas upload when the stroke region does not touch the tint', () => {
    const recording = installCanvasDouble();
    const tint = rasterizeQuickMaskTint(null, { width: 4, height: 4 }, IDENTITY, { width: 4, height: 4 });
    expect(tint).not.toBeNull();
    if (!tint) return;
    recording.putImageData.mockClear();

    refreshQuickMaskTintRegion(
      tint,
      null,
      { width: 4, height: 4 },
      IDENTITY,
      new Float32Array(16),
      { x: 0, y: 0, w: 0, h: 1 },
      1,
      'brush',
      100,
    );

    expect(recording.putImageData).not.toHaveBeenCalled();
  });
});
