import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBlankDocument, updateLayer } from '@/model/Document';
import { createRasterLayer, activeLayerOf } from '@/model/Layer';
import { LAYER_OPACITY_DRAFT_COPY } from '@/lib/layer/layerOpacityDraftCopy';

import { documentsSharePublishedLineage, useEditorStore } from './editorStore';
import { createHistoryState } from './history';
import { defaultCurveMap, defaultLevelsMap, getOpDefinition } from '@/engine/ops/registry';
import type { AdjustmentOpType, CurveMap, LevelsMap } from '@/model/AdjustmentNode';
import { useEditorStore as useEditorStore2 } from '@/state/editorStore';

const subscriptions: Array<() => void> = [];
function begin() {
  const layerId = useEditorStore.getState().activeLayerId;
  if (!layerId) throw new Error('Expected an active layer.');
  const result = useEditorStore.getState().beginLayerOpacityChange(layerId);
  if (result.status !== 'started') throw new Error('Expected a layer opacity token.');
  return result.token;
}
function preview(opacity = 0.4) {
  const token = begin();
  expect(useEditorStore.getState().previewLayerOpacity(token, opacity).status).toBe('previewed');
  return token;
}
function opacity() { return useEditorStore.getState().document!.layers[0]!.opacity; }

beforeEach(() => useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Opacity source')));
afterEach(() => {
  for (const unsubscribe of subscriptions.splice(0)) unsubscribe();
  const draft = useEditorStore.getState().opacityDraft;
  if (draft?.phase === 'active') useEditorStore.getState().cancelLayerOpacityChange(draft.token);
  const remaining = useEditorStore.getState().opacityDraft;
  if (remaining?.phase === 'conflict') useEditorStore.getState().keepLayerOpacityCurrentState(remaining.token);
});

describe('exact layer opacity ownership', () => {
  it('keeps retired tokens from previewing, settling or clearing a newer gesture', () => {
    const retired = preview();
    expect(useEditorStore.getState().cancelLayerOpacityChange(retired).status).toBe('cancelled');
    const current = preview(0.6);
    const state = useEditorStore.getState();
    expect(useEditorStore.getState().previewLayerOpacity(retired, 0.2)).toEqual({ status: 'unchanged', undoReady: false });
    expect(useEditorStore.getState().commitLayerOpacityChange(retired)).toEqual({ status: 'unchanged', undoReady: false });
    expect(useEditorStore.getState().cancelLayerOpacityChange(retired)).toEqual({ status: 'unchanged', undoReady: false });
    expect(useEditorStore.getState().keepLayerOpacityCurrentState(retired).status).toBe('refused');
    expect(useEditorStore.getState().opacityDraft).toBe(state.opacityDraft);
    expect(useEditorStore.getState().document).toBe(state.document);
    expect(useEditorStore.getState().history).toBe(state.history);
    expect(useEditorStore.getState().commitLayerOpacityChange(current)).toEqual({ status: 'committed', undoReady: true });
  });

  it('cancels only its exact preimage without adding History', () => {
    const before = useEditorStore.getState();
    const token = preview();
    expect(useEditorStore.getState().cancelLayerOpacityChange(token).status).toBe('cancelled');
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(useEditorStore.getState().opacityDraft).toBeNull();
  });

  it('preserves an intervening rename and drops rollback authority before Keep', () => {
    const token = preview();
    useEditorStore.getState().setLayerName(useEditorStore.getState().activeLayerId!, 'Foreign rename');
    const foreign = useEditorStore.getState();
    expect(foreign.opacityDraft).toMatchObject({ phase: 'conflict', token });
    expect(foreign.opacityDraft).not.toHaveProperty('before');
    expect(foreign.opacityDraft).not.toHaveProperty('history');
    expect(useEditorStore.getState().commitLayerOpacityChange(token).status).toBe('conflict');
    expect(useEditorStore.getState().cancelLayerOpacityChange(token).status).toBe('conflict');
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(foreign.document);
    expect(useEditorStore.getState().history).toBe(foreign.history);
    expect(useEditorStore.getState().keepLayerOpacityCurrentState(token).status).toBe('kept');
    expect(useEditorStore.getState().history).toBe(foreign.history);
    expect(opacity()).toBe(0.4);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers[0]!.name).not.toBe('Foreign rename');
    expect(opacity()).toBe(0.4);
  });

  it('does not resurrect rollback after an active layer departure and return', () => {
    const source = useEditorStore.getState().document!;
    const other = createRasterLayer({ width: 4, height: 4, name: 'Other' });
    useEditorStore.getState().setDocument({ ...source, layers: [...source.layers, other] });
    const token = preview();
    useEditorStore.getState().setActiveLayer(other.id);
    useEditorStore.getState().setActiveLayer(source.activeLayerId!);
    const current = useEditorStore.getState().document;
    expect(useEditorStore.getState().cancelLayerOpacityChange(token).status).toBe('conflict');
    expect(useEditorStore.getState().document).toBe(current);
    expect(opacity()).toBe(0.4);
  });

  it('refuses raw same-id substitution without restoring old pixels or History', () => {
    const token = preview();
    const document = useEditorStore.getState().document!;
    const foreign = { ...document, name: 'Raw replacement' };
    useEditorStore.setState({ document: foreign });
    const history = useEditorStore.getState().history;
    expect(useEditorStore.getState().previewLayerOpacity(token, 0.1).status).toBe('conflict');
    expect(useEditorStore.getState().cancelLayerOpacityChange(token).status).toBe('conflict');
    expect(useEditorStore.getState().document).toBe(foreign);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('settles and undoes one gesture without traversing an older command', () => {
    useEditorStore.getState().setLayerName(useEditorStore.getState().activeLayerId!, 'Earlier rename');
    const before = useEditorStore.getState().document;
    preview();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().opacityDraft).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    useEditorStore.getState().redo();
    expect(opacity()).toBe(0.4);
    expect(useEditorStore.getState().document!.layers[0]!.name).toBe('Earlier rename');
  });

  it('refuses Redo and document/session replacement while the gesture is outstanding', () => {
    useEditorStore.getState().setLayerOpacity(useEditorStore.getState().activeLayerId!, 0.8);
    useEditorStore.getState().undo();
    const session = useEditorStore.getState().captureDocumentSession();
    preview();
    const current = useEditorStore.getState();
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toBe(current.document);
    expect(useEditorStore.getState().history).toBe(current.history);
    expect(() => useEditorStore.getState().setDocument(createBlankDocument(4, 4))).toThrow(LAYER_OPACITY_DRAFT_COPY.blocked);
    expect(() => useEditorStore.getState().restoreDocumentSession(session)).toThrow(LAYER_OPACITY_DRAFT_COPY.blocked);
  });

  it('restores captured drafts as fresh inert recovery markers', () => {
    const token = preview();
    const session = useEditorStore.getState().captureDocumentSession();
    expect(useEditorStore.getState().cancelLayerOpacityChange(token).status).toBe('cancelled');
    useEditorStore.getState().restoreDocumentSession(session);
    const restored = useEditorStore.getState();
    expect(restored.opacityDraft?.phase).toBe('conflict');
    expect(restored.opacityDraft?.token).not.toBe(token);
    expect(restored.opacityDraft).not.toHaveProperty('before');
    if (!restored.opacityDraft) throw new Error('Expected a recovery marker.');
    expect(useEditorStore.getState().cancelLayerOpacityChange(restored.opacityDraft.token).status).toBe('conflict');
    expect(useEditorStore.getState().document).toBe(restored.document);
    expect(useEditorStore.getState().keepLayerOpacityCurrentState(restored.opacityDraft.token).status).toBe('kept');
    expect(opacity()).toBe(0.4);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('keeps the exact command after a notification throws and never duplicates it', () => {
    const token = preview();
    subscriptions.push(useEditorStore.subscribe((state, previous) => {
      if (previous.opacityDraft && !state.opacityDraft && state.history !== previous.history) throw new Error('Observer failure');
    }));
    expect(useEditorStore.getState().commitLayerOpacityChange(token)).toEqual({ status: 'committed', undoReady: true });
    expect(useEditorStore.getState().commitLayerOpacityChange(token)).toEqual({ status: 'unchanged', undoReady: true });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('consumes Undo when a commit subscriber replaces the published source', () => {
    const token = preview();
    let replacement: ReturnType<typeof useEditorStore.getState>['document'] = null;
    subscriptions.push(useEditorStore.subscribe((state, previous) => {
      if (previous.opacityDraft?.token === token && !state.opacityDraft && state.history !== previous.history && !replacement) {
        replacement = { ...state.document!, name: 'Reentrant source' };
        useEditorStore.setState({ document: replacement });
      }
    }));
    useEditorStore.getState().undo();
    expect(replacement).not.toBeNull();
    expect(useEditorStore.getState().document).toBe(replacement);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    expect(opacity()).toBe(0.4);
  });

  it('never reports Undo ready for a command trimmed at publication', () => {
    useEditorStore.setState({ history: createHistoryState(0) });
    const token = preview();
    const result = useEditorStore.getState().commitLayerOpacityChange(token);
    expect(result.undoReady).not.toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(opacity()).toBe(0.4);
  });

  it('keeps ordinary native command and active-layer lineage exact through Undo and Redo', () => {
    const opened = useEditorStore.getState().document!;
    const layerId = opened.activeLayerId!;
    useEditorStore.getState().setLayerName(layerId, 'Renamed');
    const renamed = useEditorStore.getState().document!;
    expect(documentsSharePublishedLineage(opened, renamed)).toBe(true);
    useEditorStore.getState().setActiveLayer(layerId);
    expect(documentsSharePublishedLineage(opened, useEditorStore.getState().document!)).toBe(true);
    useEditorStore.getState().undo();
    expect(documentsSharePublishedLineage(opened, useEditorStore.getState().document!)).toBe(true);
    useEditorStore.getState().redo();
    const redone = useEditorStore.getState().document!;
    expect(documentsSharePublishedLineage(opened, redone)).toBe(true);
    expect(documentsSharePublishedLineage(opened, { ...redone })).toBe(false);
  });
});

describe('editorStore.previewCommitPredecessor', () => {
/**
 * Regression coverage for the IMP47-found data-loss defect: a quad
 * (perspective/skew) drag published per-frame previews through
 * `previewDocument`, then committed with the DRAG-START document as
 * `commitDocumentChange`'s expected predecessor. `pushCompletedCommand`'s
 * predecessor fence ("A same-id/revision replacement is still a different
 * editor state") saw `state.document !== before` and silently dropped the
 * command — the warped preview stayed live with NO history entry, so Undo
 * could not revert it. Rotation and Move-layer drags shared the exact call
 * shape.
 *
 * The fix (`useCanvasInteraction.ts` `claimDragPreviewForCommit`) claims the
 * exact final preview object, then republishes the drag-start document as the
 * live predecessor immediately before the commit. These tests pin the store
 * half of that contract: the fence still
 * drops the stale-predecessor pattern, and the republish-then-commit pattern
 * lands exactly one history entry whose Undo restores the drag-start document
 * byte-identically (the exact object, quad and all).
 */


const QUAD_MID = [
  { x: 14, y: 6 },
  { x: 100, y: 0 },
  { x: 100, y: 50 },
  { x: 0, y: 50 },
] as const;

const QUAD_FINAL = [
  { x: 26, y: 10 },
  { x: 100, y: 0 },
  { x: 100, y: 50 },
  { x: 0, y: 50 },
] as const;

function openDragStartDocument() {
  useEditorStore.getState().newDocument(100, 50, 'transparent');
  const before = useEditorStore.getState().document;
  const layerId = before?.activeLayerId;
  if (!before || !layerId) throw new Error('Expected a document with an active layer');
  return { before, layerId };
}

describe('preview-publishing drag commits and the predecessor fence', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
  });

  it('still drops a commit whose expected predecessor went stale behind preview publishes (the fence itself)', () => {
    const { before, layerId } = openDragStartDocument();
    const preview = updateLayer(before, layerId, (layer) => ({ ...layer, quad: { corners: [...QUAD_MID] } }));
    useEditorStore.getState().previewDocument(preview);

    // The pre-fix call shape: drag-start `before` while the preview is live.
    const after = updateLayer(before, layerId, (layer) => ({ ...layer, quad: { corners: [...QUAD_FINAL] } }));
    const witness = useEditorStore.getState().commitDocumentChange('Perspective transform', before, after);

    expect(witness).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('republish-then-commit lands exactly one entry and Undo restores the drag-start document byte-identically', () => {
    const { before, layerId } = openDragStartDocument();

    // Per-pointermove quad previews, each derived from the drag-start document.
    useEditorStore.getState().previewDocument(
      updateLayer(before, layerId, (layer) => ({ ...layer, quad: { corners: [...QUAD_MID] } })),
    );
    useEditorStore.getState().previewDocument(
      updateLayer(before, layerId, (layer) => ({ ...layer, quad: { corners: [...QUAD_FINAL] } })),
    );

    // Pointerup: republish the drag-start document as the live predecessor,
    // then commit the final quad computed from drag-start state.
    useEditorStore.getState().previewDocument(before);
    const after = updateLayer(before, layerId, (layer) => ({ ...layer, quad: { corners: [...QUAD_FINAL] } }));
    const witness = useEditorStore.getState().commitDocumentChange('Perspective transform', before, after);

    expect(witness).not.toBeNull();
    const committed = useEditorStore.getState();
    expect(committed.history.undoStack).toHaveLength(1);
    expect(committed.history.undoStack[0]?.label).toBe('Perspective transform');
    const committedLayer = committed.document?.layers.find((layer) => layer.id === layerId);
    expect(committedLayer?.quad?.corners).toEqual(QUAD_FINAL);

    useEditorStore.getState().undo();
    const undone = useEditorStore.getState();
    expect(undone.history.undoStack).toHaveLength(0);
    // Byte-identical: Undo publishes the exact drag-start object, so the
    // layer's quad (absent before the drag) is exactly as it started.
    expect(undone.document).toBe(before);
    expect(undone.document?.layers.find((layer) => layer.id === layerId)?.quad).toBeUndefined();

    useEditorStore.getState().redo();
    const redone = useEditorStore.getState();
    expect(redone.history.undoStack).toHaveLength(1);
    expect(redone.document?.layers.find((layer) => layer.id === layerId)?.quad?.corners).toEqual(QUAD_FINAL);
  });

  it('serves the Move-layer call shape: commit(before, lastPreview) after republishing the drag start', () => {
    const { before, layerId } = openDragStartDocument();

    // Move previews offset the layer per frame; the last one is the commit's `after`.
    const lastPreview = updateLayer(before, layerId, (layer) => ({ ...layer, offset: { x: 12, y: -4 } }));
    useEditorStore.getState().previewDocument(lastPreview);

    useEditorStore.getState().previewDocument(before);
    const witness = useEditorStore.getState().commitDocumentChange('Move layer', before, lastPreview);

    expect(witness).not.toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Move layer');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.offset)
      .toEqual({ x: 12, y: -4 });

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('does not let a drag-start snapshot replace a newer same-document revision', () => {
    const { before, layerId } = openDragStartDocument();
    const concurrentAfter = updateLayer(before, layerId, (layer) => ({
      ...layer,
      opacity: 0.42,
    }));

    const witness = useEditorStore
      .getState()
      .commitDocumentChange('Concurrent layer edit', before, concurrentAfter);
    expect(witness).not.toBeNull();

    const live = useEditorStore.getState().document;
    expect(live?.id).toBe(before.id);
    expect(live?.revision).toBeGreaterThan(before.revision);

    // This is the state a transform's republish guard must preserve. Matching
    // only the document id would resurrect `before`, discard the concurrent
    // commit, and let the stale drag land on top of it.
    expect(
      live &&
        live.id === before.id &&
        live.revision === before.revision,
    ).toBe(false);
    expect(
      useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.opacity,
    ).toBe(0.42);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });
});
});

describe('effectDraftAndReset.adjustEdgeCases', () => {
  const useEditorStore = useEditorStore2;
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

describe('Adjustment reset and draft settlement defects', () => {
  it.each(['levels', 'curves', 'hue-saturation', 'color-balance', 'selective-color', 'gradient-map'] as const)(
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

  it('Defect: commitEffectParamChange commits 0 History when a preview draft returns to its exact start value', () => {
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

  it('Defect: commitEffectParamChange on opacity draft returns to 0 History when dragged away and back to start', () => {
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
});
