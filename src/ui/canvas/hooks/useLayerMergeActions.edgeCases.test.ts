// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { stampVisibleActionMeta, stampVisibleInsertIndex, stampVisibleSummary } from '@/lib/stampVisible';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { useLayerMergeActions, type LayerMergeActionsPorts } from './useLayerMergeActions';

function makeCompositor() {
  const uploaded = new Set<string>();
  const compositor = {
    disposeLayerResource: vi.fn((id: string) => {
      uploaded.delete(id);
    }),
    invalidate: vi.fn(),
    isContextLost: vi.fn(() => false),
    readCompositePixelsSrgb: vi.fn((target: { width: number; height: number }) => ({
      width: target.width,
      height: target.height,
      data: new Uint8Array(target.width * target.height * 4),
    })),
    uploadPixelsToLayer: vi.fn((id: string) => {
      uploaded.add(id);
    }),
  } as unknown as Compositor & {
    disposeLayerResource: ReturnType<typeof vi.fn>;
    uploadPixelsToLayer: ReturnType<typeof vi.fn>;
  };

  return { compositor, uploaded };
}

function makeMaskBridge(): LayerResourceBridge {
  return {
    createLayer: vi.fn(),
    createMask: vi.fn(),
    deleteMask: vi.fn(),
    disposeBackup: vi.fn(),
    disposeLayer: vi.fn(),
    uploadMask: vi.fn(),
  } as unknown as LayerResourceBridge;
}

function makePorts(overrides: Partial<LayerMergeActionsPorts> = {}): LayerMergeActionsPorts {
  return {
    commitCompletedDocumentResourceCommand: useEditorStore.getState().commitCompletedDocumentResourceCommand,
    commitCropRef: { current: null },
    compositorRef: { current: null },
    deferHeavyWork: vi.fn(async () => {}),
    showToast: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  const store = useEditorStore.getState();
  store.setResourceBridge(null);
  store.setDocument(null);
});

