import { beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { createGeneralImageCanvasPort } from './generalImageCanvasHost';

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
    const compositor = { readCompositePixelsSrgb: () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(255) }) };
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 9 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    expect(capture).not.toBeNull();
    if (!capture) throw new Error('Expected source capture.');
    const candidate = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(128));
    if (!candidate) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels: candidate, name: 'Candidate', form: 'replacement', signal: controller.signal })).toMatchObject({ status: 'published' });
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
    const port = createGeneralImageCanvasPort({
      compositor: () => ({ readCompositePixelsSrgb: () => ({ width: 1, height: 1, data: new Uint8Array(4) }) }) as never,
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
    const port = createGeneralImageCanvasPort({
      compositor: () => ({ readCompositePixelsSrgb: () => ({ width: 1, height: 1, data: new Uint8Array(4) }) }) as never,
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
});
