import { describe, expect, it } from 'vitest';

import type { ReadbackPixels } from '@/engine/Compositor';
import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { CarveImage } from '@/lib/seamCarving';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask, type Selection } from '@/model/Selection';

import {
  coverageFromSelection,
  type DrawableTarget,
  eraseCoverageForTarget,
  hasVisibleAlpha,
  intersectRects,
  type RegionFillFn,
  samplePixels,
  selectionValue,
} from './coverage';
import { fillSelectionRegion } from './selectionRegionFill';

function selectionWith(width: number, height: number, entries: Record<number, number>): Selection {
  const data = new Float32Array(width * height);

  for (const [index, value] of Object.entries(entries)) {
    data[Number(index)] = value;
  }

  return createSelectionFromMask(width, height, data);
}

function pixelsWith(
  width: number,
  height: number,
  texel: (x: number, y: number) => readonly [number, number, number, number],
): ReadbackPixels {
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data.set(texel(x, y), (y * width + x) * 4);
    }
  }

  return { data, width, height };
}

function rgbaAt(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
): [number, number, number, number] {
  const offset = (y * width + x) * 4;
  return [
    data[offset] ?? -1,
    data[offset + 1] ?? -1,
    data[offset + 2] ?? -1,
    data[offset + 3] ?? -1,
  ];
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

describe('fillSelectionRegion', () => {
  it('crops to the selected bounds plus margin and maps the document hole into that crop', () => {
    const layer = rasterLayer(6, 5);
    const source = pixelsWith(6, 5, (x, y) => [x + y * 10, 100 + x, 200 - y, 50 + x + y * 5]);
    const selection = selectionWith(6, 5, { 8: 1, 15: 1 });
    const calls: Array<{ image: CarveImage; mask: Uint8Array }> = [];
    const fill: RegionFillFn = (image, mask) => {
      calls.push({ image: { ...image, data: image.data.slice() }, mask: mask.slice() });
      return image;
    };

    const result = fillSelectionRegion(layer, source, selection, {
      margin: (width, height) => {
        expect({ width, height }).toEqual({ width: 2, height: 2 });
        return 1;
      },
      cap: 100,
    }, fill);

    expect(result).toMatchObject({ rect: { x: 2, y: 1, w: 2, h: 2 } });
    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call).toBeDefined();
    if (!call || 'skip' in result) return;

    expect({ width: call.image.width, height: call.image.height }).toEqual({ width: 4, height: 4 });
    expect(rgbaAt(call.image.data, 4, 0, 0)).toEqual([1, 101, 200, 51]);
    expect(rgbaAt(call.image.data, 4, 1, 1)).toEqual([12, 102, 199, 57]);
    expect(rgbaAt(call.image.data, 4, 3, 3)).toEqual([34, 104, 197, 69]);
    expect([...call.mask]).toEqual([
      0, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 0,
    ]);
    expect(result.output).not.toBe(source.data);
    expect([...result.output]).toEqual([...source.data]);
  });

  it('maps an offset layer from document selection coordinates back into its source-local hole', () => {
    const layer = rasterLayer(4, 4, { x: 3, y: 2 });
    const source = pixelsWith(4, 4, (x, y) => [x + y * 4, 50 + x, 90 + y, 120 + x + y]);
    // Document pixels (4,3) and (5,4) are source-local pixels (1,1) and (2,2).
    const selection = selectionWith(8, 7, { 28: 1, 37: 1 });
    const calls: Array<{ image: CarveImage; mask: Uint8Array }> = [];
    const result = fillSelectionRegion(layer, source, selection, { margin: () => 1, cap: 100 }, (image, mask) => {
      calls.push({ image, mask: mask.slice() });
      return image;
    });

    expect(result).toMatchObject({ rect: { x: 1, y: 1, w: 2, h: 2 } });
    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call).toBeDefined();
    if (!call) return;
    expect({ width: call.image.width, height: call.image.height }).toEqual({ width: 4, height: 4 });
    expect([...call.mask]).toEqual([
      0, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 0,
    ]);
  });

  it('writes filled RGB only inside the hole while preserving source alpha byte-for-byte', () => {
    const layer = rasterLayer(5, 5);
    const source = pixelsWith(5, 5, (x, y) => [x + y * 5, 40 + x, 80 + y, 20 + x + y * 7]);
    const before = source.data.slice();
    const selection = selectionWith(5, 5, { 12: 1 });
    const fill: RegionFillFn = (image) => ({
      ...image,
      data: new Uint8ClampedArray(image.width * image.height * 4).fill(240).map((value, index) => (
        index % 4 === 1 ? 241 : index % 4 === 2 ? 242 : index % 4 === 3 ? 0 : value
      )),
    });

    const result = fillSelectionRegion(layer, source, selection, { margin: () => 1, cap: 100 }, fill);

    expect(result).toMatchObject({ rect: { x: 2, y: 2, w: 1, h: 1 } });
    if ('skip' in result) return;
    const expected = before.slice();
    const selectedOffset = (2 * 5 + 2) * 4;
    expected.set([240, 241, 242], selectedOffset);

    expect([...result.output]).toEqual([...expected]);
    expect(result.output[selectedOffset + 3]).toBe(before[selectedOffset + 3]);
    expect([...source.data]).toEqual([...before]);
  });

  it('OR-downsamples every original hole into the bounded working mask', () => {
    const layer = rasterLayer(8, 6);
    const source = pixelsWith(8, 6, (x, y) => [x * 10, y * 20, x + y, 90 + x + y]);
    // (0,0) and (1,0) intentionally collapse into the same 4x3 work texel.
    const selection = selectionWith(8, 6, { 0: 1, 1: 1, 47: 1 });
    const calls: Array<{ image: CarveImage; mask: Uint8Array }> = [];
    const fill: RegionFillFn = (image, mask) => {
      calls.push({ image, mask: mask.slice() });
      return image;
    };

    const result = fillSelectionRegion(layer, source, selection, { margin: () => 0, cap: 4 }, fill);

    expect(result).toMatchObject({ rect: { x: 0, y: 0, w: 8, h: 6 } });
    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call).toBeDefined();
    if (!call || 'skip' in result) return;

    expect({ width: call.image.width, height: call.image.height }).toEqual({ width: 4, height: 3 });
    expect([...call.mask]).toEqual([
      1, 0, 0, 0,
      0, 0, 0, 0,
      0, 0, 0, 1,
    ]);
    for (let index = 3; index < result.output.length; index += 4) {
      expect(result.output[index]).toBe(source.data[index]);
    }
    expect(rgbaAt(result.output, 8, 3, 3)).toEqual(rgbaAt(source.data, 8, 3, 3));
  });

  it('falls back to the full-resolution fill when OR-downsampling consumes every boundary texel', () => {
    const layer = rasterLayer(6, 6);
    const source = pixelsWith(6, 6, (x, y) => [x, y, x + y, 255]);
    const entries: Record<number, number> = {};

    for (const y of [0, 2, 4]) {
      for (const x of [0, 2, 4]) {
        entries[y * 6 + x] = 1;
      }
    }

    const selection = selectionWith(6, 6, entries);
    const calls: Array<{ image: CarveImage; mask: Uint8Array }> = [];
    const result = fillSelectionRegion(layer, source, selection, { margin: () => 1, cap: 3 }, (image, mask) => {
      calls.push({ image, mask: mask.slice() });
      return image;
    });

    expect(result).toMatchObject({ rect: { x: 0, y: 0, w: 5, h: 5 } });
    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call).toBeDefined();
    if (!call) return;
    expect({ width: call.image.width, height: call.image.height }).toEqual({ width: 6, height: 6 });
    expect(call.mask.reduce((sum, value) => sum + value, 0)).toBe(9);
    expect([0, 2, 4, 12, 14, 16, 24, 26, 28].map((index) => call.mask[index])).toEqual(new Array(9).fill(1));
  });

  it('returns the precise refusal reason before invoking a fill that cannot succeed', () => {
    const layer3 = rasterLayer(3, 3);
    const source3 = pixelsWith(3, 3, () => [10, 20, 30, 255]);
    const layer2 = rasterLayer(2, 2);
    const source2 = pixelsWith(2, 2, () => [10, 20, 30, 255]);
    const cases = [
      {
        layer: layer3,
        source: source3,
        selection: selectionWith(3, 3, {}),
        message: 'Make a selection first.',
      },
      {
        layer: layer3,
        source: source3,
        selection: selectionWith(10, 10, { 99: 1 }),
        message: 'The selection does not overlap the active layer.',
      },
      {
        layer: layer3,
        source: source3,
        selection: selectionWith(3, 3, { 4: 0.5 }),
        message: 'No selected pixels on the active layer.',
      },
      {
        layer: layer2,
        source: source2,
        selection: selectionWith(2, 2, { 0: 1 }),
        message: 'Selection is too small for this fill.',
      },
      {
        layer: layer3,
        source: source3,
        selection: selectionWith(3, 3, { 0: 1, 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 1, 8: 1 }),
        message: 'This fill needs surrounding pixels to sample from.',
      },
    ];
    let fillCalls = 0;
    const fill: RegionFillFn = (image) => {
      fillCalls += 1;
      return image;
    };

    for (const scenario of cases) {
      expect(fillSelectionRegion(
        scenario.layer,
        scenario.source,
        scenario.selection,
        { margin: () => 0, cap: 100 },
        fill,
      )).toEqual({ skip: { message: scenario.message, tone: 'info' } });
    }
    expect(fillCalls).toBe(0);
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
