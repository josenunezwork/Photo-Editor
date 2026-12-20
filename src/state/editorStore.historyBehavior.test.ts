import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';
import { createHistoryState, type Command } from './history';
import { useEditorStore } from './editorStore';
import type { LayerResourceBridge } from './layerResourceBridge';

const store = () => useEditorStore.getState();

/** Minimal stateful resource bridge that tracks resident layer/mask textures and backups. */
function createStatefulBridge(initialLayers: readonly Layer[]) {
  const layers = new Map<string, { w: number; h: number }>();
  const masks = new Set<string>();
  const layerBackups = new Map<string, { w: number; h: number }>();
  const maskBackups = new Set<string>();
  const disposedBackups: string[] = [];

  for (const layer of initialLayers) {
    if (layer.type === 'raster') {
      layers.set(layer.id, { w: layer.sourceSize.w, h: layer.sourceSize.h });
    }
    if (layer.hasMask) {
      masks.add(layer.id);
    }
  }

  const bridge: LayerResourceBridge = {
    createLayer: (layer) => {
      layers.set(layer.id, { w: layer.sourceSize.w, h: layer.sourceSize.h });
    },
    duplicateLayer: (sourceId, target) => {
      const src = layers.get(sourceId);
      if (src) layers.set(target.id, { ...src });
      if (masks.has(sourceId) || target.hasMask) masks.add(target.id);
    },
    disposeLayer: (layerId) => {
      layers.delete(layerId);
      masks.delete(layerId);
    },
    disposeBackup: (backupId) => {
      disposedBackups.push(backupId);
      layerBackups.delete(backupId);
      maskBackups.delete(backupId);
    },
    flipLayer: vi.fn(),
    rotateLayer: vi.fn(),
    clearLayer: vi.fn(),
    createMask: (layer) => {
      masks.add(layer.id);
    },
    deleteMask: (layerId) => {
      masks.delete(layerId);
    },
    copyLayer: (sourceId, targetId) => {
      const src = layers.get(sourceId);
      if (src) layerBackups.set(targetId, { ...src });
    },
    restoreLayer: (sourceId, targetId) => {
      const backup = layerBackups.get(sourceId);
      if (backup) layers.set(targetId, { ...backup });
    },
    replaceLayer: (sourceId, targetId) => {
      const backup = layerBackups.get(sourceId);
      if (backup) layers.set(targetId, { ...backup });
    },
    copyMask: (layerId, targetId) => {
      if (masks.has(layerId)) maskBackups.add(targetId);
    },
    restoreMask: (sourceId, layerId) => {
      if (maskBackups.has(sourceId)) masks.add(layerId);
    },
    replaceMask: (sourceId, layerId) => {
      if (maskBackups.has(sourceId)) masks.add(layerId);
    },
    uploadMask: vi.fn(),
    applyMask: (layerId) => {
      masks.delete(layerId);
    },
    applyCoverage: vi.fn(),
    applyCoverageRegion: vi.fn(),
    applyImage: vi.fn(),
    applyDisplacementWarp: vi.fn(),
    resampleDrawable: (layerId, kind, _rect, targetWidth, targetHeight) => {
      if (kind === 'layer') layers.set(layerId, { w: targetWidth, h: targetHeight });
    },
    invalidateEffectCache: vi.fn(),
    invalidateEffectCaches: vi.fn(),
    captureHistogram: () => null,
    captureCompositeSample: () => null,
    getPerfStats: () => ({} as ReturnType<LayerResourceBridge['getPerfStats']>),
    runBenchmark: () => null,
  };

  return { bridge, layers, masks, layerBackups, maskBackups, disposedBackups };
}

afterEach(() => {
  store().setResourceBridge(null);
  store().setDocument(null);
});

