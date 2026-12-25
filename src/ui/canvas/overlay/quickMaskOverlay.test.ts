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

  it('tints in the chosen color, before and during a stroke', () => {
    const selection = createSelectionFromMask(3, 1, new Float32Array([0, 0.5, 1]));
    const size = { width: 3, height: 1 };
    const tint = rasterizeQuickMaskTintPixels(selection, size, IDENTITY, size, undefined, [0, 200, 80])!;
    expect([...tint.data]).toEqual([0, 200, 80, 128, 0, 200, 80, 64, 0, 200, 80, 0]);
    refreshQuickMaskTintRegionPixels(tint, selection, size, IDENTITY, new Float32Array([1, 1, 1]), { x: 0, y: 0, w: 3, h: 1 }, 1, 'brush', 100);
    expect([...tint.data]).toEqual([0, 200, 80, 0, 0, 200, 80, 0, 0, 200, 80, 0]);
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

  it('reuses the offscreen canvas and ImageData across frames and clears newly exposed pasteboard pixels', () => {
    const recording = installCanvasDouble();
    const docSize = { width: 6, height: 6 };
    const selection = selectionWith(6, 6, { 0: 1, 7: 0.5, 14: 0.25 });

    // Frame 1: document fills the entire 6x6 canvas.
    const first = rasterizeQuickMaskTint(selection, docSize, IDENTITY, { width: 6, height: 6 });
    expect(first).not.toBeNull();
    if (!first) return;
    expect(recording.createElement).toHaveBeenCalledTimes(1);
    expect(recording.createImageData).toHaveBeenCalledTimes(1);

    // Frame 2: pan/zoom exposes pasteboard margins while keeping canvas size 6x6.
    const pannedViewport = { zoom: 0.5, panX: 2, panY: 2 };
    const second = rasterizeQuickMaskTint(selection, docSize, pannedViewport, { width: 6, height: 6 }, undefined, first);
    expect(second).not.toBeNull();
    if (!second) return;
    expect(recording.createElement).toHaveBeenCalledTimes(1);
    expect(recording.createImageData).toHaveBeenCalledTimes(1);
    expect(second.canvas).toBe(first.canvas);
    expect(second.context).toBe(first.context);
    expect(second.image).toBe(first.image);
    expect(second.data).toBe(first.data);

    const expectedPanned = rasterizeQuickMaskTintPixels(selection, docSize, pannedViewport, { width: 6, height: 6 });
    expect(expectedPanned).not.toBeNull();
    if (!expectedPanned) return;
    expect([...second.data]).toEqual([...expectedPanned.data]);
    // Pasteboard pixels that were previously tinted must be cleared back to [0, 0, 0, 0].
    expect(redAt(second, 0, 0)).toBe(0);
    expect(alphaAt(second, 0, 0)).toBe(0);
    expect(redAt(second, 5, 5)).toBe(0);
    expect(alphaAt(second, 5, 5)).toBe(0);

    // Frame 3: completely off-screen with null selection clears the whole reused buffer.
    const offscreen = rasterizeQuickMaskTint(null, docSize, { zoom: 1, panX: 100, panY: 100 }, { width: 6, height: 6 }, undefined, second);
    expect(offscreen).not.toBeNull();
    if (!offscreen) return;
    expect(recording.createElement).toHaveBeenCalledTimes(1);
    expect(recording.createImageData).toHaveBeenCalledTimes(1);
    expect(offscreen.data.every((byte) => byte === 0)).toBe(true);

    // Frame 4: resizing the canvas reuses the canvas element and allocates one new ImageData.
    const resized = rasterizeQuickMaskTint(selection, docSize, IDENTITY, { width: 4, height: 4 }, undefined, offscreen);
    expect(resized).not.toBeNull();
    if (!resized) return;
    expect(recording.createElement).toHaveBeenCalledTimes(1);
    expect(recording.createImageData).toHaveBeenCalledTimes(2);
    expect(resized.canvas).toBe(first.canvas);
    expect(resized.width).toBe(4);
    expect(resized.height).toBe(4);
  });
});

