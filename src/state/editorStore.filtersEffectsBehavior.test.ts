// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  effectStackToggleMeta,
  filterEffectPresets,
} from '@/lib/effect/effectMeta';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { createDocument } from '@/model/Document';
import { createRasterLayer, findLayerById } from '@/model/Layer';
import { effectStackResults } from '@/ui/panels/properties/effectStackBrowserModel';
import { useEffectDraftGesture } from '@/ui/panels/properties/useEffectDraftGesture';

import { useEditorStore } from './editorStore';

const store = () => useEditorStore.getState();

function activeLayer() {
  const doc = store().document;
  if (!doc || !doc.activeLayerId) throw new Error('Expected an active layer');
  const layer = findLayerById(doc.layers, doc.activeLayerId);
  if (!layer) throw new Error('Active layer missing from document');
  return layer;
}

function setupLayerWithEffect(op: 'brightness-contrast' | 'gaussian-blur' = 'brightness-contrast') {
  store().newDocument(40, 30, 'white');
  store().addEffectToActiveLayer(op);
  store().clearHistory();
  const layer = activeLayer();
  const node = layer.effects[0]!;
  return { layerId: layer.id, nodeId: node.id, node };
}

beforeEach(() => {
  store().setDocument(null);
});

afterEach(() => {
  cleanup();
  const state = store();
  if (state.effectDraft) {
    if (state.effectDraft.phase === 'conflict') state.keepEffectDraftCurrentState(state.effectDraft.token);
    else state.cancelEffectParamChange(state.effectDraft.token);
  }
  state.setEffectSoloTarget(null);
  state.setDocument(null);
});