describe('memory ceiling eviction vs GPU topology commands', () => {
  // DEFECT (src/state/editorStore.ts:3520-3528, src/state/slices/layerMaskSlice.ts:242-270, src/state/history.ts:1035-1047):
  // deleteLayerMask keeps document width, height, and layers.length unchanged and
  // does not set structuralSnapshot=true. When memory pressure evicts it,
  // trimUndoStack splices deleteLayerMask out of the middle of undoStack (disposing
  // its GPU mask backup) while retaining earlier cheap metadata commands (such as
  // Rename layer). Undoing back through the rename restores a document model with
  // hasMask=true even though the GPU mask was deleted and its backup was disposed.
  it.fails('does not let Undo restore hasMask=true after memory eviction drops deleteLayerMask and disposes its backup', () => {
    const doc = createBlankDocument(10, 10, 'Mask eviction');
    const layerId = doc.layers[0]!.id;
    const { bridge, masks, maskBackups } = createStatefulBridge(doc.layers);
    store().setResourceBridge(bridge);
    store().setDocument(doc);
    store().addLayerMask('white');
    expect(masks.has(layerId)).toBe(true);

    // Clear setup history so the baseline starts with a masked layer.
    store().clearHistory();
    // 10x10x8 = 800 bytes for deleteLayerMask; cap at 1200 so a second 800-byte edit evicts it.
    useEditorStore.setState({ history: createHistoryState(100, 1200) });

    store().setLayerName(layerId, 'Hero');
    store().deleteLayerMask(layerId);
    expect(masks.has(layerId)).toBe(false);
    expect(findLayerById(store().document?.layers, layerId)?.hasMask).toBe(false);

    // Push another 800-byte edit to push retained RAM (1600) past the 1200-byte ceiling.
    store().commitCompletedResourceCommand('Heavy paint', () => undefined, () => undefined, undefined, 800);
    expect(maskBackups.size).toBe(0);

    // Undo everything remaining in history.
    while (store().history.undoStack.length > 0) {
      store().undo();
    }

    // Invariant: the document model must never claim hasMask=true when no GPU mask exists.
    const finalHasMask = findLayerById(store().document?.layers, layerId)?.hasMask ?? false;
    expect(finalHasMask).toBe(masks.has(layerId));
  });

  // DEFECT (src/state/editorStore.ts:5895-5906, src/state/history.ts:1035-1047):
  // cropLayerToBounds calls executeCommand directly with memoryBytes > 0 and no
  // structuralSnapshot=true. Memory eviction splices cropLayerToBounds out while
  // keeping an earlier Rename layer command; Undoing that rename restores the
  // pre-crop sourceSize (10x10) while the GPU texture remains cropped (4x4).
  it.fails('does not let Undo restore pre-crop sourceSize after memory eviction drops cropLayerToBounds', () => {
    const doc = createBlankDocument(10, 10, 'Crop eviction');
    const layerId = doc.layers[0]!.id;
    const { bridge, layers } = createStatefulBridge(doc.layers);
    store().setResourceBridge(bridge);
    store().setDocument(doc);
    // Offset the layer so cropping to canvas bounds shrinks its sourceSize.
    store().setLayerOffset(layerId, { x: 6, y: 6 });
    store().clearHistory();

    // 10x10x8 = 800 bytes for cropLayerToBounds; cap at 1200 so the next 800-byte edit evicts it.
    useEditorStore.setState({ history: createHistoryState(100, 1200) });

    store().setLayerName(layerId, 'Shifted');
    store().cropLayerToBounds(layerId, 'canvas');
    expect(layers.get(layerId)).toEqual({ w: 4, h: 4 });
    expect(findLayerById(store().document?.layers, layerId)?.sourceSize).toEqual({ w: 4, h: 4 });

    store().commitCompletedResourceCommand('Heavy paint', () => undefined, () => undefined, undefined, 800);

    while (store().history.undoStack.length > 0) {
      store().undo();
    }

    // Invariant: layer model sourceSize must match the resident GPU texture size.
    const modelSize = findLayerById(store().document?.layers, layerId)?.sourceSize;
    expect(modelSize).toEqual(layers.get(layerId));
  });
});

