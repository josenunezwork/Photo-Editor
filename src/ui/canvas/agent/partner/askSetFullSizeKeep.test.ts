import { afterEach, describe, expect, it } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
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
    const renderer = {
      readCompositePixelsSrgb: () => ({ width, height, data }),
      captureCompositeSample: () => ({ width, height, data }),
      uploadPixelsToLayer: (id: string, w: number, h: number, pixels: Uint8Array) => { uploads.push({ id, width: w, height: h, pixels: pixels.slice() }); },
      invalidate: () => undefined,
    } as unknown as Compositor;
    const cutout = { workingWidth: width, workingHeight: height, workingAlpha: alpha, seed: null, seedGrid: null,
      details: null, hasFace: false, matteConfidence: 'high' as const, sourceBorderContact: 0 };
    useEditorStore.getState().setDocument(document);
    return { document, renderer, cutout, uploads, data };
  }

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