describe('effect draft preview, cancel, re-edit, and racing actions', () => {
  it('refuses a second concurrent draft and ignores previews/cancels from a stale token', () => {
    const { layerId, nodeId } = setupLayerWithEffect('brightness-contrast');
    const first = store().beginEffectParamChange(layerId, nodeId, 'param');
    expect(first.status).toBe('started');
    if (first.status !== 'started') return;

    // A second draft cannot hijack the active one.
    expect(store().beginEffectParamChange(layerId, nodeId, 'param')).toEqual({ status: 'refused' });
    expect(store().beginEffectParamChange(layerId, nodeId, 'opacity')).toEqual({ status: 'refused' });
    // Wrong-kind preview on the live token is refused without mutating the draft.
    expect(store().previewEffectOpacity(first.token, 0.5)).toEqual({ status: 'refused' });

    expect(store().previewEffectParam(first.token, 'brightness', 0.4)).toEqual({ status: 'previewed' });
    expect(store().cancelEffectParamChange(first.token)).toEqual({ status: 'cancelled' });

    // Stale token after cancel cannot preview or commit again (returns settled 'unchanged', never mutates).
    const beforeStale = store().document;
    expect(store().previewEffectParam(first.token, 'brightness', 0.8).status).not.toBe('previewed');
    expect(store().commitEffectParamChange(first.token).status).not.toBe('committed');
    expect(store().document).toBe(beforeStale);
    expect(store().history.undoStack).toHaveLength(0);
  });

  it('enters conflict on external document drift during an active draft and recovers a positive revision via keep', () => {
    const { layerId, nodeId } = setupLayerWithEffect('brightness-contrast');
    const baseRevision = store().document!.revision;
    const draft = store().beginEffectParamChange(layerId, nodeId, 'param');
    expect(draft.status).toBe('started');
    if (draft.status !== 'started') return;

    expect(store().previewEffectParam(draft.token, 'brightness', 0.35)).toEqual({ status: 'previewed' });
    const driftedDoc = { ...store().document!, layers: [...store().document!.layers] };
    useEditorStore.setState({ document: driftedDoc });

    expect(store().commitEffectParamChange(draft.token)).toEqual({ status: 'conflict' });
    expect(store().effectDraft?.phase).toBe('conflict');

    expect(store().keepEffectDraftCurrentState(draft.token)).toEqual({ status: 'kept' });
    expect(store().effectDraft).toBeNull();
    expect(store().document!.revision).toBeGreaterThan(baseRevision);
    expect(isTransientRenderRevision(store().document!.revision)).toBe(false);
  });

  // Real defect: editorStore.ts:7432 only checks reference equality (`===`) between the before-node
  // and after-node, and useEffectDraftGesture.ts:24-40 only added value-equality cancellation to
  // `group()`, not `parameter()` or `opacity()`. Dragging a slider away and back to its starting
  // value therefore commits a phantom no-op History entry ("Brightness-Contrast: Parameters" with
  // zero changed params) and marks the document dirty.
  it.fails('dragging a parameter slider away and back to its starting value leaves zero History entries', () => {
    const { layerId, nodeId } = setupLayerWithEffect('brightness-contrast');
    const beforeDoc = store().document!;
    const initialBrightness = activeLayer().effects[0]!.params.brightness;

    const { result } = renderHook(() => useEffectDraftGesture(layerId, nodeId));
    const gesture = result.current.parameter('brightness')();
    expect(gesture).not.toBeNull();
    expect(gesture!.preview(0.5)).toBe(true);
    expect(gesture!.preview(initialBrightness!)).toBe(true);
    gesture!.commit();

    expect(store().effectDraft).toBeNull();
    expect(store().history.undoStack).toHaveLength(0);
    expect(store().document!.revision).toBe(beforeDoc.revision);
  });

  // Real defect: same reference-equality bug in editorStore.ts:7432 for opacity drags.
  it.fails('dragging an effect opacity slider away and back to 100% leaves zero History entries', () => {
    const { layerId, nodeId } = setupLayerWithEffect('brightness-contrast');
    const beforeDoc = store().document!;

    const { result } = renderHook(() => useEffectDraftGesture(layerId, nodeId));
    const gesture = result.current.opacity();
    expect(gesture).not.toBeNull();
    expect(gesture!.preview(0.4)).toBe(true);
    expect(gesture!.preview(1)).toBe(true);
    gesture!.commit();

    expect(store().effectDraft).toBeNull();
    expect(store().history.undoStack).toHaveLength(0);
    expect(store().document!.revision).toBe(beforeDoc.revision);
  });
});

