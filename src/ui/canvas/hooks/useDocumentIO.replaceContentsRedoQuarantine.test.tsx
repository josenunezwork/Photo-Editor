// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentIO } from './useDocumentIO';

vi.mock('@/lib/image/open', async (original) => ({
  ...await original<typeof import('@/lib/image/open')>(),
  probePlacedImageSourceSize: vi.fn(async () => ({ width: 2, height: 2 })),
  openImageFile: vi.fn(async () => ({ bitmap: { width: 2, height: 2 }, pixels: { width: 2, height: 2, data: new Uint8Array(16).fill(9) } })),
}));
vi.mock('@/lib/image/sourceProvenance', async (original) => ({
  ...await original<typeof import('@/lib/image/sourceProvenance')>(),
  createRasterSourceProvenance: vi.fn(async () => undefined),
}));

function setup() {
  const back = createRasterLayer({ name: 'Background', width: 8, height: 8 });
  const group = createGroupLayer({ name: 'Mockup', width: 8, height: 8 });
  const target = createRasterLayer({ name: 'Product', width: 4, height: 4, offset: { x: 3, y: 2 }, rotation: 12, parentId: group.id });
  const clip = createRasterLayer({ name: 'Clipped lighting', width: 4, height: 4, clipToBelow: true, parentId: group.id });
  const foreground = createRasterLayer({ name: 'Foreground', width: 8, height: 8 });
  const before = { ...createBlankDocument(8, 8, 'Scene'), layers: [foreground, group, clip, target, back], activeLayerId: target.id };
  useEditorStore.getState().setDocument(before);
  const bridge = { disposeBackup: vi.fn() };
  useEditorStore.setState({ resourceBridge: bridge as never });
  const raw = (width: number, height: number, value: number) => ({ version: 1 as const, role: 'resource-color' as const,
    width, height, origin: 'webgl-lower-left' as const, storage: 'rgba8' as const, data: new Uint8Array(width * height * 4).fill(value) });
  const original = { id: target.id, source: raw(4, 4, 71), mask: null };
  const resources = new Map([[target.id, original]]);
  const compositor = {
    caps: { maxTextureSize: 4096 },
    captureLayerResourceWitness: () => ({}),
    readLayerSampleSrgb: () => null,
    layerResourceWitnessMatches: () => resources.get(target.id) === original,
    layerResourceAbsent: (id: string) => !resources.has(id),
    installLayerPixelsChecked: (layer: typeof target, width: number, height: number, pixels: Uint8Array) => {
      resources.set(layer.id, { id: layer.id, source: { ...raw(width, height, 0), data: pixels.slice() }, mask: null });
      return true;
    },
    copyLayerForUndo: (id: string, to: string) => { resources.set(to, resources.get(id)!); },
    returnLayerFromBackup: (held: string, id: string) => { resources.set(id, resources.get(held)!); resources.delete(held); },
    captureLayerHistoryResourceProof: (id: string) => { const shown = resources.get(id); return () => resources.get(id) === shown; },
    disposeBackupResource: (id: string) => { resources.delete(id); },
  };
  const { result } = renderHook(() => useDocumentIO({
    compositorRef: { current: compositor }, isPhotoshop: () => false, showToast: vi.fn(),
  } as never));
  return { back, group, target, clip, foreground, before, bridge, original, resources, compositor, result };
}

it('does not compensate through a substituted restore method after redo loses its owner', async () => {
  const { compositor, resources, original, target, result } = setup();
  await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
  useEditorStore.getState().undo();
  const foreignRestore = vi.fn();
  const restore = vi.spyOn(compositor, 'returnLayerFromBackup');
  restore.mockImplementationOnce(() => {
    compositor.returnLayerFromBackup = foreignRestore;
    throw new Error('redo lost owner');
  });
  expect(() => useEditorStore.getState().redo()).toThrow();
  expect(restore).toHaveBeenCalledTimes(1);
  expect(foreignRestore).not.toHaveBeenCalled();
  expect(resources.get(target.id)?.source.data).toEqual(original.source.data);
});
