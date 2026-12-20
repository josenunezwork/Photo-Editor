import { afterEach, describe, expect, it } from 'vitest';

import { defaultCurveMap, defaultLevelsMap, getOpDefinition } from '@/engine/ops/registry';
import type { AdjustmentOpType, CurveMap, LevelsMap } from '@/model/AdjustmentNode';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

afterEach(() => {
  const state = useEditorStore.getState();
  if (state.effectDraft) {
    if (state.effectDraft.phase === 'conflict') state.keepEffectDraftCurrentState(state.effectDraft.token);
    else state.cancelEffectParamChange(state.effectDraft.token);
  }
  useEditorStore.getState().setDocument(null);
});

function setupWithEffect(type: AdjustmentOpType) {
  const store = useEditorStore.getState();
  store.newDocument(100, 80, 'white');
  store.addEffectToActiveLayer(type);
  const doc = useEditorStore.getState().document!;
  const layerId = doc.activeLayerId!;
  const node = activeLayerOf(doc)!.effects[0]!;
  store.clearHistory();
  return { layerId, nodeId: node.id };
}

describe('Adjustment reset, draft settlement, opacity extremes, and duplicate deletion defects', () => {
  it.fails.each(['levels', 'curves', 'hue-saturation', 'color-balance', 'selective-color', 'gradient-map'] as const)(
    'Defect: resetEffectParams on an already-default %s node is a no-op with 0 History and never leaks registry default references',
    (type) => {
      // src/state/effectStateHelpers.ts:107-113 uses strict reference equality (`===`) to test
      // whether object/array params match defaults, and assigns `spec.defaultValue` without cloning.
      // A freshly created node has cloned params, so Reset always pushes a spurious History step
      // and installs the shared mutable registry default object directly onto `node.params`.
      const { layerId, nodeId } = setupWithEffect(type);
      const beforeRevision = useEditorStore.getState().document!.revision;

      useEditorStore.getState().resetEffectParams(layerId, nodeId);

      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().document!.revision).toBe(beforeRevision);

      const nodeAfter = activeLayerOf(useEditorStore.getState().document)!.effects[0]!;
      for (const spec of getOpDefinition(type).params) {
        if (typeof spec.defaultValue === 'object' && spec.defaultValue !== null) {
          expect(nodeAfter.params[spec.name]).not.toBe(spec.defaultValue);
        }
      }
    },
  );

  it.fails('Defect: commitEffectParamChange commits 0 History when a preview draft returns to its exact start value', () => {
    // src/state/editorStore.ts:7433 compares `beforeNode === afterNode` by reference. Because
    // each previewEffectParam tick allocates a new AdjustmentNode, dragging a slider away and
    // back to its starting value pushes a spurious no-op History entry (unlike beginGroup in
    // useEffectDraftGesture.ts:68-72, which checks value equality and cancels cleanly).
    const { layerId, nodeId } = setupWithEffect('brightness-contrast');
    const store = useEditorStore.getState();

    const started = store.beginEffectParamChange(layerId, nodeId, 'param');
    expect(started.status).toBe('started');
    if (started.status !== 'started') return;

    expect(store.previewEffectParam(started.token, 'brightness', 0.45).status).toBe('previewed');
    expect(store.previewEffectParam(started.token, 'brightness', 0).status).toBe('previewed');
    store.commitEffectParamChange(started.token);

    expect(useEditorStore.getState().effectDraft).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.fails('Defect: commitEffectParamChange on opacity draft returns to 0 History when dragged away and back to start', () => {
    // Same reference-equality bug in src/state/editorStore.ts:7433 for opacity drafts.
    const { layerId, nodeId } = setupWithEffect('exposure');
    const store = useEditorStore.getState();

    const started = store.beginEffectParamChange(layerId, nodeId, 'opacity');
    expect(started.status).toBe('started');
    if (started.status !== 'started') return;

    expect(store.previewEffectOpacity(started.token, 0.35).status).toBe('previewed');
    expect(store.previewEffectOpacity(started.token, 1).status).toBe('previewed');
    store.commitEffectParamChange(started.token);

    expect(useEditorStore.getState().effectDraft).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.fails('Defect: setEffectOpacity and previewEffectOpacity ignore or reject NaN instead of storing NaN on the node', () => {
    // src/state/effectStateHelpers.ts:83 computes `Math.min(1, Math.max(0, value))` without
    // guarding `Number.isFinite(value)`, so NaN propagates directly into `node.opacity`.
    const { layerId, nodeId } = setupWithEffect('levels');
    const store = useEditorStore.getState();

    store.setEffectOpacity(layerId, nodeId, Number.NaN);
    const opacityAfterDirect = activeLayerOf(useEditorStore.getState().document)!.effects[0]!.opacity;
    expect(Number.isFinite(opacityAfterDirect)).toBe(true);

    const started = store.beginEffectParamChange(layerId, nodeId, 'opacity');
    expect(started.status).toBe('started');
    if (started.status !== 'started') return;
    store.previewEffectOpacity(started.token, Number.NaN);
    const opacityAfterPreview = activeLayerOf(useEditorStore.getState().document)!.effects[0]!.opacity;
    store.cancelEffectParamChange(started.token);
    expect(Number.isFinite(opacityAfterPreview)).toBe(true);
  });

  it.fails('Defect: deleteEffect on an already-deleted nodeId pushes 0 History and keeps document revision unchanged', () => {
    // src/state/effectStateHelpers.ts:89-91 unconditionally returns `{ ...layer, effects: filter(...) }`,
    // causing `updateLayer` to bump `document.revision` and push a spurious "Delete effect" entry
    // even when `nodeId` is no longer present on the layer.
    const { layerId, nodeId } = setupWithEffect('curves');
    const store = useEditorStore.getState();

    store.deleteEffect(layerId, nodeId);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    const revisionAfterFirstDelete = useEditorStore.getState().document!.revision;

    // Second delete of the same nodeId (e.g. stale UI callback or double dispatch) must be a no-op.
    store.deleteEffect(layerId, nodeId);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().document!.revision).toBe(revisionAfterFirstDelete);
  });
});

describe('Live preview draft races, Undo, adjustment layers vs direct edits, extreme sizes, and odd names', () => {
  it('refuses a second racing draft without disturbing the first and cancels back to exact pre-draft state', () => {
    const { layerId, nodeId } = setupWithEffect('levels');
    const store = useEditorStore.getState();
    const beforeDoc = useEditorStore.getState().document!;

    const first = store.beginEffectParamChange(layerId, nodeId, 'param');
    expect(first.status).toBe('started');
    if (first.status !== 'started') return;

    const second = store.beginEffectParamChange(layerId, nodeId, 'param');
    expect(second.status).toBe('refused');

    const edited: LevelsMap = defaultLevelsMap();
    edited.value = { ...edited.value, lowInput: 0.2, gamma: 1.5, highInput: 0.85 };
    expect(store.previewEffectParam(first.token, 'levels', edited).status).toBe('previewed');
    expect(useEditorStore.getState().document!.revision).toBeLessThan(0);

    expect(store.cancelEffectParamChange(first.token).status).toBe('cancelled');
    expect(useEditorStore.getState().effectDraft).toBeNull();
    expect(useEditorStore.getState().document).toBe(beforeDoc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('commits an active preview draft before Undo and restores the pre-draft values in one Undo step', () => {
    const { layerId, nodeId } = setupWithEffect('curves');
    const store = useEditorStore.getState();
    const beforeCurves = activeLayerOf(useEditorStore.getState().document)!.effects[0]!.params.curves as CurveMap;

    const started = store.beginEffectParamChange(layerId, nodeId, 'param');
    expect(started.status).toBe('started');
    if (started.status !== 'started') return;

    const lifted: CurveMap = { ...defaultCurveMap(), value: [{ x: 0, y: 0 }, { x: 0.5, y: 0.75 }, { x: 1, y: 1 }] };
    expect(store.previewEffectParam(started.token, 'curves', lifted).status).toBe('previewed');

    // Undo while draft is still open must commit and then undo back to pre-draft state.
    store.undo();
    expect(useEditorStore.getState().effectDraft).toBeNull();
    expect(activeLayerOf(useEditorStore.getState().document)!.effects[0]!.params.curves).toEqual(beforeCurves);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);

    // Redo restores the lifted curve cleanly.
    store.redo();
    expect(activeLayerOf(useEditorStore.getState().document)!.effects[0]!.params.curves).toEqual(lifted);
  });

  it('keeps adjustment layers and direct raster effects distinct through stack edits and Undo/Redo', () => {
    const store = useEditorStore.getState();
    store.newDocument(120, 90, 'white');
    const rasterId = useEditorStore.getState().document!.layers[0]!.id;
    store.clearHistory();

    // Direct edit on raster layer
    store.addEffectToActiveLayer('levels');
    const directLevelsId = activeLayerOf(useEditorStore.getState().document)!.effects[0]!.id;

    // Adjustment layer above the raster layer
    store.addAdjustmentLayer('curves');
    const docWithAdj = useEditorStore.getState().document!;
    expect(docWithAdj.layers).toHaveLength(2);
    const adjLayer = docWithAdj.layers.find(layer => layer.type === 'adjustment')!;
    expect(docWithAdj.activeLayerId).toBe(adjLayer.id);
    expect(adjLayer.effects.map(e => e.type)).toEqual(['curves']);
    // Direct raster layer still has its own Levels node untouched.
    expect(docWithAdj.layers.find(layer => layer.id === rasterId)!.effects.map(e => e.id)).toEqual([directLevelsId]);

    // Duplicate the Curves effect inside the adjustment layer, toggle, then Undo each step.
    store.duplicateEffect(adjLayer.id, adjLayer.effects[0]!.id);
    const duplicated = useEditorStore.getState().document!.layers.find(layer => layer.id === adjLayer.id)!.effects;
    expect(duplicated).toHaveLength(2);
    expect(duplicated[0]!.id).not.toBe(duplicated[1]!.id);

    store.toggleEffect(adjLayer.id, duplicated[1]!.id);
    expect(useEditorStore.getState().document!.layers.find(layer => layer.id === adjLayer.id)!.effects[1]!.enabled).toBe(false);

    store.undo(); // untoggle
    expect(useEditorStore.getState().document!.layers.find(layer => layer.id === adjLayer.id)!.effects[1]!.enabled).toBe(true);

    store.undo(); // undo duplicate
    expect(useEditorStore.getState().document!.layers.find(layer => layer.id === adjLayer.id)!.effects).toHaveLength(1);

    store.undo(); // undo addAdjustmentLayer
    expect(useEditorStore.getState().document!.layers).toHaveLength(1);
    expect(useEditorStore.getState().document!.activeLayerId).toBe(rasterId);
    expect(useEditorStore.getState().selectedEffectId).toBe(directLevelsId);

    store.undo(); // undo direct addEffectToActiveLayer
    expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(0);
  });

  it('clamps finite extreme opacity values, supports 1x1 and very large adjustment layers, and preserves odd layer/look names', () => {
    const store = useEditorStore.getState();
    store.newDocument(1, 1, 'white');
    store.addAdjustmentLayer('hue-saturation');
    const tinyAdj = activeLayerOf(useEditorStore.getState().document)!;
    expect(tinyAdj.size).toEqual({ w: 1, h: 1 });

    // Extreme finite opacity values clamp cleanly to [0, 1].
    store.setEffectOpacity(tinyAdj.id, tinyAdj.effects[0]!.id, -999);
    expect(activeLayerOf(useEditorStore.getState().document)!.effects[0]!.opacity).toBe(0);
    store.setEffectOpacity(tinyAdj.id, tinyAdj.effects[0]!.id, Number.POSITIVE_INFINITY);
    expect(activeLayerOf(useEditorStore.getState().document)!.effects[0]!.opacity).toBe(1);

    // Odd characters in layer name and Look preset label survive rename + save + reload.
    const oddName = 'Café "Warm" <script> & 日本語 🎨';
    store.setLayerName(tinyAdj.id, oddName);
    expect(activeLayerOf(useEditorStore.getState().document)!.name).toBe(oddName);

    const saved = store.saveLookPreset({
      id: 'odd-look-test',
      label: oddName,
      nodes: [{ type: 'hue-saturation', params: activeLayerOf(useEditorStore.getState().document)!.effects[0]!.params }],
    });
    expect(saved.code).toBe('stored');
    expect(saved.preset.label).toBe(oddName);
    store.deleteCustomPreset('odd-look-test');

    // Very large document (16384x16384) creates an adjustment layer with matching bounds.
    store.newDocument(16384, 16384, 'transparent');
    store.addAdjustmentLayer('color-temperature');
    const hugeAdj = activeLayerOf(useEditorStore.getState().document)!;
    expect(hugeAdj.size).toEqual({ w: 16384, h: 16384 });
    expect(hugeAdj.effects[0]!.type).toBe('color-temperature');
  });
});
