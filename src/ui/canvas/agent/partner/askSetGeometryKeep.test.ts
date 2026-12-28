import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import type { CreativeAssignmentOperationValueV1 as Operation } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { loadProjectDocumentComposite, loadProjectDocumentSnapshot, saveProjectDocumentSnapshotDetailed } from '@/lib/library/projectDocuments';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { proposeSureAutoLevel } from '@/tools/surePerspective';
import { straightenTenths } from '@/tools/sureStraighten';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
import { askSetFrame, cutAskSetFrame } from './askSetFrame';
import { applyAskSetFullSizeToActiveDocument, renderAskSetInspectionPair } from './askSetFullSizeKeep';
import { analyzeSetTileInWorker, renderSetTilePreviewInWorker } from './askSetWorkerOps';

const crop = (leftPixels: number, topPixels: number, rightPixels: number, bottomPixels: number, aspectWidth = 1, aspectHeight = 1): Operation =>
  ({ kind: 'crop', leftPixels, topPixels, rightPixels, bottomPixels, aspectWidth, aspectHeight, outputSquarePixels: 0 } as Operation);
const turn = (angleMillidegrees: number): Operation => ({ kind: 'straighten', angleMillidegrees });

/** A photo whose every pixel says where it came from, so a crop one pixel off never compares equal. */
function photo(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set([x, y, (x * 7 + y * 13) % 256, 255], (y * width + x) * 4);
  return data;
}

/** Draws the one photo layer where the document places it: the compositor's read, for documents of one raster layer. */
function compositeOf(document: Document, source: Uint8Array) {
  const layer = document.layers[0]!;
  const { w, h } = layer.size;
  const data = new Uint8Array(document.width * document.height * 4);
  const cos = Math.cos(-layer.rotation), sin = Math.sin(-layer.rotation);
  for (let y = 0; y < document.height; y += 1) for (let x = 0; x < document.width; x += 1) {
    const dx = x + 0.5 - (layer.offset.x + w / 2), dy = y + 0.5 - (layer.offset.y + h / 2);
    const sx = Math.floor((dx * cos - dy * sin) + w / 2), sy = Math.floor((dx * sin + dy * cos) + h / 2);
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
    data.set(source.subarray((sy * w + sx) * 4, (sy * w + sx) * 4 + 4), (y * document.width + x) * 4);
  }
  return { width: document.width, height: document.height, data };
}

const initial = useEditorStore.getState();
beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => { useEditorStore.setState(initial, true); vi.unstubAllGlobals(); });

function open(width = 120, height = 80) {
  const source = photo(width, height);
  const layer = createRasterLayer({ name: 'Photo', width, height });
  const document = createDocument({ name: 'Photo', width, height, layers: [layer] });
  const uploads = vi.fn();
  const renderer = {
    readCompositePixelsSrgb: (doc: Document) => compositeOf(doc, source),
    captureCompositeSample: (doc: Document) => compositeOf(doc, source),
    uploadPixelsToLayer: uploads, uploadMaskDataTopDown: uploads,
    resources: { ensureLayerSourceTexture: vi.fn(), dispose: vi.fn() }, invalidate: () => undefined,
  } as unknown as Compositor;
  useEditorStore.getState().setDocument(document);
  return { document, source, renderer, uploads };
}

const draftOf = async (source: Uint8Array, document: Document, operations: readonly Operation[]) => {
  const preview = await renderSetTilePreviewInWorker({ width: document.width, height: document.height, rgba: source, matteConfidence: 'none',
    sourceBorderContact: 0, operations, geometrySize: document, previewMaxEdge: 320 });
  return decodePngPixels(preview.afterPng);
};
const store = (document: Document, source: Uint8Array) => saveProjectDocumentSnapshotDetailed({ document, composite: compositeOf(document, source),
  readLayerPixels: () => ({ width: document.layers[0]!.sourceSize.w, height: document.layers[0]!.sourceSize.h, data: source }) });

