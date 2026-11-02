import { describe, expect, it } from 'vitest';

import {
  agentGoalRequiresLocalRegionReview,
  agentProfileRequiresReviewAfterEveryMutationV1,
  AGENT_RUN_EXECUTION_PROFILE_V1,
  classifyAgentExecutionCall,
  classifyAgentOperatorFeedbackTurnV1,
  validateAgentExecutionReceipt,
  type AgentExecutionPolicyOptions,
} from './agentExecutionPolicy';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import {
  buildSelectionScopedAdjustmentPlanV1,
  type SelectionScopedAdjustmentPlanV1,
} from './local/agentSelectionScopedAdjustmentPlan';
import type { AgentAddAdjustmentV1 } from './agentAdjustment';
import {
  deriveProposalStrengthVariants,
  fingerprintProposalStrengthSourceV2,
  type ProposalPreviewableRequestV1,
} from '@/automationRuntime/proposalPreviewCoordinator';
import {
  consumeAgentProposalStrengthReleaseV1,
  mintAgentProposalStrengthReleaseV1,
} from './trust/agentProposalStrengthRelease';
import { AGENT_RUN_PLAN_VERSION, type AgentRunPlanStateV1 } from './run/agentRunPlan';
import type { AgentPlanStepV1 } from './agentRunProtocol';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import {
  createAgentAutopilotTaskGrantV1,
  deriveAgentAutopilotCallProofV1,
} from './trust/agentAutopilotTaskGrant';

const recipe = {
  steps: [{ action: 'denoise', type: 'apply-photo-action' }],
};

function status(id = 'document-1', revision = 4): AutomationEditorStatus {
  return {
    activeLayer: { blendMode: 'normal', effectCount: 0, hasMask: false, id: 'layer-1', locked: false, name: 'Photo', opacity: 1, parentId: null, styleCount: 0, type: 'raster', visible: true }, activeTool: 'move', automationExecution: { available: true, mode: 'test-fifo' }, canRunRecipes: true,
    colors: { background: '#fff', foreground: '#000' }, document: { dpi: 72, height: 100, id, name: 'Photo', revision, width: 100 },
    effectComparison: { active: false, enabled: false, peek: false, split: 0.5 }, experienceMode: 'essentials', hasDocument: true,
    guides: { count: 0, snapping: false, visible: false }, history: { redoCount: 0, undoCount: 1 }, memory: { bytes: 0, label: '0 B' },
    recipes: { builtIn: 0, custom: 0, total: 0 }, saveStatus: 'Saved', selection: null,
    structure: { effectCount: 0, groupCount: 0, hiddenLayerCount: 0, layerCount: 1, lockedLayerCount: 0, maskCount: 0, statusText: '1 layer', styleCount: 0, visibleLayerCount: 1 },
    viewport: { panX: 0, panY: 0, zoom: 1 },
  };
}

function options(overrides: Partial<AgentExecutionPolicyOptions> = {}): AgentExecutionPolicyOptions {
  const current = status();
  return { basedOnStatus: current, goal: 'Improve this photo.', status: current, ...overrides };
}

function recipeFor(action: string) {
  return { steps: [{ action, type: 'apply-photo-action' as const }] };
}

