// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createHistoryState } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentIO } from './useDocumentIO';
import { probePlacedImageSourceSize } from '@/lib/image/open';
import * as admission from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';

vi.mock('@/lib/image/open', async (original) => ({
  ...await original<typeof import('@/lib/image/open')>(),
  probePlacedImageSourceSize: vi.fn(async () => ({ width: 2, height: 2 })),
  openImageFile: vi.fn(async () => ({ bitmap: { width: 2, height: 2 }, pixels: { width: 2, height: 2, data: new Uint8Array(16).fill(9) } })),
}));
vi.mock('@/lib/image/sourceProvenance', async (original) => ({
  ...await original<typeof import('@/lib/image/sourceProvenance')>(),
  createRasterSourceProvenance: vi.fn(async () => undefined),
}));

let replayQuarantined = false;

afterEach(() => {
  if (replayQuarantined) return;
  useEditorStore.setState({ resourceBridge: null });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState() });
});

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
    layerResourceWitnessMatches: () => resources.get(target.id) === original,
    layerResourceAbsent: (id: string) => !resources.has(id),
    installLayerPixelsChecked: (layer: typeof target, width: number, height: number, pixels: Uint8Array) => {
      resources.set(layer.id, { id: layer.id, source: { ...raw(width, height, 0), data: pixels.slice() }, mask: null });
      return true;
    },
    captureLayerResourceSnapshot: (id: string) => resources.get(id) ?? null,
    restoreLayerResourceSnapshotChecked: (snapshot: typeof original) => { resources.set(snapshot.id, snapshot); },
    disposeLayerResource: (id: string) => { resources.delete(id); },
  };
  const { result } = renderHook(() => useDocumentIO({
    compositorRef: { current: compositor }, isPhotoshop: () => false, showToast: vi.fn(),
  } as never));
  return { back, group, target, clip, foreground, before, bridge, original, resources, compositor, result };
}

