// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { drawnFrame } from '@/engine/drawnFrame';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { stampVisibleActionMeta, stampVisibleInsertIndex, stampVisibleSummary } from '@/lib/stampVisible';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createLayerStyle, createRasterLayer, type Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { useLayerMergeActions, type LayerMergeActionsPorts } from './useLayerMergeActions';

function makeCompositor() {
  const uploaded = new Set<string>();
  const compositor = {
    drawnFrame,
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

  it('says so too when an effect merged into the layer changes the photo and nothing foresaw it', () => {
    const merged = (step: number, more: Partial<Layer>) => {
      const { compositor } = makeCompositor(), showToast = vi.fn(), size = { height: 8, width: 8 };
      Object.assign(compositor, { readCompositePixelsSrgb: vi.fn((target: { layers: readonly unknown[] }) => ({ data: new Uint8Array(256).fill(100 + target.layers.length * step), ...size })) });
      const layer = (id: string) => createRasterLayer({ ...size, id, name: id });
      useEditorStore.getState().setDocument(createDocument({ ...size, activeLayerId: 'b', layers: [layer('a'), { ...layer('b'), ...more }], name: 'Effect' }));
      renderHook(() => useLayerMergeActions(makePorts({ compositorRef: { current: compositor }, showToast }))).result.current.mergeDown();
      const [message, , action] = showToast.mock.calls[0]!;
      return { message, undo: action?.label };
    };
    const pixelize = { effects: [createAdjustmentNode('pixelize')] };
    expect(merged(40, pixelize)).toEqual({ message: 'Merged layer down. The photo looks different.', undo: 'Undo' });
    expect(merged(14, pixelize).message).toBe('Merged layer down');
    expect(merged(40, {}).message).toBe('Merged layer down');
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

describe('merging a layer that reaches past the photo', () => {
  const size = { height: 4, width: 6 };
  type Target = { width: number; height: number; layers: readonly { id: string; offset: { x: number; y: number }; styles?: readonly unknown[] }[] };

  /** Draws opaque layers where they lie, a styled one with a shadow two pixels to its left; `lit` adds what a vignette would, by the size of the canvas. */
  function painter(lit = false) {
    const kept = new Map<string, { width: number; height: number; data: Uint8Array }>();
    const uploadPixelsToLayer = (id: string, width: number, height: number, data: Uint8Array) => { kept.set(id, { data, height, width }); };
    const readCompositePixelsSrgb = ({ height, layers, width }: Target) => {
      const data = new Uint8Array(width * height * 4);
      for (const { id, offset, styles = [] } of layers) for (const shadow of styles.length > 0 ? [2, 0] : [0]) {
        const source = kept.get(id)!;
        for (let y = 0; y < source.height; y += 1) for (let x = 0; x < source.width; x += 1) {
          const [toX, toY, from] = [x + offset.x - shadow, y + offset.y, (y * source.width + x) * 4];
          if (toX < 0 || toY < 0 || toX >= width || toY >= height || source.data[from + 3] === 0) continue;
          data.set([source.data[from]! + (lit ? width * 5 : 0), source.data[from + 1]!, 0, 255], (toY * width + toX) * 4);
        }
      }
      return { data, height, width };
    };
    return Object.assign(makeCompositor().compositor, { caps: { maxTextureSize: 64 }, readCompositePixelsSrgb, uploadPixelsToLayer });
  }

  function open(compositor: ReturnType<typeof painter>, barAt = -3, more: Partial<Layer> = {}) {
    const layer = (id: string, tint: number, x: number, width: number) => {
      const made = createRasterLayer({ height: 2, id, name: id, offset: { x, y: 1 }, width });
      compositor.uploadPixelsToLayer(id, width, 2, Uint8Array.from({ length: width * 8 }, (_, at) => [tint, 10 + (at >> 2), 0, 255][at % 4]!));
      return made;
    };
    const document = createDocument({ activeLayerId: 'bar', layers: [layer('square', 40, 2, 2), { ...layer('bar', 90, barAt, 5), ...more }], name: 'Past the edge', ...size });
    const showToast = vi.fn();
    useEditorStore.getState().setResourceBridge(makeMaskBridge());
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().setLayerSelection(['square', 'bar'], 'bar');
    const { result } = renderHook(() => useLayerMergeActions(makePorts({ compositorRef: { current: compositor }, showToast })));
    return { document, merge: result.current, showToast };
  }
  const movedBy = (document: Target, x: number): Target => ({ ...document, layers: document.layers.map((layer) => ({ ...layer, offset: { ...layer.offset, x: layer.offset.x + x } })) });

  it.each(['mergeDown', 'mergeLayers'] as const)('keeps its outer part through %s, so moved back it is all there', (action) => {
    const compositor = painter();
    const { document, merge, showToast } = open(compositor);
    if (action === 'mergeDown') merge.mergeDown(); else merge.mergeLayers('selected');
    const after = useEditorStore.getState().document!;
    expect(after.layers).toHaveLength(1);
    for (const x of [0, 3]) expect(compositor.readCompositePixelsSrgb(movedBy(after, x))).toEqual(compositor.readCompositePixelsSrgb(movedBy(document, x)));
    expect(String(showToast.mock.calls[0]?.[0])).not.toContain('cut off');
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toEqual(document.layers);
  });

  it('keeps the shadow that falls past the edge from a layer that lies inside', () => {
    const compositor = painter();
    const { document, merge, showToast } = open(compositor, 1, { styles: [createLayerStyle('drop-shadow')] });
    merge.mergeDown();
    const after = useEditorStore.getState().document!;
    expect(after.layers[0]).toMatchObject({ offset: { x: -1, y: 0 }, size: { h: size.height, w: size.width + 1 } });
    for (const x of [0, 3]) expect(compositor.readCompositePixelsSrgb(movedBy(after, x))).toEqual(compositor.readCompositePixelsSrgb(movedBy(document, x)));
    expect(String(showToast.mock.calls[0]?.[0])).not.toContain('cut off');
  });

  it('says nothing is cut off when what reaches past the photo is clear', () => {
    const compositor = painter();
    const { merge, showToast } = open(compositor);
    compositor.uploadPixelsToLayer('bar', 5, 2, Uint8Array.from({ length: 40 }, (_, at) => (at % 4 === 3 && (at >> 2) % 5 < 3 ? 0 : 200)));
    merge.mergeLayers('selected');
    expect(useEditorStore.getState().document!.layers[0]).toMatchObject({ offset: { x: 0, y: 0 }, size: { h: size.height, w: size.width } });
    expect(String(showToast.mock.calls[0]?.[0])).not.toContain('cut off');
  });

  it.each([['the canvas size changes the picture', painter(true), -3], ['it is larger than the graphics card can hold', painter(), -100]] as const)(
    'leaves the photo as it is and says what is cut off when %s', (_why, compositor, barAt) => {
      const { document, merge, showToast } = open(compositor, barAt);
      const wanted = compositor.readCompositePixelsSrgb(document), upload = vi.spyOn(compositor, 'uploadPixelsToLayer');
      merge.mergeDown();
      const [layer] = useEditorStore.getState().document!.layers;
      expect(layer).toMatchObject({ offset: { x: 0, y: 0 }, size: { h: size.height, w: size.width } });
      expect(upload.mock.calls.at(-1)?.[3]).toEqual(wanted.data);
      expect(String(showToast.mock.calls[0]?.[0])).toContain('What lay outside the photo is cut off.');
    });
});
