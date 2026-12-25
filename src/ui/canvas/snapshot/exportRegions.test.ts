import { describe, expect, it } from 'vitest';

import type { Compositor, ReadbackPixels, ReadbackPixels16 } from '@/engine/Compositor';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask, type Selection } from '@/model/Selection';

import {
  scopedExportPixels,
  scopedExportPixelsAsync,
  selectedLayerPixelsToClipboardBuffer,
} from './exportRegions';
import { scopedExportPixels16 } from './exportRegions16';

type Rgba = readonly [number, number, number, number];

function rgba8(pixels: readonly Rgba[]): Uint8Array {
  return new Uint8Array(pixels.flatMap((pixel) => [...pixel]));
}

function rgba16(pixels: readonly Rgba[]): Uint16Array {
  return new Uint16Array(pixels.flatMap((pixel) => [...pixel]));
}

function selectionWith(
  width: number,
  height: number,
  entries: Readonly<Record<number, number>>,
  bounds?: Selection['bounds'],
): Selection {
  const data = new Float32Array(width * height);

  for (const [index, value] of Object.entries(entries)) {
    data[Number(index)] = value;
  }

  const selection = createSelectionFromMask(width, height, data);
  return bounds === undefined ? selection : { ...selection, bounds };
}

function compositorPort({
  read8 = () => {
    throw new Error('Unexpected 8-bit composite read.');
  },
  read16 = () => {
    throw new Error('Unexpected 16-bit composite read.');
  },
}: {
  read8?: (document: EditorDocument) => ReadbackPixels;
  read16?: (document: EditorDocument) => ReadbackPixels16;
}): Compositor {
  return {
    readCompositePixelsSrgb: read8,
    readCompositePixelsSrgb16: read16,
  } as unknown as Compositor;
}

function transparentGrid16(width: number, height: number): Uint16Array {
  const pixels: Rgba[] = [];

  for (let index = 0; index < width * height; index += 1) {
    pixels.push([index, 100 + index, 200 + index, 0]);
  }

  return rgba16(pixels);
}

describe('selectedLayerPixelsToClipboardBuffer', () => {
  const source = {
    width: 2,
    height: 2,
    data: rgba8([
      [10, 20, 30, 40],
      [50, 60, 70, 80],
      [90, 100, 110, 120],
      [130, 140, 150, 160],
    ]),
  };

  it('maps the selected document region into source pixels and multiplies only alpha by coverage', () => {
    const layer = createRasterLayer({
      id: 'selected-layer',
      name: 'Selected layer',
      width: 2,
      height: 2,
      offset: { x: 1, y: 1 },
    });
    const selection = selectionWith(4, 4, {
      [1 * 4 + 1]: 0.5,
      [2 * 4 + 2]: 1,
    });

    const result = selectedLayerPixelsToClipboardBuffer(layer, source, selection);

    expect(result).toEqual({
      width: 2,
      height: 2,
      data: rgba8([
        [10, 20, 30, 20],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [130, 140, 150, 160],
      ]),
    });
  });

  it('matches full-source resampling when Cut reads only the intersecting source region', () => {
    const layer = createRasterLayer({ id: 'clipboard-region', name: 'Region', width: 2, height: 2 });
    const selection = selectionWith(2, 2, { 3: 0.5 });
    const bounded = { width: 1, height: 1, data: source.data.slice(12, 16) };
    expect(selectedLayerPixelsToClipboardBuffer(layer, bounded, selection, { x: 1, y: 1 }))
      .toEqual(selectedLayerPixelsToClipboardBuffer(layer, source, selection));
    expect(selectedLayerPixelsToClipboardBuffer(layer, source, null)).toBe(source);
  });

  it('uses the displayed fractional bounds and leaves samples beyond the source transparent', () => {
    const layer = createRasterLayer({
      id: 'fractional-layer',
      name: 'Fractional layer',
      width: 2,
      height: 2,
      offset: { x: 0.5, y: 0.5 },
    });

    const result = selectedLayerPixelsToClipboardBuffer(layer, source, null);

    expect(result).toEqual({
      width: 3,
      height: 3,
      data: rgba8([
        [10, 20, 30, 40],
        [50, 60, 70, 80],
        [0, 0, 0, 0],
        [90, 100, 110, 120],
        [130, 140, 150, 160],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
      ]),
    });
  });

  it('returns null for an empty selection or a selection disjoint from the layer', () => {
    const layer = createRasterLayer({
      id: 'bounded-layer',
      name: 'Bounded layer',
      width: 2,
      height: 2,
    });

    expect(selectedLayerPixelsToClipboardBuffer(layer, source, selectionWith(4, 4, {}))).toBeNull();
    expect(selectedLayerPixelsToClipboardBuffer(layer, source, selectionWith(4, 4, { 15: 1 }))).toBeNull();
  });
});