describe('History panel jumps under memory/depth trimming', () => {
  // DEFECT (src/state/editorStore.ts:5703-5750):
  // jumpToHistory(entryIndex) loops `while (history.undoStack.length < entryIndex + 1)`
  // calling redo(). When redo() trims undoStack (under maxMemoryBytes or maxDepth),
  // undoStack.length stays below targetUndoLength even after the requested entry
  // is reached, so jumpToHistory overshoots past the chosen entry and replays
  // every remaining command in redoStack.
  it.fails('stops at the requested Redo entry when redo() trims undoStack under the memory ceiling', () => {
    store().setDocument(createBlankDocument(4, 4, 'Jump overshoot'));
    const replayed: string[] = [];
    const makeStep = (label: string): Command => ({
      label,
      memoryBytes: 60,
      do: () => { replayed.push('do:' + label); },
      undo: () => { replayed.push('undo:' + label); },
    });

    const stepA = makeStep('Step A');
    const stepB = makeStep('Step B');
    const stepC = makeStep('Step C');
    const stepD = makeStep('Step D');

    // Timeline is [A (0), B (1), C (2), D (3)], cursor currently at A (0).
    // Budget is 100 bytes so redoing B evicts A, leaving undoStack.length === 1.
    useEditorStore.setState({
      history: {
        ...createHistoryState(120, 100),
        undoStack: [stepA],
        redoStack: [stepD, stepC, stepB],
        estimatedMemoryBytes: 240,
      },
    });

    // User clicks Step B (entryIndex 1) in the History panel.
    store().jumpToHistory(1);

    // Must stop at Step B without replaying Step C or Step D.
    expect(replayed).toEqual(['do:Step B']);
    expect(store().history.undoStack.at(-1)?.label).toBe('Step B');
    expect(store().history.redoStack.map((entry) => entry.label)).toEqual(['Step D', 'Step C']);
  });

  it('jumps backwards to Opening state (-1), forwards across multiple entries, and ignores no-op/NaN jumps', () => {
    store().setDocument(createBlankDocument(8, 8, 'Jumps'));
    const id = store().activeLayerId!;
    store().setLayerName(id, 'One');
    store().setLayerName(id, 'Two');
    store().setLayerName(id, 'Three');

    store().jumpToHistory(-1);
    expect(store().history.undoStack).toHaveLength(0);
    expect(store().history.redoStack).toHaveLength(3);
    expect(findLayerById(store().document?.layers, id)?.name).toBe('Background');

    store().jumpToHistory(1);
    expect(store().history.undoStack).toHaveLength(2);
    expect(store().history.redoStack).toHaveLength(1);
    expect(findLayerById(store().document?.layers, id)?.name).toBe('Two');

    // Current index and NaN are no-ops; out-of-range clamps cleanly to the ends.
    const before = store().history;
    store().jumpToHistory(1);
    expect(store().history).toBe(before);
    store().jumpToHistory(Number.NaN);
    expect(store().history).toBe(before);

    store().jumpToHistory(99);
    expect(store().history.undoStack).toHaveLength(3);
    expect(store().history.redoStack).toHaveLength(0);
    expect(findLayerById(store().document?.layers, id)?.name).toBe('Three');

    store().jumpToHistory(-50);
    expect(store().history.undoStack).toHaveLength(0);
    expect(store().history.redoStack).toHaveLength(3);
  });
});

describe('coalescing and fresh-canvas lifecycle', () => {
  // DEFECT (src/state/editorStore.ts:2356-2386):
  // commandWithFreshCanvasLifecycle wraps the first consumesFreshCanvas command on a
  // new blank canvas so Undo restores documentStartContext='blank-canvas'. When a
  // second command coalesces onto it with the same coalesceKey, documentStartContext
  // is already null, so the replacement command is not wrapped and Undo never
  // restores documentStartContext='blank-canvas'.
  it.fails('restores blank-canvas startContext after Undoing a coalesced consumesFreshCanvas gesture', () => {
    store().newDocument(16, 16, 'transparent');
    expect(store().documentStartContext).toBe('blank-canvas');

    store().commitCompletedResourceCommand(
      'Paint stroke',
      () => undefined,
      () => undefined,
      undefined,
      64,
      { coalesceKey: 'stroke:1', consumesFreshCanvas: true },
    );
    expect(store().documentStartContext).toBeNull();

    store().commitCompletedResourceCommand(
      'Paint stroke',
      () => undefined,
      () => undefined,
      undefined,
      64,
      { coalesceKey: 'stroke:1', consumesFreshCanvas: true },
    );
    expect(store().history.undoStack).toHaveLength(1);

    store().undo();
    expect(store().documentStartContext).toBe('blank-canvas');
  });

  it('coalesces consecutive annotation edits and clears any pending Redo branch when coalescing', () => {
    store().setDocument(createBlankDocument(20, 20, 'Annotations'));
    const annId = store().addAnnotation(5, 5, '');
    expect(annId).not.toBeNull();

    store().updateAnnotationText(annId!, 'H');
    store().updateAnnotationText(annId!, 'He');
    store().updateAnnotationText(annId!, 'Hello');
    expect(store().history.undoStack.map((entry) => entry.label)).toEqual(['Add annotation', 'Edit annotation']);

    // Push a second action, Undo it so Redo holds 'Rename layer', then continue editing the annotation.
    const layerId = store().activeLayerId!;
    store().setLayerName(layerId, 'Renamed');
    store().undo();
    expect(store().history.redoStack.map((entry) => entry.label)).toEqual(['Rename layer']);

    store().updateAnnotationText(annId!, 'Hello world 🎨');
    expect(store().history.redoStack).toHaveLength(0);
    expect(store().history.undoStack.map((entry) => entry.label)).toEqual(['Add annotation', 'Edit annotation']);

    // One Undo reverts the entire coalesced edit back to the empty annotation.
    store().undo();
    expect(store().document?.annotations[0]?.text).toBe('');
  });
});