describe('a set draft’s crop, from the tile to the stored photo', () => {
  it.each([
    ['square on the middle', crop(20, 0, 20, 0), [80, 80]],
    ['square on a product at the left', crop(4, 0, 36, 0), [80, 80]],
    ['4:5', crop(28, 0, 28, 0, 4, 5), [64, 80]],
  ] as const)('keeps exactly the pixels the draft showed: %s', async (_name, operation, size) => {
    const { document, source, renderer, uploads } = open();
    const draft = await draftOf(source, document, [operation]);
    expect([draft.width, draft.height]).toEqual(size);

    const pair = await renderAskSetInspectionPair(renderer, document, { label: 'Crop', operations: [operation], geometrySize: document });
    expect(await decodePngPixels(pair.afterPng)).toEqual(draft);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    const after = (await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Crop', operations: [operation], geometrySize: document }))!;
    expect([after.width, after.height]).toEqual(size);
    // A crop moves the photo under a smaller frame: its own pixels are never rewritten.
    expect(uploads).not.toHaveBeenCalled();
    expect(after.layers).toHaveLength(1);
    expect(after.layers[0]!.sourceSize).toEqual(document.layers[0]!.sourceSize);

    const saved = await store(after, source);
    const stored = (await loadProjectDocumentComposite(saved.tileDocumentId))!;
    expect([stored.width, stored.height]).toEqual(size);
    expect(Buffer.from(stored.data).equals(Buffer.from(draft.data))).toBe(true);

    // One Keep, one Undo, and the photo's stored bytes come back whole.
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const restored = (await loadProjectDocumentComposite((await store(useEditorStore.getState().document!, source)).tileDocumentId))!;
    expect(Buffer.from(restored.data).equals(Buffer.from(source))).toBe(true);
    useEditorStore.getState().redo();
    expect(compositeOf(useEditorStore.getState().document!, source).data).toEqual(draft.data);
  });

  it('stores the whole photo beside the cropped frame, so the crop is never a loss of pixels', async () => {
    const { document, source, renderer } = open();
    const after = (await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Crop', operations: [crop(20, 0, 20, 0)] }))!;
    const saved = await saveProjectDocumentSnapshotDetailed({ document: after, fidelity: 'editable', composite: compositeOf(after, source),
      readLayerPixels: () => ({ width: 120, height: 80, data: source }) });
    const loaded = (await loadProjectDocumentSnapshot(saved.tileDocumentId))!;
    expect([loaded.document.width, loaded.document.height]).toEqual([80, 80]);
    expect(Buffer.from([...loaded.layerPixels.values()][0]!.data).equals(Buffer.from(source))).toBe(true);
    expect(document.width).toBe(120);
  });

  it('measures the lean of each photo as Crop\'s Auto does, and none where a pen lies askew', async () => {
    const drawn = (dark: (dx: number, dy: number) => boolean) => {
      const data = new Uint8Array(240 * 160 * 4).fill(255);
      for (let i = 0; i < 240 * 160; i += 1) data.fill(dark(i % 240 - 120, Math.floor(i / 240) - 80) ? 60 : 240, i * 4, i * 4 + 3);
      return data;
    };
    const leanOf = async (rgba: Uint8Array) => (await analyzeSetTileInWorker({ tileId: 'tile', width: 240, height: 160, rgba, measureGeometry: true })).geometry!.straighten;
    const horizon = drawn((dx, dy) => dy > dx * Math.tan(2.6 * Math.PI / 180));
    expect(await leanOf(horizon)).toEqual({ confident: true,
      angleMillidegrees: straightenTenths(proposeSureAutoLevel({ width: 240, height: 160, data: horizon })!.angle) * 100 });
    const cos = Math.cos(8 * Math.PI / 180), sin = Math.sin(8 * Math.PI / 180);
    expect(await leanOf(drawn((dx, dy) => Math.abs(dx * cos + dy * sin) < 70 && Math.abs(dy * cos - dx * sin) < 6))).toEqual({ confident: false });
  });

  it('turns and trims a photo as one step, with the draft and the kept frame in the same place', async () => {
    const { document, source, renderer, uploads } = open();
    const operations = [turn(3000), crop(20, 0, 20, 0)];
    const draft = await draftOf(source, document, operations);
    const after = (await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Straighten', operations, geometrySize: document }))!;
    expect([after.width, after.height]).toEqual([draft.width, draft.height]);
    const kept = compositeOf(after, source);
    // The draft blends neighbors where this stand-in compositor picks the nearest: the same place reads within one pixel's step.
    let worst = 0, empty = 0;
    for (let i = 0; i < kept.data.length; i += 4) {
      if (kept.data[i + 3] !== 255 || draft.data[i + 3] !== 255) empty += 1;
      worst = Math.max(worst, Math.abs(kept.data[i]! - draft.data[i]!), Math.abs(kept.data[i + 1]! - draft.data[i + 1]!));
    }
    expect(empty).toBe(0);
    expect(worst).toBeLessThanOrEqual(1);
    expect(uploads).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
  });

  it('lays an adjustment asked for with the crop over the cropped photo, still in one step', async () => {
    const { document, renderer } = open();
    const after = (await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Crop and brighten',
      operations: [crop(20, 0, 20, 0), { kind: 'exposure', exposureMilliEv: 300 }] }))!;
    expect(after.layers.map(layer => layer.type)).toEqual(['raster', 'adjustment']);
    expect([after.width, after.height]).toEqual([80, 80]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
  });

  it('writes nothing for a crop that keeps the whole photo', async () => {
    const { document, renderer } = open(80, 80);
    expect(await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Crop', operations: [crop(0, 0, 0, 0)] })).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses a photo whose mask the crop would have to redraw, and leaves it and its History alone', async () => {
    const { document, renderer } = open();
    const masked = { ...document, layers: [...document.layers, { ...createAdjustmentLayer({ name: 'Tone', width: 120, height: 80, effects: [] }), hasMask: true }] };
    useEditorStore.getState().setDocument(masked);
    const before = useEditorStore.getState().document;
    await expect(applyAskSetFullSizeToActiveDocument(renderer, { label: 'Crop', operations: [crop(20, 0, 20, 0)] }))
      .rejects.toThrow(ASK_SET_REVIEW_COPY.noteCropRefused);
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  const refuses = async (document: Document, renderer: Compositor, request: { operations: readonly Operation[]; geometrySize?: { width: number; height: number } }) => {
    useEditorStore.getState().setDocument(document);
    const before = useEditorStore.getState().document;
    await expect(applyAskSetFullSizeToActiveDocument(renderer, { label: 'Crop', ...request })).rejects.toThrow(ASK_SET_REVIEW_COPY.noteCropRefused);
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  };

  it('refuses a photo whose own vignette or speckle the smaller frame would lay out again, but not one with a plain tone look', async () => {
    const { document, renderer } = open();
    const look = (type: string) => createAdjustmentLayer({ name: type, width: 120, height: 80, effects: [{ id: type, type, enabled: true, params: {} } as never] });
    const operations = [crop(20, 0, 20, 0)];
    await refuses({ ...document, layers: [...document.layers, look('vignette')] }, renderer, { operations });
    await refuses({ ...document, layers: [{ ...document.layers[0]!, blendMode: 'dissolve' }] }, renderer, { operations });
    const toned = { ...document, layers: [...document.layers, look('exposure'), { ...look('vignette'), visible: false }] };
    useEditorStore.getState().setDocument(toned);
    const after = (await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Crop', operations }))!;
    expect(after.layers.map(layer => [layer.size.w, layer.size.h])).toEqual([[120, 80], [80, 80], [80, 80]]);
  });

  it('refuses a photo that opens in another shape than its draft was read in, and a size this device cannot draw', async () => {
    const { document, renderer } = open();
    await refuses(document, renderer, { operations: [crop(0, 20, 0, 20)], geometrySize: { width: 80, height: 120 } });
    await refuses(document, { ...renderer, caps: { maxTextureSize: 4096 } } as unknown as Compositor,
      { operations: [{ ...crop(20, 0, 20, 0), outputSquarePixels: 8000 } as Operation] });
  });

  it('cuts a smaller version of an odd-sized photo where the full photo was reviewed', async () => {
    const { renderer } = open(101, 67);
    const after = (await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Crop', operations: [crop(100, 0, 236, 0)], geometrySize: { width: 1005, height: 669 } }))!;
    expect([after.width, after.height]).toEqual([67, 67]);
    expect(after.layers[0]!.offset).toEqual({ x: -10, y: 0 });
  });

  it('moves every layer with the frame, hidden and off-canvas ones too, and keeps the pixels of each', async () => {
    const { document, renderer, uploads } = open();
    const logo = { ...createRasterLayer({ name: 'Logo', width: 30, height: 10 }), offset: { x: -12, y: 75 }, hasMask: true };
    const hidden = { ...createRasterLayer({ name: 'Hidden', width: 200, height: 160 }), offset: { x: 5, y: -40 }, visible: false };
    const layered = { ...document, layers: [...document.layers, logo, hidden] };
    useEditorStore.getState().setDocument(layered);
    const before = useEditorStore.getState().document!;
    const after = (await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Crop', operations: [crop(23, 1, 18, 0)] }))!;
    expect([after.width, after.height]).toEqual([79, 79]);
    expect(after.layers.map(layer => layer.offset)).toEqual([{ x: -23, y: -1 }, { x: -35, y: 74 }, { x: -18, y: -41 }]);
    expect(after.layers.map(layer => layer.sourceSize)).toEqual(layered.layers.map(layer => layer.sourceSize));
    expect(uploads).not.toHaveBeenCalled();
    // A second request on top is a step of its own: each Undo takes back one.
    await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Warm', operations: [{ kind: 'exposure', exposureMilliEv: 300 }] });
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(3);
    expect(useEditorStore.getState().document!.width).toBe(79);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('still refuses a crop together with a new background', async () => {
    const { document, renderer } = open();
    await expect(applyAskSetFullSizeToActiveDocument(renderer, { label: 'Both', operations: [crop(20, 0, 20, 0)],
      backgroundFill: { rgb: [255, 255, 255], hex: '#ffffff', label: 'White', transparent: false, frameSubject: false, margin: 0.08, shadow: 'keep' },
      cutout: { workingWidth: 120, workingHeight: 80, workingAlpha: new Uint8Array(9600).fill(255), seed: null, seedGrid: null, details: null, hasFace: false,
        matteConfidence: 'high', sourceBorderContact: 0 },
    })).rejects.toThrow('Unsupported adjustment in set draft.');
    expect(useEditorStore.getState().document).toBe(document);
  });
});

describe('the one frame a draft, its 100% view and Keep cut', () => {
  it('places a crop measured on the full photo in the same part of a smaller copy', () => {
    const operations = [crop(1000, 0, 200, 0)];
    expect(askSetFrame({ width: 3000, height: 1800 }, operations)).toMatchObject({ x: 1000, y: 0, width: 1800, height: 1800 });
    expect(askSetFrame({ width: 300, height: 180 }, operations, { width: 3000, height: 1800 })).toMatchObject({ x: 100, y: 0, width: 180, height: 180 });
  });
  it('is square to the pixel at every size', () => {
    for (const width of [301, 333, 767, 1499]) {
      const frame = askSetFrame({ width, height: Math.round(width * 2 / 3) }, [crop(500, 0, 500, 0)], { width: 3000, height: 2000 })!;
      expect(frame.width).toBe(frame.height);
    }
  });
  it('is nothing for a photo left whole', () => {
    expect(askSetFrame({ width: 90, height: 60 }, [])).toBeNull();
    expect(askSetFrame({ width: 90, height: 90 }, [crop(0, 0, 0, 0)])).toBeNull();
  });
  it('copies an unturned frame exactly', () => {
    const cut = cutAskSetFrame(photo(6, 4), { width: 6, height: 4 }, { kind: 'crop', x: 2, y: 1, width: 3, height: 2 });
    expect([cut.width, cut.height, ...cut.data.slice(0, 2), ...cut.data.slice(-4, -2)]).toEqual([3, 2, 2, 1, 4, 2]);
  });
});