describe('zoomed out', () => {
  const QUARTER = { zoom: 0.25, panX: 0, panY: 0 };

  it('shows an edge by how much of it lies under a pixel, and follows a line the middles miss', () => {
    // Selected: the ten columns on the left, row 22 all along, and from there down column 33, which no pixel has under its middle.
    const entries: Record<number, number> = {};
    for (let i = 0; i < 40; i += 1) {
      for (let x = 0; x < 10; x += 1) entries[i * 40 + x] = 1;
      entries[22 * 40 + i] = 1;
      if (i > 22) entries[i * 40 + 33] = 1;
    }
    const tint = rasterizeQuickMaskTintPixels(selectionWith(40, 40, entries), { width: 40, height: 40 }, QUARTER, { width: 10, height: 10 })!;

    expect([1, 2, 3].map((x) => alphaAt(tint, x, 2))).toEqual([0, 64, 128]);
    expect(alphaAt(tint, 6, 5)).toBe(96);
    expect([7, 8, 9].map((x) => alphaAt(tint, x, 8))).toEqual([128, 96, 128]);
  });

  it('looks the same under a stroke as after it', () => {
    const docSize = { width: 200, height: 160 };
    const disc = (cx: number, cy: number, r: number) => Float32Array.from({ length: 200 * 160 }, (_, i) =>
      Math.min(1, Math.max(0, r + 0.5 - Math.hypot((i % 200) - cx, Math.floor(i / 200) - cy))));
    const base = createSelectionFromMask(200, 160, disc(90, 80, 47));
    const coverage = disc(120, 60, 30);
    const done = composeQuickMaskSelection(base, 200, 160, coverage, 0, 'brush', 100, { x: 88, y: 28, w: 65, h: 65 });

    for (const viewport of [{ zoom: 0.25, panX: 0.3, panY: -0.2 }, { zoom: 0.5, panX: 1, panY: 2 }, { zoom: 0.75, panX: 0.4, panY: 0.1 }]) {
      const canvas = { width: 160, height: 130 };
      const live = rasterizeQuickMaskTintPixels(base, docSize, viewport, canvas)!;
      const after = rasterizeQuickMaskTintPixels(done, docSize, viewport, canvas)!;
      for (const x of [88, 110, 132]) {
        refreshQuickMaskTintRegionPixels(live, base, docSize, viewport, coverage, { x, y: 28, w: 21, h: 65 }, 0, 'brush', 100);
      }
      expect(Math.max(...live.data.map((value, i) => Math.abs(value - after.data[i]!)))).toBeLessThanOrEqual(4);
    }
  });
});

