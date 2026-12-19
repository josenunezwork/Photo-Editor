import { beforeEach, describe, expect, it, vi } from 'vitest';
import { extractGeneralImageWholePhotoFlag } from '@/lib/automation/generalImage/editScope';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createDocument, setDocumentSelection } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createGeneralImageCanvasPort } from './generalImageCanvasHost';

function createHostHarness(width: number, height: number, sourceData: Uint8Array) {
  const installed = new Map<string, { width: number; height: number; data: Uint8Array }>();
  const docWitness = Object.freeze(Object.create(null));
  const compositor = {
    readCompositePixelsSrgb: vi.fn(() => ({ width, height, data: sourceData.slice() })),
    captureDocumentResourceWitness: vi.fn(() => docWitness),
    documentResourceWitnessMatches: vi.fn(() => true),
    captureLayerResourceWitness: vi.fn(() => Object.freeze(Object.create(null))),
    layerResourceWitnessMatches: vi.fn(() => true),
    caps: { maxTextureSize: 4096 },
  };
  const installLayerPixelsChecked = vi.fn((layer: Layer, w: number, h: number, data: Uint8Array) => {
    installed.set(layer.id, { width: w, height: h, data: data.slice() });
    return true;
  });
  const disposeLayer = vi.fn((layerId: string) => {
    installed.delete(layerId);
  });
  const bridge = {
    installLayerPixelsChecked,
    disposeLayer,
  } as unknown as LayerResourceBridge;
  return { compositor, bridge, installed, installLayerPixelsChecked, disposeLayer };
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
});