describe('Replace Contents on a layered scene', () => {
  it('changes only the selected source and keeps the scene through undo and redo', async () => {
    const { target, group, clip, foreground, back, before, original, resources, result } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    const after = useEditorStore.getState().document!;
    expect(after.revision).toBe(before.revision + 1);
    expect(after.layers.map(layer => layer.id)).toEqual(before.layers.map(layer => layer.id));
    expect(after.layers[0]).toBe(foreground);
    expect(after.layers[1]).toBe(group);
    expect(after.layers[2]).toBe(clip);
    expect(after.layers[4]).toBe(back);
    expect(after.layers[3]).toMatchObject({ id: target.id, offset: target.offset, rotation: target.rotation, sourceSize: { w: 2, h: 2 } });
    expect(resources.get(target.id)?.source.data).toEqual(new Uint8Array(16).fill(9));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(resources.get(target.id)?.source.data).toEqual(original.source.data);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers.map(layer => layer.id)).toEqual(before.layers.map(layer => layer.id));
    expect(resources.get(target.id)?.source.data).toEqual(new Uint8Array(16).fill(9));
  });

  it('rejects a stale document after the image probe without allocating a stage', async () => {
    const { before, original, resources, result } = setup();
    let release!: (value: never) => void;
    vi.mocked(probePlacedImageSourceSize).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const work = result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    const replacement = createBlankDocument(8, 8, 'Other');
    useEditorStore.getState().setDocument(replacement);
    release({ width: 2, height: 2 } as never);
    await expect(work).rejects.toThrow('changed');
    expect(useEditorStore.getState().document).toBe(replacement);
    expect(resources.get(before.activeLayerId!)).toBe(original);
    expect(resources.size).toBe(1);
  });

  it('restores the exact source if publication fails with the original owner intact', async () => {
    const { before, target, original, resources, result } = setup();
    const publication = vi.spyOn(useEditorStore.getState(), 'commitCompletedDocumentResourceCommand')
      .mockImplementationOnce(() => { throw new Error('publication refused'); });
    try {
      await expect(result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' })))
        .rejects.toThrow('publication refused');
      expect(useEditorStore.getState().document).toBe(before);
      expect(resources.get(target.id)).toBe(original);
      expect(resources.size).toBe(1);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    } finally { publication.mockRestore(); }
  });


  it('keeps history and pixels in sync when an undo restore fails and is retried', async () => {
    const { target, original, resources, compositor, result } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    const restore = vi.spyOn(compositor, 'restoreLayerResourceSnapshotChecked');
    restore.mockImplementationOnce(() => { throw new Error('restore failed'); });
    expect(() => useEditorStore.getState().undo()).toThrow('restore failed');
    expect(resources.get(target.id)?.source.data).toEqual(new Uint8Array(16).fill(9));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(resources.get(target.id)?.source.data).toEqual(original.source.data);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
  });

  it('does not overwrite another owner after a live restore changes ownership', async () => {
    const { target, resources, compositor, result } = setup();
    const foreignHistory = createHistoryState();
    const restore = vi.spyOn(compositor, 'restoreLayerResourceSnapshotChecked');
    restore.mockImplementationOnce((snapshot) => {
      resources.set(snapshot.id, snapshot);
      useEditorStore.setState({ history: foreignHistory });
    });
    await expect(result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' })))
      .rejects.toThrow('changed');
    expect(useEditorStore.getState().history).toBe(foreignHistory);
    expect(resources.get(target.id)?.source.data).toEqual(new Uint8Array(16).fill(9));
    expect(restore).toHaveBeenCalledTimes(1);
  });


  it('retains the before state when redo fails and permits a clean retry', async () => {
    const { target, original, resources, compositor, result } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    useEditorStore.getState().undo();
    const restore = vi.spyOn(compositor, 'restoreLayerResourceSnapshotChecked');
    restore.mockImplementationOnce(() => { throw new Error('redo failed'); });
    expect(() => useEditorStore.getState().redo()).toThrow('redo failed');
    expect(resources.get(target.id)?.source.data).toEqual(original.source.data);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    useEditorStore.getState().redo();
    expect(resources.get(target.id)?.source.data).toEqual(new Uint8Array(16).fill(9));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('keeps the undo cursor synchronized after a post-publication subscriber throws', async () => {
    const { before, target, original, resources, result } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    let shouldThrow = true;
    const stop = useEditorStore.subscribe((state) => {
      if (shouldThrow && state.document === before) {
        shouldThrow = false;
        throw new Error('subscriber failed');
      }
    });
    try {
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document).toBe(before);
      expect(resources.get(target.id)?.source.data).toEqual(original.source.data);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    } finally { stop(); }
  });


  it('admits enough replay memory for native restoration and both verification readbacks', async () => {
    const { result } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    const check = vi.spyOn(admission, 'admitPredictedDocumentByteGrowth');
    try {
      const beforeUndo = useEditorStore.getState().document!;
      useEditorStore.getState().undo();
      const request = check.mock.calls[0]![0];
      const unmaskedWorstTargetBytes = 56 * 4 * 4;
      expect(request.predictedAfterRetainedBytes - estimateDocumentRetainedBytes(beforeUndo))
        .toBeGreaterThanOrEqual(unmaskedWorstTargetBytes);
    } finally { check.mockRestore(); }
  });

  it('does not compensate through a foreign bridge after undo loses its owner', async () => {
    const { compositor, resources, target, result } = setup();
    await result.current.replaceLayerContents(new File(['image'], 'new.png', { type: 'image/png' }));
    const foreignBridge = { disposeBackup: vi.fn() };
    const restore = vi.spyOn(compositor, 'restoreLayerResourceSnapshotChecked');
    restore.mockImplementationOnce(() => {
      useEditorStore.setState({ resourceBridge: foreignBridge as never });
      throw new Error('undo lost owner');
    });
    replayQuarantined = true;
    expect(() => useEditorStore.getState().undo()).toThrow();
    expect(useEditorStore.getState().resourceBridge).toBe(foreignBridge);
    expect(restore).toHaveBeenCalledTimes(1);
    expect(resources.get(target.id)?.source.data).toEqual(new Uint8Array(16).fill(9));
  });

});
