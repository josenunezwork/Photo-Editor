import { beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { createGeneralImageCanvasPort } from './generalImageCanvasHost';

function compositorWithPixels(width: number, height: number, data = new Uint8Array(width * height * 4)): {
  readCompositePixelsSrgb: () => { width: number; height: number; data: Uint8Array };
  captureDocumentResourceWitness: ReturnType<typeof vi.fn>;
  documentResourceWitnessMatches: ReturnType<typeof vi.fn>;
  captureLayerResourceWitness: ReturnType<typeof vi.fn>;
  layerResourceWitnessMatches: ReturnType<typeof vi.fn>;
} {
  const witness = Object.freeze(Object.create(null));
  return {
    readCompositePixelsSrgb: () => ({ width, height, data }),
    captureDocumentResourceWitness: vi.fn(() => witness),
    documentResourceWitnessMatches: vi.fn(() => true),
    captureLayerResourceWitness: vi.fn(() => Object.freeze(Object.create(null))),
    layerResourceWitnessMatches: vi.fn(() => true),
  };
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
});

describe('general image canvas host', () => {
  it.each([false, true])('keeps native Undo and Redo after task disposal with history trimming %s', async (trimHistory) => {
    const source = createDocument({
      id: 'general-image-source', name: 'Source', width: 2, height: 2,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 2 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    if (trimHistory) useEditorStore.setState({ history: { ...useEditorStore.getState().history, maxDepth: 1, undoStack: [{ label: 'Prior edit', do: () => {}, undo: () => {} }] } });
    const install = vi.fn(() => true);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: dispose } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(2, 2, new Uint8Array(16).fill(255));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 9 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    expect(capture).not.toBeNull();
    if (!capture) throw new Error('Expected source capture.');
    const candidate = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(128));
    if (!candidate) throw new Error('Expected candidate pixels.');
    const published = await port.publish({ binding: capture.binding, pixels: candidate, name: 'Candidate', form: 'replacement', signal: controller.signal });
    expect(published).toMatchObject({ status: 'published', form: 'replacement' });
    if (published.status !== 'published') throw new Error('Expected a published candidate.');
    expect(published.sourceKey).toMatch(/^general-image-source-\d+$/u);
    expect(published.historyEntryId).toBe(`general-image-${published.layerId}`);
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
    expect(useEditorStore.getState().document?.layers.find(layer => layer.id === 'base')?.visible).toBe(false);
    controller.abort();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    expect(useEditorStore.getState().document?.layers[0]?.visible).toBe(true);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
    expect(install).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('refuses an ABA document replacement even when its visible binding fields match', async () => {
    const source = createDocument({
      id: 'general-image-aba', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1);
    const port = createGeneralImageCanvasPort({
      compositor: () => compositor as never,
      generation: () => 3,
    });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    useEditorStore.setState({ document: { ...source } });
    const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array(4));
    if (!pixels) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels, name: 'Candidate', form: 'replacement', signal: controller.signal })).toEqual({ status: 'stale' });
  });

  it('disposes a provisional resource when checked installation reports failure', async () => {
    const source = createDocument({
      id: 'general-image-install-failure', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => false), disposeLayer: dispose } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1);
    const port = createGeneralImageCanvasPort({
      compositor: () => compositor as never,
      generation: () => 1,
    });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array(4));
    if (!pixels) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels, name: 'Candidate', form: 'replacement', signal: controller.signal })).toEqual({ status: 'failed' });
    expect(dispose).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('keeps every existing visibility flag for an opaque sparse overlay', async () => {
    const source = createDocument({
      id: 'general-image-overlay', name: 'Source', width: 2, height: 1,
      layers: [
        createRasterLayer({ id: 'visible-base', name: 'Visible', width: 2, height: 1 }),
        { ...createRasterLayer({ id: 'hidden-base', name: 'Hidden', width: 2, height: 1 }), visible: false },
      ], activeLayerId: 'visible-base',
    });
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 4 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    const overlay = encodeGeneralImagePixels(2, 1, new Uint8Array([90, 80, 70, 255, 40, 50, 60, 255]));
    if (!overlay) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels: overlay, name: 'Overlay', form: 'overlay', signal: controller.signal })).toMatchObject({ status: 'published', form: 'overlay' });
    const layers = useEditorStore.getState().document?.layers ?? [];
    expect(layers.find(layer => layer.id === 'visible-base')?.visible).toBe(true);
    expect(layers.find(layer => layer.id === 'hidden-base')?.visible).toBe(false);
  });

  it('refuses a transparent replacement masquerading as an overlay', async () => {
    const source = createDocument({
      id: 'general-image-overlay-alpha', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    const install = vi.fn(() => true);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([10, 20, 30, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 5 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    const candidate = encodeGeneralImagePixels(1, 1, new Uint8Array([10, 20, 30, 128]));
    if (!candidate) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels: candidate, name: 'Invalid overlay', form: 'overlay', signal: controller.signal })).toEqual({ status: 'invalid' });
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('quarantines a committed layer when a synchronous subscriber swaps the bridge', async () => {
    const source = createDocument({
      id: 'general-image-subscriber-drift', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn();
    const bridge = { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: dispose } as unknown as LayerResourceBridge;
    useEditorStore.setState({ resourceBridge: bridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([20, 30, 40, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 6 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    let swapped = false;
    const stop = useEditorStore.subscribe((state) => {
      if (!swapped && state.document?.layers.length === 2) {
        swapped = true;
        useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
      }
    });
    const candidate = encodeGeneralImagePixels(1, 1, new Uint8Array([80, 90, 100, 255]));
    if (!candidate) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels: candidate, name: 'Drift', form: 'replacement', signal: controller.signal })).toEqual({ status: 'uncertain' });
    stop();
    expect(dispose).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
  });
});