describe('document and selection export scopes', () => {
  it('passes the exact document and readback through for both document bit depths', () => {
    const document = createDocument({ name: 'Document scope', width: 2, height: 1 });
    const pixels8 = { width: 2, height: 1, data: rgba8([[1, 2, 3, 4], [5, 6, 7, 8]]) };
    const pixels16 = { width: 2, height: 1, data: rgba16([[101, 102, 103, 104], [105, 106, 107, 108]]) };
    let seen8: EditorDocument | null = null;
    let seen16: EditorDocument | null = null;
    const compositor = compositorPort({
      read8: (target) => {
        seen8 = target;
        return pixels8;
      },
      read16: (target) => {
        seen16 = target;
        return pixels16;
      },
    });

    expect(scopedExportPixels(compositor, document, 'document')).toBe(pixels8);
    expect(scopedExportPixels16(compositor, document, 'document')).toBe(pixels16);
    expect(seen8).toBe(document);
    expect(seen16).toBe(document);
  });

  it('clips fractional selection bounds and applies coverage to 8-bit and 16-bit alpha', () => {
    const base = createDocument({ name: 'Selection scope', width: 3, height: 2 });
    const selection = selectionWith(3, 2, { 0: 0.5, 1: 1 }, {
      x: -0.75,
      y: -0.25,
      w: 2.5,
      h: 1.1,
    });
    const document = { ...base, selection };
    const composite8 = {
      width: 3,
      height: 2,
      data: rgba8([
        [10, 11, 12, 13],
        [20, 21, 22, 23],
        [30, 31, 32, 33],
        [40, 41, 42, 43],
        [50, 51, 52, 53],
        [60, 61, 62, 63],
      ]),
    };
    const composite16 = {
      width: 3,
      height: 2,
      data: rgba16([
        [100, 101, 102, 1001],
        [200, 201, 202, 2002],
        [300, 301, 302, 3003],
        [400, 401, 402, 4004],
        [500, 501, 502, 5005],
        [600, 601, 602, 6006],
      ]),
    };
    const compositor = compositorPort({
      read8: () => composite8,
      read16: () => composite16,
    });

    expect(scopedExportPixels(compositor, document, 'selection')).toEqual({
      width: 2,
      height: 1,
      data: rgba8([[10, 11, 12, 7], [20, 21, 22, 23]]),
    });
    expect(scopedExportPixels16(compositor, document, 'selection')).toEqual({
      width: 2,
      height: 1,
      data: rgba16([[100, 101, 102, 501], [200, 201, 202, 2002]]),
    });
  });

  it('clears colour under unselected and fully faded selection pixels while soft edges keep their colour', () => {
    const base = createDocument({ name: 'Selection fringe', width: 4, height: 1 });
    // 0: unselected inside the bounds, 1: coverage so small the alpha rounds to 0,
    // 2: soft edge, 3: fully selected.
    const selection = selectionWith(4, 1, { 1: 0.001, 2: 0.5, 3: 1 }, { x: 0, y: 0, w: 4, h: 1 });
    const document = { ...base, selection };
    const composite8 = {
      width: 4,
      height: 1,
      data: rgba8([[240, 120, 60, 255], [200, 100, 50, 255], [30, 60, 90, 200], [11, 22, 33, 255]]),
    };
    const composite16 = {
      width: 4,
      height: 1,
      data: rgba16([[60000, 30000, 15000, 65535], [50000, 25000, 12000, 100], [3000, 6000, 9000, 40000], [1100, 2200, 3300, 65535]]),
    };
    const compositor = compositorPort({ read8: () => composite8, read16: () => composite16 });

    expect(scopedExportPixels(compositor, document, 'selection')).toEqual({
      width: 4,
      height: 1,
      data: rgba8([[0, 0, 0, 0], [0, 0, 0, 0], [30, 60, 90, 100], [11, 22, 33, 255]]),
    });
    expect(scopedExportPixels16(compositor, document, 'selection')).toEqual({
      width: 4,
      height: 1,
      data: rgba16([[0, 0, 0, 0], [0, 0, 0, 0], [3000, 6000, 9000, 20000], [1100, 2200, 3300, 65535]]),
    });
  });

  it('refuses selection export when the selection is missing or empty', () => {
    const withoutSelection = createDocument({ name: 'No selection', width: 2, height: 2 });
    const withEmptySelection = {
      ...withoutSelection,
      selection: selectionWith(2, 2, {}),
    };
    const compositor = compositorPort({});
    const message = 'Make a selection before exporting the selection.';

    expect(() => scopedExportPixels(compositor, withoutSelection, 'selection')).toThrowError(message);
    expect(() => scopedExportPixels16(compositor, withEmptySelection, 'selection')).toThrowError(message);
  });
});

