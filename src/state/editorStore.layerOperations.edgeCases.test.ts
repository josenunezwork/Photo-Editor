import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument, createDocument, flattenLayerTreeTopDown, updateLayer } from '@/model/Document';
import { filterLayerTreeTopDown } from '@/lib/layer/layerSearch';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createRasterLayer,
  createTextContent,
  findLayerById,
  OPEN_BLEND_IF_RANGE,
  type BlendIf,
  type Layer,
  activeLayerOf,
} from '@/model/Layer';
import { arrangeHistoryLabel, arrangeLayers, type LayerArrangeKind } from '@/lib/layer/layerArrange';
import { sourceToDocumentPoint, layerDocumentBounds } from '@/lib/layer/layerTransform';
import { clippingBaseForLayer } from '@/model/LayerClipping';

import { useEditorStore, type LayerResourceBridge, type LayerBatchNamingRequest } from './editorStore';
import { createGimpshopArchive, parseGimpshopProject } from '@/lib/project/gimpshop';
import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import { detachLayerStylePreset } from '@/lib/layer/layerStylePresetCapture';
import type { LayerStyleSelectionRequest } from '@/state/slices/layerStyleSelectionSlice';
import { sizeEachLayer } from '@/state/layerSetTransform';
import { BACKGROUND_REPLACEMENT_COPY } from '@/lib/selection/backgroundReplacementCopy';
import { createSelectionFromMask } from '@/model/Selection';
import { createLutAsset } from '@/model/LutAsset';
import { MATCH_COLOR_COPY } from '@/ui/canvas/hooks/matchColorCopy';
import { registerPendingFullResolutionUpgrade, awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import { layerContentBounds, setLayerAlphaReader, setLayerPixelBoundsReader } from '@/lib/layer/layerContentBounds';
import { layerShowsInSelection, photoMaskTarget, topOfPhoto } from '@/lib/selection/photoLayers';
import { createVectorFill, createVectorStroke, shapePathFromRect } from '@/model/VectorContent';
import type { LayerResourceBridge as LayerResourceBridge2 } from './layerResourceBridge';
import {
  expandAncestorGroups,
  insertLayer,
  insertionIndexAboveActive,
  isolateLayerVisibilityInDocument,
  moveLayerSetOneStep,
  moveLayerSetToSiblingBoundary,
  parentForNewLayer,
  reorderLayerSet,
} from './layerStateHelpers';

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
  it('updateLayer returns the same Document reference when the updater returns the layer unchanged', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 10, height: 10 });
    const before = createDocument({ name: 'No-op update', width: 10, height: 10, layers: [a] });

    const after = updateLayer(before, a.id, (layer) => layer);

    expect(after).toBe(before);
    expect(after.revision).toBe(before.revision);
  });

  // Defect: src/model/Document.ts:206 via src/state/slices/layerMaskSlice.ts:342-345 —
  // calling setLayerMaskProperties a second time with the same value (e.g., MaskCommandDialog OK
  // or MaskProperties bound-clamp) pushes a phantom History entry and clears the Redo stack.
  it('does not push phantom History or wipe Redo when setLayerMaskProperties is a no-op', () => {
    const a = createRasterLayer({ id: 'a', name: 'A', width: 4, height: 4 });
    state().setResourceBridge(makeBridge());
    state().setDocument(createDocument({ name: 'Mask no-op', width: 4, height: 4, layers: [a], activeLayerId: a.id }));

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

  // Defect: src/model/Document.ts:206 via src/state/slices/layerMaskSlice.ts:353-354 —
  // previewMaskPropertiesDraft with an unchanged value still allocates a new transient-revision document
  // because updateLayer sets changed = true even when applyMaskPropertiesToLayer returns the same layer.
  it('keeps the same Document reference when previewMaskPropertiesDraft previews an unchanged value', () => {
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

  // Defect: src/lib/layer/layerUngroup.ts:5-11 + src/state/layerStateHelpers.ts:555-747 —
  // reorderLayer moves only the group record, leaving children at their old indices; ungrouping
  // then leaves children at those stale indices, teleporting them below layers the group was moved above.
  it('preserves visual Z-order when ungrouping a group after dragging it above a sibling', () => {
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
  it('preserves visual Z-order when ungrouping a group after moving it down with moveActiveLayer', () => {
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
  it('keeps a layer clipped to a moved group anchored to the group child after ungrouping', () => {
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

  // Defect: src/state/editorStore.ts:6101 — setLayerBlendIf always clones the layer for non-default
  // Blend If without comparing equality, so repeating the exact same Blend If pushes a duplicate command.
  it('is a no-op when setLayerBlendIf is called a second time with the same non-default Blend If', () => {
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
  it('restores exact selectedLayerIds when undoing addLayerMask after selecting another layer', () => {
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
  it('treats dropping a layer above the group it already sits immediately above as a no-op', () => {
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
  it.each(['delete', 'apply'] as const)(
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

      // Undo brings the removed mask's settings back exactly.
      state().undo();
      const restored = layerById(a.id)!;
      expect(restored.hasMask).toBe(true);
      expect(restored.maskLinked).toBe(false);
      expect(restored.maskProperties).toEqual({ feather: 14, density: 0.4, inverted: true, offset: { x: -8, y: -4 } });

      // Redo, then a later Add Mask starts clean.
      state().redo();
      state().addLayerMask('white');
      const added = layerById(a.id)!;
      expect(added.hasMask).toBe(true);
      expect(added.maskProperties).toBeUndefined();
      expect(added.maskLinked).toBe(true);
    },
  );

  // Defect: src/state/slices/layerStackSlice.ts:265-285 — when a later backup copy throws during
  // multi-layer deleteActiveLayer, already-captured backup textures are never released via disposeBackup.
  it('disposes already-captured backup textures when deleteActiveLayer fails mid-backup', () => {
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

  it('gives a photo that was replaced in its frame back on Undo, with its pixels and mask', () => {
    const copied = new Map<string, string>();
    const bridge = makeBridge({ copyLayer: vi.fn((id: string, backup: string) => { copied.set(backup, id); }), copyMask: vi.fn((id: string, backup: string) => { copied.set(backup, id); }) });
    state().setResourceBridge(bridge);
    const old = { ...createRasterLayer({ id: 'old', name: 'Old', width: 10, height: 10 }), hasMask: true };
    state().setDocument(createDocument({ name: 'Frame', width: 20, height: 20, layers: [old], activeLayerId: old.id }));

    state().replaceFramedPhoto(old.id, { ...createRasterLayer({ id: 'new', name: 'New', width: 20, height: 20 }), clipToBelow: true }, 'Replace photo');
    expect(doc().layers.map((layer) => layer.id)).toEqual(['new']);
    expect(bridge.disposeLayer).toHaveBeenCalledWith(old.id);

    state().undo();
    expect(doc().layers).toEqual([old]);
    const [backup, id, maskBackup] = vi.mocked(bridge.replaceLayer).mock.lastCall!;
    expect([copied.get(backup), id, copied.get(maskBackup!)]).toEqual([old.id, old.id, old.id]);
  });

  // Defect: src/state/slices/layerMaskSlice.ts:268-277,329-338 — deleteLayerMask and applyLayerMask leak
  // captured GPU backup textures when a subsequent bridge call throws during command execution.
  it.each(['deleteMask', 'applyMask'] as const)(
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
  it('filters layers with non-ASCII Unicode names instead of collapsing the query to empty', () => {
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
  it('goes on to the layer below the deleted one, inside its group, and to the one above at the bottom', () => {
    const raster = (id: string, parentId: string | null = null) => createRasterLayer({ id, name: id, width: 8, height: 8, parentId });
    const layers = [raster('photo'), createGroupLayer({ id: 'group', name: 'group', width: 8, height: 8 }), raster('low', 'group'), raster('high', 'group'), raster('top')];
    state().setResourceBridge(makeBridge());
    state().setDocument(createDocument({ name: 'Next in hand', width: 8, height: 8, layers, activeLayerId: 'top' }));
    const next: (string | null)[] = [];
    for (const id of ['top', 'high', 'low', 'photo']) {
      state().setActiveLayer(id);
      state().deleteActiveLayer();
      next.push(state().activeLayerId);
    }
    expect(next).toEqual(['group', 'low', 'group', 'group']);
  });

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
    expect(doc().layers[1]?.name).toBe('Layer 1');

    state().addGroup({ name: '  \n\t ' });
    expect(doc().layers[2]?.name).toBe('Group 1');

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

  it('walks an end-to-end layer lifecycle (add, mask, clip, duplicate, group, lock, ungroup, delete) with full Undo/Redo', () => {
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
    expect(layerById(groupId)).toMatchObject({ locked: true });
    record();

    // A locked group refuses Ungroup; unlocking is its own History step.
    state().ungroupLayer(groupId);
    expect(layerById(groupId)?.type).toBe('group');
    state().setLayerLocked(groupId, false);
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
});

describe('Flip Layer on a layer that is already warped or turned', () => {
  // Flip mirrors the source pixels in place, so a source point (u, v) now holds what (W - u, v) held.
  // The picture stays consistent only if the layer's geometry is mirrored with it: every source
  // point must land on the mirror image of where its content stood, inside the same bounding box.
  const SIZE = { w: 80, h: 40 };
  const probes = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 40 }, { x: 0, y: 40 }, { x: 20, y: 10 }, { x: 61, y: 33 }];
  const box = (layer: Layer) => {
    const points = [probes[0]!, probes[1]!, probes[2]!, probes[3]!].map((point) => sourceToDocumentPoint(layer, point));
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  };
  const shapes: readonly { readonly name: string; readonly geometry: Partial<Layer> }[] = [
    { name: 'a perspective warp', geometry: { quad: { corners: [{ x: 30, y: 20 }, { x: 150, y: 35 }, { x: 140, y: 95 }, { x: 22, y: 70 }] } } },
    { name: 'a rotation', geometry: { rotation: Math.PI / 6, offset: { x: 40, y: 30 } } },
    { name: 'a rotation and a stretch', geometry: { rotation: -0.4, offset: { x: 25, y: 35 }, size: { w: 120, h: 30 } } },
  ];
  const cases = shapes.flatMap((shape) => (['horizontal', 'vertical'] as const).map((axis) => ({ ...shape, axis })));

  it.each(cases)('$axis flip of a layer with $name mirrors every point inside the same bounds, and Undo is exact', ({ axis, geometry }) => {
    const layer = { ...createRasterLayer({ id: 'warped', name: 'Warped', width: SIZE.w, height: SIZE.h }), ...geometry } as Layer;
    state().setDocument(createDocument({ name: 'Flip warped', width: 200, height: 120, layers: [layer], activeLayerId: layer.id }));
    const bridge = makeBridge();
    state().setResourceBridge(bridge);
    const before = doc();
    const beforeBox = box(layerById(layer.id)!);

    state().flipLayer(layer.id, axis);

    const horizontal = axis === 'horizontal';
    expect(bridge.flipLayer).toHaveBeenCalledExactlyOnceWith(layer.id, horizontal, !horizontal);
    expect(state().history.undoStack.map((command) => command.label)).toEqual([horizontal ? 'Flip layer horizontal' : 'Flip layer vertical']);
    const flipped = layerById(layer.id)!;
    const afterBox = box(flipped);
    for (const edge of ['left', 'right', 'top', 'bottom'] as const) expect(afterBox[edge]).toBeCloseTo(beforeBox[edge], 6);
    expect(flipped.sourceSize).toEqual(layer.sourceSize);
    for (const probe of probes) {
      const heldBefore = { x: horizontal ? SIZE.w - probe.x : probe.x, y: horizontal ? probe.y : SIZE.h - probe.y };
      const stood = sourceToDocumentPoint(before.layers[0]!, heldBefore);
      const stands = sourceToDocumentPoint(flipped, probe);
      expect(stands.x).toBeCloseTo(horizontal ? beforeBox.left + beforeBox.right - stood.x : stood.x, 6);
      expect(stands.y).toBeCloseTo(horizontal ? stood.y : beforeBox.top + beforeBox.bottom - stood.y, 6);
    }

    state().undo();
    expect(doc().layers).toBe(before.layers);
    expect(bridge.flipLayer).toHaveBeenCalledTimes(2);
    expect(bridge.flipLayer).toHaveBeenLastCalledWith(layer.id, horizontal, !horizontal);
    state().redo();
    expect(layerById(layer.id)).toEqual(flipped);
    expect(bridge.flipLayer).toHaveBeenCalledTimes(3);
  });
});

describe('editorStore.duplicateLayerProjectReload', () => {
// Duplicate Layer used to hand the copy the source's own `effects` and `styles` arrays, so the
// two layers carried the same effect and style ids. The .gimpshop reader refuses a manifest with
// a repeated effect or style id, so a project saved after duplicating an adjusted or styled layer
// could not be opened again.


const state = () => useEditorStore.getState();

/** A bridge whose every method is an inert spy: these actions only need one to exist. */
function inertBridge(): LayerResourceBridge {
  const methods = new Map<PropertyKey, unknown>();

  return new Proxy({}, {
    get: (_target, key) => {
      if (key === 'executeManualDocumentGeometry' || key === 'then') return undefined;
      if (!methods.has(key)) methods.set(key, vi.fn());

      return methods.get(key);
    },
  }) as LayerResourceBridge;
}

async function saveAndReopen() {
  const document = state().document!;
  const pixels = (layer: Layer) => ({ width: layer.sourceSize.w, height: layer.sourceSize.h, data: new Uint8Array(layer.sourceSize.w * layer.sourceSize.h * 4) });
  const archive = await createGimpshopArchive({
    document,
    viewport: { zoom: 1, panX: 0, panY: 0 },
    encodePixels: async (source) => new Uint8Array(source.data),
    readLayerPixels: pixels,
    readMaskPixels: pixels,
  });

  return parseGimpshopProject({
    arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
    size: archive.byteLength,
  } as File);
}

function allIds(layers: readonly Layer[], key: 'effects' | 'styles'): string[] {
  return layers.flatMap((layer) => layer[key].map((entry) => entry.id));
}

describe('a project saved after Duplicate Layer reopens', () => {
  beforeEach(() => {
    state().setResourceBridge(inertBridge());
    state().newDocument(8, 4, 'transparent');
  });

  it('gives the copy of an adjusted, styled layer its own effect and style ids', async () => {
    state().addEffectToActiveLayer('brightness-contrast');
    state().addLayerStyle('drop-shadow');
    const source = state().document!.layers[0]!;
    expect(source.effects).toHaveLength(1);
    expect(source.styles).toHaveLength(1);

    state().duplicateActiveLayer();

    const layers = state().document!.layers;
    expect(layers).toHaveLength(2);
    expect(new Set(allIds(layers, 'effects')).size).toBe(2);
    expect(new Set(allIds(layers, 'styles')).size).toBe(2);
    // The copy is the same adjustment and style, only under its own identity.
    expect(layers[1]!.effects.map(({ id: _id, ...rest }) => rest)).toEqual(source.effects.map(({ id: _id, ...rest }) => rest));
    expect(layers[1]!.styles.map(({ id: _id, ...rest }) => rest)).toEqual(source.styles.map(({ id: _id, ...rest }) => rest));
    // The source layer is untouched, so Undo and the source's own panels keep their ids.
    expect(layers[0]).toBe(source);

    const reopened = await saveAndReopen();
    expect(reopened.document.layers).toHaveLength(2);
    expect(reopened.document.layers[1]!.effects).toHaveLength(1);
    expect(reopened.document.layers[1]!.styles).toHaveLength(1);
  });

  it('gives every layer of a duplicated group its own effect ids', async () => {
    state().addEffectToActiveLayer('brightness-contrast');
    state().groupActiveLayer();
    const group = state().document!.layers.find((layer) => layer.type === 'group')!;
    state().setActiveLayer(group.id);

    state().duplicateActiveLayer();

    const layers = state().document!.layers;
    expect(allIds(layers, 'effects')).toHaveLength(2);
    expect(new Set(allIds(layers, 'effects')).size).toBe(2);
    await expect(saveAndReopen()).resolves.toBeDefined();
  });
});

// The size fields keep exact geometry ("display rounding never writes back"), so a layer scaled to
// 50 % of an odd width holds a fractional display size. The reader demanded whole pixels for
// `size`, so the saved project was refused on reopen.
describe('a project saved after a fractional layer resize reopens', () => {
  beforeEach(() => {
    state().setResourceBridge(inertBridge());
    state().newDocument(9, 5, 'transparent');
  });

  it('keeps a layer scaled to a fractional display size', async () => {
    const layerId = state().document!.layers[0]!.id;
    state().setLayerSize(layerId, { w: 4.5, h: 2.5 });
    expect(state().document!.layers[0]!.size).toEqual({ w: 4.5, h: 2.5 });

    const reopened = await saveAndReopen();

    expect(reopened.document.layers[0]!.size).toEqual({ w: 4.5, h: 2.5 });
    expect(reopened.document.layers[0]!.sourceSize).toEqual({ w: 9, h: 5 });
  });

  it('keeps a layer enlarged past the canvas pixel limit, which only its source pixels are bound by', async () => {
    const layerId = state().document!.layers[0]!.id;
    state().setLayerSize(layerId, { w: 20_000, h: 11_111 });

    const reopened = await saveAndReopen();

    expect(reopened.document.layers[0]!.size).toEqual({ w: 20_000, h: 11_111 });
  });
});

// An OpenRaster stack may name a layer "" and the importer keeps it. The writer saved that name
// and the reader then refused the whole project for it.
describe('a project holding unnamed layers reopens', () => {
  it('reopens a project holding an unnamed layer and an unnamed document', async () => {
    const layer = { ...createRasterLayer({ id: 'unnamed', name: 'placeholder', width: 4, height: 2 }), name: '' };
    const document = { ...createDocument({ name: 'placeholder', width: 4, height: 2, layers: [layer] }), name: '' };
    const archive = await createGimpshopArchive({
      document,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      encodePixels: async (source) => new Uint8Array(source.data),
      readLayerPixels: () => ({ width: 4, height: 2, data: new Uint8Array(32) }),
      readMaskPixels: () => null,
    });
    const reopened = await parseGimpshopProject({
      arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
      size: archive.byteLength,
    } as File);

    expect(reopened.document.layers).toHaveLength(1);
    expect(reopened.document.layers[0]!.name).toBe('Layer');
    expect(reopened.document.name).toBe('Untitled');
  });
});
});

describe('editorStore.reviewedLayerActions', () => {
  beforeEach(() => {
    useEditorStore.setState({ resourceBridge: null, customLayerStylePresets: [] });
    const layers = ['First', 'Second', 'Unselected'].map((name, index) => ({
      ...createRasterLayer({ id: name, name, width: 10, height: 8 }), offset: { x: index + 2, y: index + 3 },
    }));
    useEditorStore.getState().setDocument(createDocument({ name: 'Selected layers', width: 40, height: 30, layers, activeLayerId: 'Second' }));
    useEditorStore.getState().setLayerSelection(['First', 'Second'], 'Second');
  });

  function naming(): LayerBatchNamingRequest {
    const state = useEditorStore.getState();
    return { expectedDocument: state.document!, members: state.selectedLayerIds.map(layerId => ({ layerId, originalName: layerId, name: 'Renamed ' + layerId })) };
  }
  function styleRequest(): LayerStyleSelectionRequest {
    const state = useEditorStore.getState();
    const preset = LAYER_STYLE_PRESETS[0]!;
    const definition = detachLayerStylePreset(preset);
    if (!definition) throw new Error('Expected a valid style preset.');
    return { expectedDocument: state.document!, expectedHistory: state.history, expectedEpoch: state.documentReplacementEpoch,
      expectedBridge: state.resourceBridge, expectedSelection: state.selectedLayerIds, expectedActiveId: state.activeLayerId,
      expectedEditTarget: state.activeEditTarget, expectedEffectId: state.selectedEffectId, memberIds: [...state.selectedLayerIds],
      choice: { source: 'builtin', id: preset.id }, definition, expectedPreset: preset };
  }
  /** What the Align buttons of the Move row and the Layers panel do. */
  function align(kind: LayerArrangeKind) {
    const { commitDocumentChange, document, selectedLayerIds } = useEditorStore.getState();
    commitDocumentChange(arrangeHistoryLabel(kind, selectedLayerIds.length), document!, arrangeLayers(document!, selectedLayerIds, kind, 'canvas'));
  }
  function expectRoundTrip(before: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>) {
    const after = useEditorStore.getState().document;
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(['First', 'Second']);
    expect(useEditorStore.getState().activeLayerId).toBe('Second');
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toEqual(after);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(['First', 'Second']);
  }

  describe('native reviewed selected-layer actions', () => {
    it('renames exactly the complete set in one reversible command', () => {
      const request = naming();
      useEditorStore.getState().setLayerNames(request);
      expect(useEditorStore.getState().document!.layers.map(layer => layer.name)).toEqual(['Renamed First', 'Renamed Second', 'Unselected']);
      expect(useEditorStore.getState().document!.layers[2]).toBe(request.expectedDocument.layers[2]);
      expectRoundTrip(request.expectedDocument);
    });

    it.each(['partial', 'duplicate', 'stale-name', 'blank', 'clone', 'unchanged'] as const)('refuses %s batch naming without a partial command', kind => {
      const request = naming();
      let members = [...request.members];
      if (kind === 'partial') members = members.slice(0, 1);
      if (kind === 'duplicate') members = [members[0]!, members[0]!];
      if (kind === 'stale-name') members[1] = { ...members[1]!, originalName: 'Foreign name' };
      if (kind === 'blank') members[1] = { ...members[1]!, name: '   ' };
      if (kind === 'unchanged') members = members.map(member => ({ ...member, name: member.originalName }));
      useEditorStore.getState().setLayerNames({ expectedDocument: kind === 'clone' ? { ...request.expectedDocument } : request.expectedDocument, members });
      expect(useEditorStore.getState().document).toBe(request.expectedDocument);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    });

    it('aligns the complete set and preserves unselected geometry through Undo and Redo', () => {
      const before = useEditorStore.getState().document!;
      align('right');
      const after = useEditorStore.getState().document!;
      expect(after.layers.slice(0, 2).map(layer => layer.offset)).toEqual([{ x: 30, y: 3 }, { x: 30, y: 4 }]);
      expect(after.layers[2]).toBe(before.layers[2]);
      expectRoundTrip(before);
    });

    it('aligns rotated and perspective children inside a group by visible bounds in one reversible command', () => {
      const group = createGroupLayer({ id: 'Group', name: 'Group', width: 200, height: 150 });
      const rotated = createRasterLayer({ id: 'First', name: 'First', parentId: group.id, width: 40, height: 20, offset: { x: 10, y: 12 }, rotation: Math.PI / 4 });
      const quad = {
        ...createRasterLayer({ id: 'Second', name: 'Second', parentId: group.id, width: 40, height: 20, offset: { x: 0, y: 0 } }),
        quad: { corners: [{ x: 30, y: 20 }, { x: 80, y: 15 }, { x: 75, y: 60 }, { x: 25, y: 55 }] as const },
      };
      useEditorStore.getState().setDocument(createDocument({ name: 'Transformed group', width: 200, height: 150, layers: [group, rotated, quad], activeLayerId: 'Second' }));
      useEditorStore.getState().setLayerSelection(['First', 'Second'], 'Second');
      const before = useEditorStore.getState().document!;

      align('right');
      const after = useEditorStore.getState().document!;
      for (const id of ['First', 'Second']) {
        const bounds = layerDocumentBounds(after.layers.find((layer) => layer.id === id)!);
        expect(bounds.x + bounds.w).toBeCloseTo(200, 9);
      }
      expectRoundTrip(before);

      // Repeating the same alignment is a complete no-op with no extra History entry.
      const aligned = useEditorStore.getState();
      align('right');
      expect(useEditorStore.getState().document).toBe(aligned.document);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    });

    it('refuses the entire alignment when one selected member is locked', () => {
      const source = useEditorStore.getState().document!;
      useEditorStore.getState().setDocument({ ...source, layers: source.layers.map(layer => layer.id === 'First' ? { ...layer, locked: true } : layer) });
      useEditorStore.getState().setLayerSelection(['First', 'Second'], 'Second');
      const state = useEditorStore.getState();
      align('left');
      expect(sizeEachLayer('h', 20)).toBe(false);
      expect(useEditorStore.getState().document).toBe(state.document);
      expect(useEditorStore.getState().history).toBe(state.history);
    });

    it('gives layers of different shapes one height in one reversible command, each in its own shape and corner', () => {
      const source = useEditorStore.getState().document!;
      useEditorStore.getState().setDocument({ ...source, layers: source.layers.map(layer => layer.id === 'Second' ? { ...layer, size: { w: 30, h: 12 }, sourceSize: { w: 30, h: 12 } } : layer) });
      useEditorStore.getState().setLayerSelection(['First', 'Second'], 'Second');
      const before = useEditorStore.getState().document!;
      expect(sizeEachLayer('h', 24)).toBe(true);
      const after = useEditorStore.getState().document!;
      expect(after.layers.slice(0, 2).map(({ offset, size }) => ({ offset, size }))).toEqual([
        { offset: { x: 2, y: 3 }, size: { w: 30, h: 24 } }, { offset: { x: 3, y: 4 }, size: { w: 60, h: 24 } },
      ]);
      expect(after.layers[2]).toBe(before.layers[2]);
      expectRoundTrip(before);
      expect(sizeEachLayer('h', 24)).toBe(false);
    });

    it('appends fresh style IDs per selected target in one reversible command', () => {
      const request = styleRequest();
      useEditorStore.getState().applyLayerStyleSelection(request);
      const after = useEditorStore.getState().document!;
      const styles = after.layers.slice(0, 2).flatMap(layer => layer.styles);
      expect(styles).toHaveLength(request.definition.styles.length * 2);
      expect(new Set(styles.map(style => style.id)).size).toBe(styles.length);
      expect(styles[0]).toMatchObject({ ...request.definition.styles[0]!, enabled: request.definition.styles[0]!.enabled ?? true });
      expect(after.layers[2]).toBe(request.expectedDocument.layers[2]);
      expectRoundTrip(request.expectedDocument);
    });

    it.each(['history', 'selection', 'definition', 'epoch'] as const)('refuses style application after %s drift without publishing', kind => {
      const request = styleRequest();
      const state = useEditorStore.getState();
      if (kind === 'history') useEditorStore.setState({ history: { ...state.history } });
      if (kind === 'selection') useEditorStore.setState({ selectedLayerIds: [...state.selectedLayerIds] });
      if (kind === 'definition') request.definition.styles[0]!.params.opacity = 0.99;
      const current = useEditorStore.getState();
      current.applyLayerStyleSelection(kind === 'epoch' ? { ...request, expectedEpoch: request.expectedEpoch + 1 } : request);
      expect(useEditorStore.getState().document).toBe(current.document);
      expect(useEditorStore.getState().history).toBe(current.history);
    });
  });
});

describe('editorStore.backgroundReplacement', () => {
  afterEach(() => {
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument(null);
  });

  function fixture() {
    useEditorStore.getState().setDocument(createBlankDocument(2, 2, 'Product'));
    const bridge = {
      createLayer: vi.fn<LayerResourceBridge['createLayer']>(),
      createMask: vi.fn<LayerResourceBridge['createMask']>(),
      uploadMask: vi.fn<LayerResourceBridge['uploadMask']>(),
      deleteMask: vi.fn<LayerResourceBridge['deleteMask']>(),
      disposeLayer: vi.fn<LayerResourceBridge['disposeLayer']>(),
    };
    const resource = bridge as unknown as LayerResourceBridge;
    useEditorStore.getState().setResourceBridge(resource);
    const before = useEditorStore.getState();
    const source = before.document!;
    const subject = createSelectionFromMask(2, 2, new Float32Array([1, 0, 0.5, 0]));
    return { before, source, subject, bridge, resource };
  }

  it('inserts a solid layer below the subject and keeps both resources in one undo step', () => {
    const { before, source, subject, bridge, resource } = fixture();
    expect(before.replaceLayerBackground({ ...source }, resource, subject, '#ffffff')).toBe(false);
    expect(bridge.createMask).not.toHaveBeenCalled();
    expect(bridge.createLayer).not.toHaveBeenCalled();
    expect(before.replaceLayerBackground(source, resource, subject, '#ffffff')).toBe(true);
    const state = useEditorStore.getState();
    const [backdrop, masked] = state.document!.layers;
    expect(state.document?.revision).toBe(source.revision + 1);
    expect(state.document?.selection).toBe(source.selection);
    expect(state.document?.activeLayerId).toBe(source.activeLayerId);
    expect(masked).toMatchObject({ id: source.activeLayerId, hasMask: true });
    expect(bridge.createLayer).toHaveBeenCalledWith(backdrop, [1, 1, 1, 1]);
    expect(bridge.uploadMask).toHaveBeenCalledWith(masked.id, 2, 2, subject.data);
    expect(state.history.undoStack).toHaveLength(before.history.undoStack.length + 1);
    expect(state.history.undoStack.at(-1)?.label).toBe(BACKGROUND_REPLACEMENT_COPY.history);
    state.undo();
    expect(useEditorStore.getState().document).toBe(source);
    expect(bridge.deleteMask).toHaveBeenCalledWith(masked.id);
    expect(bridge.disposeLayer).toHaveBeenCalledWith(backdrop.id);
    state.redo();
    expect(useEditorStore.getState().document).toBe(state.document);
  });

  it('gives the ground under a cut-out a new color in its place, cleans the edge, and Undo brings both back', () => {
    const { before, source, subject, bridge, resource } = fixture();
    expect(before.replaceLayerBackground(source, resource, subject, '#ffffff')).toBe(true);
    const white = useEditorStore.getState().document!, [ground, photo] = white.layers;
    const old = [{ old: true }], rect = { x: 0, y: 0, w: 2, h: 2 }, pixels = new Uint8Array(16).fill(9);
    const edge = { copyLayer: vi.fn(), replaceLayer: vi.fn(), captureDrawableTiles: vi.fn(() => old), restoreDrawableTiles: vi.fn(), applyImageRegion: vi.fn(() => true) };
    Object.assign(bridge, edge);
    const target = { layer: photo!, document: white, copiesBelow: [], ground: ground!, edges: () => [{ layerId: photo!.id, size: { w: 2, h: 2 }, tiles: [{ rect, pixels }] }] };
    expect(useEditorStore.getState().replaceLayerBackground(white, resource, null, '#102030', target)).toBe(true);
    const blue = useEditorStore.getState().document!;
    expect(blue.layers).toHaveLength(2);
    expect(blue.layers[0]).toMatchObject({ name: ground!.name });
    expect(blue.layers[1]).toBe(photo);
    expect(bridge.disposeLayer).toHaveBeenCalledWith(ground!.id);
    expect(edge.applyImageRegion).toHaveBeenCalledWith(photo!.id, 'layer', photo!.id, 2, 2, rect, pixels, 1, true);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(white);
    expect(edge.restoreDrawableTiles).toHaveBeenCalledWith(photo!.id, 'layer', old);
    expect(edge.replaceLayer).toHaveBeenCalledWith(edge.copyLayer.mock.calls.at(-1)![1], ground!.id);
    // Transparent takes the ground away alone, and Undo brings it back.
    expect(useEditorStore.getState().replaceLayerBackground(useEditorStore.getState().document!, resource, null, null, { ...target, document: useEditorStore.getState().document! })).toBe(true);
    expect(useEditorStore.getState().document!.layers.map(({ id }) => id)).toEqual([photo!.id]);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers.map(({ id }) => id)).toEqual([ground!.id, photo!.id]);
    expect(edge.replaceLayer).toHaveBeenLastCalledWith(edge.copyLayer.mock.calls.at(-1)![1], ground!.id);
    expect(bridge.disposeLayer).toHaveBeenCalledWith(blue.layers[0]!.id);
  });

  it('masks a photo of several layers as one group, whichever layer is selected, and Undo restores the stack', () => {
    const { subject, bridge, resource } = fixture();
    const photoId = useEditorStore.getState().document!.layers[0]!.id;
    useEditorStore.getState().addAdjustmentLayer('exposure');
    useEditorStore.getState().addLayer();
    const before = useEditorStore.getState();
    const source = before.document!;
    const alpha = (layer: Layer) => (layer.id === photoId ? 1 : 0);
    setLayerAlphaReader(alpha);
    setLayerPixelBoundsReader((layer) => (alpha(layer) ? { x: 0, y: 0, w: 2, h: 2 } : null));
    try {
      const found = photoMaskTarget(source, subject, 'Photo', () => false);
      if (found.status !== 'ready') throw new Error('Expected the photo to be found.');
      expect(before.replaceLayerBackground(source, resource, subject, '#ffffff', found.target)).toBe(true);
      const { document, history } = useEditorStore.getState();
      const [backdrop, group, photo, adjustment, empty] = document!.layers;
      expect(document!.layers).toHaveLength(5);
      expect(backdrop).toMatchObject({ type: 'raster', parentId: null });
      expect(group).toMatchObject({ type: 'group', hasMask: true });
      expect(photo).toMatchObject({ id: photoId, hasMask: false, parentId: group!.id });
      expect(adjustment).toMatchObject({ type: 'adjustment', parentId: group!.id });
      expect(empty).toMatchObject({ id: source.activeLayerId, hasMask: false, parentId: null });
      expect(history.undoStack).toHaveLength(before.history.undoStack.length + 1);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document).toBe(source);
      expect(useEditorStore.getState().selectedLayerIds).toEqual(before.selectedLayerIds);
      expect(bridge.disposeLayer).toHaveBeenCalledWith(group!.id);
      expect(photoMaskTarget({ ...source, layers: source.layers.map((layer) => ({ ...layer, visible: false })) }, subject, 'Photo', () => false).status).toBe('none');
    } finally {
      setLayerAlphaReader(null);
      setLayerPixelBoundsReader(null);
    }
  });

  it('puts a change of a marked thing over all that shows it, not under it on the background, and under words that stand on it', () => {
    const at = { x: 30, y: 30 }, box = (id: string, width: number, height: number, parentId: string | null = null) => createRasterLayer({ id, name: id, width, height, offset: at, parentId });
    const group = (id: string) => createGroupLayer({ id, name: id, width: 100, height: 100 });
    const ground = createRasterLayer({ id: 'ground', name: 'Ground', width: 100, height: 100 }), words = { ...box('words', 6, 6), text: createTextContent(6, 6) };
    const subject = createSelectionFromMask(100, 100, Float32Array.from({ length: 10_000 }, (_, index) => Number(index % 100 >= 30 && index % 100 < 70 && index >= 3_000 && index < 7_000)));
    const top = (...layers: Layer[]) => topOfPhoto(createDocument({ name: 'Shop', width: 100, height: 100, layers: [ground, ...layers, words] }), subject)?.id;
    setLayerAlphaReader(() => 1);
    try {
      expect(top(box('mug', 40, 40))).toBe('mug');
      expect(top(group('cup'), box('body', 40, 40, 'cup'), group('sign'), box('label', 40, 20, 'sign'))).toBe('sign');
    } finally { setLayerAlphaReader(null); }
  });

  it('finds a thin frame in a selection it runs through, though it hugs the edge of its own paint', () => {
    const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: 1600, height: 1000 });
    const document = createDocument({ name: 'Framed', width: 1600, height: 1000, layers: [photo, { ...photo, id: 'frame', name: 'Frame' }] });
    const box = (left: number, top: number, right: number, bottom: number) => createSelectionFromMask(1600, 1000, Float32Array.from({ length: 1_600_000 },
      (_, at) => Number(at % 1600 >= left && at % 1600 < right && at / 1600 >= top && at / 1600 < bottom)));
    setLayerAlphaReader((layer, { x, y }, reach) => Number(layer.id === 'photo' || Math.min(x, y, 1600 - x, 1000 - y) - reach < 6));
    setLayerPixelBoundsReader(() => ({ x: 0, y: 0, w: 1600, h: 1000 }));
    try {
      expect(layerShowsInSelection(document, 'frame', box(0, 0, 700, 500))).toBe(true);
      expect(layerShowsInSelection(document, 'frame', box(4, 4, 700, 500))).toBe(true);
      expect(layerShowsInSelection(document, 'frame', box(100, 100, 1500, 900))).toBe(false);
    } finally {
      setLayerAlphaReader(null);
      setLayerPixelBoundsReader(null);
    }
  });

  it('removes both provisional resources if the mask upload throws', () => {
    const { before, source, subject, bridge, resource } = fixture();
    bridge.uploadMask.mockImplementationOnce(() => { throw new Error('Mask upload failed'); });
    expect(() => before.replaceLayerBackground(source, resource, subject, '#ffffff')).toThrow('Mask upload failed');
    expect(bridge.deleteMask).toHaveBeenCalledWith(source.activeLayerId);
    expect(bridge.disposeLayer).toHaveBeenCalledWith(bridge.createLayer.mock.calls[0][0].id);
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history).toBe(before.history);
  });
});

describe('editorStore.effectsOpacity', () => {
  const store = () => useEditorStore.getState();
  const effects = () => store().document!.layers[0]!.effects;

  beforeEach(() => {
    store().newDocument(40, 30, 'white');
    store().addEffectToActiveLayer('exposure');
    store().addEffectToActiveLayer('vibrance');
    store().clearHistory();
  });
  afterEach(() => store().setDocument(null));

  describe('setEffectsOpacity', () => {
    it('does nothing without a document', () => {
      store().setDocument(null);
      expect(() => store().setEffectsOpacity('missing', [{ nodeId: 'missing', opacity: 0.5 }])).not.toThrow();
      expect(store().document).toBeNull();
      expect(store().history.undoStack).toHaveLength(0);
    });

    it('clamps all requested values in one reversible command per press without coalescing', () => {
      const before = store().document;
      const [first, second] = effects();
      store().setEffectsOpacity(store().activeLayerId!, [{ nodeId: first!.id, opacity: -1 }, { nodeId: second!.id, opacity: 2 }]);
      expect(effects().map((effect) => effect.opacity)).toEqual([0, 1]);
      expect(store().history.undoStack.map((command) => command.label)).toEqual(['Change opacity of 2 effects']);
      store().setEffectsOpacity(store().activeLayerId!, [{ nodeId: first!.id, opacity: 0.3 }, { nodeId: second!.id, opacity: 0.4 }]);
      expect(store().history.undoStack).toHaveLength(2);
      store().undo();
      expect(effects().map((effect) => effect.opacity)).toEqual([0, 1]);
      store().undo();
      expect(store().document!.layers).toEqual(before!.layers);
      store().redo();
      expect(effects().map((effect) => effect.opacity)).toEqual([0, 1]);
    });

    it.each(['missing', 'duplicate', 'nan', 'empty', 'layer'] as const)('refuses %s targets atomically', (kind) => {
      const before = store().document;
      const id = effects()[0]!.id;
      const values = kind === 'empty' ? [] : [{ nodeId: id, opacity: 0.5 }, {
        nodeId: kind === 'missing' ? 'missing' : kind === 'duplicate' ? id : effects()[1]!.id,
        opacity: kind === 'nan' ? NaN : 0.2,
      }];
      store().setEffectsOpacity(kind === 'layer' ? 'missing' : store().activeLayerId!, values);
      expect(store().document).toBe(before);
      expect(store().history.undoStack).toHaveLength(0);
    });

  });
});

describe('editorStore.smartObject', () => {
  function activeLayer(): Layer {
    const document = useEditorStore.getState().document;
    const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);

    if (!layer) {
      throw new Error('Expected an active layer');
    }

    return layer;
  }

  function historyLabels(): string[] {
    return useEditorStore.getState().history.undoStack.map((command) => command.label);
  }

  beforeEach(() => {
    useEditorStore.setState({ resourceBridge: null, documentStartContext: null });
    useEditorStore.getState().newDocument(40, 30, 'transparent');
    useEditorStore.getState().clearHistory();
  });

  describe('editorStore.convertToSmartObject', () => {
    it('marks the active raster layer under its own history command', () => {
      useEditorStore.getState().convertToSmartObject();

      expect(activeLayer().smartObject).toEqual({ version: 1, name: expect.any(String) });
      expect(historyLabels()).toEqual(['Convert to Smart Object']);
    });

    it('leaves the pixels alone — this is a model-only marker', () => {
      const before = activeLayer();
      useEditorStore.getState().convertToSmartObject();
      const after = activeLayer();

      expect(after.sourceSize).toEqual(before.sourceSize);
      expect(after.size).toEqual(before.size);
      expect(after.offset).toEqual(before.offset);
    });

    it('restores an unmarked layer on undo', () => {
      useEditorStore.getState().convertToSmartObject();
      useEditorStore.getState().undo();

      expect(activeLayer()).not.toHaveProperty('smartObject');
    });

    it('is a no-op on a layer that is already a Smart Object', () => {
      useEditorStore.getState().convertToSmartObject();
      useEditorStore.getState().convertToSmartObject();

      expect(historyLabels()).toEqual(['Convert to Smart Object']);
    });

    it('refuses a locked layer', () => {
      const id = activeLayer().id;
      useEditorStore.getState().setLayerLocked(id, true);
      useEditorStore.getState().convertToSmartObject(id);

      expect(activeLayer()).not.toHaveProperty('smartObject');
    });
  });

  describe('editorStore.rasterizeSmartObject', () => {
    it('drops the marker under its own command and restores it on undo', () => {
      useEditorStore.getState().convertToSmartObject();
      useEditorStore.getState().rasterizeSmartObject();

      expect(activeLayer()).not.toHaveProperty('smartObject');
      expect(historyLabels()).toEqual(['Convert to Smart Object', 'Rasterize Smart Object']);

      useEditorStore.getState().undo();
      expect(activeLayer().smartObject).toBeDefined();
    });

    it('is a no-op on a layer that is not a Smart Object', () => {
      useEditorStore.getState().rasterizeSmartObject();
      expect(historyLabels()).toEqual([]);
    });
  });
});

describe('editorStore.matchColor', () => {
  afterEach(() => useEditorStore.getState().setDocument(null));

  it('keeps one editable adjustment at the chosen strength and undoes it to the exact source', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(16, 16, 'Target photo'));
    const before = useEditorStore.getState();
    const source = before.document!;
    const expected = { documentId: source.id, revision: source.revision, layerId: source.activeLayerId! };
    const asset = await createLutAsset('reference-cube', { title: 'Reference', size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24).fill(0.25) });
    const review = { source, opacity: 0.42, label: MATCH_COLOR_COPY.history };

    expect(before.addLutEffect(asset, expected, { ...review, source: { ...source } })).toBe(false);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(useEditorStore.getState().document).toBe(source);

    expect(before.addLutEffect(asset, expected, review)).toBe(true);
    const after = useEditorStore.getState();
    expect(after.document?.revision).toBe(source.revision + 1);
    expect(after.document?.layers[0].effects).toMatchObject([{ type: '3d-lut', opacity: 0.42, params: { assetId: asset.id } }]);
    expect(after.history.undoStack).toHaveLength(before.history.undoStack.length + 1);
    expect(after.history.undoStack.at(-1)?.label).toBe(MATCH_COLOR_COPY.history);
    after.undo();
    expect(useEditorStore.getState().document).toBe(source);
    after.redo();
    expect(useEditorStore.getState().document).toBe(after.document);
  });
});

describe('editorStore.fullResolution', () => {
  it('refuses document and resource commands until the full source is ready, while allowing pan and zoom', async () => {
    const document = createBlankDocument(8000, 6000, 'Full photo');
    const state = useEditorStore.getState();
    state.setDocument(document, { dirty: false });
    let finish!: () => void;
    registerPendingFullResolutionUpgrade(document.id, new Promise<void>((resolve) => { finish = resolve; }));
    const history = useEditorStore.getState().history;
    const resourceWrite = vi.fn();
    expect(() => state.setLayerOpacity(document.layers[0]!.id, 0.5)).toThrow(FULL_RESOLUTION_COPY.pending);
    expect(() => state.previewDocument({ ...document, name: 'Edited preview' })).toThrow(FULL_RESOLUTION_COPY.pending);
    expect(() => state.commitCompletedDocumentResourceCommand('Paint', document, { ...document, revision: 1 }, resourceWrite, vi.fn())).toThrow(FULL_RESOLUTION_COPY.pending);
    expect(resourceWrite).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(history);
    expect(history.undoStack).toHaveLength(0);
    expect(() => state.setViewport({ zoom: 0.5, panX: 10, panY: 20 })).not.toThrow();
    finish();
    await awaitPendingFullResolutionUpgrade(document.id);
    state.setLayerOpacity(document.layers[0]!.id, 0.5);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    state.undo();
    expect(useEditorStore.getState().document?.layers[0]!.opacity).toBe(1);
  });
});

describe('layerContentCommands', () => {
  type LayerResourceBridge = LayerResourceBridge2;
  const shape: Layer = { ...createRasterLayer({ id: 'shape', name: 'Shape', width: 400, height: 300 }), vector: { shapes: [{
    id: 's', path: shapePathFromRect('rect', { x: 40, y: 50, w: 80, h: 60 }), fill: createVectorFill(), stroke: createVectorStroke(),
  }] } };
  const open = (layer: Layer) => useEditorStore.getState().setDocument(createDocument({ name: 'Doc', width: 400, height: 300, layers: [layer], activeLayerId: layer.id }));
  const seen = () => {
    const box = layerContentBounds(activeLayerOf(useEditorStore.getState().document)!);
    return [box.x, box.y, box.w, box.h].map((value) => Math.round(value * 1e6) / 1e6);
  };

  afterEach(() => {
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument(null);
  });

  describe('layer commands act on the visible shape', () => {
    it.each([
      ['position', () => useEditorStore.getState().setLayerPosition('shape', 'x', 10), [10, 50, 80, 60]],
      ['size', () => useEditorStore.getState().setLayerSize('shape', { w: 160, h: 30 }), [40, 50, 160, 30]],
      ['rotation', () => useEditorStore.getState().rotateLayerByDegrees('shape', 90), [50, 40, 60, 80]],
      ['flip', () => useEditorStore.getState().flipLayer('shape', 'horizontal'), [40, 50, 80, 60]],
      ['align', () => useEditorStore.getState().alignLayer('shape', 'right'), [320, 50, 80, 60]],
      ['fit', () => useEditorStore.getState().fitLayerToBounds('shape'), [0, 0, 400, 300]],
    ] as const)('%s', (_, run, expected) => {
      open(shape);
      run();
      expect(seen()).toEqual(expected);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      useEditorStore.getState().undo();
      expect(seen()).toEqual([40, 50, 80, 60]);
    });

    it.each([
      ['upright paint in its own pixels, leaving the frame where it is', {}, true],
      ['turned paint by its frame', { rotation: Math.PI / 6 }, false],
      ['masked paint by its frame, so the mask goes with it', { hasMask: true }, false],
      ['paint with free corners by its frame', { quad: { corners: [{ x: 10, y: 0 }, { x: 400, y: 0 }, { x: 390, y: 300 }, { x: 0, y: 290 }] } }, false],
    ] as const)('flips %s', (_, change, inside) => {
      const box = { x: 40, y: 50, w: 80, h: 60 };
      const paint = { ...createRasterLayer({ id: 'paint', name: 'Paint', width: 400, height: 300 }), ...change } as Layer;
      const calls: unknown[][] = [];
      // The frame's pixels mirror whole unless a part is named, so the paint lands on the other side of the source.
      let pixels = box;
      useEditorStore.getState().setResourceBridge({
        readLayerPixelBounds: () => pixels,
        flipLayer: (...args: unknown[]) => { calls.push(args); if (!args[3]) pixels = { ...pixels, x: 400 - pixels.x - pixels.w }; },
      } as unknown as LayerResourceBridge);
      open(paint);
      const before = seen();
      useEditorStore.getState().flipLayer('paint', 'horizontal');
      expect(calls).toEqual([inside ? ['paint', true, false, box] : ['paint', true, false]]);
      const after = seen();
      // Free corners mirror with the drawing; everything else keeps its exact bounds.
      before.forEach((value, index) => expect(after[index]).toBeCloseTo(value, 4));
      if (inside) expect(activeLayerOf(useEditorStore.getState().document)!.offset).toEqual({ x: 0, y: 0 });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      useEditorStore.getState().undo();
      expect(calls[1]).toEqual(calls[0]);
      expect(seen()).toEqual(before);
    });

    it('selects the bounds of the shape, not the canvas', () => {
      open(shape);
      useEditorStore.getState().layerBoundsToSelection('shape');
      expect(useEditorStore.getState().document!.selection!.bounds).toEqual({ x: 40, y: 50, w: 80, h: 60 });
    });

    it('measures a painted layer through the live canvas only', () => {
      open(createRasterLayer({ id: 'paint', name: 'Paint', width: 400, height: 300 }));
      expect(seen()).toEqual([0, 0, 400, 300]);
      useEditorStore.getState().setResourceBridge({ readLayerPixelBounds: () => ({ x: 7, y: 8, w: 9, h: 10 }) } as unknown as LayerResourceBridge);
      expect(seen()).toEqual([7, 8, 9, 10]);
      useEditorStore.getState().setResourceBridge(null);
      expect(seen()).toEqual([0, 0, 400, 300]);
    });
  });
});

describe('layerStateHelpers', () => {
  function collapsedStack() {
    const background = createRasterLayer({ height: 40, id: 'background', name: 'Background', width: 40 });
    const outer = createGroupLayer({ collapsed: true, height: 40, id: 'outer', name: 'Outer group', width: 40 });
    const inner = createGroupLayer({ collapsed: true, height: 40, id: 'inner', name: 'Inner group', parentId: 'outer', width: 40 });
    const child = createRasterLayer({ height: 40, id: 'child', name: 'Child', parentId: 'inner', width: 40 });

    return createDocument({
      activeLayerId: 'inner',
      height: 40,
      layers: [background, outer, inner, child],
      name: 'Collapsed stack',
      width: 40,
    });
  }

  function rowIds(document: ReturnType<typeof collapsedStack>): string[] {
    return flattenLayerTreeTopDown(document).map((layer) => layer.id);
  }

  beforeEach(() => {
    useEditorStore.setState({ resourceBridge: null });
  });

  describe('expandAncestorGroups', () => {
    it('opens the destination group and every collapsed group above it', () => {
      const layers = expandAncestorGroups(collapsedStack().layers, 'inner');

      expect(findLayerById(layers, 'inner')?.collapsed).toBe(false);
      expect(findLayerById(layers, 'outer')?.collapsed).toBe(false);
    });

    it('leaves an unrelated collapsed group closed', () => {
      const document = collapsedStack();
      const sibling = createGroupLayer({ collapsed: true, height: 40, id: 'sibling', name: 'Sibling group', width: 40 });
      const layers = expandAncestorGroups([...document.layers, sibling], 'inner');

      expect(findLayerById(layers, 'sibling')?.collapsed).toBe(true);
    });

    it('keeps every entry identical when nothing above the destination is collapsed', () => {
      const document = collapsedStack();
      const opened = expandAncestorGroups(document.layers, 'inner');
      const again = expandAncestorGroups(opened, 'inner');

      expect(again).not.toBe(opened);
      expect(again.every((layer, index) => layer === opened[index])).toBe(true);
    });

    it('returns the stack unchanged for a root destination and survives a cyclic parent chain', () => {
      const document = collapsedStack();

      expect(expandAncestorGroups(document.layers, null).every((layer, index) => layer === document.layers[index])).toBe(true);

      const loopA = createGroupLayer({ collapsed: true, height: 40, id: 'loop-a', name: 'Loop A', parentId: 'loop-b', width: 40 });
      const loopB = createGroupLayer({ collapsed: true, height: 40, id: 'loop-b', name: 'Loop B', parentId: 'loop-a', width: 40 });
      const looped = expandAncestorGroups([loopA, loopB], 'loop-a');

      expect(findLayerById(looped, 'loop-a')?.collapsed).toBe(false);
      expect(findLayerById(looped, 'loop-b')?.collapsed).toBe(false);
    });
  });

  describe('insertLayer into a collapsed group', () => {
    it('gives the new layer a row instead of hiding it inside a closed folder', () => {
      const document = collapsedStack();
      const added = createRasterLayer({ height: 40, id: 'added', name: 'Added', parentId: parentForNewLayer(document), width: 40 });
      const next = insertLayer(document, added, document.layers.length);

      expect(next.activeLayerId).toBe('added');
      expect(rowIds(next)).toContain('added');
      expect(findLayerById(next.layers, 'inner')?.collapsed).toBe(false);
      expect(findLayerById(next.layers, 'outer')?.collapsed).toBe(false);
    });
  });

  it('puts a new layer above a badge whichever part of it is active, and into any other group', () => {
    const size = { height: 40, width: 40 };
    const photo = createRasterLayer({ ...size, id: 'photo', name: 'Photo' });
    const badge = createGroupLayer({ ...size, id: 'badge', name: 'Badge 1' });
    const shape: Layer = { ...createRasterLayer({ ...size, id: 'shape', name: 'Circle', parentId: 'badge' }), vector: { shapes: [] } };
    const words: Layer = { ...createRasterLayer({ ...size, id: 'words', name: '1', parentId: 'badge' }), text: createTextContent(40, 40) };
    const top = createRasterLayer({ ...size, id: 'top', name: 'Top' });
    const withNewLayer = (activeLayerId: string, layers: Layer[]) => {
      const document = createDocument({ ...size, activeLayerId, layers, name: 'Marks' });
      const parentId = parentForNewLayer(document);
      return rowIds(insertLayer(document, createRasterLayer({ ...size, id: 'new', name: 'New', parentId }), insertionIndexAboveActive(document, parentId)));
    };

    for (const active of ['badge', 'shape', 'words']) {
      expect(withNewLayer(active, [photo, badge, shape, words, top])).toEqual(['top', 'new', 'badge', 'words', 'shape', 'photo']);
    }
    expect(withNewLayer('badge', [photo, badge, shape, top])).toEqual(['top', 'badge', 'new', 'shape', 'photo']);
  });

  describe('reorderLayerSet into a collapsed group', () => {
    it('opens the destination so the dropped layer keeps a row', () => {
      const document = collapsedStack();
      const next = reorderLayerSet(document, ['background'], 'inner', 'inside');

      expect(findLayerById(next.layers, 'background')?.parentId).toBe('inner');
      expect(findLayerById(next.layers, 'inner')?.collapsed).toBe(false);
      expect(findLayerById(next.layers, 'outer')?.collapsed).toBe(false);
      expect(rowIds(next)).toEqual(['outer', 'inner', 'background', 'child']);
    });

    it('places dropped layers at the top of a non-empty group above existing children', () => {
      const base = createRasterLayer({ height: 40, id: 'base', name: 'Base', width: 40 });
      const group = createGroupLayer({ height: 40, id: 'group', name: 'Product', width: 40 });
      const shadow = createRasterLayer({ height: 40, id: 'shadow', name: 'Shadow', parentId: group.id, width: 40 });
      const cutout = createRasterLayer({ height: 40, id: 'cutout', name: 'Cutout', parentId: group.id, width: 40 });
      const document = createDocument({
        activeLayerId: base.id,
        height: 40,
        layers: [base, group, shadow, cutout],
        name: 'Non-empty group drop',
        width: 40,
      });

      const next = reorderLayerSet(document, [base.id], group.id, 'inside');

      expect(rowIds(next)).toEqual(['group', 'base', 'cutout', 'shadow']);
      expect(next.layers.filter((layer) => layer.parentId === group.id).map((layer) => layer.id)).toEqual(['shadow', 'cutout', 'base']);

      // Multi-layer drop preserves order at the top of the group without dropping or duplicating any layer.
      const extra = createRasterLayer({ height: 40, id: 'extra', name: 'Extra', width: 40 });
      const multiDoc = createDocument({
        activeLayerId: extra.id,
        height: 40,
        layers: [base, extra, group, shadow, cutout],
        name: 'Multi-layer group drop',
        width: 40,
      });
      const multiNext = reorderLayerSet(multiDoc, [base.id, extra.id], group.id, 'inside');
      expect(multiNext.layers).toHaveLength(multiDoc.layers.length);
      expect(new Set(multiNext.layers.map((layer) => layer.id)).size).toBe(multiDoc.layers.length);
      expect(rowIds(multiNext)).toEqual(['group', 'extra', 'base', 'cutout', 'shadow']);
    });

    it('still refuses a drop that changes nothing', () => {
      const document = collapsedStack();

      expect(reorderLayerSet(document, ['inner'], 'inner', 'inside')).toBe(document);
      expect(reorderLayerSet(document, ['outer'], 'child', 'inside')).toBe(document);
    });

    it('places a drop above a moved group between the group and an intervening sibling rather than past stale descendants', () => {
      const group = createGroupLayer({ height: 40, id: 'group', name: 'Group', width: 40 });
      const sibling = createRasterLayer({ height: 40, id: 'sibling', name: 'Sibling', width: 40 });
      const child = createRasterLayer({ height: 40, id: 'child', name: 'Child', parentId: group.id, width: 40 });
      const third = createRasterLayer({ height: 40, id: 'third', name: 'Third', width: 40 });
      const document = createDocument({
        activeLayerId: third.id,
        height: 40,
        layers: [group, sibling, child, third],
        name: 'Non-contiguous group drop above',
        width: 40,
      });

      const next = reorderLayerSet(document, [third.id], group.id, 'above');

      expect(rowIds(next)).toEqual(['sibling', 'third', 'group', 'child']);
    });
  });

  describe('moveLayerSetOneStep and moveLayerSetToSiblingBoundary', () => {
    function fourSiblingStack() {
      const size = { height: 40, width: 40 };
      const a = createRasterLayer({ ...size, id: 'a', name: 'A' });
      const b = createRasterLayer({ ...size, id: 'b', name: 'B' });
      const c = createRasterLayer({ ...size, id: 'c', name: 'C' });
      const d = createRasterLayer({ ...size, id: 'd', name: 'D' });
      return createDocument({ ...size, activeLayerId: b.id, layers: [a, b, c, d], name: 'Four siblings' });
    }

    it('moves multi-selected siblings up, down, to top, and to bottom together preserving order in one History entry', () => {
      const initial = fourSiblingStack();
      useEditorStore.getState().setDocument(initial);
      useEditorStore.getState().setLayerSelection(['b', 'c'], 'c');

      useEditorStore.getState().moveActiveLayer(1);
      expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['a', 'd', 'b', 'c']);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Move layer up');

      // Already at top: no-op and no extra History entry.
      useEditorStore.getState().moveActiveLayer(1);
      expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['a', 'd', 'b', 'c']);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

      useEditorStore.getState().moveActiveLayerToBoundary(-1);
      expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['b', 'c', 'a', 'd']);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
      expect(useEditorStore.getState().history.undoStack[1]?.label).toBe('Move layer to bottom');

      useEditorStore.getState().moveActiveLayer(1);
      expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['a', 'b', 'c', 'd']);

      useEditorStore.getState().moveActiveLayerToBoundary(1);
      expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['a', 'd', 'b', 'c']);

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['a', 'b', 'c', 'd']);
    });

    it('moves non-contiguous multi-selected siblings and ignores descendants of selected groups', () => {
      const doc = fourSiblingStack();
      const steppedDown = moveLayerSetOneStep(doc, ['b', 'd'], -1);
      expect(steppedDown.layers.map((layer) => layer.id)).toEqual(['b', 'a', 'd', 'c']);

      const toTop = moveLayerSetToSiblingBoundary(doc, ['a', 'c'], 1);
      expect(toTop.layers.map((layer) => layer.id)).toEqual(['b', 'd', 'a', 'c']);

      const group = createGroupLayer({ height: 40, id: 'g', name: 'G', width: 40 });
      const g1 = createRasterLayer({ height: 40, id: 'g1', name: 'G1', parentId: 'g', width: 40 });
      const g2 = createRasterLayer({ height: 40, id: 'g2', name: 'G2', parentId: 'g', width: 40 });
      const base = createRasterLayer({ height: 40, id: 'base', name: 'Base', width: 40 });
      const groupedDoc = createDocument({ activeLayerId: 'g', height: 40, layers: [base, group, g1, g2], name: 'Grouped', width: 40 });
      // Group is already at top of root; selecting its bottom child too must not shift the child inside the group.
      expect(moveLayerSetOneStep(groupedDoc, ['g', 'g1'], 1)).toBe(groupedDoc);

      // Selecting a root layer and a child inside an unselected group moves each within its own parent without losing or duplicating any layer.
      const mixed = moveLayerSetOneStep(groupedDoc, ['base', 'g1'], 1);
      expect(mixed.layers).toHaveLength(groupedDoc.layers.length);
      expect(new Set(mixed.layers.map((layer) => layer.id)).size).toBe(groupedDoc.layers.length);
      expect(rowIds(mixed)).toEqual(['base', 'g', 'g1', 'g2']);
    });
  });

  describe('layer visibility isolation', () => {
    function soloStack() {
      const size = { height: 40, width: 40 };
      const bg = createRasterLayer({ ...size, id: 'bg', name: 'Background' });
      const hiddenRef = createRasterLayer({ ...size, id: 'hidden-ref', name: 'Reference', visible: false });
      const subject = createRasterLayer({ ...size, id: 'subject', name: 'Subject' });
      return createDocument({ ...size, name: 'Solo', layers: [bg, hiddenRef, subject], activeLayerId: subject.id });
    }
    const visibility = () => useEditorStore.getState().document!.layers.map((layer) => [layer.id, layer.visible]);

    it('restores the pre-solo visibility when the same layer is soloed again, with no History step', () => {
      useEditorStore.getState().setDocument(soloStack());

      useEditorStore.getState().isolateLayerVisibility('subject');
      expect(visibility()).toEqual([['bg', false], ['hidden-ref', false], ['subject', true]]);

      useEditorStore.getState().isolateLayerVisibility('subject');
      expect(visibility()).toEqual([['bg', true], ['hidden-ref', false], ['subject', true]]);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    });

    it('shows every layer when the layer is already the only visible one and nothing was saved', () => {
      const doc = soloStack();
      useEditorStore.getState().setDocument({ ...doc, layers: doc.layers.map((layer) => ({ ...layer, visible: layer.id === 'subject' })) });

      useEditorStore.getState().isolateLayerVisibility('subject');

      expect(visibility()).toEqual([['bg', true], ['hidden-ref', true], ['subject', true]]);
    });

    it('ignores a stale snapshot after the person changed visibility by hand or switched documents', () => {
      useEditorStore.getState().setDocument(soloStack());
      useEditorStore.getState().isolateLayerVisibility('subject');
      // Showing and re-hiding the reference by hand leaves the same visibility as the solo, so the snapshot still applies.
      useEditorStore.getState().setLayerVisibility('bg', true, false);
      useEditorStore.getState().setLayerVisibility('bg', false, false);
      useEditorStore.getState().isolateLayerVisibility('subject');
      expect(visibility()).toEqual([['bg', true], ['hidden-ref', false], ['subject', true]]);

      // A different document with the same layer ids never reuses the first document's snapshot.
      useEditorStore.getState().setDocument(soloStack());
      useEditorStore.getState().isolateLayerVisibility('subject');
      const other = soloStack();
      useEditorStore.getState().setDocument({ ...other, layers: other.layers.map((layer) => ({ ...layer, visible: layer.id === 'subject' })) });
      useEditorStore.getState().isolateLayerVisibility('subject');
      expect(visibility()).toEqual([['bg', true], ['hidden-ref', true], ['subject', true]]);
    });

    it('solos again instead of restoring once a layer added during solo is visible', () => {
      useEditorStore.getState().setDocument(soloStack());
      useEditorStore.getState().isolateLayerVisibility('subject');
      const doc = useEditorStore.getState().document!;
      const added = createRasterLayer({ height: 40, width: 40, id: 'added', name: 'Added' });
      useEditorStore.setState({ document: { ...doc, layers: [...doc.layers, added] } });

      useEditorStore.getState().isolateLayerVisibility('subject');

      // 'added' is visible, so solo is not active any more: the second click solos again, hiding it.
      expect(visibility()).toEqual([['bg', false], ['hidden-ref', false], ['subject', true], ['added', false]]);
    });

    it.each([true, false])('keeps the clipping base with original visibility %s and puts it back when solo ends', (baseVisible) => {
      const size = { height: 40, width: 40 };
      const backdrop = createRasterLayer({ ...size, id: 'backdrop', name: 'Backdrop' });
      const base = createRasterLayer({ ...size, id: 'base', name: 'Base', visible: baseVisible });
      const otherClip = createRasterLayer({ ...size, id: 'other-clip', name: 'Other clip', clipToBelow: true });
      const target = createRasterLayer({ ...size, id: 'target', name: 'Target', clipToBelow: true });
      useEditorStore.getState().setDocument(createDocument({
        ...size, name: 'Clipping run', layers: [backdrop, base, otherClip, target], activeLayerId: target.id,
      }));
      const before = useEditorStore.getState().document!;

      useEditorStore.getState().isolateLayerVisibility(target.id);

      const after = useEditorStore.getState().document!;
      expect(after.layers).toEqual([
        { ...backdrop, visible: false },
        { ...base, visible: true },
        { ...otherClip, visible: false },
        target,
      ]);

      useEditorStore.getState().isolateLayerVisibility(target.id);

      expect(useEditorStore.getState().document!.layers).toEqual(before.layers);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    });

    it('retains the bases of a clipped child and its clipped parent, with each base group’s child visibility intact', () => {
      const size = { height: 40, width: 40 };
      const outerBase = createGroupLayer({ ...size, id: 'outer-base', name: 'Outer base' });
      const outerArt = createRasterLayer({ ...size, id: 'outer-art', name: 'Outer art', parentId: outerBase.id });
      const hiddenArt = createRasterLayer({ ...size, id: 'hidden-art', name: 'Hidden art', parentId: outerBase.id, visible: false });
      const outer = createGroupLayer({ ...size, id: 'outer', name: 'Outer clip', clipToBelow: true, visible: false });
      const innerBase = createGroupLayer({ ...size, id: 'inner-base', name: 'Inner base', parentId: outer.id, visible: false });
      const innerArt = createRasterLayer({ ...size, id: 'inner-art', name: 'Inner art', parentId: innerBase.id });
      const target = createRasterLayer({ ...size, id: 'target', name: 'Target', parentId: outer.id, clipToBelow: true, visible: false });
      const peer = createRasterLayer({ ...size, id: 'peer', name: 'Peer', parentId: outer.id, clipToBelow: true });
      const document = createDocument({
        ...size, name: 'Nested clipping runs', layers: [outerBase, outerArt, hiddenArt, outer, innerBase, innerArt, target, peer],
      });

      const after = isolateLayerVisibilityInDocument(document, target.id);

      expect(after.layers).toEqual([
        outerBase, outerArt, hiddenArt,
        { ...outer, visible: true },
        { ...innerBase, visible: true }, innerArt,
        { ...target, visible: true }, { ...peer, visible: false },
      ]);
    });

    it('preserves the existing child visibility of a soloed group and ignores an unknown target', () => {
      const size = { height: 40, width: 40 };
      const backdrop = createRasterLayer({ ...size, id: 'backdrop', name: 'Backdrop' });
      const target = createGroupLayer({ ...size, id: 'target', name: 'Target', visible: false });
      const hiddenBase = createRasterLayer({ ...size, id: 'base', name: 'Hidden base', parentId: target.id, visible: false });
      const clipped = createRasterLayer({ ...size, id: 'clip', name: 'Clip', parentId: target.id, clipToBelow: true });
      const document = createDocument({ ...size, name: 'Group solo', layers: [backdrop, target, hiddenBase, clipped] });

      expect(isolateLayerVisibilityInDocument(document, target.id).layers).toEqual([
        { ...backdrop, visible: false }, { ...target, visible: true }, hiddenBase, clipped,
      ]);
      expect(isolateLayerVisibilityInDocument(document, 'missing')).toBe(document);
    });
  });

  describe('adding into a collapsed group through the editor store', () => {
    it('records exactly one history entry for Add Layer and leaves the destination open', () => {
      useEditorStore.getState().setDocument(collapsedStack());
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

      useEditorStore.getState().addLayer({ name: 'Added' });

      const state = useEditorStore.getState();
      const document = state.document;

      expect(document).not.toBeNull();
      expect(state.history.undoStack).toHaveLength(1);
      expect(state.history.undoStack[0]?.label).toBe('Add layer');
      expect(findLayerById(document!.layers, 'inner')?.collapsed).toBe(false);
      expect(findLayerById(document!.layers, 'outer')?.collapsed).toBe(false);
      expect(rowIds(document!)).toContain(document!.activeLayerId!);
    });

    it('records exactly one history entry for a drop inside a collapsed group', () => {
      useEditorStore.getState().setDocument(collapsedStack());

      useEditorStore.getState().reorderLayer('background', 'inner', 'inside');

      const state = useEditorStore.getState();

      expect(state.history.undoStack).toHaveLength(1);
      expect(state.history.undoStack[0]?.label).toBe('Reorder layer');
      expect(findLayerById(state.document!.layers, 'inner')?.collapsed).toBe(false);
      expect(rowIds(state.document!)).toContain('background');
    });

    it('restores the closed group when the add is undone', () => {
      useEditorStore.getState().setDocument(collapsedStack());
      useEditorStore.getState().addLayer({ name: 'Added' });
      useEditorStore.getState().undo();

      const document = useEditorStore.getState().document!;

      expect(findLayerById(document.layers, 'inner')?.collapsed).toBe(true);
      expect(findLayerById(document.layers, 'outer')?.collapsed).toBe(true);
    });
  });


  describe('independent layer insertion near clipping runs', () => {
    it.each(['artwork', 'shade', 'highlight'])('preserves the bag-like run when %s is active', (activeId) => {
      const bag = createGroupLayer({ id: 'bag', name: 'Bag', width: 40, height: 40 });
      const backdrop = createRasterLayer({ id: 'backdrop', name: 'Backdrop', width: 40, height: 40, parentId: bag.id });
      const artwork = createRasterLayer({ id: 'artwork', name: 'Artwork', width: 40, height: 40, parentId: bag.id });
      const shade = createRasterLayer({ id: 'shade', name: 'Shade', width: 40, height: 40, parentId: bag.id, clipToBelow: true });
      const highlight = createRasterLayer({ id: 'highlight', name: 'Highlight', width: 40, height: 40, parentId: bag.id, clipToBelow: true });
      const document = createDocument({ id: 'bag-document', name: 'Bag', width: 40, height: 40, layers: [bag, backdrop, artwork, shade, highlight], activeLayerId: activeId });
      useEditorStore.getState().setDocument(document);
      useEditorStore.getState().addAdjustmentLayer('exposure');
      const after = useEditorStore.getState().document!;
      expect(clippingBaseForLayer(after.layers, shade.id)?.id).toBe(artwork.id);
      expect(clippingBaseForLayer(after.layers, highlight.id)?.id).toBe(artwork.id);
      expect(after.layers.map((layer) => layer.id).slice(0, 5)).toEqual([bag.id, backdrop.id, artwork.id, shade.id, highlight.id]);
      expect(after.layers[5]?.type).toBe('adjustment');
      expect(after.layers.find((layer) => layer.id === shade.id)).toBe(shade);
      useEditorStore.getState().undo();
      expect(clippingBaseForLayer(useEditorStore.getState().document!.layers, highlight.id)?.id).toBe(artwork.id);
      useEditorStore.getState().redo();
      expect(clippingBaseForLayer(useEditorStore.getState().document!.layers, highlight.id)?.id).toBe(artwork.id);
    });
  });


  it('uses a selected group as the parent for a new child but as the sibling anchor for a new group', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 40, height: 40 });
    const clippedGroup = createGroupLayer({ id: 'clip-group', name: 'Clip group', width: 40, height: 40, clipToBelow: true });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 40, height: 40, parentId: clippedGroup.id });
    const tail = createRasterLayer({ id: 'tail', name: 'Tail', width: 40, height: 40, clipToBelow: true });
    const document = createDocument({ name: 'Clipped group', width: 40, height: 40, layers: [base, clippedGroup, child, tail], activeLayerId: clippedGroup.id });
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().addLayer();
    let after = useEditorStore.getState().document!;
    expect(after.layers[2]?.parentId).toBe(clippedGroup.id);
    expect(clippingBaseForLayer(after.layers, tail.id)?.id).toBe(base.id);
    useEditorStore.getState().undo();
    useEditorStore.getState().addGroup();
    after = useEditorStore.getState().document!;
    expect(after.layers.map((layer) => layer.id).slice(0, 4)).toEqual([base.id, clippedGroup.id, child.id, tail.id]);
    expect(after.layers[4]).toMatchObject({ type: 'group', parentId: null });
    expect(clippingBaseForLayer(after.layers, tail.id)?.id).toBe(base.id);
  });


  it.each(['raster', 'group', 'text', 'shape', 'adjustment'] as const)(
    'keeps an existing clip anchored when adding an independent %s',
    (kind) => {
      const base = createRasterLayer({ id: 'base', name: 'Base', width: 40, height: 40 });
      const clip = createRasterLayer({ id: 'clip', name: 'Clip', width: 40, height: 40, clipToBelow: true });
      const document = createDocument({ name: 'Clipped', width: 40, height: 40, layers: [base, clip], activeLayerId: base.id });
      useEditorStore.getState().setDocument(document);
      const state = useEditorStore.getState();
      if (kind === 'raster') state.addLayer();
      if (kind === 'group') state.addGroup();
      if (kind === 'text') state.addTextLayer({ content: 'Headline' });
      if (kind === 'shape') state.addShapeLayer('rect', { x: 1, y: 1, w: 10, h: 10 }, { fill: createVectorFill({ color: '#ff0000' }), stroke: createVectorStroke({ color: '#000000' }) });
      if (kind === 'adjustment') state.addAdjustmentLayer('exposure');
      const after = useEditorStore.getState().document!;
      expect(after.layers.slice(0, 2).map((layer) => layer.id)).toEqual([base.id, clip.id]);
      expect(after.layers).toHaveLength(3);
      expect(clippingBaseForLayer(after.layers, clip.id)?.id).toBe(base.id);
    },
  );
});