describe('engine draft Keep and Undo in the editor', () => {
  it('publishes a whole-photo replacement Keep as one History entry, preserves hidden source layers, fires onUndo, and restores exact state on Undo/Redo', async () => {
    const width = 4, height = 3;
    const base = createRasterLayer({ id: 'base', name: 'Background', width, height });
    const accents = createRasterLayer({ id: 'accents', name: 'Highlights', width, height });
    const hidden = { ...createRasterLayer({ id: 'notes', name: 'Hidden Ref', width, height }), visible: false };
    const mask = new Float32Array(width * height);
    mask[0] = 1;
    mask[1] = 0.5;
    const original = setDocumentSelection(
      createDocument({
        id: 'editor-keep-whole',
        name: 'Product Photo',
        width,
        height,
        layers: [base, accents, hidden],
        activeLayerId: accents.id,
      }),
      createSelectionFromMask(width, height, mask),
    );
    const sourcePixels = new Uint8Array(width * height * 4).fill(90);
    const replacementPixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 17 + 40) & 255));
    const harness = createHostHarness(width, height, sourcePixels);
    useEditorStore.getState().setDocument(original);
    useEditorStore.setState({ resourceBridge: harness.bridge });

    const port = createGeneralImageCanvasPort({ compositor: () => harness.compositor as never, generation: () => 1 });
    const signal = new AbortController().signal;
    const capture = (await port.capture(signal, { selection: 'ignore' }))!;
    expect(capture).not.toBeNull();
    // Capture never writes History.
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    const wholePhotoScope = extractGeneralImageWholePhotoFlag({
      kind: 'whole-photo',
      taskId: 'task-whole',
      turnId: 0,
      grantedBy: 'user-click',
    })!;
    const onUndo = vi.fn();
    const published = await port.publish({
      binding: capture.binding,
      pixels: encodeGeneralImagePixels(width, height, replacementPixels)!,
      name: 'Studio white backdrop',
      form: 'replacement',
      wholePhotoScope,
      onUndo,
      signal,
    });

    expect(published.status).toBe('published');
    if (published.status !== 'published') throw new Error('Expected published');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);

    const keptDoc = useEditorStore.getState().document!;
    expect(keptDoc.layers).toHaveLength(4);
    // Original visible layers are hidden (never deleted), already-hidden layer stays hidden, replacement is on top.
    expect(keptDoc.layers.slice(0, 3).map(layer => [layer.id, layer.visible])).toEqual([
      ['base', false],
      ['accents', false],
      ['notes', false],
    ]);
    expect(keptDoc.layers[3]).toMatchObject({ id: published.layerId, name: 'Studio white backdrop', visible: true });
    expect(keptDoc.activeLayerId).toBe(published.layerId);
    expect(harness.installed.get(published.layerId)?.data).toEqual(replacementPixels);
    expect(onUndo).not.toHaveBeenCalled();

    // One Undo restores the exact original document, disposes the kept layer's GPU resource, and notifies onUndo.
    useEditorStore.getState().undo();
    const afterUndo = useEditorStore.getState().document!;
    expect(afterUndo).toEqual(original);
    expect(afterUndo.layers.map(layer => [layer.id, layer.visible])).toEqual([
      ['base', true],
      ['accents', true],
      ['notes', false],
    ]);
    expect(afterUndo.activeLayerId).toBe(accents.id);
    expect(afterUndo.selection?.data).toEqual(mask);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    expect(harness.disposeLayer).toHaveBeenCalledExactlyOnceWith(published.layerId);
    expect(harness.installed.size).toBe(0);
    expect(onUndo).toHaveBeenCalledTimes(1);

    // One Redo re-installs the exact replacement pixels and layer state.
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(4);
    expect(useEditorStore.getState().document?.activeLayerId).toBe(published.layerId);
    expect(harness.installed.get(published.layerId)?.data).toEqual(replacementPixels);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('publishes a sparse overlay Keep in one History step without hiding existing layers, and Undo restores exactly', async () => {
    const width = 4, height = 4;
    const base = createRasterLayer({ id: 'base', name: 'Photo', width, height });
    const original = createDocument({ id: 'editor-keep-overlay', name: 'Photo', width, height, layers: [base], activeLayerId: base.id });
    const sourcePixels = new Uint8Array(width * height * 4).fill(120);
    const overlayPixels = new Uint8Array(width * height * 4);
    // Single opaque pixel on transparent canvas (sparse overlay).
    overlayPixels.set([220, 30, 40, 255], 0);
    const harness = createHostHarness(width, height, sourcePixels);
    useEditorStore.getState().setDocument(original);
    useEditorStore.setState({ resourceBridge: harness.bridge });

    const port = createGeneralImageCanvasPort({ compositor: () => harness.compositor as never, generation: () => 2 });
    const signal = new AbortController().signal;
    const capture = (await port.capture(signal, { selection: 'ignore' }))!;
    const wholePhotoScope = extractGeneralImageWholePhotoFlag({
      kind: 'whole-photo',
      taskId: 'task-overlay',
      turnId: 0,
      grantedBy: 'user-click',
    })!;
    const onUndo = vi.fn();
    const published = await port.publish({
      binding: capture.binding,
      pixels: encodeGeneralImagePixels(width, height, overlayPixels)!,
      name: 'Retouch patch',
      form: 'overlay',
      wholePhotoScope,
      onUndo,
      signal,
    });

    expect(published).toMatchObject({ status: 'published', form: 'overlay' });
    if (published.status !== 'published') throw new Error('Expected published');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().document?.layers.map(layer => [layer.id, layer.visible])).toEqual([
      ['base', true],
      [published.layerId, true],
    ]);
    expect(harness.installed.get(published.layerId)?.data).toEqual(overlayPixels);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toEqual(original);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(harness.disposeLayer).toHaveBeenCalledExactlyOnceWith(published.layerId);
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('refuses Keep with zero History writes when the document moved after capture or when aborted', async () => {
    const width = 4, height = 3;
    const base = createRasterLayer({ id: 'base', name: 'Photo', width, height });
    const original = createDocument({ id: 'editor-keep-stale', name: 'Photo', width, height, layers: [base], activeLayerId: base.id });
    const sourcePixels = new Uint8Array(width * height * 4).fill(100);
    const replacementPixels = new Uint8Array(width * height * 4).fill(200);
    const harness = createHostHarness(width, height, sourcePixels);
    useEditorStore.getState().setDocument(original);
    useEditorStore.setState({ resourceBridge: harness.bridge });

    const port = createGeneralImageCanvasPort({ compositor: () => harness.compositor as never, generation: () => 1 });
    const signal = new AbortController().signal;
    const capture = (await port.capture(signal, { selection: 'ignore' }))!;
    const wholePhotoScope = extractGeneralImageWholePhotoFlag({
      kind: 'whole-photo',
      taskId: 'task-stale',
      turnId: 0,
      grantedBy: 'user-click',
    })!;

    // Aborted before publish -> cancelled, 0 History, 0 installs.
    const cancelled = await port.publish({
      binding: capture.binding,
      pixels: encodeGeneralImagePixels(width, height, replacementPixels)!,
      name: 'Cancelled Keep',
      form: 'replacement',
      wholePhotoScope,
      signal: AbortSignal.abort(),
    });
    expect(cancelled).toEqual({ status: 'cancelled' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(harness.installLayerPixelsChecked).not.toHaveBeenCalled();

    // Document edited after capture -> stale, 0 additional History, 0 installs.
    useEditorStore.getState().setLayerName(base.id, 'Edited before Keep');
    const historyBefore = useEditorStore.getState().history.undoStack.length;
    const docBefore = useEditorStore.getState().document;
    const stale = await port.publish({
      binding: capture.binding,
      pixels: encodeGeneralImagePixels(width, height, replacementPixels)!,
      name: 'Stale Keep',
      form: 'replacement',
      wholePhotoScope,
      signal,
    });
    expect(stale).toEqual({ status: 'stale' });
    expect(useEditorStore.getState().document).toBe(docBefore);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyBefore);
    expect(harness.installLayerPixelsChecked).not.toHaveBeenCalled();
  });
});