describe('active-layer export scope', () => {
  it('isolates, shows, unclamps, and re-roots one hidden raster layer before cropping to opaque pixels', () => {
    const parent = createGroupLayer({ id: 'parent', name: 'Parent', width: 3, height: 2 });
    const clippingBase = createRasterLayer({
      id: 'clipping-base',
      name: 'Clipping base',
      width: 3,
      height: 2,
      parentId: parent.id,
    });
    const active = createRasterLayer({
      id: 'active',
      name: 'Active',
      width: 3,
      height: 2,
      parentId: parent.id,
      clipToBelow: true,
      visible: false,
    });
    const unrelated = createRasterLayer({ id: 'unrelated', name: 'Unrelated', width: 3, height: 2 });
    const selection = selectionWith(3, 2, { 0: 1 });
    const base = createDocument({
      name: 'Raster isolation',
      width: 3,
      height: 2,
      layers: [parent, clippingBase, active, unrelated],
      activeLayerId: active.id,
    });
    const document = { ...base, selection };
    const readback = {
      width: 3,
      height: 2,
      data: rgba8([
        [1, 2, 3, 0],
        [11, 12, 13, 5],
        [21, 22, 23, 0],
        [31, 32, 33, 0],
        [41, 42, 43, 0],
        [51, 52, 53, 9],
      ]),
    };
    const isolatedDocuments: EditorDocument[] = [];
    const compositor = compositorPort({
      read8: (target) => {
        isolatedDocuments.push(target);
        return readback;
      },
    });

    expect(document.layers.find((layer) => layer.id === active.id)?.clipToBelow).toBe(true);
    expect(scopedExportPixels(compositor, document, 'active-layer')).toEqual({
      width: 2,
      height: 2,
      data: rgba8([
        [11, 12, 13, 5],
        [21, 22, 23, 0],
        [41, 42, 43, 0],
        [51, 52, 53, 9],
      ]),
    });

    const isolated = isolatedDocuments[0];
    expect(isolated).toBeDefined();
    if (!isolated) return;
    expect(isolated.layers.map((layer) => layer.id)).toEqual([active.id]);
    expect(isolated.layers[0]).toMatchObject({ id: active.id, clipToBelow: false, parentId: null, visible: true });
    expect(isolated.activeLayerId).toBe(active.id);
    expect(isolated.selection).toBeNull();
    expect(isolated.revision).toBe(document.revision + 1_000_013);
  });

  it('keeps an active group and all descendants, then crops a transparent 16-bit readback to their geometry union', () => {
    const clippingBase = createRasterLayer({ id: 'root-base', name: 'Root base', width: 5, height: 4 });
    const activeGroup = createGroupLayer({
      id: 'active-group',
      name: 'Active group',
      width: 5,
      height: 4,
      clipToBelow: true,
    });
    const directRaster = createRasterLayer({
      id: 'direct-raster',
      name: 'Direct raster',
      width: 1,
      height: 1,
      offset: { x: 1.2, y: 1.2 },
      parentId: activeGroup.id,
    });
    const nestedGroup = createGroupLayer({
      id: 'nested-group',
      name: 'Nested group',
      width: 5,
      height: 4,
      parentId: activeGroup.id,
    });
    const nestedRaster = createRasterLayer({
      id: 'nested-raster',
      name: 'Nested raster',
      width: 2,
      height: 1,
      offset: { x: 3.2, y: 2.2 },
      parentId: nestedGroup.id,
    });
    const unrelated = createRasterLayer({ id: 'outside', name: 'Outside', width: 5, height: 4 });
    const base = createDocument({
      name: 'Group isolation',
      width: 5,
      height: 4,
      layers: [clippingBase, activeGroup, directRaster, nestedGroup, nestedRaster, unrelated],
      activeLayerId: activeGroup.id,
    });
    const document = { ...base, selection: selectionWith(5, 4, { 0: 1 }) };
    const readback = { width: 5, height: 4, data: transparentGrid16(5, 4) };
    const isolatedDocuments: EditorDocument[] = [];
    const compositor = compositorPort({
      read16: (target) => {
        isolatedDocuments.push(target);
        return readback;
      },
    });

    const result = scopedExportPixels16(compositor, document, 'active-layer');

    expect(result).toEqual({
      width: 4,
      height: 3,
      data: rgba16([
        [6, 106, 206, 0],
        [7, 107, 207, 0],
        [8, 108, 208, 0],
        [9, 109, 209, 0],
        [11, 111, 211, 0],
        [12, 112, 212, 0],
        [13, 113, 213, 0],
        [14, 114, 214, 0],
        [16, 116, 216, 0],
        [17, 117, 217, 0],
        [18, 118, 218, 0],
        [19, 119, 219, 0],
      ]),
    });

    const isolated = isolatedDocuments[0];
    expect(isolated).toBeDefined();
    if (!isolated) return;
    expect(isolated.layers.map((layer) => layer.id)).toEqual([
      activeGroup.id,
      directRaster.id,
      nestedGroup.id,
      nestedRaster.id,
    ]);
    expect(isolated.layers[0]).toMatchObject({ id: activeGroup.id, clipToBelow: false, parentId: null });
    expect(isolated.layers.find((layer) => layer.id === nestedRaster.id)?.parentId).toBe(nestedGroup.id);
    expect(isolated.selection).toBeNull();
    expect(isolated.revision).toBe(document.revision + 1_000_013);
  });

  it('falls back to a one-pixel export for a fully transparent group with no raster descendants', () => {
    const activeGroup = createGroupLayer({ id: 'empty-group', name: 'Empty group', width: 2, height: 2 });
    const document = createDocument({
      name: 'Empty group geometry',
      width: 2,
      height: 2,
      layers: [activeGroup],
      activeLayerId: activeGroup.id,
    });
    const readback = {
      width: 2,
      height: 2,
      data: rgba8([
        [9, 8, 7, 0],
        [6, 5, 4, 0],
        [3, 2, 1, 0],
        [12, 11, 10, 0],
      ]),
    };

    expect(scopedExportPixels(compositorPort({ read8: () => readback }), document, 'active-layer')).toEqual({
      width: 1,
      height: 1,
      data: rgba8([[9, 8, 7, 0]]),
    });
  });

  it('refuses active-layer export without an active layer or with an adjustment layer', () => {
    const withoutLayer = createDocument({ name: 'No active layer', width: 2, height: 2 });
    const adjustment = createAdjustmentLayer({
      id: 'adjustment',
      name: 'Adjustment',
      width: 2,
      height: 2,
      effects: [],
    });
    const adjustmentDocument = createDocument({
      name: 'Adjustment active',
      width: 2,
      height: 2,
      layers: [adjustment],
      activeLayerId: adjustment.id,
    });
    const compositor = compositorPort({});

    expect(() => scopedExportPixels(compositor, withoutLayer, 'active-layer'))
      .toThrowError('Select a layer before exporting the active layer.');
    expect(() => scopedExportPixels16(compositor, adjustmentDocument, 'active-layer'))
      .toThrowError('Adjustment layers need a backdrop and cannot be exported as standalone pixels.');
  });
});