describe('merge, flatten, and stampVisible defects exposed by behaviour tests', () => {
  it('inserts Stamp Visible above an active clipping run without stealing its clipped layers', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8 });
    const clip1 = createRasterLayer({ id: 'clip1', name: 'Clip 1', width: 8, height: 8, clipToBelow: true });
    const clip2 = createRasterLayer({ id: 'clip2', name: 'Clip 2', width: 8, height: 8, clipToBelow: true });
    const document = createDocument({
      name: 'Clipped stamp',
      width: 8,
      height: 8,
      layers: [base, clip1, clip2],
      activeLayerId: base.id,
    });

    expect(stampVisibleInsertIndex(document)).toBe(3);

    const { compositor } = makeCompositor();
    useEditorStore.getState().setDocument(document);
    const { result } = renderHook(() => useLayerMergeActions(makePorts({ compositorRef: { current: compositor } })));

    result.current.stampVisible();

    const after = useEditorStore.getState().document!;
    expect(after.layers.map((l) => l.name)).toEqual(['Base', 'Clip 1', 'Clip 2', 'Stamped visible']);
    expect(clippingBaseForLayer(after.layers, clip1.id)?.id).toBe(base.id);
    expect(clippingBaseForLayer(after.layers, clip2.id)?.id).toBe(base.id);
  });

  it('treats a visible child inside a hidden group as invisible for Stamp Visible availability', () => {
    const hiddenGroup = createGroupLayer({ id: 'group', name: 'Hidden group', width: 8, height: 8, visible: false });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 8, height: 8, parentId: hiddenGroup.id, visible: true });
    const document = createDocument({
      name: 'Hidden group only',
      width: 8,
      height: 8,
      layers: [hiddenGroup, child],
      activeLayerId: child.id,
    });

    expect(stampVisibleActionMeta(document)).toEqual({
      disabled: true,
      disabledReason: 'Show at least one layer first',
      label: 'Stamp Visible',
    });
    expect(stampVisibleSummary(document)).toBeNull();
  });

  // Defect: src/ui/canvas/hooks/useLayerMergeActions.ts:436-625 — flattenImage, stampVisible, and mergeDown
  // read the transient preview document before commitCompletedDocumentResourceCommand retires the open
  // mask-properties draft. They then publish a command built from that negative-revision preview:
  // (a) the published document keeps a negative transient revision (permanently breaking future opacity/mask
  // drafts and document replacement), and (b) Undo restores the uncommitted preview feather instead of the
  // pre-draft document.
  it.fails.each(['flattenImage', 'stampVisible', 'mergeDown'] as const)(
    'retires an open mask-properties draft before %s instead of committing a transient preview revision into History',
    (action) => {
      const lower = createRasterLayer({ id: 'lower', name: 'Lower', width: 8, height: 8 });
      const upper = createRasterLayer({ id: 'upper', name: 'Upper', width: 8, height: 8 });
      const { compositor } = makeCompositor();
      const store = useEditorStore.getState();
      store.setResourceBridge(makeMaskBridge());
      store.setDocument(createDocument({
        name: 'Draft merge poison',
        width: 8,
        height: 8,
        layers: [lower, upper],
        activeLayerId: upper.id,
      }));
      store.addLayerMask('white');
      const preDraft = useEditorStore.getState().document!;
      const begun = store.beginMaskPropertiesDraft(upper.id);
      if (begun.status !== 'started') throw new Error('Expected mask draft to start');
      store.previewMaskPropertiesDraft(begun.token, { feather: 6 });
      store.previewMaskPropertiesDraft(begun.token, { feather: 12 });

      const { result } = renderHook(() => useLayerMergeActions(makePorts({ compositorRef: { current: compositor } })));
      result.current[action]();

      const after = useEditorStore.getState().document!;
      // The committed document must have a positive (non-transient) revision so future drafts and saved selections work.
      expect(after.revision).toBeGreaterThan(0);
      expect(useEditorStore.getState().beginLayerOpacityChange(after.activeLayerId!).status).toBe('started');

      // Undoing the merge/flatten must restore the pre-draft document (feather: 0), never the unkept preview.
      const draft = useEditorStore.getState().opacityDraft;
      if (draft?.phase === 'active') useEditorStore.getState().cancelLayerOpacityChange(draft.token);
      useEditorStore.getState().undo();
      const undone = useEditorStore.getState().document!;
      expect(undone).toBe(preDraft);
      expect(undone.revision).toBeGreaterThan(0);
      expect(undone.layers.find((l) => l.id === upper.id)?.maskProperties?.feather ?? 0).toBe(0);
    },
  );
});

