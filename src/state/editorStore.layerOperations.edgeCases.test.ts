import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createDocument,
  filterLayerTreeTopDown,
  flattenLayerTreeTopDown,
  updateLayer,
} from '@/model/Document';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createRasterLayer,
  findLayerById,
  OPEN_BLEND_IF_RANGE,
  type BlendIf,
  type Layer,
} from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';

import { useEditorStore, type LayerResourceBridge } from './editorStore';

const state = () => useEditorStore.getState();
const doc = () => state().document!;
const layerById = (id: string): Layer | undefined => findLayerById(doc().layers, id);

function makeBridge(overrides: Partial<LayerResourceBridge> = {}): LayerResourceBridge {
  const masks = new Map<string, Float32Array>();
  const backups = new Map<string, Float32Array>();
  const layers = new Map<string, number[]>();
  const layerBackups = new Map<string, number[]>();

  return {
    applyCoverage: vi.fn(),
    applyCoverageRegion: vi.fn(),
    applyDisplacementWarp: vi.fn(),
    applyImage: vi.fn(),
    applyMask: vi.fn((id: string) => {
      masks.delete(id);
    }),
    captureCompositeSample: vi.fn(() => null),
    captureHistogram: vi.fn(() => null),
    clearLayer: vi.fn(),
    copyLayer: vi.fn((sourceId: string, targetId: string) => {
      layerBackups.set(targetId, [...(layers.get(sourceId) ?? [1, 1])]);
    }),
    copyMask: vi.fn((layerId: string, targetId: string) => {
      backups.set(targetId, (masks.get(layerId) ?? new Float32Array([1, 1])).slice());
    }),
    createLayer: vi.fn((layer: Layer) => {
      layers.set(layer.id, [1, 1]);
    }),
    createMask: vi.fn((layer: Layer, fill: number) => {
      masks.set(layer.id, new Float32Array([fill, fill]));
    }),
    deleteMask: vi.fn((layerId: string) => {
      masks.delete(layerId);
    }),
    disposeBackup: vi.fn((backupId: string) => {
      backups.delete(backupId);
      layerBackups.delete(backupId);
    }),
    disposeLayer: vi.fn((layerId: string) => {
      layers.delete(layerId);
      masks.delete(layerId);
    }),
    duplicateLayer: vi.fn((sourceId: string, target: Layer) => {
      layers.set(target.id, [...(layers.get(sourceId) ?? [1, 1])]);
      const sourceMask = masks.get(sourceId);
      if (sourceMask) masks.set(target.id, sourceMask.slice());
    }),
    flipLayer: vi.fn(),
    getPerfStats: vi.fn(() => null),
    invalidateEffectCache: vi.fn(),
    invalidateEffectCaches: vi.fn(),
    readMaskPixels: vi.fn((layer: Layer) => {
      const mask = masks.get(layer.id);
      if (!mask) return null;
      return {
        width: 2,
        height: 1,
        data: Uint8Array.from(Array.from(mask).flatMap((v) => [v * 255, v * 255, v * 255, 255])),
      };
    }),
    replaceLayer: vi.fn((sourceId: string, targetId: string) => {
      layers.set(targetId, [...(layerBackups.get(sourceId) ?? [1, 1])]);
    }),
    replaceMask: vi.fn((sourceId: string, layerId: string) => {
      masks.set(layerId, (backups.get(sourceId) ?? new Float32Array([1, 1])).slice());
    }),
    resampleDrawable: vi.fn(),
    restoreLayer: vi.fn((sourceId: string, targetId: string) => {
      layers.set(targetId, [...(layerBackups.get(sourceId) ?? [1, 1])]);
    }),
    restoreMask: vi.fn((sourceId: string, layerId: string) => {
      masks.set(layerId, (backups.get(sourceId) ?? new Float32Array([1, 1])).slice());
    }),
    rotateLayer: vi.fn(),
    runBenchmark: vi.fn(() => null),
    uploadMask: vi.fn((layerId: string, _w: number, _h: number, data: Float32Array) => {
      masks.set(layerId, data.slice());
    }),
    ...overrides,
  };
}

function seedRedoEntry(layerId: string): void {
  state().setLayerName(layerId, 'Seed redo');
  state().undo();
  expect(state().history.redoStack).toHaveLength(1);
}

beforeEach(() => {
  state().maskClipboard = null;
  state().setResourceBridge(null);
  state().setDocument(null);
});

