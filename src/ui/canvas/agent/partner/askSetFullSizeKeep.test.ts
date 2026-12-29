import { afterEach, describe, expect, it, vi } from 'vitest';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { Compositor } from '@/engine/Compositor';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { applyAskSetFullSizeToActiveDocument, ASK_SET_SUBJECT_NOT_SEPARATED } from './askSetFullSizeKeep';

const white = { rgb: [255, 255, 255] as const, hex: '#ffffff', label: 'White', transparent: false, frameSubject: true, margin: 0.08, shadow: 'keep' as const };

describe('set Keep at full size', () => {
  const initial = useEditorStore.getState();
  afterEach(() => useEditorStore.setState(initial, true));

  it('refuses a background replacement with no matte and writes no History', async () => {
    const layer = createRasterLayer({ name: 'Photo', width: 8, height: 8 });
    const document = createDocument({ name: 'Photo', width: 8, height: 8, layers: [layer] });
    useEditorStore.setState({ document });
    const depth = useEditorStore.getState().history.undoStack.length;
    await expect(applyAskSetFullSizeToActiveDocument({} as Compositor, {
      label: 'White background', operations: [], backgroundFill: white, cutout: null,
    })).rejects.toThrow(ASK_SET_SUBJECT_NOT_SEPARATED);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth);
  });

  it('leaves a replacement document untouched if it arrives during regional tone preparation', async () => {
    const document = createDocument({ name: 'Photo', width: 8, height: 8 });
    const replacement = createDocument({ name: 'Another photo', width: 8, height: 8 });
    useEditorStore.setState({ document });
    const ensureLayerSourceTexture = vi.fn();
    const renderer = {
      captureCompositeSample: () => ({ width: 8, height: 8, data: new Uint8Array(256).fill(125) }),
      resources: { ensureLayerSourceTexture, dispose: vi.fn() }, uploadMaskDataTopDown: vi.fn(), invalidate: vi.fn(),
    } as unknown as Compositor;
    const keep = applyAskSetFullSizeToActiveDocument(renderer, {
      label: 'Product tone', operations: [],
      toneAdjustment: { id: 'product', regional: true, identity: false, exposureEv: 0.25, wbGains: [1, 1, 1] },
    });
    useEditorStore.setState({ document: replacement });
    expect(await keep).toBeNull();
    expect(ensureLayerSourceTexture).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(replacement);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});

describe('square catalogue publication', () => {
  const initial = useEditorStore.getState();
  afterEach(() => useEditorStore.setState(initial, true));

  function setup() {
    const width = 120, height = 80;
    const layer = createRasterLayer({ name: 'Photo', width, height });
    const document = createDocument({ name: 'Photo', width, height, layers: [layer] });
    const data = new Uint8Array(width * height * 4), alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const subject = x >= 10 && x < 30 && y >= 12 && y < 52;
      data.set(subject ? [100, 40, 30, 255] : [255, 255, 255, 255], (y * width + x) * 4);
      alpha[y * width + x] = subject ? 255 : 0;
    }
    const uploads: { id: string; width: number; height: number; pixels: Uint8Array }[] = [];
    const uploadMaskDataTopDown = vi.fn();
    const renderer = {
      readCompositePixelsSrgb: () => ({ width, height, data }),
      captureCompositeSample: () => ({ width, height, data }),
      uploadPixelsToLayer: (id: string, w: number, h: number, pixels: Uint8Array) => { uploads.push({ id, width: w, height: h, pixels: pixels.slice() }); },
      uploadMaskDataTopDown,
      resources: { ensureLayerSourceTexture: vi.fn(), dispose: vi.fn() },
      invalidate: () => undefined,
    } as unknown as Compositor;
    const cutout = { workingWidth: width, workingHeight: height, workingAlpha: alpha, seed: null, seedGrid: null,
      details: null, hasFace: false, matteConfidence: 'high' as const, sourceBorderContact: 0 };
    useEditorStore.getState().setDocument(document);
    return { document, renderer, cutout, uploads, data, uploadMaskDataTopDown };
  }

  it('keeps a cutout using its native fractional alpha and undoes in one step', async () => {
    const { document, renderer, cutout, uploads, data } = setup();
    for (let i = 0; i < cutout.workingAlpha.length; i += 1) data[i * 4 + 3] = cutout.workingAlpha[i]!;
    const edge = (12 * document.width + 10) * 4;
    data[edge + 3] = 96;

    const after = await applyAskSetFullSizeToActiveDocument(renderer, {
      label: 'White background', operations: [], backgroundFill: { ...white, frameSubject: false, shadow: 'none' },
      cutout: { ...cutout, sourceAlphaCutout: true },
    });
    expect(after?.layers).toHaveLength(2);
    expect([...uploads[0]!.pixels.slice(edge, edge + 4)]).toEqual([
      ...[100, 40, 30].map(channel => Math.round(linearToSrgbChannel(
        (96 * srgbToLinearChannel(channel / 255) + 159) / 255,
      ) * 255)),
      255,
    ]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  const seenThrough = (document: Document, pixels: ReadonlyMap<string, Uint8Array>) => {
    const out = new Uint8Array(document.width * document.height * 4);
    for (const layer of document.layers) {
      const top = layer.visible ? pixels.get(layer.id) : undefined;
      if (top) for (let i = 0; i < out.length; i += 4) {
        // Every pixel these tests stack is either clear or solid, so the top solid one is what shows.
        if (top[i + 3]! > 0) out.set(top.subarray(i, i + 4), i);
      }
    }
    return out;
  };

  it('keeps a removed background clear, with the original hidden below it, and one Undo shows it again', async () => {
    const { document: photo, renderer, cutout, uploads, data } = setup();
    const notes = { ...createRasterLayer({ name: 'Notes', width: photo.width, height: photo.height }), visible: false };
    const document = { ...photo, layers: [...photo.layers, notes] };
    useEditorStore.getState().setDocument(document);
    const transparent = { ...white, label: 'Transparent', transparent: true, frameSubject: false, shadow: 'none' as const };
    const after = await applyAskSetFullSizeToActiveDocument(renderer, {
      label: 'Background removed', operations: [{ kind: 'exposure', exposureMilliEv: 100 }], backgroundFill: transparent, cutout,
    });
    const pixels = new Map([[document.layers[0]!.id, data], [uploads[0]!.id, uploads[0]!.pixels]]);
    const kept = seenThrough(after!, pixels);
    expect(kept[3]).toBe(0);
    expect(kept[(30 * photo.width + 20) * 4 + 3]).toBe(255);
    expect(kept.filter((_, i) => i % 4 === 3)).toEqual(uploads[0]!.pixels.filter((_, i) => i % 4 === 3));

    expect(after!.layers.map(layer => [layer.name, layer.visible])).toEqual(
      [['Photo', false], ['Notes', false], ['Cutout', true], ['Background removed', true]]);
    expect(after!.layers[0]).toEqual({ ...document.layers[0], visible: false });
    expect(after!.layers[1]).toBe(notes);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers.map(layer => layer.visible)).toEqual([false, false, true, true]);
  });

  it.each([
    ['new backdrop', { ...white, rgb: [40, 90, 160] as const, hex: '#285aa0', label: 'Blue', frameSubject: false, shadow: 'none' as const }],
    ['new backdrop with the shadow kept', { ...white, frameSubject: false }],
    ['framed new backdrop', { ...white, frameShape: 'square' as const, frameToShorterSide: true, margin: 0.1 }],
  ])('%s covers every pixel of the original, which stays as it was', async (_name, backgroundFill) => {
    const { document, renderer, cutout, uploads } = setup();
    const after = await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Backdrop', operations: [], backgroundFill, cutout });
    expect(after!.layers[0]).toBe(document.layers[0]);
    expect(uploads[0]!.pixels.every((value, i) => i % 4 !== 3 || value === 255)).toBe(true);
  });

  it('changes frame size and pixels with exactly one Keep and restores the original document on Undo', async () => {
    const { document, renderer, cutout, uploads, data } = setup();
    const source = data.slice();
    const after = await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Square catalogue',
      operations: [{ kind: 'exposure', exposureMilliEv: 100 }],
      backgroundFill: { ...white, frameShape: 'square', frameToShorterSide: true, margin: 0.1 }, cutout });
    expect([after?.width, after?.height]).toEqual([50, 50]);
    expect(after?.layers[0]).toBe(document.layers[0]);
    expect(after?.layers.at(-1)?.type).toBe('adjustment');
    expect(uploads).toHaveLength(1);
    expect([uploads[0]!.width, uploads[0]!.height, uploads[0]!.pixels.length]).toEqual([50, 50, 50 * 50 * 4]);
    expect(data).toEqual(source);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.width).toBe(50);
    expect(uploads[1]!.pixels).toEqual(uploads[0]!.pixels);
  });

  it('takes saved selections along with a crop, and with a product laid anew in its frame', async () => {
    const { document, renderer, cutout, data } = setup();
    const { height, width } = document, saved = () => useEditorStore.getState().savedSelections[document.id]![0]!;
    // What covers the product, so that where it lies can be read from the picture.
    const mask = Float32Array.from({ length: width * height }, (_, at) => Number(data[at * 4]! < 128));
    useEditorStore.getState().applySelection(createSelectionFromNormalizedMask(width, height, mask), 'replace', 'Select');
    useEditorStore.getState().saveActiveSelection('Product');
    useEditorStore.getState().selectNone();
    const { bounds } = saved();
    const cut = await applyAskSetFullSizeToActiveDocument({ ...renderer, invalidate: () => undefined } as unknown as Compositor, { label: 'Crop', geometrySize: { width, height },
      operations: [{ kind: 'crop', leftPixels: 10, topPixels: 0, rightPixels: 0, bottomPixels: 0, aspectWidth: width - 10, aspectHeight: height }] });
    expect(saved()).toMatchObject({ width: cut!.width, height: cut!.height, bounds: { ...bounds, x: bounds.x - 10 } });
    useEditorStore.getState().undo();
    const framed = await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Square', operations: [],
      backgroundFill: { ...white, frameToShorterSide: true, frameSize: { width: 1000, height: 1000 } }, cutout });
    const { bounds: now } = saved();
    expect(framed!.width).toBe(1000);
    expect(Math.abs(now.x * 2 + now.w - 1000)).toBeLessThan(40);
    expect(Math.max(now.w, now.h)).toBeGreaterThan(780);
  });

  it('uses the requested pixel grid through inspection, full-size Keep and exact Undo', async () => {
    const { document, renderer, cutout, data, uploads } = setup();
    const request = { label: 'Exact catalogue size', operations: [],
      backgroundFill: { ...white, frameToShorterSide: true, frameSize: { width: 1000, height: 1000 } }, cutout };
    const original = data.slice();
    const { renderAskSetInspectionPair } = await import('./askSetFullSizeKeep');
    const pair = await renderAskSetInspectionPair(renderer, document, request);
    expect([pair.width, pair.height]).toEqual([1000, 1000]);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const after = await applyAskSetFullSizeToActiveDocument(renderer, request);
    expect(after).toMatchObject({ width: 1000, height: 1000 });
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.pixels.slice(0, 4)).toEqual(new Uint8Array([255, 255, 255, 255]));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    expect(data).toEqual(original);
  });

  it('keeps the framed subject correction as a masked adjustment above the replacement backdrop', async () => {
    const { document, renderer, cutout, uploadMaskDataTopDown } = setup();
    const after = await applyAskSetFullSizeToActiveDocument(renderer, {
      label: 'Square catalogue', operations: [],
      backgroundFill: { ...white, frameShape: 'square', frameToShorterSide: true, margin: 0.1 }, cutout,
      toneAdjustment: {
        id: 'product', regional: true, identity: false, exposureEv: 0.25, wbGains: [1, 1, 1],
        backdrop: { identity: false, exposureEv: -0.25, wbGains: [1, 1, 1] },
      },
    });
    expect(after?.layers.slice(1).map(layer => [layer.type, layer.hasMask])).toEqual([['raster', false], ['adjustment', true]]);
    expect(uploadMaskDataTopDown).toHaveBeenCalledOnce();
    const coverage = uploadMaskDataTopDown.mock.calls[0]![3] as Float32Array;
    expect(coverage[0]).toBe(0);
    expect(coverage[25 * 50 + 25]).toBe(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
  });

  it('inspects the changed frame without publishing a document or History command', async () => {
    const { document, renderer, cutout, uploads } = setup();
    const { renderAskSetInspectionPair } = await import('./askSetFullSizeKeep');
    const pair = await renderAskSetInspectionPair(renderer, document, { label: 'Square catalogue', operations: [],
      backgroundFill: { ...white, frameShape: 'square', frameToShorterSide: true, margin: 0.1 }, cutout });
    expect([pair.width, pair.height, pair.beforeWidth, pair.beforeHeight]).toEqual([50, 50, 120, 80]);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(uploads).toHaveLength(0);
  });
});