describe('Undo across document tabs', () => {
  // DEFECT (src/state/editorStore.ts:2185-2220):
  // setDocument and newDocument clear historyMemoryWarning (and
  // documentByteAdmissionWarning), but restoreDocumentSessionWithinTransaction
  // omits them. Switching from a tab that hit the undo memory ceiling to another
  // tab leaves the first tab's historyMemoryWarning active on the second tab.
  it.fails('clears the previous tab historyMemoryWarning when switching to another document tab', () => {
    store().setDocument(createBlankDocument(8, 8, 'Tab B'));
    const tabB = store().captureDocumentSession();

    store().setDocument(createBlankDocument(8, 8, 'Tab A'));
    useEditorStore.setState({ history: createHistoryState(100, 100), historyMemoryWarning: null });
    store().commitCompletedResourceCommand('Huge edit on A', () => undefined, () => undefined, undefined, 500);
    expect(store().historyMemoryWarning).not.toBeNull();

    // Switch to Tab B: Tab A's warning must not leak onto Tab B.
    store().restoreDocumentSession(tabB);
    expect(store().document?.name).toBe('Tab B');
    expect(store().historyMemoryWarning).toBeNull();
  });

  it('keeps undo stacks, redo stacks, and clearHistory completely isolated across two tabs', () => {
    store().setDocument(createBlankDocument(10, 10, 'Tab A'));
    const layerA = store().activeLayerId!;
    store().setLayerName(layerA, 'A1');
    store().setLayerName(layerA, 'A2');
    store().undo(); // A at A1, redo = [A2]
    const tabA = store().captureDocumentSession();

    store().setDocument(createBlankDocument(10, 10, 'Tab B'));
    const layerB = store().activeLayerId!;
    store().setLayerName(layerB, 'B1');
    store().setLayerName(layerB, 'B2');
    store().setLayerName(layerB, 'B3');
    store().undo(); // B at B2, redo = [B3]
    const tabB = store().captureDocumentSession();

    // Switch back to Tab A, branch with a new edit, then clear Tab A's history.
    store().restoreDocumentSession(tabA);
    expect(findLayerById(store().document?.layers, layerA)?.name).toBe('A1');
    expect(store().history.redoStack.map((entry) => entry.label)).toEqual(['Rename layer']);
    store().setLayerName(layerA, 'A-branch');
    expect(store().history.redoStack).toHaveLength(0);
    store().clearHistory();
    expect(store().history.undoStack).toHaveLength(0);
    expect(store().history.redoStack).toHaveLength(0);

    // Switch back to Tab B: its undo and redo stacks are untouched.
    store().restoreDocumentSession(tabB);
    expect(findLayerById(store().document?.layers, layerB)?.name).toBe('B2');
    expect(store().history.undoStack).toHaveLength(2);
    expect(store().history.redoStack).toHaveLength(1);
    store().redo();
    expect(findLayerById(store().document?.layers, layerB)?.name).toBe('B3');
    store().undo();
    store().undo();
    expect(findLayerById(store().document?.layers, layerB)?.name).toBe('B1');
  });
});