afterEach(() => {
  const opacityDraft = state().opacityDraft;
  if (opacityDraft?.phase === 'active') state().cancelLayerOpacityChange(opacityDraft.token);
  const conflictDraft = state().opacityDraft;
  if (conflictDraft?.phase === 'conflict') state().keepLayerOpacityCurrentState(conflictDraft.token);
  state().setResourceBridge(null);
  state().setDocument(null);
});

describe('layer model & store defects exposed by behaviour tests', () => {
  // Defect: src/model/Document.ts:206 — updateLayer sets changed = true even when updater(layer) === layer,
  // bumping document.revision and causing no-op mask calls to push phantom History entries and wipe Redo.
  it.fails('updateLayer returns the same Document reference when the updater returns the layer unchanged', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 10, height: 10 });
    const before = createDocument({ name: 'No-op update', width: 10, height: 10, layers: [a] });

    const after = updateLayer(before, a.id, (layer) => layer);

    expect(after).toBe(before);
    expect(after.revision).toBe(before.revision);
  });

  // Defect: src/model/Document.ts:206 via src/state/slices/layerMaskSlice.ts:342-345 —
  // calling setLayerMaskProperties on an unmasked layer or a second time with the same value
  // pushes a phantom History entry and clears the Redo stack.
  it.fails('does not push phantom History or wipe Redo when setLayerMaskProperties is a no-op', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 4, height: 4 });
    state().setResourceBridge(makeBridge());
    state().setDocument(createDocument({ name: 'Mask no-op', width: 4, height: 4, layers: [a], activeLayerId: a.id }));

    seedRedoEntry(a.id);
    const beforeUnmasked = doc();
    state().setLayerMaskProperties(a.id, { feather: 8 });
    expect(doc()).toBe(beforeUnmasked);
    expect(state().history.undoStack).toHaveLength(0);
    expect(state().history.redoStack).toHaveLength(1);

    state().addLayerMask('white');
    state().setLayerMaskProperties(a.id, { feather: 12 });
    seedRedoEntry(a.id);
    const undoCount = state().history.undoStack.length;
    const beforeRepeat = doc();

    state().setLayerMaskProperties(a.id, { feather: 12 });

    expect(doc()).toBe(beforeRepeat);
    expect(state().history.undoStack).toHaveLength(undoCount);
    expect(state().history.redoStack).toHaveLength(1);
  });

  // Defect: src/model/Document.ts:206 via src/state/slices/layerMaskSlice.ts:365-367 —
  // toggleLayerMaskLinked on an unmasked layer bumps revision and records a phantom "Unlink layer mask" entry.
  it.fails('does not push phantom History or wipe Redo when toggleLayerMaskLinked targets an unmasked layer', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 4, height: 4 });
    state().setDocument(createDocument({ name: 'Unmasked link', width: 4, height: 4, layers: [a], activeLayerId: a.id }));
    seedRedoEntry(a.id);
    const before = doc();

    state().toggleLayerMaskLinked(a.id);

    expect(doc()).toBe(before);
    expect(state().history.undoStack).toHaveLength(0);
    expect(state().history.redoStack).toHaveLength(1);
  });

  // Defect: src/model/Document.ts:206 via src/state/slices/layerMaskSlice.ts:353-354 —
  // previewMaskPropertiesDraft with an unchanged value still allocates a new transient-revision document
  // because updateLayer sets changed = true even when applyMaskPropertiesToLayer returns the same layer.
  it.fails('keeps the same Document reference when previewMaskPropertiesDraft previews an unchanged value', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 4, height: 4 });
    state().setResourceBridge(makeBridge());
    state().setDocument(createDocument({ name: 'Unchanged preview', width: 4, height: 4, layers: [a], activeLayerId: a.id }));
    state().addLayerMask('white');
    const before = doc();
    const begun = state().beginMaskPropertiesDraft(a.id);
    if (begun.status !== 'started') throw new Error('Expected mask draft to start');

    try {
      expect(state().previewMaskPropertiesDraft(begun.token, { feather: 0 })).toEqual({ status: 'previewed' });
      expect(doc()).toBe(before);
    } finally {
      state().cancelMaskPropertiesDraft(begun.token);
    }
  });

  // Defect: src/state/slices/layerMaskSlice.ts:110-124 — maskPropertiesSignature ignores `offset`,
  // so setLayerMaskProperties(id, { offset: ... }) silently discards the requested mask offset.
  it.fails('applies a mask offset update through setLayerMaskProperties', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 10, height: 10 });
    state().setResourceBridge(makeBridge());
    state().setDocument(createDocument({ name: 'Mask offset', width: 10, height: 10, layers: [a], activeLayerId: a.id }));
    state().addLayerMask('white');

    state().setLayerMaskProperties(a.id, { offset: { x: 12, y: -6 } });

    expect(layerById(a.id)?.maskProperties?.offset).toEqual({ x: 12, y: -6 });
  });

  // Defect: src/lib/layer/layerUngroup.ts:5-11 + src/state/layerStateHelpers.ts:555-747 —
  // reorderLayer moves only the group record, leaving children at their old indices; ungrouping
  // then leaves children at those stale indices, teleporting them below layers the group was moved above.
  it.fails('preserves visual Z-order when ungrouping a group after dragging it above a sibling', () => {
    const bg = createRasterLayer({ id: 'bg', name: 'Background', width: 10, height: 10 });
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    const c1 = createRasterLayer({ id: 'c1', name: 'Child 1', width: 10, height: 10, parentId: group.id });
    const c2 = createRasterLayer({ id: 'c2', name: 'Child 2', width: 10, height: 10, parentId: group.id });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 10, height: 10 });
    state().setDocument(createDocument({
      name: 'Reorder then ungroup',
      width: 10,
      height: 10,
      layers: [bg, group, c1, c2, top],
      activeLayerId: group.id,
    }));

    state().reorderLayer(group.id, top.id, 'above');
    expect(flattenLayerTreeTopDown(doc()).map((l) => l.id)).toEqual(['group', 'c2', 'c1', 'top', 'bg']);

    state().ungroupLayer(group.id);
    // Group was above Top, so its ungrouped children must remain above Top.
    expect(flattenLayerTreeTopDown(doc()).map((l) => l.id)).toEqual(['c2', 'c1', 'top', 'bg']);
  });

  // Defect: src/lib/layer/layerUngroup.ts:5-11 + src/state/layerStateHelpers.ts:656-747 —
  // moveActiveLayer(-1) / moveActiveLayerToBoundary(-1) moves only the group entry in document.layers;
  // ungrouping teleports the group's children back above the layers the group was moved below.
  it.fails('preserves visual Z-order when ungrouping a group after moving it down with moveActiveLayer', () => {
    const bottom = createRasterLayer({ id: 'bottom', name: 'Bottom', width: 10, height: 10 });
    const middle = createRasterLayer({ id: 'middle', name: 'Middle', width: 10, height: 10 });
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    const c1 = createRasterLayer({ id: 'c1', name: 'Child 1', width: 10, height: 10, parentId: group.id });
    state().setDocument(createDocument({
      name: 'Move down then ungroup',
      width: 10,
      height: 10,
      layers: [bottom, middle, group, c1],
      activeLayerId: group.id,
    }));

    state().moveActiveLayer(-1);
    expect(flattenLayerTreeTopDown(doc()).map((l) => l.id)).toEqual(['middle', 'group', 'c1', 'bottom']);

    state().ungroupLayer(group.id);
    expect(flattenLayerTreeTopDown(doc()).map((l) => l.id)).toEqual(['middle', 'c1', 'bottom']);
  });

  // Defect: src/lib/layer/layerUngroup.ts:5-11 — ungrouping a moved group that anchors a clipped
  // sibling silently re-anchors the clipped sibling to an unrelated layer instead of the group's child.
  it.fails('keeps a layer clipped to a moved group anchored to the group child after ungrouping', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: group.id });
    const middle = createRasterLayer({ id: 'middle', name: 'Middle', width: 10, height: 10 });
    const overlay = createRasterLayer({ id: 'overlay', name: 'Overlay', width: 10, height: 10 });
    state().setDocument(createDocument({
      name: 'Moved clipped group ungroup',
      width: 10,
      height: 10,
      layers: [group, child, middle, overlay],
      activeLayerId: group.id,
    }));

    state().reorderLayer(group.id, middle.id, 'above');
    state().setLayerClipToBelow(overlay.id, true);
    expect(clippingBaseForLayer(doc().layers, overlay.id)?.id).toBe(group.id);

    state().ungroupLayer(group.id);
    expect(clippingBaseForLayer(doc().layers, overlay.id)?.id).toBe(child.id);
  });

  // Defect: src/state/editorStore.ts:5912 — setLayerOpacity lacks a Number.isFinite guard, so
  // Math.min(1, Math.max(0, NaN)) writes opacity: NaN into the document and pushes History.
  it.fails('ignores non-finite NaN opacity in setLayerOpacity without corrupting the layer', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 10, height: 10, opacity: 0.75 });
    state().setDocument(createDocument({ name: 'NaN opacity', width: 10, height: 10, layers: [a], activeLayerId: a.id }));
    const before = doc();

    state().setLayerOpacity(a.id, Number.NaN);

    expect(doc()).toBe(before);
    expect(layerById(a.id)?.opacity).toBe(0.75);
    expect(state().history.undoStack).toHaveLength(0);
  });

  // Defect: src/state/editorStore.ts:6101 — setLayerBlendIf always clones the layer for non-default
  // Blend If without comparing equality, so repeating the exact same Blend If pushes a duplicate command.
  it.fails('is a no-op when setLayerBlendIf is called a second time with the same non-default Blend If', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 10, height: 10 });
    state().setDocument(createDocument({ name: 'BlendIf repeat', width: 10, height: 10, layers: [a], activeLayerId: a.id }));
    const custom: BlendIf = {
      channel: 'gray',
      thisLayer: { blackFull: 20, blackFade: 50, whiteFade: 210, whiteFull: 240 },
      underlying: OPEN_BLEND_IF_RANGE,
    };

    state().setLayerBlendIf(a.id, custom);
    expect(state().history.undoStack).toHaveLength(1);
    seedRedoEntry(a.id);
    const undoCount = state().history.undoStack.length;
    const beforeRepeat = doc();

    state().setLayerBlendIf(a.id, custom);

    expect(doc()).toBe(beforeRepeat);
    expect(state().history.undoStack).toHaveLength(undoCount);
    expect(state().history.redoStack).toHaveLength(1);
  });

  // Defect: src/state/slices/layerMaskSlice.ts:240-251 — addLayerMask calls publishCommandDocument
  // without passing beforeSelectedLayerIds, so switching to another layer and pressing Undo leaks
  // the other layer into selectedLayerIds (creating an unintended multi-selection).
  it.fails('restores exact selectedLayerIds when undoing addLayerMask after selecting another layer', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 4, height: 4 });
    const b = createRasterLayer({ id: 'b', name: 'B', width: 4, height: 4 });
    state().setResourceBridge(makeBridge());
    state().setDocument(createDocument({ name: 'Mask undo selection', width: 4, height: 4, layers: [a, b], activeLayerId: a.id }));
    expect(state().selectedLayerIds).toEqual(['a']);

    state().addLayerMask('white');
    state().setActiveLayer('b');
    expect(state().selectedLayerIds).toEqual(['b']);

    state().undo();

    expect(state().activeLayerId).toBe('a');
    expect(state().selectedLayerIds).toEqual(['a']);
  });

  // Defect: src/state/layerStateHelpers.ts:590-604 — dropping a layer 'above' a group it already sits
  // immediately above splices it between the group and its children and records a phantom History entry.
  it.fails('treats dropping a layer above the group it already sits immediately above as a no-op', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: group.id });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 10, height: 10 });
    state().setDocument(createDocument({
      name: 'No-op reorder above group',
      width: 10,
      height: 10,
      layers: [group, child, top],
      activeLayerId: top.id,
    }));
    seedRedoEntry(top.id);
    const before = doc();
    expect(flattenLayerTreeTopDown(before).map((l) => l.id)).toEqual(['top', 'group', 'child']);

    state().reorderLayer(top.id, group.id, 'above');

    expect(doc()).toBe(before);
    expect(state().history.undoStack).toHaveLength(0);
    expect(state().history.redoStack).toHaveLength(1);
  });

  // Defect: src/state/slices/layerMaskSlice.ts:267,325 — deleteLayerMask and applyLayerMask leave stale
  // maskProperties (feather, density, inverted, unlinked offset) and maskLinked: false on maskless layers.
  it.fails.each(['delete', 'apply'] as const)(
    'clears maskProperties and resets maskLinked when %s removes a layer mask',
    (action) => {
      const a = createRasterLayer({ id: 'a', name: 'A', width: 10, height: 10 });
      state().setResourceBridge(makeBridge());
      state().setDocument(createDocument({ name: 'Stale mask props', width: 10, height: 10, layers: [a], activeLayerId: a.id }));

      state().addLayerMask('white');
      state().setLayerMaskProperties(a.id, { feather: 14, density: 0.4, inverted: true });
      state().toggleLayerMaskLinked(a.id);
      state().setLayerOffset(a.id, { x: 8, y: 4 });
      expect(layerById(a.id)?.maskLinked).toBe(false);
      expect(layerById(a.id)?.maskProperties).toMatchObject({ feather: 14, density: 0.4, inverted: true, offset: { x: -8, y: -4 } });

      if (action === 'delete') state().deleteLayerMask(a.id);
      else state().applyLayerMask(a.id);

      const after = layerById(a.id)!;
      expect(after.hasMask).toBe(false);
      expect(after.maskProperties).toBeUndefined();
      expect(after.maskLinked).toBe(true);
    },
  );

  // Defect: src/state/slices/layerStackSlice.ts:265-285 — when a later backup copy throws during
  // multi-layer deleteActiveLayer, already-captured backup textures are never released via disposeBackup.
  it.fails('disposes already-captured backup textures when deleteActiveLayer fails mid-backup', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 10, height: 10 });
    const b = createRasterLayer({ id: 'b', name: 'B', width: 10, height: 10 });
    const liveBackups = new Set<string>();
    let copyCalls = 0;
    const bridge = makeBridge({
      copyLayer: vi.fn((_sourceId: string, backupId: string) => {
        copyCalls += 1;
        if (copyCalls === 2) throw new Error('Second layer backup OOM');
        liveBackups.add(backupId);
      }),
      disposeBackup: vi.fn((backupId: string) => {
        liveBackups.delete(backupId);
      }),
    });
    state().setResourceBridge(bridge);
    state().setDocument(createDocument({ name: 'Delete backup leak', width: 10, height: 10, layers: [a, b], activeLayerId: b.id }));
    state().setLayerSelection([a.id, b.id], b.id);
    const before = doc();

    expect(() => state().deleteActiveLayer()).toThrow('Second layer backup OOM');
    expect(doc()).toBe(before);
    expect(state().history.undoStack).toHaveLength(0);
    expect(liveBackups.size).toBe(0);
  });

  // Defect: src/state/slices/layerMaskSlice.ts:268-277,329-338 — deleteLayerMask and applyLayerMask leak
  // captured GPU backup textures when a subsequent bridge call throws during command execution.
  it.fails.each(['deleteMask', 'applyMask'] as const)(
    'disposes captured backup textures when %s throws after backup capture',
    (operation) => {
      const a = createRasterLayer({ id: 'a', name: 'A', width: 10, height: 10 });
      const liveBackups = new Set<string>();
      const bridge = makeBridge({
        copyLayer: vi.fn((_sourceId: string, backupId: string) => {
          liveBackups.add(backupId);
        }),
        copyMask: vi.fn((_layerId: string, backupId: string) => {
          liveBackups.add(backupId);
        }),
        disposeBackup: vi.fn((backupId: string) => {
          liveBackups.delete(backupId);
        }),
        deleteMask: vi.fn(() => {
          if (operation === 'deleteMask') throw new Error('deleteMask GPU failure');
        }),
        applyMask: vi.fn(() => {
          if (operation === 'applyMask') throw new Error('applyMask GPU failure');
        }),
      });
      state().setResourceBridge(bridge);
      state().setDocument(createDocument({ name: 'Mask op leak', width: 10, height: 10, layers: [a], activeLayerId: a.id }));
      state().addLayerMask('white');
      const before = doc();

      if (operation === 'deleteMask') {
        expect(() => state().deleteLayerMask(a.id)).toThrow('deleteMask GPU failure');
      } else {
        expect(() => state().applyLayerMask(a.id)).toThrow('applyMask GPU failure');
      }

      expect(doc()).toBe(before);
      expect(liveBackups.size).toBe(0);
    },
  );

  // Defect: src/model/Document.ts:318-320 — normalizeSearchText strips everything outside [a-z0-9],
  // collapsing non-Latin queries like CJK or Cyrillic to "" so filterLayerTreeTopDown returns all layers unmatched.
  it.fails('filters layers with non-ASCII Unicode names instead of collapsing the query to empty', () => {
    const jp = createRasterLayer({ id: 'jp', name: '写真', width: 10, height: 10 });
    const cyrillic = createRasterLayer({ id: 'ru', name: 'Слой фона', width: 10, height: 10 });
    const ascii = createRasterLayer({ id: 'en', name: 'Background', width: 10, height: 10 });
    const document = createDocument({ name: 'Unicode search', width: 10, height: 10, layers: [ascii, cyrillic, jp] });

    const jpResult = filterLayerTreeTopDown(document, '写真');
    expect(jpResult.layers.map((l) => l.id)).toEqual(['jp']);
    expect(jpResult.matchingLayerIds).toEqual(new Set(['jp']));

    const ruResult = filterLayerTreeTopDown(document, 'слой');
    expect(ruResult.layers.map((l) => l.id)).toEqual(['ru']);
    expect(ruResult.matchingLayerIds).toEqual(new Set(['ru']));
  });
});

