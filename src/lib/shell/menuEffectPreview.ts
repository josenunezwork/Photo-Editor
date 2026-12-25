import { useCallback, useRef } from 'react';
import { createNewAdjustmentNode, opFindsItsArea } from '@/engine/ops/registry';
import { instantiateOpPresetNodes, opPresetInstanceKey, type OpPreset } from '@/engine/ops/presets';
import { bindHistoryRecipeMintWitnessPlanV1, createExactHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { AutomationMintedStepParams } from '@/lib/automation/recipe/recipeTypes';
import { autoColorMap, autoContrastMap, autoLevelsMap, autoWhiteBalanceGains } from '@/lib/autoEnhance';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { addAdjustments } from '@/model/AdjustmentArea';
import { activeLayerOf } from '@/model/Layer';
import type { HistogramData } from '@/model/Histogram';
import { useEditorStore } from '@/state/editorStore';
import { noteMeasuredOnPhoto } from '@/lib/effect/measuredOnPhoto';
import { newNodeForPhoto } from '@/lib/effect/patternSize';
import { AUTO_ENHANCE_COMMAND_LABELS } from './autoEnhanceCopy';
import { requestProgramWarmup } from './programWarmupRequest';
import { canvasDraftPresent } from './canvasDraftPresence';
import type { LookPresetPreviewRequest } from './lookPresetPreview';

export type MenuEffectSource = { type: AdjustmentOpType } | { auto: 'levels' | 'color' | 'contrast' | 'white-balance' };

type MenuPreviewState = ReturnType<typeof useEditorStore.getState>;

function samePreviewSource(state: MenuPreviewState, before: MenuPreviewState): boolean {
  return state.document === before.document && state.history === before.history
    && state.documentReplacementEpoch === before.documentReplacementEpoch
    && state.resourceBridge === before.resourceBridge;
}

function previewAvailable(state: MenuPreviewState): boolean {
  return !state.effectDraft && !state.opacityDraft && !state.automationDocumentIsolationActive
    && !state.automationIsolationQuarantine && !canvasDraftPresent();
}

/** Explicit defaults retain procedural seeds across the audition and the click. */
export function menuEffectPreviewPreset(
  source: MenuEffectSource,
  label: string,
  captureHistogram: () => HistogramData | null | undefined,
): OpPreset | null {
  const type = 'type' in source ? source.type : source.auto === 'white-balance' ? 'channel-mixer' : 'levels';
  const photo = useEditorStore.getState().document;
  const node = photo ? newNodeForPhoto(type, photo) : createNewAdjustmentNode(type);
  // Smooth Skin is not known before the skin is found, so a pointer passing over it shows nothing.
  if (node.type === '3d-lut' || opFindsItsArea(node.type)) return null;
  if ('auto' in source) {
    const histogram = captureHistogram();
    if (!histogram?.sampleCount) return null;
    node.params = source.auto === 'white-balance'
      ? { ...node.params, ...autoWhiteBalanceGains(histogram) }
      : { ...node.params, levels: (source.auto === 'levels' ? autoLevelsMap : source.auto === 'color' ? autoColorMap : autoContrastMap)(histogram) };
  }
  return { id: 'menu-preview:' + ('type' in source ? source.type : 'auto-' + source.auto), label, nodes: [{ type: node.type, params: node.params }] };
}

/** The same source object must still own the target when the human chooses the command. */
export function menuEffectPreviewBinding(
  source: MenuEffectSource,
  label: string,
  preview: (request: LookPresetPreviewRequest) => boolean,
  fallback: () => unknown,
  captureHistogram?: (state: MenuPreviewState) => HistogramData | null | undefined,
) {
  let prepared: { state: ReturnType<typeof useEditorStore.getState>; preset: OpPreset; layerId: string } | null = null;
  let shown = false;
  let auditionRequested = false;
  const current = () => {
    if (!prepared) return false;
    const state = useEditorStore.getState();
    return samePreviewSource(state, prepared.state) && previewAvailable(state);
  };
  const hide = () => {
    if (shown && prepared) preview({ kind: 'hide', layerId: prepared.layerId, presetId: prepared.preset.id });
    shown = false;
  };
  const prepare = () => {
    const state = useEditorStore.getState();
    const layer = activeLayerOf(state.document);
    if (!layer || layer.type === 'group' || !previewAvailable(state)) return false;
    if (!current()) {
      const preset = menuEffectPreviewPreset(source, label, () => captureHistogram ? captureHistogram(state) : (state.resourceBridge?.captureSelectionHistogram ?? state.resourceBridge?.captureHistogram)?.(layer));
      if (!preset) return false;
      prepared = { state, preset, layerId: layer.id };
      auditionRequested = false;
    }
    if (prepared?.state.document) {
      const doc = prepared.state.document;
      requestProgramWarmup(instantiateOpPresetNodes(prepared.preset, opPresetInstanceKey(doc.id, doc.revision, prepared.layerId, prepared.preset.id)), doc.width, doc.height);
    }
    return current();
  };
  return {
    preview: {
      prepare,
      show: () => {
        if (!prepare() || !prepared) return false;
        auditionRequested = true;
        shown = preview({ kind: 'show', layerId: prepared.layerId, preset: prepared.preset });
        return shown;
      },
      hide,
    },
    onSelect: () => {
      hide();
      if (!prepared || !auditionRequested) return fallback();
      if (!current()) return;
      const { state, preset, layerId } = prepared;
      const before = state.document!;
      const nodes = instantiateOpPresetNodes(preset, opPresetInstanceKey(before.id, before.revision, layerId, preset.id));
      // The completed-command boundary owns the one committed revision.
      const added = addAdjustments(before, layerId, nodes);
      // The plain command refuses for the same reason, and says why.
      if (!added.ok) return fallback();
      const after = { ...added.document, revision: before.revision };
      prepared = null;
      const node = nodes[0]!;
      if ('auto' in source) noteMeasuredOnPhoto(node.id, label, node.params, AUTO_ENHANCE_COMMAND_LABELS.find((command) => command === label));
      const witness = 'type' in source ? bindHistoryRecipeMintWitnessPlanV1(createExactHistoryRecipeMintWitnessV1({
        type: 'minted-effect-add', op: node.type, scope: 'layer',
        params: node.params as unknown as AutomationMintedStepParams, opacityBps: 10_000,
      }, { producer: 'operator-add-effect', parentRecipeDigest: null, parentRecipeId: null, stepIndex: null, supersedesKey: node.id }, before), before, after) : null;
      if (state.commitDocumentChange('auto' in source ? label : 'Add ' + label, before, after, witness ? { recipeMintWitness: witness } : undefined)) {
        state.selectEffect(nodes[nodes.length - 1]!.id);
      }
    },
  };
}

type HistogramMemo = { state: MenuPreviewState; value: HistogramData | null | undefined };

// Build the retained callbacks outside the hook callback's scope so they cannot hold
// its fallback argument and, through it, an older MenuBar render's menu and palette.
function retainedMenuEffectPreviewBinding(
  source: MenuEffectSource,
  key: string,
  label: string,
  transport: { readonly current: (request: LookPresetPreviewRequest) => boolean },
  fallbacks: ReadonlyMap<string, () => unknown>,
  histogram: { current: HistogramMemo | null },
) {
  return menuEffectPreviewBinding(source, label, request => transport.current(request), () => fallbacks.get(key)?.(), current => {
    if (!histogram.current?.value?.sampleCount || !samePreviewSource(current, histogram.current.state)) {
      const layer = activeLayerOf(current.document);
      histogram.current = { state: current, value: layer ? (current.resourceBridge?.captureSelectionHistogram ?? current.resourceBridge?.captureHistogram)?.(layer) : null };
    }
    return histogram.current.value;
  });
}

/** Keep an audition alive when canvas action metadata refreshes without a source edit. */
export function useMenuEffectPreviewBindings(preview: (request: LookPresetPreviewRequest) => boolean) {
  const transport = useRef(preview);
  transport.current = preview;
  const cache = useRef(new Map<string, ReturnType<typeof menuEffectPreviewBinding>>());
  const fallbacks = useRef(new Map<string, () => unknown>());
  const sourceState = useRef<ReturnType<typeof useEditorStore.getState> | null>(null);
  const histogram = useRef<HistogramMemo | null>(null);
  return useCallback((source: MenuEffectSource, label: string, fallback: () => unknown) => {
    const state = useEditorStore.getState();
    const before = sourceState.current;
    if (!before || !samePreviewSource(state, before)) {
      cache.current.clear();
      histogram.current = null;
      sourceState.current = state;
    }
    const key = 'type' in source ? source.type : 'auto-' + source.auto;
    fallbacks.current.set(key, fallback);
    let binding = cache.current.get(key);
    if (!binding) {
      binding = retainedMenuEffectPreviewBinding(source, key, label, transport, fallbacks.current, histogram);
      cache.current.set(key, binding);
    }
    return binding;
  }, []);
}
