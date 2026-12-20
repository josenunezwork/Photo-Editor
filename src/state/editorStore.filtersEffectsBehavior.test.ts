// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { gaussianHalf, tuple3Param } from '@/engine/ops/curveMath';
import { createAdjustmentNode, effectsHash } from '@/engine/ops/registry';
import { shadowsHighlightsRadius } from '@/engine/ops/shadowsHighlights';
import {
  effectOpacityPercent,
  effectStackToggleMeta,
  filterEffectPresets,
} from '@/lib/effect/effectMeta';
import {
  createEffectSoloPreview,
  documentForEffectSoloPreview,
  effectSoloControlMeta,
  effectSoloTargetAvailable,
} from '@/lib/effect/effectSoloPreview';
import {
  createInteractiveEffectPreviewTracker,
  isInteractiveEffectOnlyChange,
  stepInteractiveEffectPreview,
} from '@/lib/effect/interactiveEffectViewportPreview';
import { untouchedTopEffectId } from '@/lib/effect/untouchedEffect';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import {
  appliedEffectStatus,
  currentAppliedEffect,
  stepAppliedEffect,
  undoAppliedEffect,
} from '@/lib/shell/lastAppliedEffect';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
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

function setupLayerWithEffect(op: 'brightness-contrast' | 'gaussian-blur' | 'sharpen' | 'clarity' = 'brightness-contrast') {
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
  it('preview then cancel restores exact document, positive revision, zero History, and allows a second edit', () => {
    const { layerId, nodeId } = setupLayerWithEffect('gaussian-blur');
    const beforeDoc = store().document!;
    const beforeBlur = activeLayer().effects[0]!.params.stdDevX;

    const first = store().beginEffectParamChange(layerId, nodeId, 'param');
    expect(first.status).toBe('started');
    if (first.status !== 'started') return;

    expect(store().previewEffectParam(first.token, 'stdDevX', 24)).toEqual({ status: 'previewed' });
    expect(isTransientRenderRevision(store().document!.revision)).toBe(true);
    expect(activeLayer().effects[0]!.params.stdDevX).toBe(24);
    expect(store().history.undoStack).toHaveLength(0);

    expect(store().cancelEffectParamChange(first.token)).toEqual({ status: 'cancelled' });
    expect(store().effectDraft).toBeNull();
    expect(store().document).toBe(beforeDoc);
    expect(isTransientRenderRevision(store().document!.revision)).toBe(false);
    expect(activeLayer().effects[0]!.params.stdDevX).toBe(beforeBlur);
    expect(store().history.undoStack).toHaveLength(0);

    // Second run after cancel commits cleanly as one History step and undoes back to beforeDoc.
    const second = store().beginEffectParamChange(layerId, nodeId, 'param');
    expect(second.status).toBe('started');
    if (second.status !== 'started') return;
    expect(store().previewEffectParam(second.token, 'stdDevX', 12)).toEqual({ status: 'previewed' });
    expect(store().commitEffectParamChange(second.token)).toEqual({ status: 'committed', undoReady: true });
    expect(store().history.undoStack).toHaveLength(1);
    expect(activeLayer().effects[0]!.params.stdDevX).toBe(12);

    store().undo();
    expect(store().document).toBe(beforeDoc);
    expect(activeLayer().effects[0]!.params.stdDevX).toBe(beforeBlur);
  });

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

  // Real defect: effectStateHelpers.ts:62-92 unconditionally creates a new node/layer/document
  // when setting a param or opacity to its already-current value, so editorStore.ts:7352/7376
  // pushes a phantom no-op History command and increments revision.
  it.fails('setting an effect parameter or opacity to its current value writes no History entry', () => {
    const { layerId, nodeId } = setupLayerWithEffect('brightness-contrast');
    const beforeDoc = store().document!;
    const currentBrightness = activeLayer().effects[0]!.params.brightness!;

    store().setEffectParam(layerId, nodeId, 'brightness', currentBrightness);
    expect(store().history.undoStack).toHaveLength(0);
    expect(store().document).toBe(beforeDoc);

    store().setEffectOpacity(layerId, nodeId, 1);
    expect(store().history.undoStack).toHaveLength(0);
    expect(store().document).toBe(beforeDoc);
  });

  // Real defect: effectStateHelpers.ts:94-96 `removeEffect` always allocates a new `effects` array
  // even when `nodeId` is not present on the layer, so `deleteEffect` (editorStore.ts:7321) pushes
  // a phantom 'Delete effect' History command and increments revision.
  it.fails('deleteEffect with a missing nodeId writes no History entry and leaves document unchanged', () => {
    const { layerId } = setupLayerWithEffect('brightness-contrast');
    const beforeDoc = store().document!;

    store().deleteEffect(layerId, 'does-not-exist');
    expect(store().history.undoStack).toHaveLength(0);
    expect(store().document).toBe(beforeDoc);
  });

  // Real defect: effectStateHelpers.ts:83-92 computes `Math.min(1, Math.max(0, NaN))` -> `NaN`
  // without checking `Number.isFinite(value)` (unlike sibling `setEffectsOpacity` at
  // editorStore.ts:7395), allowing `setEffectOpacity` and `previewEffectOpacity` to corrupt the
  // node's opacity to `NaN` and commit it into History.
  it.fails('setEffectOpacity and previewEffectOpacity reject NaN instead of storing NaN opacity', () => {
    const { layerId, nodeId } = setupLayerWithEffect('brightness-contrast');
    const beforeDoc = store().document!;

    store().setEffectOpacity(layerId, nodeId, Number.NaN);
    expect(Number.isFinite(activeLayer().effects[0]!.opacity ?? 1)).toBe(true);
    expect(store().document).toBe(beforeDoc);
    expect(store().history.undoStack).toHaveLength(0);
    expect(effectOpacityPercent(activeLayer().effects[0]!)).toBe(100);
  });

  it('clamps extreme finite and infinite opacity values cleanly and undoes back to original', () => {
    const { layerId, nodeId } = setupLayerWithEffect('brightness-contrast');
    const beforeDoc = store().document!;

    store().setEffectOpacity(layerId, nodeId, -50);
    expect(activeLayer().effects[0]!.opacity).toBe(0);

    store().setEffectOpacity(layerId, nodeId, 999);
    expect(activeLayer().effects[0]!.opacity).toBe(1);

    store().setEffectOpacity(layerId, nodeId, Number.NEGATIVE_INFINITY);
    expect(activeLayer().effects[0]!.opacity).toBe(0);

    store().setEffectOpacity(layerId, nodeId, Number.POSITIVE_INFINITY);
    expect(activeLayer().effects[0]!.opacity).toBe(1);

    for (let i = 0; i < 4; i += 1) store().undo();
    expect(store().document).toBe(beforeDoc);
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

  // Real defect: interactiveEffectViewportPreview.ts:22-46 (`sameNonEffectLayerProps`) omits
  // `maskProperties`, so editing mask feather/density/invert while an effect preview is unsettled
  // returns `sameBase: true, effectChanged: false` and stays stuck in stale `'draft-preview'`
  // instead of forcing `'full-render'`.
  it.fails('treats maskProperties edits on a masked layer as a base change that triggers full-render', () => {
    const baseLayer = {
      ...createRasterLayer({ id: 'masked', name: 'Masked', width: 40, height: 30 }),
      hasMask: true,
      maskEnabled: true,
      maskProperties: { density: 1, feather: 0, inverted: false },
      effects: [createAdjustmentNode('exposure')],
    };
    const doc0 = createDocument({ id: 'd1', name: 'Doc', width: 40, height: 30, layers: [baseLayer], activeLayerId: baseLayer.id });
    const docEffectTick = {
      ...doc0,
      revision: -2,
      layers: [{ ...baseLayer, effects: [{ ...baseLayer.effects[0]!, params: { ...baseLayer.effects[0]!.params, exposure: 1 } }] }],
    };
    const docMaskEdit = {
      ...docEffectTick,
      revision: 1,
      layers: [{ ...docEffectTick.layers[0]!, maskProperties: { density: 1, feather: 12, inverted: false } }],
    };

    expect(isInteractiveEffectOnlyChange(docEffectTick, new Map([['masked', 0]]), docMaskEdit, () => 0)).toEqual({
      sameBase: false,
      effectChanged: false,
    });

    const tracker = createInteractiveEffectPreviewTracker();
    expect(stepInteractiveEffectPreview(tracker, doc0, true, () => 0)).toBe('full-render');
    expect(stepInteractiveEffectPreview(tracker, docEffectTick, true, () => 0)).toBe('draft-preview');
    expect(stepInteractiveEffectPreview(tracker, docMaskEdit, true, () => 0)).toBe('full-render');
  });
});

describe('effect solo preview, untouched detection, and instant effect strength', () => {
  // Real defect: effectSoloPreview.ts:68,146,197 does not check `disabledReason === 'missing-lut-asset'`
  // even though `effectSoloControlMeta` disables the UI button and `toggleEffect` refuses to enable it.
  // Calling `effectSoloTargetAvailable` / `createEffectSoloPreview` / `setEffectSoloTarget` allows
  // solo-enabling a broken missing-LUT node and bypassing all healthy sibling effects.
  it.fails('refuses solo preview for a disabled 3D LUT node with missing-lut-asset', () => {
    const missingLut: AdjustmentNode = {
      ...createAdjustmentNode('3d-lut'),
      id: 'lut-missing',
      enabled: false,
      disabledReason: 'missing-lut-asset',
    };
    const healthy = { ...createAdjustmentNode('exposure'), id: 'exp-1', enabled: true };
    const layer = {
      ...createRasterLayer({ id: 'layer-1', name: 'Photo', width: 40, height: 30 }),
      effects: [healthy, missingLut],
    };
    const doc = createDocument({ id: 'doc-lut', name: 'LUT doc', width: 40, height: 30, layers: [layer], activeLayerId: layer.id });
    const target = { documentId: doc.id, layerId: layer.id, nodeId: missingLut.id };

    expect(effectSoloControlMeta(layer, missingLut.id, false).disabled).toBe(true);
    expect(effectSoloTargetAvailable(doc, target)).toBe(false);
    expect(createEffectSoloPreview(doc, target, -2)).toBeNull();
    expect(documentForEffectSoloPreview(doc, createEffectSoloPreview(doc, target, -2))).toBe(doc);
  });

  // Real defect: untouchedEffect.ts:14 compares against `createAdjustmentNode(type)` instead of
  // `createNewAdjustmentNode(type)`, so freshly added ops with hidden `versionedParams` (such as
  // `sharpen` and `clarity` carrying `edgeSafe: 1`) never match as untouched.
  it.fails('recognizes freshly added sharpen and clarity nodes (which carry versionedParams) as untouched', () => {
    for (const op of ['sharpen', 'clarity'] as const) {
      const { nodeId } = setupLayerWithEffect(op);
      expect(untouchedTopEffectId(store().document, op)).toBe(nodeId);
    }
  });

  it('steps a newly applied filter via Instant Effect Pill helpers and undoes the entire chain atomically', async () => {
    store().newDocument(40, 30, 'white');
    store().clearHistory();
    // Subscribe / arm tracker before adding effect.
    expect(currentAppliedEffect(store())).toBeNull();

    store().addEffectToActiveLayer('gaussian-blur');
    await Promise.resolve();
    const initialOffer = currentAppliedEffect(store());
    expect(initialOffer).not.toBeNull();

    const stepped1 = stepAppliedEffect(initialOffer!, 'more');
    expect(stepped1).not.toBeNull();
    const stepped2 = stepAppliedEffect(stepped1!, 'less');
    expect(stepped2).not.toBeNull();
    expect(appliedEffectStatus(stepped2!, store())).not.toBeNull();
    expect(store().history.undoStack).toHaveLength(3);

    expect(undoAppliedEffect(stepped2!)).toBe(true);
    expect(activeLayer().effects).toHaveLength(0);
    expect(store().history.undoStack).toHaveLength(0);
    expect(store().history.redoStack).toHaveLength(3);
  });
});

describe('odd names and extreme numeric parameters on live ops', () => {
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

  // Real defect: curveMath.ts:55-68 `tuple3Param` does not guard `Number.isFinite` (unlike
  // `numberParam` and `floatArrayParam` in the same file), letting NaN / Infinity reach WebGL
  // uniforms on `color-balance` nodes.
  it.fails('tuple3Param replaces NaN and Infinity slots with 0 like floatArrayParam does', () => {
    const node: AdjustmentNode = {
      id: 'cb-1',
      type: 'color-balance',
      enabled: true,
      params: { cyanRed: [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] },
    };
    expect(tuple3Param(node, 'cyanRed')).toEqual([0, 0, 0]);
  });

  // Real defect: curveMath.ts:94-103 `geglGaussianHalf` does not guard non-finite sigma:
  // for `NaN`, `sigma <= 1e-6` is false so `Math.ceil(NaN)` returns `NaN`; for `+Infinity`,
  // `(Infinity + 1) % 2` evaluates to `NaN`, returning `NaN` instead of capping at `maxHalf`.
  it.fails('gaussianHalf returns finite bounded half-widths for NaN and +Infinity', () => {
    expect(gaussianHalf(Number.NaN)).toBe(0);
    expect(gaussianHalf(Number.POSITIVE_INFINITY)).toBe(160);
  });

  it('bounds gaussianHalf, shadowsHighlightsRadius, and effectsHash on extreme finite and zero inputs', () => {
    expect(gaussianHalf(-100)).toBe(0);
    expect(gaussianHalf(0)).toBe(0);
    expect(gaussianHalf(1e9)).toBe(160);

    const sh = createAdjustmentNode('shadows-highlights');
    expect(shadowsHighlightsRadius(sh, 0, 0)).toBe(0.1);
    expect(shadowsHighlightsRadius(sh, 1, 1)).toBe(0.1);
    expect(shadowsHighlightsRadius({ ...sh, params: { ...sh.params, radius: 1e9 } }, 100, 100)).toBe(1500);
    expect(shadowsHighlightsRadius({ ...sh, params: { ...sh.params, radius: Number.NaN } }, 100, 100)).toBe(5);

    const a = createAdjustmentNode('exposure');
    const b = { ...a, params: { ...a.params, exposure: 1e6 } };
    expect(effectsHash([a])).not.toBe(effectsHash([b]));
  });
});
