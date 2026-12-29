import { describe, expect, it } from 'vitest';

import type { ReadbackPixels } from '@/engine/Compositor';
import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask, type Selection } from '@/model/Selection';

import {
  coverageFromSelection,
  type DrawableTarget,
  eraseCoverageForTarget,
  hasVisibleAlpha,
  intersectRects,
  samplePixels,
  selectionValue,
} from './coverage';

function selectionWith(width: number, height: number, entries: Record<number, number>): Selection {
  const data = new Float32Array(width * height);

  for (const [index, value] of Object.entries(entries)) {
    data[Number(index)] = value;
  }

  return createSelectionFromMask(width, height, data);
}

function rasterLayer(width: number, height: number, offset = { x: 0, y: 0 }): Layer {
  return createRasterLayer({ id: `layer-${width}x${height}`, name: 'Pixels', width, height, offset });
}

describe('selection edit coverage', () => {
  it('allocates one byte for one selected source pixel and none for an unrestricted edit', () => {
    const layer = createRasterLayer({ id: 'large', name: 'Large', width: 1024, height: 768 });
    const target = { layer, kind: 'layer' as const, width: 1024, height: 768, offset: layer.offset };
    const selection = selectionWith(1024, 768, { [709 * 1024 + 913]: 0.5 });
    expect(eraseCoverageForTarget(target, selection)).toEqual({
      rect: { x: 913, y: 709, w: 1, h: 1 },
      bytes: new Uint8Array([128]),
    });
    expect(eraseCoverageForTarget(target, null)).toEqual({
      rect: { x: 0, y: 0, w: 1024, h: 768 },
      bytes: null,
    });
  });

  it.each([
    {},
    { offset: { x: 0.75, y: 0.75 } },
    { offset: { x: 2.4, y: -0.5 }, rotation: 0.61, size: { w: 11, h: 15 } },
    { offset: { x: 4, y: 1 }, rotation: Math.PI / 2, size: { w: 14, h: 4 } },
    { quad: { corners: [{ x: 3, y: 0 }, { x: 13, y: 3 }, { x: 10, y: 14 }, { x: 1, y: 8 }] } },
    { quad: { corners: [{ x: 9, y: 5 }, { x: 10, y: 5 }, { x: 18, y: 13 }, { x: 0, y: 13 }] } },
  ] satisfies Partial<Layer>[])('has identical coverage to full traversal for geometry %j', (geometry) => {
    const layer = { ...createRasterLayer({ id: 'sample', name: 'Sample', width: 13, height: 11 }), ...geometry };
    const target = { layer, kind: 'layer' as const, width: 13, height: 11, offset: layer.offset };
    const selection = selectionWith(16, 16, {
      [2 * 16 + 2]: 0.5,
      [4 * 16 + 6]: 1,
      [5 * 16 + 8]: 0.25,
      [6 * 16 + 9]: 1,
      [7 * 16 + 8]: 0.001,
      [9 * 16 + 3]: 0.8,
    });
    const actual = eraseCoverageForTarget(target, selection);
    for (let y = 0; y < target.height; y += 1) {
      for (let x = 0; x < target.width; x += 1) {
        const point = sourceToDocumentPoint(layer, { x: x + 0.5, y: y + 0.5 });
        const expected = Math.round(255 * selectionValue(selection, point.x, point.y));
        let value = 0;
        if (actual) {
          const { rect, bytes } = actual;
          const localX = x - rect.x;
          const localY = y - rect.y;
          if (localX >= 0 && localX < rect.w && localY >= 0 && localY < rect.h) {
            value = bytes ? bytes[localY * rect.w + localX]! : 255;
          }
        }
        expect(value, `source pixel ${x},${y}`).toBe(expected);
      }
    }
  });

  it('skips empty, disjoint and sub-byte selections', () => {
    const layer = createRasterLayer({ id: 'empty', name: 'Empty', width: 3, height: 3 });
    const target = { layer, kind: 'mask' as const, width: 3, height: 3, offset: layer.offset };
    expect(eraseCoverageForTarget(target, selectionWith(8, 8, {}))).toBeNull();
    expect(eraseCoverageForTarget(target, selectionWith(8, 8, { 63: 1 }))).toBeNull();
    expect(eraseCoverageForTarget(target, selectionWith(8, 8, { 0: 0.001 }))).toBeNull();
  });
});