describe('Undo of multi-layer actions and Clear History', () => {
  it('undoes and redoes multi-selected duplicate, group, ungroup, and delete with full resource restoration', () => {
    const doc = createBlankDocument(12, 12, 'Multi-layer');
    const { bridge, layers, masks } = createStatefulBridge(doc.layers);
    store().setResourceBridge(bridge);
    store().setDocument(doc);

    const bgId = store().activeLayerId!;
    store().addLayer({ name: 'Top 🎨 “1”' });
    const topId = store().activeLayerId!;
    store().addLayerMask('white');
    expect(masks.has(topId)).toBe(true);

    // Select both layers and duplicate them as one History step.
    store().setLayerSelection([bgId, topId], topId);
    store().duplicateActiveLayer();
    expect(store().document?.layers).toHaveLength(4);
    expect(store().history.undoStack.at(-1)?.label).toBe('Duplicate 2 layers');
    const dupIds = store().selectedLayerIds;
    expect(dupIds).toHaveLength(2);
    for (const id of dupIds) expect(layers.has(id)).toBe(true);

    // Undo multi-layer duplicate: cloned layers and GPU resources vanish, original selection returns.
    store().undo();
    expect(store().document?.layers).toHaveLength(2);
    expect(store().selectedLayerIds).toEqual([bgId, topId]);
    for (const id of dupIds) expect(layers.has(id)).toBe(false);

    // Redo multi-layer duplicate: cloned layers and GPU resources return.
    store().redo();
    expect(store().document?.layers).toHaveLength(4);
    for (const id of dupIds) expect(layers.has(id)).toBe(true);

    // Group the two duplicated layers, then Ungroup, then Undo both.
    store().groupActiveLayer(true, 'Folder [A/B]');
    const groupId = store().activeLayerId!;
    expect(store().document?.layers).toHaveLength(5);
    expect(findLayerById(store().document?.layers, groupId)?.type).toBe('group');

    store().ungroupLayer(groupId);
    expect(store().document?.layers).toHaveLength(4);
    expect(findLayerById(store().document?.layers, groupId)).toBeUndefined();

    store().undo(); // restore group
    expect(findLayerById(store().document?.layers, groupId)?.type).toBe('group');

    // Delete the group (which contains both duplicated children, one masked), then Undo & Redo.
    store().setActiveLayer(groupId);
    store().deleteActiveLayer();
    expect(store().document?.layers).toHaveLength(2);
    for (const id of dupIds) expect(layers.has(id)).toBe(false);

    store().undo();
    expect(store().document?.layers).toHaveLength(5);
    expect(findLayerById(store().document?.layers, groupId)?.type).toBe('group');
    for (const id of dupIds) expect(layers.has(id)).toBe(true);
    const maskedClone = store().document?.layers.find((layer) => dupIds.includes(layer.id) && layer.hasMask);
    expect(maskedClone).toBeDefined();
    expect(masks.has(maskedClone!.id)).toBe(true);

    // Redo delete, then Clear History disposes the retained delete backups and leaves Redo empty.
    store().redo();
    expect(store().document?.layers).toHaveLength(2);
    store().clearHistory();
    expect(store().history.undoStack).toHaveLength(0);
    expect(store().history.redoStack).toHaveLength(0);
    expect(store().history.estimatedMemoryBytes).toBe(0);
    // Second clearHistory is a safe no-op; undo/redo after clear do nothing.
    store().clearHistory();
    store().undo();
    store().redo();
    expect(store().document?.layers).toHaveLength(2);
  });

  it('undoes and redoes multi-layer batch property changes (opacity, blend mode, visibility, batch rename with odd characters)', () => {
    store().setDocument(createBlankDocument(8, 8, 'Batch props'));
    const l1 = store().activeLayerId!;
    store().addLayer({ name: 'Second' });
    const l2 = store().activeLayerId!;
    store().setLayerSelection([l1, l2], l2);

    store().setLayerOpacity(l2, 0.4);
    expect(store().document?.layers.map((layer) => layer.opacity)).toEqual([0.4, 0.4]);

    store().setLayerBlendMode(l2, 'multiply');
    expect(store().document?.layers.map((layer) => layer.blendMode)).toEqual(['multiply', 'multiply']);

    store().setLayerVisibility(l2, false);
    expect(store().document?.layers.map((layer) => layer.visible)).toEqual([false, false]);

    store().setLayerNames({
      expectedDocument: store().document!,
      members: [
        { layerId: l1, originalName: 'Background', name: '  Base “🎨”  ' },
        { layerId: l2, originalName: 'Second', name: 'Overlay [100%]' },
      ],
    });
    expect(store().document?.layers.map((layer) => layer.name)).toEqual(['Base “🎨”', 'Overlay [100%]']);

    // Undo each multi-layer step one by one.
    store().undo();
    expect(store().document?.layers.map((layer) => layer.name)).toEqual(['Background', 'Second']);
    store().undo();
    expect(store().document?.layers.map((layer) => layer.visible)).toEqual([true, true]);
    store().undo();
    expect(store().document?.layers.map((layer) => layer.blendMode)).toEqual(['normal', 'normal']);
    store().undo();
    expect(store().document?.layers.map((layer) => layer.opacity)).toEqual([1, 1]);

    // A new action after undoing clears the entire 4-step redo stack.
    store().setLayerColorLabel(l2, 'blue');
    expect(store().history.redoStack).toHaveLength(0);
    expect(store().document?.layers.map((layer) => layer.colorLabel)).toEqual(['blue', 'blue']);
  });
});