describe('merge, flatten, and stampVisible Undo/Redo edge cases', () => {
  it('merges two siblings clipped to a shared base and restores exact clipping and selection on Undo/Redo', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8 });
    const lower = createRasterLayer({ id: 'lower', name: 'Lower clip', width: 8, height: 8, clipToBelow: true });
    const upper = createRasterLayer({ id: 'upper', name: 'Upper clip', width: 8, height: 8, clipToBelow: true });
    const document = createDocument({
      name: 'Clipped pair merge',
      width: 8,
      height: 8,
      layers: [base, lower, upper],
      activeLayerId: upper.id,
    });
    const { compositor } = makeCompositor();
    const store = useEditorStore.getState();
    store.setDocument(document);
    store.setLayerSelection([base.id, lower.id, upper.id], upper.id);

    const { result } = renderHook(() => useLayerMergeActions(makePorts({ compositorRef: { current: compositor } })));
    result.current.mergeDown();

    const after = useEditorStore.getState().document!;
    expect(after.layers).toHaveLength(2);
    const merged = after.layers[1]!;
    expect(merged.name).toBe('Lower clip merged');
    expect(merged.clipToBelow).toBe(true);
    expect(clippingBaseForLayer(after.layers, merged.id)?.id).toBe(base.id);
    expect(useEditorStore.getState().selectedLayerIds).toEqual([base.id, merged.id]);

    useEditorStore.getState().undo();
    const undone = useEditorStore.getState().document!;
    expect(undone.layers.map((l) => l.id)).toEqual([base.id, lower.id, upper.id]);
    expect(clippingBaseForLayer(undone.layers, upper.id)?.id).toBe(base.id);
    expect(useEditorStore.getState().selectedLayerIds).toEqual([base.id, lower.id, upper.id]);

    useEditorStore.getState().redo();
    const redone = useEditorStore.getState().document!;
    expect(redone.layers.map((l) => l.id)).toEqual([base.id, merged.id]);
    expect(clippingBaseForLayer(redone.layers, merged.id)?.id).toBe(base.id);
    expect(useEditorStore.getState().selectedLayerIds).toEqual([base.id, merged.id]);
  });

  it('refuses mergeDown on bottom layer or adjacent group without disturbing History or Redo', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 8, height: 8 });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 8, height: 8, parentId: group.id });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 8, height: 8 });
    const document = createDocument({
      name: 'Refused merge',
      width: 8,
      height: 8,
      layers: [group, child, top],
      activeLayerId: top.id,
    });
    const { compositor } = makeCompositor();
    const showToast = vi.fn();
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().setLayerName(top.id, 'Top renamed');
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    const before = useEditorStore.getState().document;

    const { result } = renderHook(() => useLayerMergeActions(makePorts({ compositorRef: { current: compositor }, showToast })));
    // Layer below Top is Group -> refused.
    result.current.mergeDown();
    // Group itself -> refused.
    useEditorStore.getState().setActiveLayer(group.id);
    result.current.mergeDown();
    // Sole child inside Group (no sibling below) -> refused.
    useEditorStore.getState().setActiveLayer(child.id);
    result.current.mergeDown();

    expect(showToast).toHaveBeenCalledTimes(3);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    expect(useEditorStore.getState().document?.layers.map((l) => l.id)).toEqual(before?.layers.map((l) => l.id));
  });

  it('flattens a multi-group clipped stack and restores full hierarchy on Undo and Redo', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 8, height: 8 });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 8, height: 8, parentId: group.id });
    const clip = createRasterLayer({ id: 'clip', name: 'Clip', width: 8, height: 8, clipToBelow: true });
    const document = createDocument({
      name: 'Flatten hierarchy',
      width: 8,
      height: 8,
      layers: [group, child, clip],
      activeLayerId: clip.id,
    });
    const { compositor } = makeCompositor();
    useEditorStore.getState().setDocument(document);

    const { result } = renderHook(() => useLayerMergeActions(makePorts({ compositorRef: { current: compositor } })));
    result.current.flattenImage();

    const flattened = useEditorStore.getState().document!;
    expect(flattened.layers).toHaveLength(1);
    expect(flattened.layers[0]?.name).toBe('Background');

    useEditorStore.getState().undo();
    const restored = useEditorStore.getState().document!;
    expect(restored.layers.map((l) => [l.id, l.parentId, l.clipToBelow])).toEqual([
      [group.id, null, false],
      [child.id, group.id, false],
      [clip.id, null, true],
    ]);

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    expect(useEditorStore.getState().document?.layers[0]?.name).toBe('Background');
  });
});