it('refuses uncertain framing at Keep while leaving its original available for inspection', async () => {
  const initial = useEditorStore.getState();
  try {
    const width = 120, height = 80;
    const layer = createRasterLayer({ name: 'Photo', width, height });
    const document = createDocument({ name: 'Photo', width, height, layers: [layer] });
    const data = new Uint8Array(width * height * 4).fill(255);
    const workingAlpha = new Uint8Array(width * height);
    for (let y = 12; y < 52; y += 1) for (let x = 10; x < 30; x += 1) {
      data.set([100, 40, 30, 255], (y * width + x) * 4);
      workingAlpha[y * width + x] = 255;
    }
    useEditorStore.getState().setDocument(document);
    const renderer = {
      readCompositePixelsSrgb: () => ({ width, height, data }),
      captureCompositeSample: () => ({ width, height, data }),
      uploadPixelsToLayer: () => undefined,
      invalidate: () => undefined,
    } as unknown as Compositor;
    const request = { label: 'Square catalogue', operations: [], backgroundFill: {
      ...white, frameShape: 'square' as const, frameToShorterSide: true, margin: 0.1,
    }, cutout: { workingWidth: width, workingHeight: height, workingAlpha, seed: null, seedGrid: null,
      details: null, hasFace: false, matteConfidence: 'low' as const, sourceBorderContact: 0 } };
    const { renderAskSetInspectionPair } = await import('./askSetFullSizeKeep');
    const pair = await renderAskSetInspectionPair(renderer, document, request);
    expect([pair.width, pair.height]).toEqual([120, 80]);
    expect(pair.afterPng).toEqual(pair.beforePng);
    await expect(applyAskSetFullSizeToActiveDocument(renderer, request)).rejects.toThrow();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  } finally { useEditorStore.setState(initial, true); }
});