describe('selection coverage', () => {
  it('treats a missing selection as full coverage and floors in-bounds coordinates', () => {
    const selection = selectionWith(2, 2, { 0: 0.25, 1: 0.5, 2: 0.75, 3: 1 });

    expect(selectionValue(null, -100, 100)).toBe(1);
    expect(selectionValue(selection, 0.99, 1.01)).toBe(0.75);
    expect(selectionValue(selection, 1.99, 1.99)).toBe(1);
    expect(selectionValue(selection, -0.01, 0)).toBe(0);
    expect(selectionValue(selection, 2, 1)).toBe(0);
  });

  it('maps local coverage through the layer offset and multiplies the document selection', () => {
    const layer = rasterLayer(2, 2, { x: 1, y: 1 });
    const target: DrawableTarget = { layer, kind: 'layer', width: 2, height: 2, offset: layer.offset };
    const region = selectionWith(2, 2, { 0: 1, 1: 0.5, 2: 0.25 });
    const documentSelection = selectionWith(4, 4, { 5: 0.5, 6: 1, 9: 0.4, 10: 0.9 });

    expect([...coverageFromSelection(target, region, documentSelection, false)]).toEqual([
      128, 128, 128, 255,
      128, 128, 128, 255,
      26, 26, 26, 255,
      0, 0, 0, 255,
    ]);
  });

  it('samples a document-sized region at document coordinates instead of source-local coordinates', () => {
    const layer = rasterLayer(2, 2, { x: 1, y: 1 });
    const target: DrawableTarget = { layer, kind: 'mask', width: 2, height: 2, offset: layer.offset };
    const region = selectionWith(4, 4, { 5: 0.1, 6: 0.2, 9: 0.3, 10: 0.4 });

    expect([...coverageFromSelection(target, region, null, true)]).toEqual([
      26, 26, 26, 255,
      51, 51, 51, 255,
      77, 77, 77, 255,
      102, 102, 102, 255,
    ]);
  });
});

describe('pixel sampling and bounds helpers', () => {
  it('averages the clipped sample neighborhood and uses a one-pixel sample for non-positive sizes', () => {
    const pixels: ReadbackPixels = {
      width: 2,
      height: 2,
      data: new Uint8Array([
        0, 10, 20, 30,
        100, 110, 120, 130,
        200, 210, 220, 230,
        255, 250, 245, 240,
      ]),
    };

    const averaged = samplePixels(pixels, 0.9, 0.1, 3);
    expect(averaged).not.toBeNull();
    if (!averaged) return;
    // Each pixel counts by its alpha: 30, 130, 230 and 240.
    const weighted = (...channel: number[]) => (channel[0]! * 30 + channel[1]! * 130 + channel[2]! * 230 + channel[3]! * 240) / 630 / 255;
    expect(averaged.r).toBeCloseTo(weighted(0, 100, 200, 255), 12);
    expect(averaged.g).toBeCloseTo(weighted(10, 110, 210, 250), 12);
    expect(averaged.b).toBeCloseTo(weighted(20, 120, 220, 245), 12);
    expect(averaged.a).toBeCloseTo(630 / (4 * 255), 12);

    expect(samplePixels(pixels, 1.9, 1.9, 0)).toEqual({
      r: 1,
      g: 250 / 255,
      b: 245 / 255,
      a: 240 / 255,
    });
    expect(samplePixels(pixels, -0.01, 0, 3)).toBeNull();
    expect(samplePixels(pixels, 2, 0, 3)).toBeNull();
  });

  it('detects visible alpha without treating RGB or zero alpha as visibility', () => {
    expect(hasVisibleAlpha(new Uint8Array([255, 200, 100, 0, 10, 20, 30, 0]))).toBe(false);
    expect(hasVisibleAlpha(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]))).toBe(true);
  });

  it('returns the exact half-open overlap and rejects edge-only contact', () => {
    expect(intersectRects(
      { x: -2, y: 4, w: 10, h: 8 },
      { x: 3, y: 1, w: 10, h: 7 },
    )).toEqual({ x: 3, y: 4, w: 5, h: 4 });
    expect(intersectRects(
      { x: 0, y: 0, w: 4, h: 4 },
      { x: 4, y: 1, w: 3, h: 2 },
    )).toBeNull();
    expect(intersectRects(
      { x: 0, y: 0, w: 4, h: 4 },
      { x: 1, y: 4, w: 2, h: 3 },
    )).toBeNull();
  });
});