describe('layer operations edge cases (empty/one/many, odd names, idempotency, failure rollback, Undo/Redo)', () => {
  it('deletes down to 0 layers, adds back onto an empty stack, and round-trips Undo/Redo cleanly', () => {
    const bridge = makeBridge();
    const only = createRasterLayer({ id: 'only', name: 'Only', width: 8, height: 8 });
    state().setResourceBridge(bridge);
    state().setDocument(createDocument({ name: 'One to zero', width: 8, height: 8, layers: [only], activeLayerId: only.id }));
    const initial = doc();

    state().deleteActiveLayer();
    expect(doc().layers).toEqual([]);
    expect(state().activeLayerId).toBeNull();
    expect(state().selectedLayerIds).toEqual([]);
    expect(state().activeEditTarget).toBeNull();

    // Operations on a 0-layer document stay safe no-ops without pushing History.
    const emptyDoc = doc();
    state().deleteActiveLayer();
    state().duplicateActiveLayer();
    state().groupActiveLayer();
    state().moveActiveLayer(1);
    state().moveActiveLayerToBoundary(-1);
    state().showAllLayers();
    state().setAllGroupsCollapsed(true);
    expect(doc()).toBe(emptyDoc);
    expect(state().history.undoStack).toHaveLength(1);

    // Adding a layer back to an empty stack works and restores cleanly on Undo/Redo.
    state().addLayer({ name: 'Fresh' });
    expect(doc().layers).toHaveLength(1);
    const freshId = doc().layers[0]!.id;
    expect(state().activeLayerId).toBe(freshId);
    expect(state().selectedLayerIds).toEqual([freshId]);

    state().undo();
    expect(doc().layers).toEqual([]);
    expect(state().activeLayerId).toBeNull();
    expect(state().selectedLayerIds).toEqual([]);

    state().undo();
    expect(doc()).toBe(initial);
    expect(state().activeLayerId).toBe(only.id);
    expect(state().selectedLayerIds).toEqual([only.id]);

    state().redo();
    expect(doc().layers).toEqual([]);
    state().redo();
    expect(doc().layers.map((l) => l.id)).toEqual([freshId]);
  });

  it('handles odd layer names (whitespace, Unicode, emoji, regex chars, __proto__) across add, rename, duplicate, and group', () => {
    const a = createRasterLayer({ id: 'a', name: 'Background', width: 8, height: 8 });
    state().setDocument(createDocument({ name: 'Odd names', width: 8, height: 8, layers: [a], activeLayerId: a.id }));

    // Whitespace-only rename is ignored; whitespace-only add/group/duplicate names fall back cleanly.
    state().setLayerName(a.id, '   \t\n  ');
    expect(layerById(a.id)?.name).toBe('Background');
    expect(state().history.undoStack).toHaveLength(0);

    state().addLayer({ name: '   ' });
    expect(doc().layers[1]?.name).toBe('Layer 2');

    state().addGroup({ name: '  \n\t ' });
    expect(doc().layers[2]?.name).toBe('Group 3');

    const oddNames = ['Photo (1) [v2] $100 + * ?', '🎨 Café 写真', '__proto__', 'constructor'];
    for (const odd of oddNames) {
      state().setLayerName(a.id, `  ${odd}  `);
      expect(layerById(a.id)?.name).toBe(odd);
    }

    // Duplicate trims/preserves odd base names and increments collision numbers cleanly.
    state().setActiveLayer(a.id);
    state().setLayerName(a.id, '🎨 Photo (1) [v2] $100');
    state().duplicateActiveLayer({ name: '   ' });
    const firstCopy = doc().layers.find((l) => l.id === state().activeLayerId)!;
    expect(firstCopy.name).toBe('🎨 Photo (1) [v2] $100 copy');

    state().setActiveLayer(a.id);
    state().duplicateActiveLayer();
    const secondCopy = doc().layers.find((l) => l.id === state().activeLayerId)!;
    expect(secondCopy.name).toBe('🎨 Photo (1) [v2] $100 copy 2');

    state().undo();
    expect(doc().layers.some((l) => l.id === secondCopy.id)).toBe(false);
    state().redo();
    expect(doc().layers.some((l) => l.id === secondCopy.id)).toBe(true);
  });

  it('keeps second identical property and boundary calls strictly no-op without wiping Redo', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 8, height: 8 });
    const b = createRasterLayer({ id: 'b', name: 'B', width: 8, height: 8 });
    state().setDocument(createDocument({ name: 'Idempotency', width: 8, height: 8, layers: [a, b], activeLayerId: b.id }));

    state().setLayerVisibility(b.id, false);
    state().setLayerLocked(b.id, true);
    state().setLayerOpacity(b.id, 0.5);
    state().setLayerBlendMode(b.id, 'multiply');
    state().setLayerColorLabel(b.id, 'green');
    state().setLayerClipToBelow(b.id, true);
    state().setLayerName(b.id, 'Custom');

    seedRedoEntry(a.id);
    const undoCount = state().history.undoStack.length;
    const before = doc();

    state().setLayerVisibility(b.id, false);
    state().setLayerLocked(b.id, true);
    state().setLayerOpacity(b.id, 0.5);
    state().setLayerBlendMode(b.id, 'multiply');
    state().setLayerColorLabel(b.id, 'green');
    state().setLayerClipToBelow(b.id, true);
    state().setLayerName(b.id, 'Custom');
    state().moveActiveLayer(1);
    state().moveActiveLayerToBoundary(1);

    expect(doc()).toBe(before);
    expect(state().history.undoStack).toHaveLength(undoCount);
    expect(state().history.redoStack).toHaveLength(1);
  });

  it('cleans up partially allocated textures when addLayer or multi-layer duplicateActiveLayer throws', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 8, height: 8 });
    const b = createRasterLayer({ id: 'b', name: 'B', width: 8, height: 8 });
    const liveTextures = new Set<string>([a.id, b.id]);
    let dupCalls = 0;
    const bridge = makeBridge({
      createLayer: vi.fn((layer: Layer) => {
        liveTextures.add(layer.id);
        throw new Error('createLayer upload failed');
      }),
      duplicateLayer: vi.fn((_sourceId: string, target: Layer) => {
        dupCalls += 1;
        liveTextures.add(target.id);
        if (dupCalls === 2) throw new Error('second duplicate failed');
      }),
      disposeLayer: vi.fn((layerId: string) => {
        liveTextures.delete(layerId);
      }),
    });
    state().setResourceBridge(bridge);
    state().setDocument(createDocument({ name: 'Failure cleanup', width: 8, height: 8, layers: [a, b], activeLayerId: b.id }));
    const before = doc();

    expect(() => state().addLayer({ name: 'Fails' })).toThrow('createLayer upload failed');
    expect(doc()).toBe(before);
    expect(state().history.undoStack).toHaveLength(0);
    expect([...liveTextures]).toEqual([a.id, b.id]);

    state().setLayerSelection([a.id, b.id], b.id);
    expect(() => state().duplicateActiveLayer()).toThrow('second duplicate failed');
    expect(doc()).toBe(before);
    expect(state().history.undoStack).toHaveLength(0);
    expect([...liveTextures]).toEqual([a.id, b.id]);
  });

  it('walks an end-to-end layer lifecycle (add, mask, clip, duplicate, group, lock, hide, ungroup, delete) with full Undo/Redo', () => {
    const bridge = makeBridge();
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 16, height: 12 });
    state().setResourceBridge(bridge);
    state().setDocument(createDocument({ name: 'Lifecycle', width: 16, height: 12, layers: [base], activeLayerId: base.id }));
    const snapshots: Array<{ document: ReturnType<typeof doc>; selected: string[] }> = [
      { document: doc(), selected: [...state().selectedLayerIds] },
    ];
    const record = () => snapshots.push({ document: doc(), selected: [...state().selectedLayerIds] });

    state().addLayer({ name: 'Paint' });
    const paintId = state().activeLayerId!;
    record();

    state().setLayerClipToBelow(paintId, true);
    expect(clippingBaseForLayer(doc().layers, paintId)?.id).toBe(base.id);
    record();

    state().addLayerMask('white');
    expect(layerById(paintId)?.hasMask).toBe(true);
    record();

    state().duplicateActiveLayer();
    const dupId = state().activeLayerId!;
    expect(layerById(dupId)?.clipToBelow).toBe(true);
    expect(layerById(dupId)?.hasMask).toBe(true);
    record();

    state().setLayerSelection([paintId, dupId], dupId);
    state().groupActiveLayer(true, 'Paint Group');
    const groupId = state().activeLayerId!;
    expect(layerById(groupId)?.type).toBe('group');
    record();

    state().setLayerLocked(groupId, true);
    state().setLayerVisibility(groupId, false);
    expect(layerById(groupId)).toMatchObject({ locked: true, visible: false });
    record();

    state().ungroupLayer(groupId);
    expect(layerById(groupId)).toBeUndefined();
    record();

    state().deleteActiveLayer();
    record();

    // Unwind all the way back to the initial document and replay all the way forward.
    const totalSteps = state().history.undoStack.length;
    expect(totalSteps).toBe(9);
    for (let step = 0; step < totalSteps; step += 1) {
      state().undo();
    }
    expect(doc()).toBe(snapshots[0]!.document);
    expect(state().selectedLayerIds).toEqual(snapshots[0]!.selected);

    for (let step = 0; step < totalSteps; step += 1) {
      state().redo();
    }
    expect(doc()).toBe(snapshots[snapshots.length - 1]!.document);
  });

  it('releases dependent clipping above an unclipped adjustment when a middle clipped adjustment is released, with Undo/Redo', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8 });
    const adj = createAdjustmentLayer({ id: 'adj', name: 'Adj', width: 8, height: 8, effects: [], clipToBelow: true });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 8, height: 8, clipToBelow: true });
    state().setDocument(createDocument({ name: 'Adj clip release', width: 8, height: 8, layers: [base, adj, top], activeLayerId: adj.id }));

    expect(clippingBaseForLayer(doc().layers, top.id)?.id).toBe(base.id);
    state().setLayerClipToBelow(adj.id, false);

    // Adj cannot anchor a clipping run, so Top must also normalize to unclipped.
    expect(layerById(adj.id)).toMatchObject({ clipToBelow: false, adjustmentScope: 'backdrop' });
    expect(layerById(top.id)?.clipToBelow).toBe(false);

    state().undo();
    expect(layerById(adj.id)).toMatchObject({ clipToBelow: true, adjustmentScope: 'clipping-base' });
    expect(layerById(top.id)?.clipToBelow).toBe(true);
    expect(clippingBaseForLayer(doc().layers, top.id)?.id).toBe(base.id);

    state().redo();
    expect(layerById(top.id)?.clipToBelow).toBe(false);
  });

  it('handles zero-dimension and large-dimension layer stacks safely across structural commands and Undo', () => {
    const zero = createRasterLayer({ id: 'zero', name: 'Zero', width: 0, height: 0 });
    state().setDocument(createDocument({ name: 'Zero doc', width: 0, height: 0, layers: [zero], activeLayerId: zero.id }));

    state().addLayer({ name: 'Zero 2' });
    state().groupActiveLayer();
    state().undo();
    state().undo();
    expect(doc().layers.map((l) => l.id)).toEqual(['zero']);

    const huge = createRasterLayer({ id: 'huge', name: 'Huge', width: 16_384, height: 16_384 });
    state().setDocument(createDocument({ name: 'Huge doc', width: 16_384, height: 16_384, layers: [huge], activeLayerId: huge.id }));
    state().setLayerVisibility(huge.id, false);
    state().setLayerLocked(huge.id, true);
    expect(layerById(huge.id)).toMatchObject({ visible: false, locked: true, size: { w: 16_384, h: 16_384 } });
    state().undo();
    state().undo();
    expect(layerById(huge.id)).toMatchObject({ visible: true, locked: false });
  });
});
