import type { RefObject } from 'react';

import type { LayerStylePreset } from '@/engine/layerStylePresets';
import type { LayerStyleSelectionChoice } from '@/lib/layer/layerStyleSelection';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { EditorState } from '@/state/editorStore';
import { historyIsExactlyOneStepOn } from './layerEditOwner';
import { LAYER_STYLE_SELECTION_WORKFLOW_COPY as COPY } from './layerStyleSelectionWorkflowCopy';
import { useLayerReview } from './useLayerReview';

/** The person's own presets as they were, and the one chosen: a preset edited or deleted meanwhile ends the visit. */
interface PresetOwner { readonly own: WeakRef<LayerStylePreset[]>; chosen: WeakRef<LayerStylePreset> | null }

export function useLayerStyleSelectionWorkflow(panelRef: RefObject<HTMLDivElement>, filterKey: string, notify: ShowNotification | undefined) {
  const { admitted, choose: show, commit, finish, ...review } = useLayerReview({
    panelRef, filterKey, notify, copy: COPY, methods: ['applyLayerStyleSelection'],
    load: () => import('@/ui/panels/layer-style-selection-lazy/LayerStyleSelectionWorkspace'),
    project: (module, document, state) => module.buildLayerStyleSelectionReview(document, state.selectedLayerIds, state.customLayerStylePresets),
    workspace: (module) => module.LayerStyleSelectionWorkspace,
    begin: (state: EditorState): PresetOwner => ({ own: new WeakRef(state.customLayerStylePresets), chosen: null }),
    holds: ({ extra, review: held, module }, state) => {
      if (state.customLayerStylePresets !== extra.own.deref()) return false;
      if (!held?.choice || !held.preset) return extra.chosen === null;
      const preset = module?.resolveLayerStyleSelectionPreset(held.choice, state.customLayerStylePresets);
      return Boolean(module && preset && preset === extra.chosen?.deref() && module.layerStylePresetDefinitionMatches(preset, held.preset));
    },
  });
  const choose = (choice: LayerStyleSelectionChoice) => {
    const now = admitted();
    if (!now) return;
    const presets = now.visit.extra.own.deref() ?? [];
    const next = now.module.chooseLayerStyleSelectionPreset(now.review, choice, presets);
    const preset = now.module.resolveLayerStyleSelectionPreset(choice, presets);
    if (!next || !preset) { finish(now.visit, 'refused', COPY.refused); return; }
    now.visit.extra.chosen = new WeakRef(preset);
    show(now.visit, next);
  };
  const apply = () => {
    const now = admitted();
    if (!now) return;
    const { visit, module, document, review: { reason, choice, preset: definition, memberIds } } = now, preset = visit.extra.chosen?.deref();
    if (reason || !preset || !choice || !definition) return;
    if (!module.layerStyleSelectionReviewMatches(document, now.review)) { finish(visit, 'refused', COPY.refused); return; }
    if (definition.styles.length === 0) { finish(visit, 'unchanged', COPY.noChange); return; }
    commit(visit, {
      label: module.LAYER_STYLE_SELECTION_COMMAND_LABEL, message: COPY.applied(memberIds.length), gainedStep: historyIsExactlyOneStepOn,
      run: (before) => before.applyLayerStyleSelection({ expectedDocument: document, expectedHistory: before.history,
        expectedEpoch: before.documentReplacementEpoch, expectedBridge: before.resourceBridge, expectedSelection: before.selectedLayerIds,
        expectedActiveId: before.activeLayerId!, expectedEditTarget: before.activeEditTarget, expectedEffectId: before.selectedEffectId,
        memberIds, choice, definition, expectedPreset: preset }),
      matches: (next) => module.layerStyleSelectionSuccessorMatches(document, next, memberIds, definition),
    });
  };
  return { ...review, choose, apply };
}