describe('fast CPU rasterizer bit-exact parity', () => {
  function naiveReference(
    selection: Selection | null,
    docSize: { width: number; height: number },
    viewport: { zoom: number; panX: number; panY: number },
    canvasSize: { width: number; height: number },
    maxPixels = QUICK_MASK_TINT_MAX_RASTER_PIXELS,
  ): Uint8ClampedArray {
    const drawWidth = Math.max(1, Math.ceil(canvasSize.width));
    const drawHeight = Math.max(1, Math.ceil(canvasSize.height));
    const rasterScale = Math.min(1, Math.sqrt(maxPixels / (drawWidth * drawHeight)));
    const width = Math.max(1, Math.ceil(drawWidth * rasterScale));
    const height = Math.max(1, Math.ceil(drawHeight * rasterScale));
    const data = new Uint8ClampedArray(width * height * 4);
    // Zoomed out: the mean of all that lies under a pixel.
    const side = 0.5 / (viewport.zoom * rasterScale);
    const under = (at: number, length: number) => {
      const low = Math.min(Math.max(at - side, 0), length - 1);
      const high = Math.max(Math.min(at + side, length), 1);
      return Array.from({ length }, (_, i) => Math.max(0, Math.min(high, i + 1) - Math.max(low, i)) / (high - low));
    };
    for (let y = 0; y < height; y += 1) {
      const screenY = (y + 0.5) / rasterScale;
      const docY = Math.floor((screenY - viewport.panY) / viewport.zoom);
      if (docY < 0 || docY >= docSize.height) continue;
      const docRow = docY * docSize.width;
      const rasterRow = y * width;
      for (let x = 0; x < width; x += 1) {
        const screenX = (x + 0.5) / rasterScale;
        const docX = Math.floor((screenX - viewport.panX) / viewport.zoom);
        if (docX < 0 || docX >= docSize.width) continue;
        let raw = selection ? selection.data[docRow + docX] ?? 0 : 0;
        if (selection && 2 * side >= 1.01) {
          const across = under((screenX - viewport.panX) / viewport.zoom, docSize.width);
          const down = under((screenY - viewport.panY) / viewport.zoom, docSize.height);
          raw = selection.data.reduce((sum, value, i) => sum + value * across[i % docSize.width]! * down[Math.floor(i / docSize.width)]!, 0);
        }
        const clamped = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
        const offset = (rasterRow + x) * 4;
        data[offset] = 255;
        data[offset + 3] = Math.round(255 * 0.5 * (1 - clamped));
      }
    }
    return data;
  }

  it('matches the naive reference across zooms, fractional pans, raster caps, null selection, and edge coverages: bit for bit, or zoomed out within a few levels', () => {
    const docSize = { width: 29, height: 23 };
    const raw = new Float32Array(docSize.width * docSize.height);
    for (let i = 0; i < raw.length; i += 1) {
      raw[i] = ((i * 37) % 101) / 100;
    }
    // Include boundary/out-of-range/NaN entries directly on the selection buffer.
    const selection = createSelectionFromMask(docSize.width, docSize.height, raw);
    const plain = createSelectionFromMask(docSize.width, docSize.height, raw);
    selection.data[0] = -0.25;
    selection.data[1] = 0;
    selection.data[2] = 0.5;
    selection.data[3] = 1;
    selection.data[4] = 1.75;
    selection.data[5] = Number.NaN;

    const scenarios = [
      { sel: plain, viewport: { zoom: 0.37, panX: -3.25, panY: 4.75 }, canvas: { width: 41, height: 31 }, maxPixels: QUICK_MASK_TINT_MAX_RASTER_PIXELS },
      { sel: selection, viewport: { zoom: 1, panX: 5.5, panY: -2.25 }, canvas: { width: 35, height: 27 }, maxPixels: QUICK_MASK_TINT_MAX_RASTER_PIXELS },
      { sel: selection, viewport: { zoom: 3.25, panX: -12.3, panY: -7.1 }, canvas: { width: 48, height: 36 }, maxPixels: QUICK_MASK_TINT_MAX_RASTER_PIXELS },
      { sel: plain, viewport: { zoom: 0.73, panX: 2.1, panY: 1.9 }, canvas: { width: 40, height: 30 }, maxPixels: 240 },
      { sel: null, viewport: { zoom: 1.5, panX: 6.4, panY: -3.6 }, canvas: { width: 32, height: 24 }, maxPixels: QUICK_MASK_TINT_MAX_RASTER_PIXELS },
      { sel: plain, viewport: { zoom: 0.5, panX: 3, panY: 200 }, canvas: { width: 16, height: 16 }, maxPixels: QUICK_MASK_TINT_MAX_RASTER_PIXELS },
      { sel: selection, viewport: { zoom: 1, panX: 200, panY: -200 }, canvas: { width: 16, height: 16 }, maxPixels: QUICK_MASK_TINT_MAX_RASTER_PIXELS },
    ];

    for (const s of scenarios) {
      const actual = rasterizeQuickMaskTintPixels(s.sel, docSize, s.viewport, s.canvas, s.maxPixels);
      expect(actual).not.toBeNull();
      if (!actual) return;
      const expected = naiveReference(s.sel, docSize, s.viewport, s.canvas, s.maxPixels);
      expect(actual.data.length).toBe(expected.length);
      let maxAbsDiff = 0;
      for (let i = 0; i < expected.length; i += 1) {
        const diff = Math.abs(actual.data[i]! - expected[i]!);
        if (diff > maxAbsDiff) maxAbsDiff = diff;
      }
      // Zoomed out, a pixel without an edge in it keeps the value under its middle.
      expect(maxAbsDiff).toBeLessThanOrEqual(s.sel === plain ? 4 : 0);
    }
  });

  it('matches from-scratch rasterization during zoomed-in and capped-scale region refreshes', () => {
    const docSize = { width: 12, height: 10 };
    const base = selectionWith(12, 10, { 15: 0.3, 28: 0.8, 41: 1 });
    const coverage = new Float32Array(12 * 10);
    for (let y = 2; y <= 5; y += 1) {
      for (let x = 3; x <= 7; x += 1) {
        coverage[y * 12 + x] = ((x + y) % 5) / 4;
      }
    }
    const dirtyRect = { x: 3, y: 2, w: 5, h: 4 };
    const composed = composeQuickMaskSelection(base, 12, 10, coverage, 0.75, 'brush', 80, dirtyRect);

    for (const { viewport, canvas, maxPixels } of [
      { viewport: { zoom: 2.5, panX: -4.25, panY: 3.5 }, canvas: { width: 32, height: 28 }, maxPixels: QUICK_MASK_TINT_MAX_RASTER_PIXELS },
      { viewport: { zoom: 0.6, panX: 2, panY: 1 }, canvas: { width: 24, height: 20 }, maxPixels: 120 },
    ]) {
      const live = rasterizeQuickMaskTintPixels(base, docSize, viewport, canvas, maxPixels);
      const expected = rasterizeQuickMaskTintPixels(composed, docSize, viewport, canvas, maxPixels);
      expect(live).not.toBeNull();
      expect(expected).not.toBeNull();
      if (!live || !expected) return;

      refreshQuickMaskTintRegionPixels(
        live,
        base,
        docSize,
        viewport,
        { width: docSize.width, height: docSize.height, coverageAt: (x, y) => coverage[y * 12 + x] ?? 0 },
        dirtyRect,
        0.75,
        'brush',
        80,
      );
      expect([...live.data]).toEqual([...expected.data]);
    }
  });
});