describe('agent execution policy', () => {
  it('binds existing text updates to exact quoted user copy and active observed handles', () => {
    const call = { name: 'gimpshop.update_text_content', arguments: { layer: 'layer-1', content: 'New headline' } };
    expect(classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-1', goal: 'Update the active text to “New headline”.' })).code).toBe('allowed_recipe_action');
    for (const goal of ['Improve the headline.', 'Update the active text to “Other headline”.', 'Update the active text to “New headline” and make it red.', 'Do not update the active text to “New headline”.']) {
      expect(classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-1', goal })).disposition).toBe('rejected');
    }
    expect(classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-2', goal: 'Update the active text to “New headline”.' })).code).toBe('recipe_action_target_unavailable');
    expect(classifyAgentExecutionCall({ ...call, arguments: { ...call.arguments, fontSize: 12 } }, options({ activeLayerHandle: 'layer-1', goal: 'Update the active text to “New headline”.' })).code).toBe('malformed_call');
  });
  it('uses an opaque Autopilot proof only for a valid call\'s goal term', () => {
    const outputObject = {};
    const output = { generation: 1, id: 'document-1', revision: 4 };
    const policy = Object.freeze({});
    const grant = createAgentAutopilotTaskGrantV1({ executionEpoch: 1, initialGoal: 'Make it cinematic.', nowMs: 10, operationPolicySnapshot: policy, outputDocument: output, outputDocumentObject: outputObject, proofRule: 'task', providerRecipient: 'provider', runId: 'autopilot', runSource: 'gemini', sourceDocument: null, sourceDocumentObject: null });
    const call = { name: 'gimpshop.manage_effect', arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' } };
    const context = { actionDigest: 'digest', actionId: 'action', basedOnObservationDigest: 'observation', executionEpoch: 1, initialGoal: 'Make it cinematic.', nowMs: 11, operationPolicySnapshot: policy, outputDocument: output, outputDocumentObject: outputObject, providerRecipient: 'provider', runId: 'autopilot', runSource: 'gemini', sourceDocument: null, sourceDocumentObject: null };
    const proof = deriveAgentAutopilotCallProofV1(grant, { ...context, toolCall: call });
    expect(classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-1', autopilotCallProof: proof, autopilotCallProofContext: context, goal: 'Make it cinematic.' }))).toMatchObject({ code: 'allowed_effect' });
    expect(classifyAgentExecutionCall({ ...call, arguments: { ...call.arguments, unknown: true } }, options({ activeLayerHandle: 'layer-1', autopilotCallProof: proof, autopilotCallProofContext: context, goal: 'Make it cinematic.' }))).toMatchObject({ code: 'malformed_call' });
    expect(classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-1', autopilotCallProof: { ...proof }, autopilotCallProofContext: context, goal: 'Make it cinematic.' }))).toMatchObject({ code: 'effect_goal_unproven' });
  });
  it('keeps V1 on Interactive S and cannot downgrade its after-every-mutation review', () => {
    expect(AGENT_RUN_EXECUTION_PROFILE_V1).toMatchObject({ id: 'interactive-s', maxTurns: 20, maxMutations: 4, maxVisualObservations: 12, proofRule: 'each-mutation' });
    expect(agentProfileRequiresReviewAfterEveryMutationV1('interactive-s')).toBe(true);
    expect(agentProfileRequiresReviewAfterEveryMutationV1('procedure-m')).toBe(false);
    expect(agentProfileRequiresReviewAfterEveryMutationV1('project-l')).toBe(false);
  });
  it('allows only the closed status read tool', () => {
    expect(classifyAgentExecutionCall({ name: 'gimpshop.get_status', arguments: {} }, options()).disposition).toBe('read-only-auto-executable');
    expect(classifyAgentExecutionCall({ name: 'gimpshop_list_editor_commands', arguments: {} }, options()).code).toBe('capability_gap');
  });

  it('allows only strict, bounded image inspection as a read', () => {
    const inspect = { name: 'gimpshop.inspect_image', arguments: { metrics: ['noise', 'contrast'], scope: 'document' } };
    expect(classifyAgentExecutionCall(inspect, options())).toMatchObject({
      code: 'allowed_image_inspection', disposition: 'read-only-auto-executable',
    });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.inspect_image', arguments: { metrics: ['noise'], scope: 'document', extra: true } }, options()).code).toBe('malformed_call');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.inspect_image', arguments: { allowUi: true, metrics: ['noise'], scope: 'document' } }, options()).code).toBe('provider_authority_forbidden');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.inspect_image', arguments: { metrics: ['noise'], scope: 'selection' } }, options({ goal: 'Remove the background logo.' }))).toMatchObject({
      code: 'allowed_image_inspection', disposition: 'read-only-auto-executable',
    });
  });

  it('admits only fully specified, explicitly named non-destructive effects', () => {
    const blur = {
      name: 'gimpshop.manage_effect',
      arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' },
    };
    const allow = options({ activeLayerHandle: 'layer-1', goal: 'Add Gaussian Blur to the active layer with radius 2 pixels.' });
    expect(classifyAgentExecutionCall(blur, allow)).toMatchObject({ code: 'allowed_effect', disposition: 'reversible-recipe-auto-executable' });
    for (const goal of [
      'Add Gaussian Blur to the active layer.',
      'Add Gaussian Blur to the active layer with radius 3 pixels.',
      'Do not add Gaussian Blur to the active layer with radius 2 pixels.',
      'Should I add Gaussian Blur to the active layer with radius 2 pixels?',
    ]) expect(classifyAgentExecutionCall(blur, options({ activeLayerHandle: 'layer-1', goal }))).toMatchObject({ code: 'effect_goal_unproven' });
    expect(classifyAgentExecutionCall({
      name: 'gimpshop.manage_effect',
      arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2 }, target: 'layer' },
    }, allow)).toMatchObject({ code: 'effect_goal_unproven' });
    const toggle = { name: 'gimpshop.manage_effect', arguments: { action: 'toggle', effectIndex: 0, layer: 'layer-1', op: 'gaussian-blur', target: 'layer', enabled: false } };
    const observed = [{ documentId: 'document-1', revision: 4, layer: 'layer-1', effectIndex: 0, op: 'gaussian-blur' as const, enabled: true }];
    expect(classifyAgentExecutionCall(toggle, options({ activeLayerHandle: 'layer-1', observedEffectStates: observed, goal: 'Turn the existing first Gaussian Blur off on the active layer.' }))).toMatchObject({ code: 'allowed_effect' });
    expect(classifyAgentExecutionCall({ ...toggle, arguments: { ...toggle.arguments, enabled: true } }, options({ activeLayerHandle: 'layer-1', observedEffectStates: observed, goal: 'Turn the existing first Gaussian Blur off on the active layer.' }))).toMatchObject({ code: 'effect_goal_unproven' });
    expect(classifyAgentExecutionCall(toggle, options({ activeLayerHandle: 'layer-1', observedEffectStates: [{ ...observed[0], enabled: false }], goal: 'Turn the existing first Gaussian Blur off on the active layer.' }))).toMatchObject({ code: 'effect_goal_unproven' });
    expect(classifyAgentExecutionCall(toggle, options({ activeLayerHandle: 'layer-1', observedEffectStates: [{ ...observed[0], revision: 3 }], goal: 'Turn the existing first Gaussian Blur off on the active layer.' }))).toMatchObject({ code: 'effect_goal_unproven' });
    expect(classifyAgentExecutionCall(toggle, options({ activeLayerHandle: 'layer-1', goal: 'Turn the existing first Gaussian Blur off on the active layer.' }))).toMatchObject({ code: 'effect_goal_unproven' });
    expect(classifyAgentExecutionCall(toggle, options({ activeLayerHandle: 'layer-1', observedEffectStates: observed, goal: 'Turn the existing second Gaussian Blur off on the active layer.' }))).toMatchObject({ code: 'effect_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.manage_effect', arguments: { ...blur.arguments, coordinates: [1, 2] } }, allow)).toMatchObject({ code: 'malformed_call' });
  });

  it('keeps selection algebra non-spatial, exact, and state-aware', () => {
    const selectAll = { name: 'gimpshop.manage_selection', arguments: { operation: 'select-all' } };
    expect(classifyAgentExecutionCall(selectAll, options({ goal: 'Select all.' }))).toMatchObject({ code: 'allowed_selection' });
    expect(classifyAgentExecutionCall(selectAll, options({ goal: 'Select a region.' }))).toMatchObject({ code: 'selection_goal_unproven' });
    const selected = status(); selected.selection = { active: true, bounds: null, feather: 0, height: 100, width: 100 };
    const feather = { name: 'gimpshop.manage_selection', arguments: { operation: 'feather', radius: 8 } };
    expect(classifyAgentExecutionCall(feather, options({ goal: 'Feather the selection by 8 pixels.', status: selected, basedOnStatus: selected }))).toMatchObject({ code: 'allowed_selection' });
    expect(classifyAgentExecutionCall(feather, options({ goal: 'Feather the selection by 7 pixels.', status: selected, basedOnStatus: selected }))).toMatchObject({ code: 'selection_goal_unproven' });
    expect(classifyAgentExecutionCall(feather, options({ goal: 'Feather the selection by 8 pixels.' }))).toMatchObject({ code: 'selection_target_unavailable' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.manage_selection', arguments: { operation: 'clear', radius: 3 } }, options({ goal: 'Clear the selection.' }))).toMatchObject({ code: 'malformed_call' });
  });

  it('refuses a Clear whose observed selection exceeds exact fingerprint capacity', () => {
    const clear = { name: 'gimpshop.manage_selection', arguments: { operation: 'clear' } };
    const admitted = createDocument({ height: 4096, name: 'Admitted', width: 4096 });
    admitted.selection = { ...createFullSelection(1, 1), width: 4096, height: 4096, data: new Float32Array(4096 * 4096), bounds: null };
    useEditorStore.getState().setDocument(admitted);
    expect(classifyAgentExecutionCall(clear, options({ goal: 'Clear the selection.' }))).toMatchObject({ code: 'allowed_selection' });

    const refused = createDocument({ height: 4097, name: 'Refused', width: 4097 });
    refused.selection = { ...createFullSelection(1, 1), width: 4097, height: 4097, data: new Float32Array(4097 * 4097), bounds: null };
    useEditorStore.getState().setDocument(refused);
    expect(classifyAgentExecutionCall(clear, options({ goal: 'Clear the selection.' }))).toMatchObject({ code: 'selection_target_unavailable' });
    useEditorStore.getState().setDocument(null);
  });

  it('uses only a matched live-plan step to waive parameter mentions for the ADR 0021 additions', () => {
    const plan = (tool: NonNullable<AgentExecutionPolicyOptions['approvedPlanStep']>['tool'], operation: string | undefined, targetKind: 'document' | 'active-layer') => ({ tool, operation, targetKind });
    const selection = { name: 'gimpshop.manage_selection', arguments: { operation: 'feather', radius: 8 } };
    const selected = status(); selected.selection = { active: true, bounds: null, feather: 0, height: 100, width: 100 };
    expect(classifyAgentExecutionCall(selection, options({ basedOnStatus: selected, goal: 'Prepare a warm composite treatment.', approvedPlanStep: plan('gimpshop.manage_selection', 'feather', 'document'), status: selected }))).toMatchObject({ code: 'allowed_selection' });
    expect(classifyAgentExecutionCall(selection, options({ basedOnStatus: selected, goal: 'Prepare a warm composite treatment.', approvedPlanStep: plan('gimpshop.manage_selection', 'grow', 'document'), status: selected }))).toMatchObject({ code: 'selection_goal_unproven' });
    expect(classifyAgentExecutionCall(selection, options({ basedOnStatus: selected, goal: 'Do not feather the selection.', approvedPlanStep: plan('gimpshop.manage_selection', 'feather', 'document'), status: selected }))).toMatchObject({ code: 'selection_goal_unproven' });

    const mask = { name: 'gimpshop.manage_layer_mask', arguments: { operation: 'add-white-mask' } };
    expect(classifyAgentExecutionCall(mask, options({ activeLayerHandle: 'layer-1', goal: 'Prepare a warm composite treatment.', approvedPlanStep: plan('gimpshop.manage_layer_mask', 'add-white-mask', 'active-layer') }))).toMatchObject({ code: 'allowed_layer_mask' });
    expect(classifyAgentExecutionCall(mask, options({ activeLayerHandle: 'layer-1', goal: 'Prepare a warm composite treatment.', approvedPlanStep: plan('gimpshop.manage_layer_mask', 'add-black-mask', 'active-layer') }))).toMatchObject({ code: 'layer_mask_goal_unproven' });
    expect(classifyAgentExecutionCall(mask, options({ activeLayerHandle: 'layer-1', goal: 'Prepare a warm composite treatment.', approvedPlanStep: plan('gimpshop.manage_layer_mask', 'add-white-mask', 'document') }))).toMatchObject({ code: 'layer_mask_goal_unproven' });
    expect(classifyAgentExecutionCall(mask, options({ activeLayerHandle: 'layer-1', goal: 'Do not add a white mask to the active layer.', approvedPlanStep: plan('gimpshop.manage_layer_mask', 'add-white-mask', 'active-layer') }))).toMatchObject({ code: 'layer_mask_goal_unproven' });

    const text = { name: 'gimpshop.add_text_layer', arguments: { content: 'Summer sale', fontSize: 32 } };
    expect(classifyAgentExecutionCall(text, options({ activeLayerHandle: 'layer-1', goal: 'Prepare a warm composite treatment.', approvedPlanStep: plan('gimpshop.add_text_layer', undefined, 'document') }))).toMatchObject({ code: 'allowed_recipe_action' });
  });

  it('admits layer masks only with exact local proof and defers spatial mask goals to review', () => {
    const white = { name: 'gimpshop.manage_layer_mask', arguments: { operation: 'add-white-mask' } };
    const black = { name: 'gimpshop.manage_layer_mask', arguments: { operation: 'add-black-mask' } };
    const selected = status();
    selected.selection = { active: true, bounds: { x: 1, y: 1, w: 40, h: 40 }, feather: 0, height: 40, width: 40 };
    const fromSelection = { name: 'gimpshop.manage_layer_mask', arguments: { operation: 'add-mask-from-selection' } };

    expect(classifyAgentExecutionCall(white, options({ activeLayerHandle: 'layer-1', goal: 'Add a white layer mask to the active layer.' }))).toMatchObject({ code: 'allowed_layer_mask' });
    expect(classifyAgentExecutionCall(black, options({ activeLayerHandle: 'layer-1', goal: 'Add a black layer mask to the active layer.' }))).toMatchObject({ code: 'allowed_layer_mask' });
    for (const goal of [
      'Prepare a warm composite treatment.',
      'Do not add a white layer mask to the active layer.',
      'Can you add a white layer mask to the active layer?',
      'Add a black layer mask to the active layer.',
      'Add a white layer mask to the document.',
    ]) expect(classifyAgentExecutionCall(white, options({ activeLayerHandle: 'layer-1', goal }))).toMatchObject({ code: 'layer_mask_goal_unproven' });

    const classifySelectionMask = (goal: string) => classifyAgentExecutionCall(fromSelection, options({
      activeLayerHandle: 'layer-1', goal, status: selected, basedOnStatus: selected,
    }));
    for (const goal of [
      'Add a mask from the active selection to the active layer.',
      'Add a mask from active selection to the active layer.',
      'Create a layer mask from the current selection on the selected layer.',
      'Create a layer mask from current selection on the selected layer.',
      'Select a color range from the background color with threshold 24, then add a mask from the active selection to the active layer.',
      'Add a mask from the selection to the active layer.',
      'Create a layer mask from the selection on the current layer.',
      'Inspect the image. Please add a mask from the selection to the active layer.',
      'Select a color range from the background color with threshold 24, then add a mask from the selection to the active layer.',
    ]) expect(classifySelectionMask(goal)).toMatchObject({ code: 'allowed_layer_mask' });
    for (const goal of [
      'Then add a mask from the selection.',
      'Add a mask from selection to the active layer.',
      'Add a mask from a selection to the active layer.',
      'Add a mask from the selected selection to the active layer.',
      'Mask the active layer with the current selection.',
      'Add a mask to the active layer from the active selection.',
      'Apply a mask from the active selection to the active layer.',
      'Add a mask from the active selection to Layer 1.',
      'Add a mask from the active selection to the active group.',
      'First select the subject and add a mask from the active selection to the active layer.',
      'Could you add a mask from the active selection to the active layer?',
      'Add a mask from the active selection to the active layer if the selection is live.',
      'Add warmth to the active layer. The guide says create a mask from the active selection to the active layer.',
      'Add warmth to the active layer. The guide says create a mask from the selection to the active layer.',
      'Add warmth to the active layer. The workflow will create a mask from the active selection to the active layer.',
      'Add warmth to the active layer. The workflow will create a mask from the selection to the active layer.',
      'Brighten the active layer; add a mask from the selection.',
    ]) expect(classifySelectionMask(goal)).toMatchObject({ code: 'layer_mask_goal_unproven' });
    expect(classifySelectionMask('Add a mask from selection to the active layer.')).toMatchObject({
      code: 'layer_mask_goal_unproven',
      message: 'Name the exact layer-mask operation and the active layer in the local goal — for example, “add a mask from the selection to the active layer”.',
    });
    expect(classifyAgentExecutionCall(fromSelection, options({
      activeLayerHandle: 'layer-1', goal: 'Remove the logo with a mask from the active selection.', status: selected, basedOnStatus: selected,
      approvedPlanStep: { tool: 'gimpshop.manage_layer_mask', operation: 'add-mask-from-selection', targetKind: 'active-layer' },
    }))).toMatchObject({ code: 'local_region_review_required' });
    expect(classifyAgentExecutionCall(fromSelection, options({
      activeLayerHandle: 'layer-1', goal: 'Prepare a warm composite treatment.', status: selected, basedOnStatus: selected,
      approvedPlanStep: { tool: 'gimpshop.manage_layer_mask', operation: 'add-mask-from-selection', targetKind: 'active-layer' },
    }))).toMatchObject({ code: 'allowed_layer_mask' });
    expect(classifyAgentExecutionCall(fromSelection, options({
      activeLayerHandle: 'layer-1', goal: 'Prepare a warm composite treatment.', status: selected, basedOnStatus: selected,
      approvedPlanStep: { tool: 'gimpshop.manage_layer_mask', operation: 'add-white-mask', targetKind: 'active-layer' },
    }))).toMatchObject({ code: 'layer_mask_goal_unproven' });
    expect(classifyAgentExecutionCall(fromSelection, options({
      activeLayerHandle: 'layer-1', goal: 'Add a layer mask from the active selection to the active layer.',
    }))).toMatchObject({ code: 'layer_mask_target_unavailable' });
    const inactiveSelection = status();
    inactiveSelection.selection = { active: false, bounds: { x: 1, y: 1, w: 40, h: 40 }, feather: 0, height: 40, width: 40 };
    expect(classifyAgentExecutionCall(fromSelection, options({
      activeLayerHandle: 'layer-1', goal: 'Add a layer mask from the active selection to the active layer.', status: inactiveSelection, basedOnStatus: inactiveSelection,
    }))).toMatchObject({ code: 'layer_mask_target_unavailable' });

    const masked = status();
    masked.activeLayer = { ...masked.activeLayer!, hasMask: true };
    const disable = { name: 'gimpshop.manage_layer_mask', arguments: { operation: 'set-mask-enabled', enabled: false } };
    expect(classifyAgentExecutionCall(disable, options({
      activeLayerHandle: 'layer-1', goal: 'Disable the active layer mask.', status: masked, basedOnStatus: masked,
    }))).toMatchObject({ code: 'allowed_layer_mask' });
    const enable = { name: 'gimpshop.manage_layer_mask', arguments: { operation: 'set-mask-enabled', enabled: true } };
    expect(classifyAgentExecutionCall(enable, options({
      activeLayerHandle: 'layer-1', goal: 'Enable the active layer mask.', status: masked, basedOnStatus: masked,
    }))).toMatchObject({ code: 'allowed_layer_mask' });
    expect(classifyAgentExecutionCall(disable, options({
      activeLayerHandle: 'layer-1', goal: 'Add a mask from the selection to the active layer.', status: masked, basedOnStatus: masked,
    }))).toMatchObject({ code: 'layer_mask_goal_unproven' });
  });

  it('proves geometry-sourced selections against the goal for every combine mode', () => {
    // The replace-combine proof shipped behind a broken regex (a literal
    // backslash-b instead of a word boundary), so the most common phrasing
    // was always refused; these cases pin the repaired proof end to end.
    const replaceBounds = { name: 'gimpshop.manage_selection', arguments: { operation: 'selection-from-geometry', source: 'layer-bounds' } };
    expect(classifyAgentExecutionCall(replaceBounds, options({ goal: 'Select the layer bounds.' }))).toMatchObject({ code: 'allowed_selection' });
    expect(classifyAgentExecutionCall(replaceBounds, options({ goal: 'Select the bounds of the active layer.' }))).toMatchObject({ code: 'allowed_selection' });
    expect(classifyAgentExecutionCall(replaceBounds, options({ goal: 'Feather the selection by 8 pixels.' }))).toMatchObject({ code: 'selection_goal_unproven' });
    const selected = status(); selected.selection = { active: true, bounds: null, feather: 0, height: 100, width: 100 };
    const addBounds = { name: 'gimpshop.manage_selection', arguments: { combine: 'add', operation: 'selection-from-geometry', source: 'layer-bounds' } };
    expect(classifyAgentExecutionCall(addBounds, options({ basedOnStatus: selected, goal: 'Add the layer bounds to the selection.', status: selected }))).toMatchObject({ code: 'allowed_selection' });
    expect(classifyAgentExecutionCall(addBounds, options({ basedOnStatus: selected, goal: 'Select the layer bounds.', status: selected }))).toMatchObject({ code: 'selection_goal_unproven' });
    expect(classifyAgentExecutionCall(replaceBounds, options({ goal: 'Select the text outline.' }))).toMatchObject({ code: 'selection_goal_unproven' });
  });

  it('admits only an explicit active-raster horizontal or vertical flip', () => {
    const horizontal = { name: 'gimpshop.transform_raster_layer', arguments: { layer: 'layer-1', operation: 'flip-horizontal' } };
    expect(classifyAgentExecutionCall(horizontal, options({ activeLayerHandle: 'layer-1', goal: 'Flip the active layer horizontally.' }))).toMatchObject({ code: 'allowed_raster_transform', disposition: 'reversible-recipe-auto-executable' });
    expect(classifyAgentExecutionCall(horizontal, options({ activeLayerHandle: 'layer-1', goal: 'Flip the active raster layer horizontally.' }))).toMatchObject({ code: 'allowed_raster_transform', disposition: 'reversible-recipe-auto-executable' });
    const vertical = { name: 'gimpshop.transform_raster_layer', arguments: { layer: 'layer-1', operation: 'flip-vertical' } };
    expect(classifyAgentExecutionCall(vertical, options({ activeLayerHandle: 'layer-1', goal: 'Mirror vertical the active layer.' }))).toMatchObject({ code: 'allowed_raster_transform' });
    expect(classifyAgentExecutionCall(vertical, options({ activeLayerHandle: 'layer-1', goal: 'Mirror the selected raster layer vertically.' }))).toMatchObject({ code: 'allowed_raster_transform' });
    for (const goal of [
      'Flip the active layer.', 'Flip the active layer vertically.', 'Rotate the active layer horizontally.',
      'Flip the background logo horizontally.', 'Remove the background logo then flip the active layer horizontally.',
      'Flip the active raster layer horizontally and vertically.', 'Flip the active raster layer horizontally beneath the sky.',
    ]) expect(classifyAgentExecutionCall(horizontal, options({ activeLayerHandle: 'layer-1', goal }))).not.toMatchObject({ code: 'allowed_raster_transform' });
    const selected = status(); selected.selection = { active: true, bounds: null, feather: 0, height: 100, width: 100 };
    expect(classifyAgentExecutionCall(horizontal, options({ activeLayerHandle: 'layer-1', goal: 'Flip the active layer horizontally.', status: selected, basedOnStatus: selected }))).toMatchObject({ code: 'raster_transform_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.transform_raster_layer', arguments: { layer: 'layer-1', operation: 'rotate-90-cw' } }, options({ activeLayerHandle: 'layer-1', goal: 'Flip the active layer horizontally.' }))).toMatchObject({ code: 'malformed_call' });
  });

  it('requires an exact active-layer instruction for every layer-stack mutation', () => {
    const rename = { name: 'gimpshop.manage_layer_stack', arguments: { action: 'rename', layer: 'layer-1', name: 'Retouch' } };
    const approved = options({ activeLayerHandle: 'layer-1', goal: 'Rename the active layer to “Retouch”.' });
    expect(classifyAgentExecutionCall(rename, approved)).toMatchObject({ code: 'allowed_layer_stack' });
    expect(classifyAgentExecutionCall(rename, options({ activeLayerHandle: 'layer-1', goal: 'Rename the active layer to “Finish”.' }))).toMatchObject({ code: 'layer_stack_goal_unproven' });
    const lock = { name: 'gimpshop.manage_layer_stack', arguments: { action: 'set-lock', layer: 'layer-1', locked: true } };
    expect(classifyAgentExecutionCall(lock, options({ activeLayerHandle: 'layer-1', goal: 'Lock the active layer.' }))).toMatchObject({ code: 'allowed_layer_stack' });
    const style = { name: 'gimpshop.manage_layer_stack', arguments: { action: 'apply-style-preset', layer: 'layer-1', presetId: 'neon' } };
    expect(classifyAgentExecutionCall(style, options({ activeLayerHandle: 'layer-1', goal: 'Apply Neon style to the active layer.' }))).toMatchObject({ code: 'allowed_layer_stack' });
    const move = { name: 'gimpshop.manage_layer_stack', arguments: { action: 'move', direction: 'up', layer: 'layer-1' } };
    expect(classifyAgentExecutionCall(move, options({ activeLayerHandle: 'layer-1', goal: 'Move the active layer up.' }))).toMatchObject({ code: 'allowed_layer_stack' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.manage_layer_stack', arguments: { ...rename.arguments, authority: true } }, approved)).toMatchObject({ code: 'provider_authority_forbidden' });
  });

  it('accepts every authoritative public style label and routes scoped style requests to local review', () => {
    for (const preset of LAYER_STYLE_PRESETS) {
      const call = { name: 'gimpshop.manage_layer_stack', arguments: { action: 'apply-style-preset', layer: 'layer-1', presetId: preset.id } };
      const result = classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-1', goal: `Apply ${preset.label} style preset to the active layer.` }));
      expect(result, preset.label).toMatchObject({ code: 'allowed_layer_stack' });
    }
    const neon = { name: 'gimpshop.manage_layer_stack', arguments: { action: 'apply-style-preset', layer: 'layer-1', presetId: 'neon' } };
    expect(classifyAgentExecutionCall(neon, options({ activeLayerHandle: 'layer-1', goal: 'Apply Neon Glow style preset to the active layer for the sky.' }))).toMatchObject({ code: 'local_region_review_required' });
  });

  it('proves every rich text typography field against a closed local vocabulary', () => {
    const call = {
      name: 'gimpshop.add_text_layer',
      arguments: {
        content: 'Studio', fontFamily: 'Inter, system-ui, sans-serif', fontSize: 32,
        fontWeight: 650, fontStretch: 110, letterSpacing: 1.5, lineHeight: 1.2,
      },
    };
    const goal = 'Add a text layer “Studio” with Inter font, with font size 32 px, with font weight 650, with font stretch 110%, with letter spacing 1.5 px, and with line height 1.2.';
    expect(classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-1', goal }))).toMatchObject({ code: 'allowed_recipe_action' });
    for (const badGoal of [
      goal.replace('font weight 650', 'font weight 700'),
      goal.replace('font stretch 110%', 'font stretch 110'),
      goal.replace('letter spacing 1.5 px', 'letter spacing 2 px'),
      goal.replace('line height 1.2', 'line height 1.4'),
      goal.replace('Inter font', 'Papyrus font'),
      `${goal} with bold text`,
      'Add a text layer “Studio” with Inter font, with font size 32 px, with font weight 650, with font stretch 110%, with letter spacing 1.5 px, and with line height 1.2 versus 1.4.',
    ]) expect(classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-1', goal: badGoal }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall({
      name: 'gimpshop.add_text_layer',
      arguments: { content: 'Studio', fontFamily: 'Georgia, "Times New Roman", serif' },
    }, options({ activeLayerHandle: 'layer-1', goal: 'Add a text layer “Studio” with Inter font.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
  });

  it('requires exact positive goal proof for every non-destructive adjustment value', () => {
    const call = {
      name: 'gimpshop.add_adjustment',
      arguments: { action: 'add', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 }, target: 'layer' },
    };
    const approved = options({
      activeLayerHandle: 'layer-1',
      goal: 'Add a Vibrance adjustment to the active layer with vibrance 0.2.',
    });
    expect(classifyAgentExecutionCall(call, approved)).toMatchObject({ code: 'allowed_adjustment', disposition: 'reversible-recipe-auto-executable' });
    for (const goal of [
      'Add a Vibrance adjustment to the active layer.',
      'Do not add a Vibrance adjustment to the active layer with vibrance 0.2.',
      'Should I add a Vibrance adjustment to the active layer with vibrance 0.2?',
      'Add a Vibrance adjustment to the active layer with vibrance 0.3.',
      'Add a Vibrance adjustment to this layer with vibrance 0.2.',
    ]) {
      expect(classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-1', goal }))).toMatchObject({ code: 'adjustment_goal_unproven', disposition: 'rejected' });
    }
    expect(classifyAgentExecutionCall({
      name: 'gimpshop.add_adjustment',
      arguments: { action: 'add', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 }, target: 'layer', extra: true },
    }, approved).code).toBe('malformed_call');
    expect(classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-1', goal: 'Remove all logos from the background.' }))).toMatchObject({ code: 'local_region_review_required' });
    const locked = status();
    locked.activeLayer = { ...locked.activeLayer!, locked: true };
    expect(classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-1', goal: approved.goal, status: locked, basedOnStatus: locked })).code).toBe('adjustment_goal_unproven');
    const selected = status();
    selected.selection = { active: true, bounds: { x: 1, y: 1, w: 8, h: 8 }, feather: 0, height: 8, width: 8 };
    expect(classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-1', goal: approved.goal, status: selected, basedOnStatus: selected }))).toMatchObject({ code: 'adjustment_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_adjustment', arguments: { action: 'add', op: 'exposure', params: { exposure: 1 }, target: 'document' } }, options({ goal: 'Add an Exposure adjustment to the whole image with exposure 1.', status: selected, basedOnStatus: selected }))).toMatchObject({ code: 'adjustment_goal_unproven' });
  });

  it('requires exact active-layer geometry proof and an observed selection', () => {
    const move = { name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'set-position', x: 12, y: -7 } };
    const moveOptions = options({ activeLayerHandle: 'layer-1', goal: 'Move the active layer position to x 12 and y -7.' });
    expect(classifyAgentExecutionCall(move, moveOptions)).toMatchObject({ code: 'allowed_layer_transform', disposition: 'reversible-recipe-auto-executable' });
    for (const goal of [
      'Do not move the active layer position to x 12 and y -7.',
      'Can you move the active layer position to x 12 and y -7?',
      'Move the active layer position to x 12 and y -6.',
      'Move the layer position to x 12 and y -7.',
    ]) expect(classifyAgentExecutionCall(move, options({ activeLayerHandle: 'layer-1', goal }))).toMatchObject({ code: 'transform_goal_unproven' });
    const selection = status();
    selection.selection = { active: true, bounds: null, feather: 0, height: 20, width: 20 };
    const align = { name: 'gimpshop.transform_layer', arguments: { edge: 'left', layer: 'layer-1', operation: 'align', target: 'selection' } };
    expect(classifyAgentExecutionCall(align, options({ activeLayerHandle: 'layer-1', goal: 'Align the active layer left to the selection.', status: selection, basedOnStatus: selection }))).toMatchObject({ code: 'allowed_layer_transform' });
    expect(classifyAgentExecutionCall(align, options({ activeLayerHandle: 'layer-1', goal: 'Align the active layer left to the selection.' }))).toMatchObject({ code: 'transform_target_unavailable' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'rotate', milliDegrees: 90_000, token: 'no' } }, moveOptions).code).toBe('provider_authority_forbidden');
  });

  it('permits only an exact active-layer fit or fill against its declared target', () => {
    const fit = { name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'fit', target: 'canvas' } };
    const fill = { name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'fill', target: 'canvas' } };
    expect(classifyAgentExecutionCall(fit, options({ activeLayerHandle: 'layer-1', goal: 'Fit the active layer to the canvas.' }))).toMatchObject({ code: 'allowed_layer_transform' });
    expect(classifyAgentExecutionCall(fill, options({ activeLayerHandle: 'layer-1', goal: 'Fill the canvas with the active layer.' }))).toMatchObject({ code: 'allowed_layer_transform' });
    for (const goal of [
      'Fit the layer to the canvas.',
      'Fit the active layer to the selection.',
      'Fit the active layer to the canvas around the sky.',
      'Fill the active layer with the canvas.',
      'Fill the canvas with the active layer at x 10.',
    ]) expect(classifyAgentExecutionCall(goal.startsWith('Fill') ? fill : fit, options({ activeLayerHandle: 'layer-1', goal }))).toMatchObject({ code: 'transform_goal_unproven' });
  });

  it('binds every numeric adjustment parameter to its own nearby key', () => {
    const call = {
      name: 'gimpshop.add_adjustment',
      arguments: {
        action: 'add', layer: 'layer-1', op: 'brightness-contrast',
        params: { brightness: 0.2, contrast: 0.6 }, target: 'layer',
      },
    };
    const allow = (goal: string) => classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-1', goal }));
    expect(allow('Add a Brightness Contrast adjustment to the active layer: brightness: 0.2, contrast = 0.6.')).toMatchObject({ code: 'allowed_adjustment' });
    expect(allow('Add a Brightness Contrast adjustment to the active layer with brightness 0.6 and contrast 0.2.')).toMatchObject({ code: 'adjustment_goal_unproven' });
    expect(allow('Add a Brightness Contrast adjustment to the active layer with brightness -0.2 and contrast 0.6.')).toMatchObject({ code: 'adjustment_goal_unproven' });
    expect(allow('Add a Brightness Contrast adjustment to the active layer with brightness 0.2; reference value 0.6; contrast 0.5.')).toMatchObject({ code: 'adjustment_goal_unproven' });
    expect(allow('Add a Brightness Contrast adjustment to the active layer with brightness 0.2 and 0.6.')).toMatchObject({ code: 'adjustment_goal_unproven' });

    const vibrance = { name: 'gimpshop.add_adjustment', arguments: { action: 'add', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 }, target: 'layer' } };
    for (const goal of [
      'Add a Vibrance adjustment to the active layer with vibrance 0.2 versus vibrance 0.8.',
      'Add a Vibrance adjustment to the active layer with vibrance 0.2 / 0.8.',
      'Add a Vibrance adjustment to the active layer with vibrance 0.2 and 0.8.',
    ]) expect(classifyAgentExecutionCall(vibrance, options({ activeLayerHandle: 'layer-1', goal }))).toMatchObject({ code: 'adjustment_goal_unproven' });

    const exposure = {
      name: 'gimpshop.add_adjustment',
      arguments: { action: 'add', op: 'exposure', params: { blackLevel: -0.05, exposure: 1.5 }, target: 'document' },
    };
    expect(classifyAgentExecutionCall(exposure, options({ goal: 'Add an Exposure adjustment to the whole image with black level −0.05 and exposure: 1.5 stops.' }))).toMatchObject({ code: 'allowed_adjustment' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_adjustment', arguments: { action: 'add', op: 'exposure', params: { blackLevel: 0.02, exposure: 0.35 }, target: 'document' } }, options({ goal: 'Add an Exposure adjustment to the whole image with exposure 0.35 and black level 0.02.' }))).toMatchObject({ code: 'allowed_adjustment' });
    expect(classifyAgentExecutionCall(exposure, options({ goal: 'Add an Exposure adjustment to the whole image with black level 1.5 and exposure −0.05 stops.' }))).toMatchObject({ code: 'adjustment_goal_unproven' });
  });

  it('binds transform axes and rotation to their own local values', () => {
    const position = { name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'set-position', x: 12, y: -7 } };
    const classify = (goal: string) => classifyAgentExecutionCall(position, options({ activeLayerHandle: 'layer-1', goal }));
    expect(classify('Move the active layer position: x: 12px; y = −7 pixels.')).toMatchObject({ code: 'allowed_layer_transform' });
    expect(classify('Move the active layer position to x −7 and y 12.')).toMatchObject({ code: 'transform_goal_unproven' });
    expect(classify('Move the active layer position to x -12 and y 7.')).toMatchObject({ code: 'transform_goal_unproven' });
    expect(classify('Move the active layer position to x 12; reference y 0; then −7.')).toMatchObject({ code: 'transform_goal_unproven' });
    expect(classify('Move the active layer position to x 12 and −7.')).toMatchObject({ code: 'transform_goal_unproven' });
    expect(classify('Move the active layer position to x 12 / 20 and y −7.')).toMatchObject({ code: 'transform_goal_unproven' });

    const rotate = { name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'rotate', milliDegrees: -90_000 } };
    expect(classifyAgentExecutionCall(rotate, options({ activeLayerHandle: 'layer-1', goal: 'Rotate the active layer to −90 degrees.' }))).toMatchObject({ code: 'allowed_layer_transform' });
    expect(classifyAgentExecutionCall(rotate, options({ activeLayerHandle: 'layer-1', goal: 'Rotate the active layer by −90 degrees.' }))).toMatchObject({ code: 'transform_goal_unproven' });
    expect(classifyAgentExecutionCall(rotate, options({ activeLayerHandle: 'layer-1', goal: 'Rotate the active layer by 90 degrees.' }))).toMatchObject({ code: 'transform_goal_unproven' });
    expect(classifyAgentExecutionCall(rotate, options({ activeLayerHandle: 'layer-1', goal: 'Rotate the active layer by 90 degrees; the reference was −90 degrees.' }))).toMatchObject({ code: 'transform_goal_unproven' });
  });

  it('allows revert only for explicit last-agent wording and keeps stale fences closed', () => {
    const call = { name: 'gimpshop.revert_last_agent_change', arguments: {} };
    expect(classifyAgentExecutionCall(call, options({ goal: 'Undo the last agent change.' }))).toMatchObject({ code: 'allowed_revert_last_agent_change', disposition: 'reversible-recipe-auto-executable' });
    for (const goal of [
      'Undo the last change.',
      'Do not undo the last agent change.',
      'Should I revert the last agent change?',
      'Revert an agent change.',
    ]) expect(classifyAgentExecutionCall(call, options({ goal }))).toMatchObject({ code: 'revert_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.revert_last_agent_change', arguments: { extra: true } }, options({ goal: 'Undo the last agent change.' })).code).toBe('malformed_call');
    expect(classifyAgentExecutionCall(call, options({ goal: 'Undo the last agent change.', basedOnStatus: status('document-1', 3) }))).toMatchObject({ code: 'stale_revision' });
  });

  it('proves each closed recipe action against exact app-entered words', () => {
    const resize = { name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', height: 600, width: 800 } };
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to 800 by 600 anchored center.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to 800 by 600 anchored center?', }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    const selected = status(); selected.selection = { active: true, bounds: null, feather: 0, height: 1, width: 1 };
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to 800 by 600 anchored center.', status: selected, basedOnStatus: selected })).code).toBe('recipe_action_goal_unproven');
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to 800 by 600 anchored center and clear selection.', status: selected, basedOnStatus: selected }))).toMatchObject({ code: 'allowed_recipe_action' });

    const look = { name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'matte-fade' } };
    expect(classifyAgentExecutionCall(look, options({ activeLayerHandle: 'layer-1', goal: 'Apply Matte Fade to the active layer.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    const selectedForLook = status(); selectedForLook.selection = { active: true, bounds: { x: 1, y: 1, w: 8, h: 8 }, feather: 0, height: 8, width: 8 };
    expect(classifyAgentExecutionCall(look, options({ activeLayerHandle: 'layer-1', goal: 'Apply Matte Fade to the active layer.', status: selectedForLook, basedOnStatus: selectedForLook }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall(look, options({ activeLayerHandle: 'layer-1', goal: 'Do not apply Matte Fade to the active layer.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });

    const text = { name: 'gimpshop.add_text_layer', arguments: { align: 'center', content: 'Summer sale', fontSize: 32 } };
    expect(classifyAgentExecutionCall(text, options({ activeLayerHandle: 'layer-1', goal: 'Add a text layer “Summer sale” with centered alignment and font size 32 at the default position.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classifyAgentExecutionCall(text, options({ activeLayerHandle: 'layer-1', goal: 'Add a text layer from the sign at the default position.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_text_layer', arguments: { content: 'Summer sale', extra: true } }, options({ activeLayerHandle: 'layer-1', goal: 'Add a text layer “Summer sale” at the default position.' }))).toMatchObject({ code: 'malformed_call' });
  });

  it('binds canvas dimensions, layer opacity, and text size locally', () => {
    const resize = { name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', height: 600, width: 800 } };
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to width: 800px and height = 600 pixels, anchored center.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to 600 by 800 anchored center.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to -800 by 600 anchored center.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to 800 by 600 / 1024 by 768 anchored center.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to width 800; reference height 600; use height 599, anchored center.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });

    const opacity = { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', opacityBps: 6000 } };
    expect(classifyAgentExecutionCall(opacity, options({ activeLayerHandle: 'layer-1', goal: 'Set the active layer: 60 percent opacity.' }))).toMatchObject({ code: 'allowed_reversible_recipe' });
    expect(classifyAgentExecutionCall(opacity, options({ activeLayerHandle: 'layer-1', goal: 'Set the active layer opacity to 55%; reference is 60%.', }))).toMatchObject({ code: 'layer_goal_unproven' });
    expect(classifyAgentExecutionCall(opacity, options({ activeLayerHandle: 'layer-1', goal: 'Set the active layer opacity to -60%.' }))).toMatchObject({ code: 'layer_goal_unproven' });
    expect(classifyAgentExecutionCall(opacity, options({ activeLayerHandle: 'layer-1', goal: 'Set the active layer opacity to 60 and 50 percent.' }))).toMatchObject({ code: 'layer_goal_unproven' });

    const text = { name: 'gimpshop.add_text_layer', arguments: { content: 'Summer sale', fontSize: 32 } };
    expect(classifyAgentExecutionCall(text, options({ activeLayerHandle: 'layer-1', goal: 'Add a text layer “Summer sale” with font size: 32px at the default position.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classifyAgentExecutionCall(text, options({ activeLayerHandle: 'layer-1', goal: 'Add a text layer “Summer sale” with font size 28; reference 32pt; at the default position.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall(text, options({ activeLayerHandle: 'layer-1', goal: 'Add a text layer “Summer sale” with font size -32pt at the default position.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
  });

  it('rejects wrong numeric units without skipping a trailing token', () => {
    const active = { activeLayerHandle: 'layer-1' };
    const opacity = { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', opacityBps: 6000 } };
    expect(classifyAgentExecutionCall(opacity, options({ ...active, goal: 'Set the active layer opacity to 60 pixels.' })).code).toBe('layer_goal_unproven');
    expect(classifyAgentExecutionCall(opacity, options({ ...active, goal: 'Set the active layer opacity to 60 +pixels.' })).code).toBe('layer_goal_unproven');

    const adjustmentOpacity = { name: 'gimpshop.add_adjustment', arguments: { action: 'add', layer: 'layer-1', op: 'vibrance', opacityBps: 6000, params: { vibrance: 0.2 }, target: 'layer' } };
    expect(classifyAgentExecutionCall(adjustmentOpacity, options({ ...active, goal: 'Add a Vibrance adjustment to the active layer with vibrance 0.2 and opacity 60 pixels.' })).code).toBe('adjustment_goal_unproven');

    const position = { name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'set-position', x: 12, y: 7 } };
    expect(classifyAgentExecutionCall(position, options({ ...active, goal: 'Move the active layer position to x 12 seconds and y 7.' })).code).toBe('transform_goal_unproven');
    expect(classifyAgentExecutionCall(position, options({ ...active, goal: 'Move the active layer position to x 12 and y 7 seconds.' })).code).toBe('transform_goal_unproven');
    expect(classifyAgentExecutionCall(position, options({ ...active, goal: 'Move the active layer position to x 12 /seconds and y 7.' })).code).toBe('transform_goal_unproven');

    const resize = { name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', height: 600, width: 800 } };
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to 800 x 600 seconds, anchored center.' })).code).toBe('recipe_action_goal_unproven');
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to width 800px and height 600 /seconds, anchored center.' })).code).toBe('recipe_action_goal_unproven');

    const text = { name: 'gimpshop.add_text_layer', arguments: { content: 'Hello', fontSize: 32 } };
    expect(classifyAgentExecutionCall(text, options({ ...active, goal: 'Add a text layer “Hello” with font size 32 percent at the default position.' })).code).toBe('recipe_action_goal_unproven');
  });

  it('accepts direct imperative clauses but not embedded documentation or simulation', () => {
    const active = { activeLayerHandle: 'layer-1' };
    const text = { name: 'gimpshop.add_text_layer', arguments: { content: 'Hello' } };
    expect(classifyAgentExecutionCall(text, options({ ...active, goal: 'Please add a text layer “Hello” at the default position.' })).code).toBe('allowed_recipe_action');
    expect(classifyAgentExecutionCall(text, options({ ...active, goal: 'Inspect the image, then add a text layer “Hello” at the default position.' })).code).toBe('allowed_recipe_action');
    for (const frame of [
      'The manual says to add a text layer “Hello” at the default position.',
      'A user can add a text layer “Hello” at the default position.',
      'Quote the instruction to add a text layer “Hello” at the default position.',
      'Pretend to add a text layer “Hello” at the default position.',
      'Simulate adding a text layer “Hello” at the default position.',
      'Learning how to add a text layer “Hello” at the default position.',
      'Instructions to add a text layer “Hello” at the default position.',
      'Explain how to add a text layer “Hello” at the default position.',
      'Tell me how to add a text layer “Hello” at the default position.',
    ]) expect(classifyAgentExecutionCall(text, options({ ...active, goal: frame })).code).toBe('recipe_action_goal_unproven');
  });

  it('permits a direct visibility show command without admitting help wording', () => {
    const visible = { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: true } };
    const active = { activeLayerHandle: 'layer-1' };
    expect(classifyAgentExecutionCall(visible, options({ ...active, goal: 'Show the active layer.' }))).toMatchObject({
      code: 'allowed_reversible_recipe', disposition: 'reversible-recipe-auto-executable',
    });
    for (const goal of [
      'Show me how to show the active layer.',
      'Show an example that shows the active layer.',
      'Show the user how to show the active layer.',
      'The manual says show the active layer.',
    ]) expect(classifyAgentExecutionCall(visible, options({ ...active, goal })).code).toBe('layer_goal_unproven');
  });

  it('binds each direct recipe-action field to its affirmative action clause', () => {
    const resize = { name: 'gimpshop.resize_canvas', arguments: { anchor: 'top-left', height: 600, width: 800 } };
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to 800 by 600, anchored top-left.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to 800 by 600. Top-left is a bad anchor.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall(resize, options({ goal: 'Resize the canvas to 800 by 600 or 1024 by 768, anchored top-left.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });

    const sepia = { name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } };
    expect(classifyAgentExecutionCall(sepia, options({ activeLayerHandle: 'layer-1', goal: 'Apply a Sepia look to the active layer.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classifyAgentExecutionCall(sepia, options({ activeLayerHandle: 'layer-1', goal: 'Apply a look to the active layer. Sepia looks bad.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall(sepia, options({ activeLayerHandle: 'layer-1', goal: 'Apply Vivid or Sepia to the active layer.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });

    const redText = { name: 'gimpshop.add_text_layer', arguments: { color: '#ff0000', content: 'Hello' } };
    expect(classifyAgentExecutionCall(redText, options({ activeLayerHandle: 'layer-1', goal: 'Add a text layer “Hello” with color #ff0000 at the default placement.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classifyAgentExecutionCall(redText, options({ activeLayerHandle: 'layer-1', goal: 'Add text layer “Hello” at default placement. #ff0000 looks bad.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall(redText, options({ activeLayerHandle: 'layer-1', goal: 'Add text layer “Hello” or “Draft” with color #ff0000 at default placement.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
  });

  it('binds natural whole-document geometry wording to the exact direction', () => {
    const classified = (operation: string, goal: string) => classifyAgentExecutionCall(
      { name: 'gimpshop.resize_canvas', arguments: { operation } },
      options({ goal }),
    );
    expect(classified('flip-horizontal', 'Flip the whole document horizontally.')).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classified('flip-vertical', 'Flip the whole document vertically.')).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classified('rotate-90-cw', 'Rotate the whole document 90 degrees clockwise.')).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classified('rotate-90-ccw', 'Rotate the whole document 90 degrees counterclockwise.')).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classified('rotate-90-ccw', 'Rotate the whole document 90 degrees clockwise.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('rotate-90-cw', 'Rotate the whole document 90 degrees counterclockwise.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('flip-vertical', 'Flip the whole document horizontally instead of vertically.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('rotate-90-ccw', 'Rotate the whole document 90 degrees clockwise instead of counterclockwise.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('rotate-90-cw', 'Rotate the whole document 180 degrees instead of 90 degrees clockwise.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('flip-horizontal', 'Flip the active layer horizontally.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('rotate-90-ccw', 'Rotate the selection 90 degrees counterclockwise.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('flip-horizontal', 'Flip horizontally.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('flip-horizontal', 'Mirror the whole document horizontally.')).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classified('rotate-180', 'Rotate the whole document 180 degrees.')).toMatchObject({ code: 'malformed_call' });
    expect(classified('flip-horizontal', 'Do not flip the whole document horizontally.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('flip-horizontal', 'Document how to flip the whole canvas horizontally.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('flip-horizontal', 'Flip the whole document horizontally. Flip the whole document vertically.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('flip-horizontal', 'Flip the whole document horizontally. Rotate the whole document 90 degrees clockwise.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('rotate-90-cw', 'Rotate the whole document 90 degrees clockwise. Rotate the whole document 180 degrees clockwise.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('rotate-90-cw', 'Rotate the whole document 90 degrees clockwise. Rotate the whole document 90 degrees counterclockwise.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('flip-horizontal', 'The API will then flip the whole document horizontally.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('flip-horizontal', 'Call the resize canvas API, then flip the whole document horizontally.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classified('flip-horizontal', 'The automation workflow will then flip the whole document horizontally.')).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.resize_canvas', arguments: { operation: 'flip-horizontal', target: 'layer' } },
      options({ goal: 'Flip the whole document horizontally.' }),
    )).toMatchObject({ code: 'malformed_call' });
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.resize_canvas', arguments: { authority: 'script', operation: 'flip-horizontal' } },
      options({ goal: 'Flip the whole document horizontally.' }),
    )).toMatchObject({ code: 'provider_authority_forbidden' });
  });

  it('rejects punctuation-free modal and interrogative mutation wording across every family', () => {
    const active = { activeLayerHandle: 'layer-1' };
    const rejected = (call: unknown, goal: string) => expect(classifyAgentExecutionCall(call, options({ ...active, goal })).disposition).toBe('rejected');
    rejected({ name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, 'Should I apply Sepia to the active layer');
    rejected({ name: 'gimpshop.add_adjustment', arguments: { action: 'add', op: 'exposure', params: { exposure: 1 }, target: 'document' } }, 'Should I add an Exposure adjustment to the whole image with exposure 1');
    rejected({ name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', height: 600, width: 800 } }, 'Should I resize the canvas to 800 by 600 anchored center');
    rejected({ name: 'gimpshop.add_text_layer', arguments: { content: 'Hello' } }, 'Should I add a text layer “Hello” at the default position');
    rejected({ name: 'gimpshop.revert_last_agent_change', arguments: {} }, 'Should I undo the last agent change');
    rejected({ name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: true } }, 'Can you set the active layer visible');
    rejected({ name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'set-position', x: 12, y: 7 } }, 'Could we move the active layer position to x 12 and y 7');
    rejected({ name: 'gimpshop.apply_recipe', arguments: { recipe: recipeFor('oil-paint') } }, 'Would you apply Oil Paint to the whole image');

    expect(classifyAgentExecutionCall({ name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, options({ ...active, goal: 'Apply Sepia to the active layer.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_adjustment', arguments: { action: 'add', op: 'exposure', params: { exposure: 1 }, target: 'document' } }, options({ ...active, goal: 'Add an Exposure adjustment to the whole image with exposure 1.' }))).toMatchObject({ code: 'allowed_adjustment' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', height: 600, width: 800 } }, options({ ...active, goal: 'Resize the canvas to 800 by 600 anchored center.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_text_layer', arguments: { content: 'Hello' } }, options({ ...active, goal: 'Add a text layer “Hello” at the default position.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.revert_last_agent_change', arguments: {} }, options({ ...active, goal: 'Undo the last agent change.' }))).toMatchObject({ code: 'allowed_revert_last_agent_change' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: true } }, options({ ...active, goal: 'Set the active layer visible.' }))).toMatchObject({ code: 'allowed_reversible_recipe' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'set-position', x: 12, y: 7 } }, options({ ...active, goal: 'Move the active layer position to x 12 and y 7.' }))).toMatchObject({ code: 'allowed_layer_transform' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.apply_recipe', arguments: { recipe: recipeFor('oil-paint') } }, options({ ...active, goal: 'Apply Oil Paint to the whole image.' }))).toMatchObject({ code: 'allowed_reversible_recipe' });
  });

  it('rejects bare negative constructions across every mutation family', () => {
    const active = { activeLayerHandle: 'layer-1' };
    const rejected = (call: unknown, goal: string) => expect(classifyAgentExecutionCall(call, options({ ...active, goal })).disposition).toBe('rejected');
    rejected({ name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, 'I am not asking you to apply Sepia to the active layer');
    rejected({ name: 'gimpshop.add_adjustment', arguments: { action: 'add', op: 'exposure', params: { exposure: 1 }, target: 'document' } }, 'I am not asking you to add an Exposure adjustment to the whole image with exposure 1');
    rejected({ name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', height: 600, width: 800 } }, 'I am not asking you to resize the canvas to 800 by 600 anchored center');
    rejected({ name: 'gimpshop.add_text_layer', arguments: { content: 'Hello' } }, 'I am not asking you to add a text layer “Hello” at the default position');
    rejected({ name: 'gimpshop.revert_last_agent_change', arguments: {} }, 'I am not asking you to undo the last agent change');
    rejected({ name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: true } }, 'I am not asking you to set the active layer visible');
    rejected({ name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'set-position', x: 12, y: 7 } }, 'I am not asking you to move the active layer position to x 12 and y 7');
    rejected({ name: 'gimpshop.apply_recipe', arguments: { recipe: recipeFor('oil-paint') } }, 'I am not asking you to apply Oil Paint to the whole image');
    rejected({ name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, 'No I want you to apply Sepia to the active layer');
    rejected({ name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, 'I cannot ask you to apply Sepia to the active layer');
    rejected({ name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, 'I refuse to apply Sepia to the active layer');
    rejected({ name: 'gimpshop.add_adjustment', arguments: { action: 'add', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 }, target: 'layer' } }, 'I decline to add a Vibrance adjustment to the active layer with vibrance 0.2');
    rejected({ name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'set-position', x: 12, y: 7 } }, 'I refuse to move the active layer position to x 12 and y 7');
    rejected({ name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', height: 600, width: 800 } }, 'I decline to resize the canvas to 800 by 600 anchored center');
    rejected({ name: 'gimpshop.revert_last_agent_change', arguments: {} }, 'I refuse to undo the last agent change');
    rejected({ name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: false } }, 'I refuse to hide the active layer');
    rejected({ name: 'gimpshop.apply_recipe', arguments: { recipe: recipeFor('oil-paint') } }, 'I forbid applying Oil Paint to the whole image');
  });

  it('rejects meta/help wording across every mutation family', () => {
    const active = { activeLayerHandle: 'layer-1' };
    const rejected = (call: unknown, goal: string) => expect(classifyAgentExecutionCall(call, options({ ...active, goal })).disposition).toBe('rejected');
    rejected({ name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, 'Explain how to apply Sepia to the active layer');
    rejected({ name: 'gimpshop.add_adjustment', arguments: { action: 'add', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 }, target: 'layer' } }, 'Tell me how to add a Vibrance adjustment to the active layer with vibrance 0.2');
    rejected({ name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'set-position', x: 12, y: 7 } }, 'Document how to move the active layer position to x 12 and y 7');
    rejected({ name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', height: 600, width: 800 } }, 'Example: resize the canvas to 800 by 600 anchored center');
    rejected({ name: 'gimpshop.revert_last_agent_change', arguments: {} }, 'Document how to undo the last agent change');
    rejected({ name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: false } }, 'Explain how to hide the active layer');
    rejected({ name: 'gimpshop.add_text_layer', arguments: { content: 'Sale' } }, 'Tell me how to add a text layer “Sale” at the default position');
    rejected({ name: 'gimpshop.apply_recipe', arguments: { recipe: recipeFor('oil-paint') } }, 'Tutorial: apply Oil Paint to the whole image');

    expect(classifyAgentExecutionCall({ name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, options({ ...active, goal: 'Please apply Sepia to the active layer.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_adjustment', arguments: { action: 'add', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 }, target: 'layer' } }, options({ ...active, goal: 'Inspect the image, then add a Vibrance adjustment to the active layer with vibrance 0.2.' }))).toMatchObject({ code: 'allowed_adjustment' });
    rejected({ name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, 'The manual says to apply Sepia to the active layer');
    rejected({ name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, 'A user can apply Sepia to the active layer');
    rejected({ name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, 'Quote: apply Sepia to the active layer');
    rejected({ name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, 'Explain why apply Sepia to the active layer');
  });

  it('rejects contradictory nonnumeric values for the same proposed field', () => {
    const active = { activeLayerHandle: 'layer-1' };
    expect(classifyAgentExecutionCall({ name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: true } }, options({ ...active, goal: 'Set the active layer visible. Set the active layer hidden.' }))).toMatchObject({ code: 'layer_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.set_layer_properties', arguments: { blendMode: 'multiply', layer: 'layer-1' } }, options({ ...active, goal: 'Set the active layer blend mode to Multiply. Set the active layer blend mode to Screen.' }))).toMatchObject({ code: 'layer_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_text_layer', arguments: { bold: true, content: 'Hello' } }, options({ ...active, goal: 'Add a text layer “Hello” with bold text and regular text at the default position.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_text_layer', arguments: { color: '#ff0000', content: 'Hello' } }, options({ ...active, goal: 'Add a text layer “Hello” using #ff0000 and #00ff00 at the default position.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: true } }, options({ ...active, goal: 'Set the active layer visible. Set the active layer invisible.' }))).toMatchObject({ code: 'layer_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_text_layer', arguments: { align: 'center', content: 'Hello' } }, options({ ...active, goal: 'Add a text layer “Hello” with centered alignment and left alignment at the default position.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
  });

  it('requires text styles and colors to be positive rather than comparative', () => {
    const active = { activeLayerHandle: 'layer-1' };
    const red = { name: 'gimpshop.add_text_layer', arguments: { color: '#ff0000', content: 'Hello' } };
    const regular = { name: 'gimpshop.add_text_layer', arguments: { bold: false, content: 'Hello' } };
    expect(classifyAgentExecutionCall(red, options({ ...active, goal: 'Add a text layer “Hello” at the default placement, using #0000ff instead of #ff0000.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall(regular, options({ ...active, goal: 'Add a text layer “Hello” at the default placement, with bold instead of regular.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall(red, options({ ...active, goal: 'Add a text layer “Hello” using #ff0000 at the default placement.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classifyAgentExecutionCall(regular, options({ ...active, goal: 'Add a text layer “Hello” with regular text at the default placement.' }))).toMatchObject({ code: 'allowed_recipe_action' });
  });

  it('uses deterministic text placement and a closed explicit named-color map', () => {
    const active = { activeLayerHandle: 'layer-1' };
    const fresh = { name: 'gimpshop.add_text_layer', arguments: { content: 'Fresh', fontSize: 48 } };
    expect(classifyAgentExecutionCall(fresh, options({ ...active, goal: 'Add a text layer “Fresh” at font size 48.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    const white = { name: 'gimpshop.add_text_layer', arguments: { color: '#ffffff', content: 'Fresh' } };
    expect(classifyAgentExecutionCall(white, options({ ...active, goal: 'Add a text layer “Fresh” in white.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    for (const goal of [
      'Add a text layer “Fresh” in black.',
      'Add a text layer “Fresh” in white and blue.',
      'Add a text layer “Fresh” in white instead of black.',
      'Add a text layer “Fresh” in teal.',
      'Add a text layer “Fresh” in white using #ffffff.',
    ]) expect(classifyAgentExecutionCall(white, options({ ...active, goal })).disposition).not.toBe('reversible-recipe-auto-executable');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_text_layer', arguments: { color: '#000000', content: 'Fresh' } }, options({ ...active, goal: 'Add a text layer “Fresh” in white.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall(white, options({ ...active, goal: 'Add a text layer “white” at the default position.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
  });

  it('requires every requested supported text option and rejects unrepresentable placement', () => {
    const active = { activeLayerHandle: 'layer-1' };
    const contentOnly = { name: 'gimpshop.add_text_layer', arguments: { content: 'Fresh' } };
    for (const goal of [
      'Add a text layer “Fresh” in white at font size 48.',
      'Add a text layer “Fresh” with centered alignment.',
      'Add a text layer “Fresh” with bold text.',
      'Add a text layer “Fresh” with italic text.',
      'Add a text layer “Fresh” in teal at top-right.',
    ]) expect(classifyAgentExecutionCall(contentOnly, options({ ...active, goal })).disposition).not.toBe('reversible-recipe-auto-executable');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_text_layer', arguments: { color: '#ffffff', content: 'Fresh', fontSize: 48 } }, options({ ...active, goal: 'Add a text layer “Fresh” in white at font size 48.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_text_layer', arguments: { content: 'Fresh' } }, options({ ...active, goal: 'Add a text layer “Fresh” at the top-right corner.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
  });

  it('accepts only closed text modifiers after the exact payload', () => {
    const active = { activeLayerHandle: 'layer-1' };
    const white = { name: 'gimpshop.add_text_layer', arguments: { color: '#ffffff', content: 'Fresh', fontSize: 48 } };
    expect(classifyAgentExecutionCall(white, options({ ...active, goal: 'Add a text layer “Fresh” in white at font size 48.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    for (const goal of [
      'Add a text layer “Fresh” with color teal.',
      'Add a text layer “Fresh” using teal text.',
      'Add a text layer “Fresh” near the top edge.',
      'Add a text layer “Fresh” centered on the canvas.',
    ]) expect(classifyAgentExecutionCall(white, options({ ...active, goal })).disposition).not.toBe('reversible-recipe-auto-executable');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_text_layer', arguments: { content: 'Fresh' } }, options({ ...active, goal: 'Inspect the image, then add a text layer “Fresh”.' }))).toMatchObject({ code: 'allowed_recipe_action' });
    for (const goal of [
      'Put it near the top edge, then add a text layer “Fresh”.',
      'Add a red text layer, then add a text layer “Fresh”.',
      'Add a text layer “Fresh”. Place it near the top edge.',
      'Add a text layer “Fresh”. Add another text layer “Second”.',
    ]) expect(classifyAgentExecutionCall({ name: 'gimpshop.add_text_layer', arguments: { content: 'Fresh' } }, options({ ...active, goal })).disposition).not.toBe('reversible-recipe-auto-executable');
  });

  it('requires a source delimiter after the exact quoted text payload', () => {
    const active = { activeLayerHandle: 'layer-1' };
    const contentOnly = { name: 'gimpshop.add_text_layer', arguments: { content: 'Fresh' } };
    const white = { name: 'gimpshop.add_text_layer', arguments: { color: '#ffffff', content: 'Fresh' } };
    const font = { name: 'gimpshop.add_text_layer', arguments: { content: 'Fresh', fontSize: 48 } };
    const cases: readonly [string, unknown][] = [
      ['Add a text layer “Fresh”in white.', contentOnly], ['Add a text layer “Fresh”with #ffffff.', contentOnly], ['Add a text layer “Fresh”font size 48.', contentOnly],
      ['Add a text layer “Fresh”in white.', white], ['Add a text layer “Fresh”with #ffffff.', white], ['Add a text layer “Fresh”font size 48.', font],
    ];
    for (const [goal, call] of cases) expect(classifyAgentExecutionCall(call, options({ ...active, goal }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
  });

  it('rejects text payloads containing command quote delimiters rather than spanning later clauses', () => {
    const active = { activeLayerHandle: 'layer-1' };
    const cases: readonly [string, string][] = [
      ['“Fresh” in white. Add a text layer “Other” at the default position.', 'Fresh” in white. Add a text layer “Other'],
      ['“Fresh” in teal. Add a text layer “Other” at the default position.', 'Fresh” in teal. Add a text layer “Other'],
      ['“Fresh” near the top edge. Add a text layer “Other” at the default position.', 'Fresh” near the top edge. Add a text layer “Other'],
      ['"Fresh" in white. Add a text layer "Other" at the default position.', 'Fresh" in white. Add a text layer "Other'],
      ['"Fresh" in teal. Add a text layer "Other" at the default position.', 'Fresh" in teal. Add a text layer "Other'],
      ['"Fresh" near the top edge. Add a text layer "Other" at the default position.', 'Fresh" near the top edge. Add a text layer "Other'],
    ];
    for (const [payload, content] of cases) {
      const goal = `Add a text layer ${payload}`;
      expect(classifyAgentExecutionCall(
        { name: 'gimpshop.add_text_layer', arguments: { content } },
        options({ ...active, goal }),
      )).toMatchObject({ code: 'recipe_action_goal_unproven' });
    }
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.add_text_layer', arguments: { color: '#ffffff', content: 'Fresh', fontSize: 48 } },
      options({ ...active, goal: 'Add a text layer “Fresh” in white at font size 48.' }),
    )).toMatchObject({ code: 'allowed_recipe_action' });
  });

  it('treats exactly one quoted text payload as data while keeping the instruction strict', () => {
    const active = { activeLayerHandle: 'layer-1' };
    for (const content of ['Sale or Draft', 'No Parking', 'Ready?']) {
      expect(classifyAgentExecutionCall(
        { name: 'gimpshop.add_text_layer', arguments: { content } },
        options({ ...active, goal: `Add a text layer “${content}” at the default position.` }),
      )).toMatchObject({ code: 'allowed_recipe_action' });
    }
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.add_text_layer', arguments: { content: 'Goodbye' } },
      options({ ...active, goal: 'Add a text layer “Hello” at the default position instead of “Goodbye”.' }),
    )).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.add_text_layer', arguments: { content: 'Sale' } },
      options({ ...active, goal: 'Add a text layer “Sale” or “Draft” at the default position.' }),
    )).toMatchObject({ code: 'recipe_action_goal_unproven' });
  });

  it('does not let comparative broad correction wording authorize a photo action', () => {
    for (const action of ['denoise', 'dehaze']) {
      expect(classifyAgentExecutionCall(
        { name: 'gimpshop.apply_recipe', arguments: { recipe: recipeFor(action) } },
        options({ goal: 'Reduce noise instead of haze in the whole photo.' }),
      )).toMatchObject({ code: 'recipe_goal_unproven' });
    }
  });

  it('requires a proposed numeric field to be unique across the whole goal', () => {
    const active = { activeLayerHandle: 'layer-1' };
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_adjustment', arguments: { action: 'add', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 }, target: 'layer' } }, options({ ...active, goal: 'Add a Vibrance adjustment to the active layer with vibrance 0.2. Vibrance 0.8.' }))).toMatchObject({ code: 'adjustment_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', opacityBps: 6000 } }, options({ ...active, goal: 'Set the active layer opacity to 60%. Opacity 50%.' }))).toMatchObject({ code: 'layer_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'set-position', x: 12, y: 7 } }, options({ ...active, goal: 'Move the active layer position to x 12 and y 7. X 14.' }))).toMatchObject({ code: 'transform_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'rotate', milliDegrees: 90_000 } }, options({ ...active, goal: 'Rotate the active layer to 90 degrees. Set rotation to 30 degrees.' }))).toMatchObject({ code: 'transform_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', height: 600, width: 800 } }, options({ goal: 'Resize the canvas to 800 by 600 anchored center. Width 1024 height 768.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.add_text_layer', arguments: { content: 'Hello', fontSize: 32 } }, options({ ...active, goal: 'Add a text layer “Hello” with font size 32 at the default position. Font size 64.' }))).toMatchObject({ code: 'recipe_action_goal_unproven' });
  });

  it('allows a fenced reversible local recipe and rejects an absent or stale fence', () => {
    const denoiseGoal = options({ goal: 'Reduce noise across the whole photo.' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.apply_recipe', arguments: { recipe } }, denoiseGoal).disposition).toBe('reversible-recipe-auto-executable');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.apply_recipe', arguments: { recipe } }, { ...denoiseGoal, basedOnStatus: null }).code).toBe('visual_check_required');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.apply_recipe', arguments: { recipe } }, { ...denoiseGoal, basedOnStatus: status('other') }).code).toBe('stale_document');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.apply_recipe', arguments: { recipe } }, { ...denoiseGoal, basedOnStatus: status('document-1', 3) }).code).toBe('stale_revision');
  });

  it('fails closed for whole-image actions unless one unlocked raster layer is the entire document', () => {
    const call = { name: 'gimpshop.apply_recipe', arguments: { recipe } };
    const goal = 'Reduce noise across the whole photo.';
    const expectScopeGap = (current: AutomationEditorStatus) => {
      expect(classifyAgentExecutionCall(call, options({ basedOnStatus: current, goal, status: current }))).toMatchObject({
        code: 'whole_image_scope_unavailable',
        disposition: 'capability-gap',
        message: 'Whole-image photo actions currently require a single raster layer.',
      });
    };

    expect(classifyAgentExecutionCall(call, options({ goal }))).toMatchObject({ code: 'allowed_reversible_recipe' });
    const layered = { ...status(), structure: { ...status().structure, layerCount: 2, visibleLayerCount: 2 } };
    expectScopeGap(layered);
    const grouped = { ...status(), structure: { ...status().structure, groupCount: 1, layerCount: 2, visibleLayerCount: 2 } };
    expectScopeGap(grouped);
    const adjustment = { ...status(), activeLayer: { ...status().activeLayer!, type: 'adjustment' as const } };
    expectScopeGap(adjustment);
    const locked = { ...status(), activeLayer: { ...status().activeLayer!, locked: true } };
    expectScopeGap(locked);
  });

  it('allows only a fenced, strict opaque layer-property mutation', () => {
    const call = { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', opacityBps: 4200 } };
    const layerGoal = options({ activeLayerHandle: 'layer-1', goal: 'Set the active layer opacity to 42%.' });
    expect(classifyAgentExecutionCall(call, layerGoal)).toMatchObject({ code: 'allowed_reversible_recipe', disposition: 'reversible-recipe-auto-executable' });
    expect(classifyAgentExecutionCall(call, { ...layerGoal, basedOnStatus: status('document-1', 3) }).code).toBe('stale_revision');
    expect(classifyAgentExecutionCall(call, options({ goal: 'Improve the image.' })).code).toBe('layer_goal_unproven');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1' } }, layerGoal).code).toBe('malformed_call');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', locked: false } }, layerGoal).code).toBe('malformed_call');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.set_layer_properties', arguments: { allowUi: true, layer: 'layer-1', visible: false } }, layerGoal).code).toBe('provider_authority_forbidden');
    for (const goal of [
      'Improve this group portrait.',
      'Make the hidden face visible.',
      'Enhance the visible subject.',
      'Adjust the active layer opacity to 42%.',
    ]) {
      expect(classifyAgentExecutionCall(
        { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: false } },
        options({ activeLayerHandle: 'layer-1', goal }),
      ).code).toBe('layer_goal_unproven');
    }
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: false } },
      options({ activeLayerHandle: 'layer-1', goal: 'Hide the active layer.' }),
    ).disposition).toBe('reversible-recipe-auto-executable');
    const nonPixelGoal = options({
      activeLayerHandle: 'layer-1',
      goal: 'Set active top layer to 60% opacity. Set active top layer blend mode to Multiply. Do not change pixels.',
    });
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.set_layer_properties', arguments: { blendMode: 'multiply', layer: 'layer-1', opacityBps: 6000 } },
      nonPixelGoal,
    )).toMatchObject({ code: 'allowed_reversible_recipe', disposition: 'reversible-recipe-auto-executable' });
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', opacityBps: 6000 } },
      options({ activeLayerHandle: 'layer-1', goal: 'Set the active layer to 60% opacity, but do not change opacity.' }),
    ).code).toBe('layer_goal_unproven');
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.set_layer_properties', arguments: { blendMode: 'multiply', layer: 'layer-1' } },
      options({ activeLayerHandle: 'layer-1', goal: 'Set the active layer blend mode to Multiply without changing blend mode.' }),
    ).code).toBe('layer_goal_unproven');
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-2', opacityBps: 4200 } },
      layerGoal,
    ).code).toBe('layer_goal_unproven');
  });

  it('requires independent affirmative, target-bound proof for each layer property', () => {
    const both = { name: 'gimpshop.set_layer_properties', arguments: { blendMode: 'multiply', layer: 'layer-1', visible: true } };
    const visibleOpacity = { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', opacityBps: 5000, visible: true } };
    const withActiveLayer = (goal: string) => options({ activeLayerHandle: 'layer-1', goal });

    expect(classifyAgentExecutionCall(both, withActiveLayer('Set the active layer visible. Should its blend mode be Multiply?'))).toMatchObject({ code: 'layer_goal_unproven' });
    expect(classifyAgentExecutionCall(visibleOpacity, withActiveLayer('Set the active layer visible. Should opacity be 50%?'))).toMatchObject({ code: 'layer_goal_unproven' });
    expect(classifyAgentExecutionCall(both, withActiveLayer('Set the active layer visible and Multiply.'))).toMatchObject({ code: 'layer_goal_unproven' });
    expect(classifyAgentExecutionCall(visibleOpacity, withActiveLayer('Set the active layer visible. Set its opacity to 50%.'))).toMatchObject({ code: 'layer_goal_unproven' });
    expect(classifyAgentExecutionCall(both, withActiveLayer('Do not set the active layer visible. Set the active layer blend mode to Multiply.'))).toMatchObject({ code: 'layer_goal_unproven' });
    expect(classifyAgentExecutionCall(both, withActiveLayer('If the active layer is visible, set the active layer blend mode to Multiply.'))).toMatchObject({ code: 'layer_goal_unproven' });
    expect(classifyAgentExecutionCall(visibleOpacity, withActiveLayer('Set the active layer visible. The prior opacity was 50%.'))).toMatchObject({ code: 'layer_goal_unproven' });

    expect(classifyAgentExecutionCall(both, withActiveLayer('Set the active layer visible. Set the active layer blend mode to Multiply. Do not change pixels.'))).toMatchObject({
      code: 'allowed_reversible_recipe', disposition: 'reversible-recipe-auto-executable',
    });
    expect(classifyAgentExecutionCall(visibleOpacity, withActiveLayer('Set the active layer visible. Set the active layer opacity to 50%.'))).toMatchObject({
      code: 'allowed_reversible_recipe', disposition: 'reversible-recipe-auto-executable',
    });
  });

  it('requires review for spatial photo actions and rejects unsafe recipe steps', () => {
    expect(classifyAgentExecutionCall({ name: 'gimpshop.apply_recipe', arguments: { recipe: recipeFor('content-aware-fill') } }, options()).disposition).toBe('local-region-review-required');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.apply_recipe', arguments: { recipe: { steps: [{ export: { fileSuffix: 'safe', format: 'png', quality: 1 }, type: 'export' }] } } }, options()).code).toBe('recipe_invalid');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.apply_recipe', arguments: { recipe: { steps: [{ action: 'denoise', type: 'apply-photo-action' }, { action: 'equalize', type: 'apply-photo-action' }] } } }, options()).code).toBe('recipe_invalid');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.apply_recipe', arguments: { recipe: { steps: [{ text: { content: 'Safe local title' }, type: 'add-text-layer' }] } } }, options()).code).toBe('recipe_invalid');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.apply_recipe', arguments: { recipe: { steps: [{ anchor: 'center', height: 80, type: 'resize-canvas', width: 80 }] } } }, options()).code).toBe('recipe_invalid');
  });

  it('never invokes a stateful inherited toJSON and binds policy to the requested action', () => {
    const original = Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON');
    let calls = 0;
    Object.defineProperty(Object.prototype, 'toJSON', {
      configurable: true,
      value() {
        calls += 1;
        return { recipe: recipeFor(calls % 2 === 0 ? 'denoise' : 'oil-paint') };
      },
    });
    try {
      const policy = classifyAgentExecutionCall(
        { name: 'gimpshop.apply_recipe', arguments: { recipe: recipeFor('denoise') } },
        options({ goal: 'Reduce noise across the whole photo.' }),
      );
      expect(policy).toMatchObject({ code: 'allowed_reversible_recipe', disposition: 'reversible-recipe-auto-executable' });
      expect(policy.photoAction?.action).toBe('denoise');
      expect(policy.photoAction?.recipe.steps).toEqual([{ action: 'denoise', type: 'apply-photo-action' }]);
      expect(calls).toBe(0);
    } finally {
      if (original) Object.defineProperty(Object.prototype, 'toJSON', original);
      else delete (Object.prototype as { toJSON?: unknown }).toJSON;
    }
  });

  it('uses the local goal only as a deny-only spatial gate', () => {
    const spatialGoal = options({ goal: 'Remove all red logos or text from the background.' });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.apply_recipe', arguments: { recipe } }, spatialGoal)).toMatchObject({
      code: 'local_region_review_required',
      disposition: 'local-region-review-required',
    });
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: false } },
      spatialGoal,
    ).disposition).toBe('local-region-review-required');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.get_status', arguments: {} }, spatialGoal).disposition).toBe('read-only-auto-executable');
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.apply_recipe', arguments: { recipe } },
      options({ goal: 'Remove noise from the entire photo.' }),
    ).disposition).toBe('reversible-recipe-auto-executable');
    for (const goal of [
      'Redact license plates.',
      'Cover the watermark.',
      'Hide the logo.',
      'Obscure faces.',
      'Pixelate people.',
      'Remove the background.',
      'Crop out the person on the left.',
      'Make the watermark disappear.',
      'Remove all red branding.',
      'Remove all red emblems.',
      'Erase the writing on the wall.',
      'Take the branding off the backdrop.',
      'Eliminar todos los logotipos rojos del fondo.',
      'Elimina los logotipos rojos del fondo.',
      'Supprimer tous les logos rouges de l’arrière-plan.',
      'Efface les légendes de l’arrière-plan.',
      'Alle roten Logos aus dem Hintergrund entfernen.',
      'Entferne die Graffiti vom Hintergrund.',
      '背景から赤いロゴをすべて削除する。',
      'Удалить все красные логотипы с фона.',
      'Удали подпись с фона.',
      'Wipe the caption from the backdrop.',
      'Scrub graffiti from the wall.',
      'Make every logo invisible.',
      'Get rid of the red logos in the background.',
      'Strip the watermark from the corner.',
    ]) {
      expect(agentGoalRequiresLocalRegionReview(goal)).toBe(true);
    }
    for (const goal of [
      'Do not remove the logo.', 'Never blur faces.', 'Remove no logos.',
      'Make a logo.', 'Explain watermarks.', 'Correct the global color balance.',
    ]) {
      expect(agentGoalRequiresLocalRegionReview(goal)).toBe(false);
    }
  });

  it('fails closed when an otherwise global visual treatment carries a region qualifier', () => {
    const apply = (goal: string) => classifyAgentExecutionCall(
      { name: 'gimpshop.apply_recipe', arguments: { recipe: recipeFor('oil-paint') } }, options({ goal }),
    );
    const applyAction = (action: string, goal: string) => classifyAgentExecutionCall(
      { name: 'gimpshop.apply_recipe', arguments: { recipe: recipeFor(action) } }, options({ goal }),
    );
    for (const goal of [
      'Apply Oil Paint only to the background.',
      'Apply Oil Paint only to the logo.',
      'Apply Oil Paint only to the logo.',
      'Apply denoise in the text region.',
      'Apply Oil Paint around the subject.',
      'Apply Oil Paint on the selection.',
      'Apply Oil Paint to the whole photo, but only on the background.',
      'Apply Oil Paint to the sky.',
      'Apply Oil Paint to the foreground.',
      'Apply Oil Paint to hair.',
      'Apply Oil Paint to the left half.',
      'Apply Oil Paint just to the jacket.',
      'Apply Oil Paint exclusively to the upper third.',
      'Apply Oil Paint around clouds.',
      'Apply Oil Paint for the sky.',
      'Apply Oil Paint at the jacket.',
      'Apply Oil Paint throughout the clouds.',
      'Apply Oil Paint onto the hair.',
      'Apply Oil Paint toward the sky.',
      'Apply Oil Paint beneath the jacket.',
      'Apply Oil Paint above the clouds.',
      'Apply Oil Paint beside the hair.',
      'Apply Oil Paint to the whole photo but only to the sky.',
    ]) expect(apply(goal)).toMatchObject({ code: 'local_region_review_required', disposition: 'local-region-review-required' });
    expect(applyAction('denoise', 'Apply denoise only to the logo.')).toMatchObject({ code: 'local_region_review_required' });
    expect(applyAction('denoise', 'Apply denoise to the sky.')).toMatchObject({ code: 'local_region_review_required' });
    for (const goal of [
      'Apply Oil Paint to the whole photo.',
      'Apply Oil Paint to this image.',
      'Apply Oil Paint to the photo.',
    ]) expect(apply(goal)).toMatchObject({ code: 'allowed_reversible_recipe' });
    expect(applyAction('denoise', 'Reduce noise across the photo.')).toMatchObject({ code: 'allowed_reversible_recipe' });
    expect(applyAction('median-denoise', 'Fix grain in this image.')).toMatchObject({ code: 'allowed_reversible_recipe' });
    expect(applyAction('equalize', 'Correct overall exposure and contrast.')).toMatchObject({ code: 'allowed_reversible_recipe' });

    const effect = { name: 'gimpshop.manage_effect', arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' } };
    expect(classifyAgentExecutionCall(effect, options({ activeLayerHandle: 'layer-1', goal: 'Add Gaussian Blur only to the logo on the active layer with radius 2 pixels.' }))).toMatchObject({ code: 'local_region_review_required' });
    const look = { name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'matte-fade' } };
    expect(classifyAgentExecutionCall(look, options({ activeLayerHandle: 'layer-1', goal: 'Apply Matte Fade only to the background.' }))).toMatchObject({ code: 'local_region_review_required' });

    const properties = { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: false } };
    expect(classifyAgentExecutionCall(properties, options({ activeLayerHandle: 'layer-1', goal: 'Hide the active layer.' }))).toMatchObject({ code: 'allowed_reversible_recipe' });
  });

  it('routes residual regional scope on every visual mutation family to local review', () => {
    const classify = (call: unknown, goal: string) => classifyAgentExecutionCall(call, options({ activeLayerHandle: 'layer-1', goal }));
    const effect = (op: string, params: Record<string, number>, goal: string) => classify(
      { name: 'gimpshop.manage_effect', arguments: { action: 'add', layer: 'layer-1', op, params, target: 'layer' } }, goal,
    );
    for (const [op, params, goal] of [
      ['gaussian-blur', { stdDevX: 8, stdDevY: 8 }, 'Add Gaussian Blur effect to the active layer with radius 8 pixels for the sky.'],
      ['oil-paint', { radius: 4 }, 'Add an Oil Paint effect to the active layer for the sky with radius 4.'],
      ['brightness-contrast', { brightness: .2, contrast: .6 }, 'Add a Brightness Contrast effect to the active layer for the jacket with brightness 0.2 and contrast 0.6.'],
      ['threshold', { low: .2, high: .8 }, 'Add a Threshold effect to the active layer throughout the clouds with low 0.2 and high 0.8.'],
      ['gaussian-blur', { stdDevX: 2, stdDevY: 2 }, 'Add Gaussian Blur effect for the sky to the active layer with radius 2 pixels.'],
      ['oil-paint', { radius: 4 }, 'Add an Oil Paint effect for the sky to the active layer with radius 4.'],
      ['brightness-contrast', { brightness: .2, contrast: .6 }, 'Add a Brightness Contrast effect for the sky to the active layer with brightness 0.2 and contrast 0.6.'],
      ['threshold', { low: .2, high: .8 }, 'Add a Threshold effect for the sky to the active layer with low 0.2 and high 0.8.'],
    ] as const) expect(effect(op, params, goal), op).toMatchObject({ code: 'local_region_review_required' });
    expect(classify({ name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'matte-fade' } }, 'Apply Matte Fade to the active layer for the sky.')).toMatchObject({ code: 'local_region_review_required' });
    expect(classify({ name: 'gimpshop.add_adjustment', arguments: { action: 'add', layer: 'layer-1', op: 'vibrance', params: { vibrance: .2 }, target: 'layer' } }, 'Add a Vibrance adjustment to the active layer for the sky with vibrance 0.2.')).toMatchObject({ code: 'local_region_review_required' });
    expect(classify({ name: 'gimpshop.add_adjustment', arguments: { action: 'add', layer: 'layer-1', op: 'vibrance', params: { vibrance: .2 }, target: 'layer' } }, 'Add a Vibrance adjustment for the sky to the active layer with vibrance 0.2.')).toMatchObject({ code: 'local_region_review_required' });
    expect(classify({ name: 'gimpshop.manage_layer_stack', arguments: { action: 'apply-style-preset', layer: 'layer-1', presetId: 'neon' } }, 'Apply Neon style to the active layer toward the hair.')).toMatchObject({ code: 'local_region_review_required' });
    expect(classify({ name: 'gimpshop.transform_raster_layer', arguments: { layer: 'layer-1', operation: 'flip-horizontal' } }, 'Flip the active layer horizontally beneath the sky.')).toMatchObject({ code: 'local_region_review_required' });
    expect(effect('gaussian-blur', { stdDevX: 8, stdDevY: 8 }, 'Add Gaussian Blur effect to the active layer with radius 8 pixels.')).toMatchObject({ code: 'allowed_effect' });
  });

  it('rejects an unrelated global mutation when the goal does not prove a whole-image action', () => {
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.apply_recipe', arguments: { recipe } },
      options({ goal: 'Supprimer tous les logos rouges de l’arrière-plan.' }),
    ).code).toBe('local_region_review_required');
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.apply_recipe', arguments: { recipe } },
      options({ goal: 'Retouch the subject carefully.' }),
    ).code).toBe('local_region_review_required');
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.apply_recipe', arguments: { recipe } },
      options({ goal: 'Denoise the whole photo.' }),
    ).disposition).toBe('reversible-recipe-auto-executable');
  });

  it('requires a positive, relevant goal for each whole-image action family', () => {
    const apply = (action: string, goal: string) => classifyAgentExecutionCall(
      { name: 'gimpshop.apply_recipe', arguments: { recipe: recipeFor(action) } },
      options({ goal }),
    );

    for (const goal of [
      'Use Oil Paint on the whole photo.',
      'Apply an oil paint effect to this image.',
      'Add Oil Paint to the photo.',
      'Oil Paint the photo.',
    ]) {
      expect(apply('oil-paint', goal).disposition).toBe('reversible-recipe-auto-executable');
    }
    for (const goal of [
      'Do not use Oil Paint.',
      'Avoid any oil paint.',
      'Do not ever use oil paint.',
      'Please don’t apply an oil paint effect.',
      'Please do not apply an oil paint effect.',
      'I do not want any oil paint.',
      'Oil paint looks bad.',
      'Is oil paint already applied?',
      'Explain oil paint.',
      'I dislike oil paint.',
    ]) {
      expect(apply('oil-paint', goal)).toMatchObject({ code: 'recipe_goal_unproven', disposition: 'rejected' });
    }
    expect(apply('pixel-sort', 'Avoid Pixel Sort.')).toMatchObject({ code: 'recipe_goal_unproven', disposition: 'rejected' });
    expect(apply('low-poly', 'Improve the overall photo.')).toMatchObject({ code: 'recipe_goal_unproven', disposition: 'rejected' });
    expect(apply('canny-edges', 'Enhance the whole image.')).toMatchObject({ code: 'recipe_goal_unproven', disposition: 'rejected' });
    expect(apply('adaptive-equalize', 'Correct the overall photo exposure and contrast.').disposition).toBe('reversible-recipe-auto-executable');
    expect(apply('retinex', 'Improve the entire picture lighting and dynamic range.').disposition).toBe('reversible-recipe-auto-executable');
    for (const [action, goal] of [
      ['denoise', 'Reduce noise across the photo.'],
      ['median-denoise', 'Fix grain in this image.'],
      ['total-variation-denoise', 'Improve the noisy photo.'],
      ['dehaze', 'Remove haze from the entire image.'],
      ['equalize', 'Correct overall exposure and contrast.'],
    ]) {
      expect(apply(action, goal).disposition).toBe('reversible-recipe-auto-executable');
    }
    for (const [action, goal] of [
      ['denoise', 'Improve the overall photo.'],
      ['denoise', 'Explain image noise.'],
      ['denoise', 'Do not reduce noise.'],
      ['dehaze', 'Why is there haze in this photo?'],
      ['dehaze', 'Avoid changing the haze.'],
      ['equalize', 'Avoid changing the exposure.'],
    ]) {
      expect(apply(action, goal)).toMatchObject({ code: 'recipe_goal_unproven', disposition: 'rejected' });
    }
  });

  it('rejects removed generic editor-command calls', () => {
    expect(classifyAgentExecutionCall({ name: 'gimpshop.list_editor_commands', arguments: {} }, options()).code).toBe('capability_gap');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.preview_editor_command', arguments: { id: 'editor.view.guides' } }, options()).code).toBe('capability_gap');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.run_editor_command', arguments: { id: 'editor.view.guides' } }, options()).code).toBe('capability_gap');
  });

  it('rejects provider authority, unknown and malformed calls', () => {
    expect(classifyAgentExecutionCall({ name: 'gimpshop.run_editor_command', arguments: { allowUi: true, id: 'editor.view.guides' } }, options()).code).toBe('provider_authority_forbidden');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.run_project_batch', arguments: {} }, options()).disposition).toBe('capability-gap');
    expect(classifyAgentExecutionCall({ name: 12, arguments: {} }, options()).code).toBe('malformed_call');
  });

  it('recognizes explicit completion without granting an execution capability', () => {
    expect(classifyAgentExecutionCall({ name: 'gimpshop_complete', arguments: {} }, options())).toMatchObject({ code: 'completion', disposition: 'completion' });
  });

  it('rejects narration keys inside arguments so display text can never become authority', () => {
    expect(classifyAgentExecutionCall({ name: 'gimpshop.manage_selection', arguments: { intent: 'Select everything', operation: 'select-all' } }, options({ goal: 'Select all.' }))).toMatchObject({
      code: 'narration_not_authority', disposition: 'rejected',
    });
    expect(classifyAgentExecutionCall({ name: 'gimpshop.get_status', arguments: { expectation: '{"ok":true}' } }, options()).code).toBe('narration_not_authority');
    expect(classifyAgentExecutionCall({ name: 'gimpshop.get_status', arguments: {} }, options()).code).toBe('allowed_read');
  });

  it('gates operator feedback on consent, plain bounded text, and the unchanged turn budget', () => {
    const budget = { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 };
    const feedback = { consentAcknowledged: true, text: 'Try a smaller change and keep the sky untouched.' };
    const allowed = classifyAgentOperatorFeedbackTurnV1(feedback, { budget, turnsUsed: 3 });
    expect(allowed).toMatchObject({ code: 'allowed_operator_feedback', disposition: 'feedback-turn-allowed' });
    expect(allowed.feedback?.text).toBe(feedback.text);
    expect(classifyAgentOperatorFeedbackTurnV1({ ...feedback, consentAcknowledged: false }, { budget, turnsUsed: 3 })).toMatchObject({
      code: 'feedback_consent_required', disposition: 'rejected', feedback: null,
    });
    expect(classifyAgentOperatorFeedbackTurnV1({ text: feedback.text }, { budget, turnsUsed: 3 }).code).toBe('feedback_consent_required');
    expect(classifyAgentOperatorFeedbackTurnV1('just a string', { budget, turnsUsed: 3 }).code).toBe('feedback_invalid');
    expect(classifyAgentOperatorFeedbackTurnV1({ ...feedback, text: 'a'.repeat(501) }, { budget, turnsUsed: 3 }).code).toBe('feedback_invalid');
    expect(classifyAgentOperatorFeedbackTurnV1({ ...feedback, text: '   ' }, { budget, turnsUsed: 3 }).code).toBe('feedback_invalid');
    // Feedback consumes an ordinary provider turn: a run at its turn budget
    // stays exhausted even for perfectly consented feedback.
    expect(classifyAgentOperatorFeedbackTurnV1(feedback, { budget, turnsUsed: 8 }).code).toBe('feedback_turn_budget_exhausted');
    expect(classifyAgentOperatorFeedbackTurnV1(feedback, { budget, turnsUsed: -1 }).code).toBe('feedback_turn_budget_exhausted');
  });

  it('requires a receipt to prove the exact document revision transition', () => {
    expect(validateAgentExecutionReceipt({ documentId: 'document-1', mutation: true, revisionAfter: 5, revisionBefore: 4 }, { documentId: 'document-1', mutation: true, revisionBefore: 4 }).code).toBe('allowed_reversible_recipe');
    expect(validateAgentExecutionReceipt({ documentId: 'other', mutation: true, revisionAfter: 5, revisionBefore: 4 }, { documentId: 'document-1', mutation: true, revisionBefore: 4 }).code).toBe('receipt_document_mismatch');
    expect(validateAgentExecutionReceipt({ documentId: 'document-1', mutation: true, revisionAfter: 4, revisionBefore: 4 }, { documentId: 'document-1', mutation: true, revisionBefore: 4 }).code).toBe('receipt_mutation_unproven');
    expect(validateAgentExecutionReceipt({ documentId: 'document-1', mutation: true, revisionAfter: 6, revisionBefore: 4 }, { documentId: 'document-1', mutation: true, revisionBefore: 4 }).code).toBe('receipt_mutation_unproven');
    expect(validateAgentExecutionReceipt({ documentId: 'document-1', mutation: false, revisionAfter: 4, revisionBefore: 4 }, { documentId: 'document-1', mutation: true, revisionBefore: 4 }).code).toBe('receipt_read_not_mutation');
  });
});

/**
 * CR7 / ADR 0073 — the reviewed-region exception at the two conditioned sites.
 *
 * A spatial goal ("brighten just the sky") normally diverts to Local Region
 * Review at `goalRequiresLocalRegionReview`, and a layer-target treatment word
 * diverts again at `goalRequestsVisualTreatmentReview`. Both keep doing that
 * for every call that is not this exact composite; these cases pin what "this
 * exact composite" means, and — the point of criterion 11 — that the plan
 * marker alone never means it.
 */
describe('the reviewed-region adjustment exception', () => {
  // A goal the shipped preflight already diverts today (action + target in
  // one clause), so these cases are about the exception, never about the
  // predicate's own vocabulary.
  const SPATIAL_GOAL = 'Blur the background and raise exposure by 0.4.';

  /**
   * The step proof the run loop supplies for a compiled CR7 plan.
   *
   * ADR 0021's ordinary approved-plan hook: without it, `:1527` falls through
   * to `goalExplicitlyAllowsAdjustment`, which refuses every live selection
   * and is deliberately left byte-unchanged by this lane.
   */
  const APPROVED_STEP = Object.freeze({
    tool: 'gimpshop.add_adjustment' as const,
    targetKind: 'active-layer' as const,
    operation: 'exposure',
  });

  const REVIEWED_ADJUSTMENT: AgentAddAdjustmentV1 = Object.freeze({
    action: 'add' as const,
    target: 'layer' as const,
    layer: 'layer-1',
    op: 'exposure' as const,
    params: Object.freeze({ exposure: 0.4 }),
  });

  const CALL = {
    name: 'gimpshop.add_adjustment',
    arguments: { action: 'add', target: 'layer', layer: 'layer-1', op: 'exposure', params: { exposure: 0.4 } },
  };

  function mintedPlan(
    adjustment: AgentAddAdjustmentV1 = REVIEWED_ADJUSTMENT,
  ): SelectionScopedAdjustmentPlanV1 {
    const plan = buildSelectionScopedAdjustmentPlanV1({
      documentId: 'document-1',
      basedOnRevision: 4,
      canvasGeneration: 1,
      activeLayerHandle: 'layer-1',
      selection: { width: 100, height: 100, digest: 'a8:100x100:10000:1:2', coverageBps: 2500, provenance: 'lasso' },
      adjustment,
    });
    expect(plan).not.toBeNull();
    return plan!;
  }

  it('still diverts the spatial goal with no plan and no source, exactly as today', () => {
    expect(classifyAgentExecutionCall(CALL, options({ goal: SPATIAL_GOAL, approvedPlanStep: APPROVED_STEP })).code).toBe('local_region_review_required');
  });

  it('admits the composite only when the live source and the minted plan agree', () => {
    expect(classifyAgentExecutionCall(CALL, options({
      goal: SPATIAL_GOAL,
      approvedPlanStep: APPROVED_STEP,
      runSource: 'local-planner',
      selectionScopedAdjustmentPlan: mintedPlan(),
    }))).toMatchObject({ code: 'allowed_adjustment', disposition: 'reversible-recipe-auto-executable' });
  });

  it('the keyless fence is a live read, not a literal: a plan alone never suffices', () => {
    // The companion build's default. The plan is real, minted, and matches;
    // only the seat is wrong, and that alone must divert.
    for (const runSource of ['gemini', 'openai-browser', 'gemini-browser'] as const) {
      expect(classifyAgentExecutionCall(CALL, options({
        goal: SPATIAL_GOAL,
        approvedPlanStep: APPROVED_STEP,
        runSource,
        selectionScopedAdjustmentPlan: mintedPlan(),
      })).code, runSource).toBe('local_region_review_required');
    }
    // Omitting the source diverts too: absent is not keyless.
    expect(classifyAgentExecutionCall(CALL, options({
      goal: SPATIAL_GOAL,
      approvedPlanStep: APPROVED_STEP,
      selectionScopedAdjustmentPlan: mintedPlan(),
    })).code).toBe('local_region_review_required');
  });

  it('refuses a plan this process did not mint, however well shaped', () => {
    const real = mintedPlan();
    for (const plan of [JSON.parse(JSON.stringify(real)), { ...real }, structuredClone(real), null, 'plan']) {
      expect(classifyAgentExecutionCall(CALL, options({
        goal: SPATIAL_GOAL,
        approvedPlanStep: APPROVED_STEP,
        runSource: 'local-planner',
        selectionScopedAdjustmentPlan: plan,
      })).code).toBe('local_region_review_required');
    }
  });

  it('admits only the exact adjustment the plan was compiled for', () => {
    // A plan for a different operation, and a plan for a different value.
    const variants: readonly AgentAddAdjustmentV1[] = [
      { ...REVIEWED_ADJUSTMENT, op: 'vibrance', params: { vibrance: 0.4 } },
      { ...REVIEWED_ADJUSTMENT, params: { exposure: 0.9 } },
    ];
    for (const adjustment of variants) {
      expect(classifyAgentExecutionCall(CALL, options({
        goal: SPATIAL_GOAL,
        approvedPlanStep: APPROVED_STEP,
        runSource: 'local-planner',
        selectionScopedAdjustmentPlan: mintedPlan(adjustment),
      })).code).toBe('local_region_review_required');
    }
  });

  it('never lets the exception reach another tool', () => {
    // The same options, on the calls the composite must never unblock.
    const reviewed = {
      goal: SPATIAL_GOAL,
      approvedPlanStep: APPROVED_STEP,
      runSource: 'local-planner' as const,
      selectionScopedAdjustmentPlan: mintedPlan(),
    };
    expect(classifyAgentExecutionCall({
      name: 'gimpshop.manage_effect',
      arguments: { action: 'add', target: 'layer', layer: 'layer-1', op: 'gaussian-blur', params: { radius: 4 } },
    }, options(reviewed)).disposition).not.toBe('reversible-recipe-auto-executable');
    expect(classifyAgentExecutionCall({
      name: 'gimpshop.manage_layer_mask',
      arguments: { operation: 'add-mask-from-selection' },
    }, options(reviewed)).disposition).not.toBe('reversible-recipe-auto-executable');
    expect(classifyAgentExecutionCall({
      name: 'gimpshop.manage_layer_stack',
      arguments: { action: 'add-layer', name: 'New' },
    }, options(reviewed)).disposition).not.toBe('reversible-recipe-auto-executable');
  });

  it('leaves a malformed call refusing exactly as it does today', () => {
    const malformed = { name: 'gimpshop.add_adjustment', arguments: { action: 'add', target: 'layer', layer: 'layer-1', op: 'exposure', params: { exposure: 0.4 }, extra: true } };
    // Under a spatial goal the divert still wins the race, plan or no plan.
    expect(classifyAgentExecutionCall(malformed, options({ goal: SPATIAL_GOAL, approvedPlanStep: APPROVED_STEP })).code).toBe('local_region_review_required');
    expect(classifyAgentExecutionCall(malformed, options({
      goal: SPATIAL_GOAL,
      approvedPlanStep: APPROVED_STEP,
      runSource: 'local-planner',
      selectionScopedAdjustmentPlan: mintedPlan(),
    })).code).toBe('local_region_review_required');
    // Without a spatial goal, it is still a malformed call.
    expect(classifyAgentExecutionCall(malformed, options()).code).toBe('malformed_call');
  });
});

/**
 * CR3d / ADR 0069 — `operatorReleasedProposal`, the one term it replaces, and
 * the four fences around it.
 *
 * The whole authority increase is this: on the keyless seat, a magnitude the
 * operator released with their own hand over the displayed speculative frame
 * may stand in for the literal number the goal text would otherwise have to
 * carry. Everything else about the call is proved exactly as before, and every
 * one of these cases is about a way that could go wrong rather than about the
 * happy path alone.
 */
describe('the operator-released magnitude', () => {
  const DOCUMENT_ID = 'document-1';
  /** The goal the keyless planner proposed from: it names the field and a value. */
  const GOAL = 'Set the active layer opacity to 50%.';

  function previewRequest(opacityBps: number): ProposalPreviewableRequestV1 {
    return {
      family: 'set-layer-properties',
      layerBinding: { documentId: DOCUMENT_ID, revision: 4, handle: 'layer-1' },
      proposal: { layer: 'layer-1', opacityBps },
    };
  }

  function documentFixture(): Document {
    const layer = createRasterLayer({ id: 'layer-1', name: 'Photo', width: 20, height: 20 });
    const document = createDocument({
      id: DOCUMENT_ID, name: 'Photo', width: 20, height: 20, layers: [layer], activeLayerId: layer.id,
    });
    document.revision = 4;
    return document;
  }

  async function derivedAt(permille: number) {
    const derivation = await deriveProposalStrengthVariants(
      previewRequest(5_000),
      { strengthsPermille: [permille] },
    );
    if (derivation.code !== 'derived') throw new Error(`expected derived, got ${derivation.code}`);
    return derivation.variants[0]!;
  }

  /**
   * One real token, minted and consumed through the shipped module — never a
   * hand-built object. A test that forged the token would be pinning the
   * policy's opinion of a shape rather than of an authority.
   */
  async function releasedToken(permille = 1_200) {
    const document = documentFixture();
    const frameProof = Object.freeze({ lease: 'frame-1' });
    const sourceFingerprint = await fingerprintProposalStrengthSourceV2(previewRequest(5_000));
    if (sourceFingerprint === null) throw new Error('expected a source fingerprint');
    const released = await derivedAt(permille);
    const minted = await mintAgentProposalStrengthReleaseV1({
      source: 'local-planner',
      family: 'set-layer-properties',
      authority: { kind: 'unplanned-keyless' },
      runId: 'run-1',
      actionId: 'action-1',
      documentId: DOCUMENT_ID,
      expectedDocument: document,
      expectedRevision: 4,
      documentGeneration: 7,
      sourceProposal: previewRequest(5_000).proposal,
      sourceProposalFingerprint: sourceFingerprint,
      releasedProposal: released.proposal,
      releasedProposalFingerprint: released.fingerprint,
      strengthPermille: permille,
      displayedFrameProof: frameProof,
      displayedFrameLive: true,
    });
    if (!minted.ok) throw new Error(`expected a token, got ${minted.code}`);
    return { document, frameProof, released, sourceFingerprint, token: minted.release };
  }

  function consume(subject: Awaited<ReturnType<typeof releasedToken>>, source = 'local-planner') {
    return consumeAgentProposalStrengthReleaseV1({
      token: subject.token,
      source,
      runId: 'run-1',
      actionId: 'action-1',
      documentId: DOCUMENT_ID,
      currentDocument: subject.document,
      currentRevision: 4,
      documentGeneration: 7,
      approvedProposal: subject.released.proposal,
      sourceProposalFingerprint: subject.sourceFingerprint,
      displayedFrameProof: subject.frameProof,
    });
  }

  function callFor(proposal: unknown) {
    return { name: 'gimpshop.set_layer_properties', arguments: proposal };
  }

  it('refuses the released value exactly as today when no release is supplied', async () => {
    const subject = await releasedToken();
    // 40% is a real, parser-valid, clamped proposal that the goal ("…to 50%.")
    // does not bind. This is the shipped refusal, unchanged.
    expect(classifyAgentExecutionCall(callFor(subject.released.proposal), options({
      activeLayerHandle: 'layer-1',
      goal: GOAL,
      runSource: 'local-planner',
    })).code).toBe('layer_goal_unproven');
  });

  it('admits exactly the consumed release, on the keyless seat, for exactly those args', async () => {
    const subject = await releasedToken();
    expect(consume(subject).ok).toBe(true);
    expect(classifyAgentExecutionCall(callFor(subject.released.proposal), options({
      activeLayerHandle: 'layer-1',
      goal: GOAL,
      runSource: 'local-planner',
      operatorReleasedProposal: subject.token,
    }))).toMatchObject({ code: 'allowed_reversible_recipe', disposition: 'reversible-recipe-auto-executable' });
  });

  it('refuses a released value on every provider seat', async () => {
    const subject = await releasedToken();
    expect(consume(subject).ok).toBe(true);
    // The token is genuine and consumed; only the seat is wrong. ADR 0069 is
    // keyless-only, and this is the sentence that says so in the policy.
    for (const runSource of ['gemini', 'openai-browser', 'gemini-browser'] as const) {
      expect(classifyAgentExecutionCall(callFor(subject.released.proposal), options({
        activeLayerHandle: 'layer-1',
        goal: GOAL,
        runSource,
        operatorReleasedProposal: subject.token,
      })).code, runSource).toBe('layer_goal_unproven');
    }
    // And with no live source at all — the option must never be self-sufficient.
    expect(classifyAgentExecutionCall(callFor(subject.released.proposal), options({
      activeLayerHandle: 'layer-1',
      goal: GOAL,
      operatorReleasedProposal: subject.token,
    })).code).toBe('layer_goal_unproven');
  });

  it('refuses a neighbouring value, a copied literal, and a token that was never consumed', async () => {
    const subject = await releasedToken();
    // Never consumed: the run loop has proved no identity, document or frame.
    expect(classifyAgentExecutionCall(callFor(subject.released.proposal), options({
      activeLayerHandle: 'layer-1',
      goal: GOAL,
      runSource: 'local-planner',
      operatorReleasedProposal: subject.token,
    })).code).toBe('layer_goal_unproven');
    expect(consume(subject).ok).toBe(true);
    // One basis point away is a different concrete proposal.
    const parsed = subject.released.proposal as { layer: string; opacityBps: number };
    expect(classifyAgentExecutionCall(callFor({ ...parsed, opacityBps: parsed.opacityBps + 1 }), options({
      activeLayerHandle: 'layer-1',
      goal: GOAL,
      runSource: 'local-planner',
      operatorReleasedProposal: subject.token,
    })).code).toBe('layer_goal_unproven');
    // A field-for-field copy is not a token.
    expect(classifyAgentExecutionCall(callFor(subject.released.proposal), options({
      activeLayerHandle: 'layer-1',
      goal: GOAL,
      runSource: 'local-planner',
      operatorReleasedProposal: { ...subject.token },
    })).code).toBe('layer_goal_unproven');
  });

  it('replaces the magnitude and nothing else: a goal that never asked for opacity still refuses', async () => {
    const subject = await releasedToken();
    expect(consume(subject).ok).toBe(true);
    // The token is genuine, consumed, keyless and args-exact. The request it
    // arrived on is about something else entirely, so the released magnitude
    // has no clause to belong to and the call refuses.
    expect(classifyAgentExecutionCall(callFor(subject.released.proposal), options({
      activeLayerHandle: 'layer-1',
      goal: 'Hide the active layer.',
      runSource: 'local-planner',
      operatorReleasedProposal: subject.token,
    })).code).toBe('layer_goal_unproven');
    // …and a goal naming a different layer field is not widened either.
    expect(classifyAgentExecutionCall(callFor(subject.released.proposal), options({
      activeLayerHandle: 'layer-1',
      goal: 'Set the active layer blend mode to multiply.',
      runSource: 'local-planner',
      operatorReleasedProposal: subject.token,
    })).code).toBe('layer_goal_unproven');
  });

  it('refuses a plan-bound release: ADR 0069s reader accepts only its own member', async () => {
    // A completely valid CR3b token, consumed successfully on its own seat, is
    // still not this option's authority. The two amendments never merge.
    const document = documentFixture();
    const frameProof = Object.freeze({ lease: 'frame-2' });
    const sourceFingerprint = await fingerprintProposalStrengthSourceV2(previewRequest(5_000));
    const released = await derivedAt(1_200);
    const step = Object.freeze({
      tool: 'gimpshop.set_layer_properties', targetKind: 'active-layer', operation: 'opacity',
    }) as unknown as AgentPlanStepV1;
    const planBefore = Object.freeze({
      version: AGENT_RUN_PLAN_VERSION, status: 'approved', steps: Object.freeze([step]), cursor: 0,
      documentId: DOCUMENT_ID, runId: 'run-1', proposedAtMs: 0, approvedAtMs: 1, teardownCode: null,
      durability: 'in-memory-session-only', authorityGranted: false, budget: null,
    }) as AgentRunPlanStateV1;
    const planAfter = Object.freeze({ ...planBefore, cursor: 1 }) as AgentRunPlanStateV1;
    const minted = await mintAgentProposalStrengthReleaseV1({
      source: 'local-planner', family: 'set-layer-properties',
      authority: { kind: 'approved-plan-step', planBefore, planAfter, step, cursorBefore: 0, cursorAfter: 1 },
      runId: 'run-1', actionId: 'action-1', documentId: DOCUMENT_ID, expectedDocument: document,
      expectedRevision: 4, documentGeneration: 7, sourceProposal: previewRequest(5_000).proposal,
      sourceProposalFingerprint: sourceFingerprint!, releasedProposal: released.proposal,
      releasedProposalFingerprint: released.fingerprint, strengthPermille: 1_200,
      displayedFrameProof: frameProof, displayedFrameLive: true,
    });
    if (!minted.ok) throw new Error(`expected a token, got ${minted.code}`);
    expect(consumeAgentProposalStrengthReleaseV1({
      token: minted.release, source: 'local-planner', runId: 'run-1', actionId: 'action-1',
      documentId: DOCUMENT_ID, currentDocument: document, currentRevision: 4, documentGeneration: 7,
      planBefore, planAfter, step, cursorBefore: 0, cursorAfter: 1,
      approvedProposal: released.proposal, sourceProposalFingerprint: sourceFingerprint!,
      displayedFrameProof: frameProof,
    }).ok).toBe(true);
    expect(classifyAgentExecutionCall(callFor(released.proposal), options({
      activeLayerHandle: 'layer-1',
      goal: GOAL,
      runSource: 'local-planner',
      operatorReleasedProposal: minted.release,
    })).code).toBe('layer_goal_unproven');
  });
});