describe('effects on selections, masked layers, and adjustment layers', () => {
  it('preserves active selection and layer mask metadata across effect apply, re-edit, duplicate, reorder, and undo', () => {
    const maskedLayer = {
      ...createRasterLayer({ id: 'masked-layer', name: 'Masked Photo', width: 40, height: 30 }),
      hasMask: true,
      maskEnabled: true,
      maskProperties: { density: 0.85, feather: 4, inverted: false },
    };
    store().setDocument(createDocument({
      id: 'doc-masked-effects',
      name: 'Masked Doc',
      width: 40,
      height: 30,
      layers: [maskedLayer],
      activeLayerId: maskedLayer.id,
    }));
    const layerId = store().activeLayerId!;
    store().selectAll();
    const maskSelectionBefore = store().document!.selection;
    expect(activeLayer().hasMask).toBe(true);
    expect(activeLayer().maskEnabled).toBe(true);
    store().clearHistory();

    store().addEffectToActiveLayer('gaussian-blur');
    const firstId = activeLayer().effects[0]!.id;
    store().setEffectParam(layerId, firstId, 'stdDevX', 15);
    store().duplicateEffect(layerId, firstId);
    const secondId = activeLayer().effects[1]!.id;
    expect(secondId).not.toBe(firstId);
    expect(activeLayer().effects[1]!.params.stdDevX).toBe(15);

    store().reorderEffect(layerId, secondId, firstId, 'above');
    expect(activeLayer().effects.map((e) => e.id)).toEqual([secondId, firstId]);

    // Selection and mask metadata stayed intact through every effect operation.
    expect(store().document!.selection).toBe(maskSelectionBefore);
    expect(activeLayer().hasMask).toBe(true);
    expect(activeLayer().maskEnabled).toBe(true);
    expect(activeLayer().maskProperties).toEqual({ density: 0.85, feather: 4, inverted: false });

    // Undo every step back to empty effects while keeping mask and selection.
    while (store().history.undoStack.length > 0) store().undo();
    expect(activeLayer().effects).toHaveLength(0);
    expect(activeLayer().hasMask).toBe(true);
    expect(activeLayer().maskProperties).toEqual({ density: 0.85, feather: 4, inverted: false });
    expect(store().document!.selection).toBe(maskSelectionBefore);
  });

  it('supports adding, re-editing, toggling, and undoing an adjustment layer on top of a masked raster layer with selection', () => {
    const baseLayer = {
      ...createRasterLayer({ id: 'base-masked', name: 'Base Masked', width: 40, height: 30 }),
      hasMask: true,
      maskEnabled: true,
      maskProperties: { density: 1, feather: 2, inverted: false },
    };
    store().setDocument(createDocument({
      id: 'doc-adj-masked',
      name: 'Adj Masked Doc',
      width: 40,
      height: 30,
      layers: [baseLayer],
      activeLayerId: baseLayer.id,
    }));
    const baseLayerId = store().activeLayerId!;
    store().selectAll();
    const sel = store().document!.selection;
    store().clearHistory();

    store().addAdjustmentLayer('exposure');
    const adjLayer = activeLayer();
    expect(adjLayer.type).toBe('adjustment');
    expect(adjLayer.effects).toHaveLength(1);
    const adjNodeId = adjLayer.effects[0]!.id;

    store().setEffectParam(adjLayer.id, adjNodeId, 'exposure', 1.5);
    expect(activeLayer().effects[0]!.params.exposure).toBe(1.5);
    expect(store().document!.selection).toBe(sel);

    store().toggleEffect(adjLayer.id, adjNodeId);
    expect(activeLayer().effects[0]!.enabled).toBe(false);

    // Undo toggle -> undo param edit -> undo addAdjustmentLayer
    store().undo();
    expect(activeLayer().effects[0]!.enabled).toBe(true);
    store().undo();
    expect(activeLayer().effects[0]!.params.exposure).toBe(0);
    store().undo();
    expect(store().activeLayerId).toBe(baseLayerId);
    expect(store().document!.layers).toHaveLength(1);
    expect(store().document!.selection).toBe(sel);
  });
});

describe('odd layer and custom preset names', () => {
  it('handles odd layer and custom preset names (regex metacharacters, HTML, emoji, RTL, whitespace) without throwing', () => {
    store().newDocument(40, 30, 'white');
    store().addEffectToActiveLayer('exposure');

    const oddNames = [
      '  ',
      '[.*+?^${}()|[\\]\\\\]',
      '<script>alert("x")</script>',
      'Sunset 🌅 / מרחב',
    ];
    for (const name of oddNames) {
      store().saveCurrentLayerAsPreset(name);
    }

    const saved = store().customPresets;
    expect(saved.length).toBeGreaterThanOrEqual(oddNames.length);
    // Searching for regex metacharacters or emoji must match literally without throwing.
    expect(filterEffectPresets(saved, '[.*+?^${}()').length).toBeGreaterThanOrEqual(1);
    expect(filterEffectPresets(saved, '🌅').length).toBeGreaterThanOrEqual(1);

    const oddLayerName = 'Layer [1] <bold> 🎨';
    expect(effectStackToggleMeta(oddLayerName, 2, 1).ariaLabel).toContain(oddLayerName);
    expect(effectStackResults(activeLayer().effects, '[.*+?')).toEqual([]);

    for (const preset of saved) {
      store().deleteCustomPreset(preset.id);
    }
  });
});