describe('Merge Layers and Merge Visible', () => {
  function run(kind: 'selected' | 'visible', selectedLayerIds: string[], readPixels?: Compositor['readCompositePixelsSrgb']) {
    const layer = (id: string, visible = true) => createRasterLayer({ height: 8, id, name: id, visible, width: 8 });
    const { compositor } = makeCompositor();
    if (readPixels) Object.assign(compositor, { readCompositePixelsSrgb: vi.fn(readPixels) });
    const showToast = vi.fn();
    useEditorStore.getState().setDocument(createDocument({
      activeLayerId: 'c', height: 8, layers: [layer('a'), { ...layer('b'), blendMode: 'multiply' }, layer('off', false), layer('c')], name: 'Stack', width: 8,
    }));
    useEditorStore.setState({ selectedLayerIds });
    const { result } = renderHook(() => useLayerMergeActions(makePorts({ compositorRef: { current: compositor }, showToast })));
    result.current.mergeLayers(kind);
    return { compositor, showToast };
  }
  const names = () => useEditorStore.getState().document!.layers.map((layer) => layer.name);

  it.each([
    ['selected', ['b', 'off', 'c'], ['a', 'b merged'], 'Merge Layers'],
    ['visible', ['c'], ['a merged', 'off'], 'Merge Visible'],
  ] as const)('merges the %s layers in one step, and one Undo brings the stack back', (kind, selected, merged, label) => {
    const { compositor } = run(kind, [...selected]);
    expect(names()).toEqual(merged);
    const { document, history, selectedLayerIds, undo } = useEditorStore.getState();
    expect(history.undoStack.map((command) => command.label)).toEqual([label]);
    expect(selectedLayerIds).toEqual([document!.activeLayerId]);
    undo();
    expect(names()).toEqual(['a', 'b', 'off', 'c']);
    expect(compositor.disposeLayerResource).toHaveBeenCalledTimes(1);
    useEditorStore.getState().redo();
    expect(names()).toEqual(merged);
  });

  it('Redo puts back the pixels the merge produced, whatever is shown by then', () => {
    let fill = 40;
    const { compositor } = run('selected', ['b', 'off', 'c'], () => ({ data: new Uint8Array(256).fill(fill), height: 8, width: 8 }));
    const upload = vi.mocked(compositor.uploadPixelsToLayer);
    const made = upload.mock.calls[0]!;
    useEditorStore.getState().undo();
    fill = 200;
    for (const [id, visible] of [['b', false], ['c', false], ['off', true]] as const) useEditorStore.getState().setLayerVisibility(id, visible, false);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers.map((layer) => [layer.name, layer.visible])).toEqual([['a', true], ['b merged', true]]);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[1]).toEqual(made);
    expect(new Set(upload.mock.calls[1]![3])).toEqual(new Set([40]));
  });

  it('says the photo looks different only when its pixels moved', () => {
    const said = (showToast: ReturnType<typeof vi.fn>) => String(showToast.mock.calls[0]?.[0]);
    expect(said(run('selected', ['b', 'c']).showToast)).toBe('Merged 2 layers');
    const byLayers: Compositor['readCompositePixelsSrgb'] = (target) => ({ data: new Uint8Array(256).fill(target.layers.length * 20), height: 8, width: 8 });
    expect(said(run('selected', ['b', 'c'], byLayers).showToast)).toContain('The photo looks different');
  });

  it('compares a photo too large to read at once too, instead of saying it looks different', async () => {
    const width = 2_500, height = 1_700, pixels = { data: new Uint8Array(4), height: 1, width: 1 };
    const merge = async (shade: (layers: number) => number) => {
      const { compositor } = makeCompositor();
      const captureCompositeSample = vi.fn((target: { layers: readonly unknown[] }) => ({ data: new Uint8Array(4).fill(shade(target.layers.length)), height: 1, width: 1 }));
      Object.assign(compositor, { captureCompositeSample, readCompositePixelsSrgb: vi.fn(() => pixels), readCompositePixelsSrgbAsync: vi.fn(async () => pixels) });
      const layer = (id: string) => createRasterLayer({ height, id, name: id, width }), showToast = vi.fn();
      useEditorStore.getState().setDocument(createDocument({ activeLayerId: 'b', height, layers: [layer('a'), { ...layer('b'), blendMode: 'multiply' }], name: 'Large', width }));
      let work: void | Promise<void> = undefined;
      const { result } = renderHook(() => useLayerMergeActions(makePorts({ compositorRef: { current: compositor }, deferHeavyWork: async (_label, run) => { work = run(); await work; }, showToast })));
      result.current.mergeDown();
      await work;
      expect(captureCompositeSample).toHaveBeenCalledTimes(2);
      return String(showToast.mock.calls[0]?.[0]);
    };
    expect(await merge(() => 90)).toBe('Merged layer down');
    expect(await merge((layers) => layers * 60)).toContain('The photo looks different');
  });

  it('refuses a single layer and changes nothing', () => {
    const { showToast } = run('selected', ['c']);
    expect(showToast).toHaveBeenCalledWith('Select two or more layers, or a group, first.', 'refused');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