describe('asynchronous export readback', () => {
  it('routes full-document async export through one pipelined readCompositePixelsSrgbAsync call with exactSpatialOps', async () => {
    const document = createDocument({ name: 'Big export', width: 11648, height: 8736, dpi: 72, layers: [] });
    const expected = { width: 11648, height: 8736, data: new Uint8Array([10, 20, 30, 255]) };
    const calls: Array<{ exactSpatialOps?: boolean; aborted: boolean }> = [];
    let regionCalls = 0;
    const compositor = {
      readCompositePixelsSrgbAsync: async (
        _document: EditorDocument,
        signal?: AbortSignal,
        options?: { readonly exactSpatialOps?: boolean },
      ) => {
        calls.push({ exactSpatialOps: options?.exactSpatialOps, aborted: signal?.aborted ?? false });
        return expected;
      },
      readCompositeRegionPixelsSrgbAsync: async () => {
        regionCalls += 1;
        return null;
      },
    } as unknown as Compositor;

    const result = await scopedExportPixelsAsync(compositor, document, 'document', () => true);
    expect(result).toBe(expected);
    expect(calls).toEqual([{ exactSpatialOps: true, aborted: false }]);
    expect(regionCalls).toBe(0);
  });

  it('aborts the pipelined async export signal cleanly when isCurrent() turns false mid-readback', async () => {
    const document = createDocument({ name: 'Aborted export', width: 4000, height: 3000, dpi: 72, layers: [] });
    let current = true;
    let sawAbort = false;
    const compositor = {
      readCompositePixelsSrgbAsync: (_document: EditorDocument, signal?: AbortSignal) => new Promise<ReadbackPixels | null>((resolve) => {
        signal?.addEventListener('abort', () => {
          sawAbort = true;
          resolve(null);
        }, { once: true });
        setTimeout(() => { current = false; }, 5);
      }),
    } as unknown as Compositor;

    await expect(scopedExportPixelsAsync(compositor, document, 'document', () => current)).rejects.toThrow('photo changed');
    expect(sawAbort).toBe(true);
  });

  it('assembles 2M-pixel fallback strips in order with exactSpatialOps when readCompositePixelsSrgbAsync is absent', async () => {
    const document = createDocument({ name: 'Export', width: 2048, height: 2500, dpi: 72, layers: [] });
    const starts: number[] = [];
    let exactDepth = 0;
    const exactSeen: boolean[] = [];
    const compositor = {
      withExactSpatialOps: <T,>(fn: () => T): T => {
        exactDepth += 1;
        try { return fn(); } finally { exactDepth -= 1; }
      },
      readCompositeRegionPixelsSrgbAsync: async (_document: EditorDocument, rect: { y: number; w: number; h: number }) => {
        exactSeen.push(exactDepth > 0);
        starts.push(rect.y);
        return { width: rect.w, height: rect.h, data: new Uint8Array(rect.w * rect.h * 4).fill(rect.y / 1024 + 1) };
      },
    } as unknown as Compositor;
    const result = await scopedExportPixelsAsync(compositor, document, 'document', () => true);
    expect(starts).toEqual([0, 1024, 2048]);
    expect(exactSeen).toEqual([true, true, true]);
    expect([result.data[0], result.data[2048 * 1024 * 4], result.data[2048 * 2048 * 4]]).toEqual([1, 2, 3]);
  });

  it('reads one layer on its own and trims it to its visible pixels', async () => {
    const base = createRasterLayer({ name: 'Photo', width: 6, height: 5 });
    const layer = createRasterLayer({ name: 'Logo', width: 6, height: 5 });
    const document = { ...createDocument({ name: 'Export', width: 6, height: 5, dpi: 72, layers: [base, layer] }), activeLayerId: layer.id };
    const compositor = { readCompositePixelsSrgbAsync: async (target: EditorDocument) => {
      expect(target.layers.map(({ id }) => id)).toEqual([layer.id]);
      const data = new Uint8Array(6 * 5 * 4);
      for (const [x, y] of [[4, 1], [2, 2], [3, 3]] as const) data.set([x, y, 0, 9], (y * 6 + x) * 4);
      return { width: 6, height: 5, data };
    } } as unknown as Compositor;
    const result = await scopedExportPixelsAsync(compositor, document, 'active-layer', () => true);
    expect([result.width, result.height]).toEqual([3, 3]);
    expect([...result.data.subarray(8, 12)]).toEqual([4, 1, 0, 9]);
    expect([...result.data.subarray(0, 4)]).toEqual([0, 0, 0, 0]);
  });

  it('refuses a source that changes between strips', async () => {
    const document = createDocument({ name: 'Export', width: 1024, height: 600, dpi: 72, layers: [] });
    let current = true;
    const compositor = { readCompositeRegionPixelsSrgbAsync: async () => {
      current = false;
      return { width: 1024, height: 600, data: new Uint8Array(1024 * 600 * 4) };
    } } as unknown as Compositor;
    await expect(scopedExportPixelsAsync(compositor, document, 'document', () => current)).rejects.toThrow('photo changed');
  });
});
