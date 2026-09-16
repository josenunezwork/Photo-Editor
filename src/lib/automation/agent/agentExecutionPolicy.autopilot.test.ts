import { describe, expect, it } from 'vitest';

import {
  classifyAgentExecutionCall,
  type AgentExecutionPolicyOptions,
} from './agentExecutionPolicy';
import {
  AGENT_AUTOPILOT_PROOF_RULE_REFUSAL_V1,
  agentAutopilotCallProofRefusalV1,
  createAgentAutopilotTaskGrantV1,
  deriveAgentAutopilotCallProofV1,
} from './trust/agentAutopilotTaskGrant';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';

function status(): AutomationEditorStatus {
  return {
    activeLayer: {
      blendMode: 'normal',
      effectCount: 0,
      hasMask: false,
      id: 'layer-1',
      locked: false,
      name: 'Photo',
      opacity: 1,
      parentId: null,
      styleCount: 0,
      type: 'raster',
      visible: true,
    },
    activeTool: 'move',
    automationExecution: { available: true, mode: 'test-fifo' },
    canRunRecipes: true,
    colors: { background: '#fff', foreground: '#000' },
    document: { dpi: 72, height: 100, id: 'document-1', name: 'Photo', revision: 4, width: 100 },
    effectComparison: { active: false, enabled: false, peek: false, split: 0.5 },
    experienceMode: 'essentials',
    hasDocument: true,
    guides: { count: 0, snapping: false, visible: false },
    history: { redoCount: 0, undoCount: 1 },
    memory: { bytes: 0, label: '0 B' },
    recipes: { builtIn: 0, custom: 0, total: 0 },
    saveStatus: 'Saved',
    selection: null,
    structure: {
      effectCount: 0,
      groupCount: 0,
      hiddenLayerCount: 0,
      layerCount: 1,
      lockedLayerCount: 0,
      maskCount: 0,
      statusText: '1 layer',
      styleCount: 0,
      visibleLayerCount: 1,
    },
    viewport: { panX: 0, panY: 0, zoom: 1 },
  };
}

let proofSequence = 0;

/**
 * Build the proof through the actual task-grant module.  The policy receives
 * no copied or hand-shaped authority object: the WeakMap-backed proof is
 * derived for this exact canonical call and exact task context.
 */
function classifyWithGenuineProof(
  call: { readonly name: string; readonly arguments: Record<string, unknown> },
  overrides: Partial<Omit<AgentExecutionPolicyOptions, 'autopilotCallProof' | 'autopilotCallProofContext'>> = {},
) {
  const goal = typeof overrides.goal === 'string' ? overrides.goal : 'Make a safe edit.';
  const policySnapshot = Object.freeze({ mode: 'autopilot' });
  const outputDocument = { generation: 1, id: 'document-1', revision: 4 };
  const outputDocumentObject = {};
  const context = {
    actionDigest: `action-digest-${proofSequence}`,
    actionId: `action-${proofSequence}`,
    basedOnObservationDigest: `observation-digest-${proofSequence}`,
    executionEpoch: 1,
    initialGoal: goal,
    nowMs: 10,
    operationPolicySnapshot: policySnapshot,
    outputDocument,
    outputDocumentObject,
    proofRule: 'task',
    providerRecipient: 'configured-provider',
    runId: 'autopilot-run',
    runSource: 'gemini',
    sourceDocument: null,
    sourceDocumentObject: null,
  } as const;
  proofSequence += 1;
  const grant = createAgentAutopilotTaskGrantV1(context);
  expect(grant).not.toBeNull();
  const proof = deriveAgentAutopilotCallProofV1(grant, { ...context, toolCall: call });
  expect(proof).not.toBeNull();
  const currentStatus = overrides.status ?? status();
  return classifyAgentExecutionCall(call, {
    ...overrides,
    activeLayerHandle: overrides.activeLayerHandle === undefined ? 'layer-1' : overrides.activeLayerHandle,
    basedOnStatus: overrides.basedOnStatus === undefined ? currentStatus : overrides.basedOnStatus,
    goal: overrides.goal === undefined ? goal : overrides.goal,
    status: overrides.status === undefined ? currentStatus : overrides.status,
    autopilotCallProof: proof,
    autopilotCallProofContext: context,
  });
}

describe('Autopilot intrinsic policy fences', () => {
  it('uses a genuine exact-call proof for the ordinary happy path', () => {
    const call = {
      name: 'gimpshop.manage_effect',
      arguments: {
        action: 'add',
        layer: 'layer-1',
        op: 'gaussian-blur',
        params: { stdDevX: 2, stdDevY: 2 },
        target: 'layer',
      },
    } as const;
    expect(classifyWithGenuineProof(call)).toMatchObject({
      code: 'allowed_effect',
      disposition: 'reversible-recipe-auto-executable',
    });
  });

  it('keeps target binding after the goal term is replaced by the proof', () => {
    const call = {
      name: 'gimpshop.manage_effect',
      arguments: {
        action: 'add',
        layer: 'layer-2',
        op: 'gaussian-blur',
        params: { stdDevX: 2, stdDevY: 2 },
        target: 'layer',
      },
    } as const;
    expect(classifyWithGenuineProof(call)).toMatchObject({
      code: 'effect_target_unavailable',
      disposition: 'capability-gap',
    });
  });

  it('refuses selection-scoped effect, adjustment, flip, and look calls', () => {
    const selected = status();
    selected.selection = { active: true, bounds: null, feather: 0, height: 100, width: 100 };
    const cases = [
      [
        { name: 'gimpshop.manage_effect', arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' } },
        'effect_goal_unproven',
      ],
      [
        { name: 'gimpshop.add_adjustment', arguments: { action: 'add', layer: 'layer-1', op: 'exposure', params: { exposure: 0.4 }, target: 'layer' } },
        'adjustment_goal_unproven',
      ],
      [
        { name: 'gimpshop.transform_raster_layer', arguments: { layer: 'layer-1', operation: 'flip-horizontal' } },
        'raster_transform_goal_unproven',
      ],
      [
        { name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'matte-fade' } },
        'recipe_action_goal_unproven',
      ],
    ] as const;
    for (const [call, code] of cases) {
      expect(classifyWithGenuineProof(call, {
        basedOnStatus: selected,
        status: selected,
      }), call.name).toMatchObject({ code, disposition: 'rejected' });
    }
  });

  it('rejects an observed no-op effect toggle even with an exact proof', () => {
    const call = {
      name: 'gimpshop.manage_effect',
      arguments: {
        action: 'toggle',
        effectIndex: 0,
        enabled: false,
        layer: 'layer-1',
        op: 'gaussian-blur',
        target: 'layer',
      },
    } as const;
    expect(classifyWithGenuineProof(call, {
      observedEffectStates: [{
        documentId: 'document-1',
        effectIndex: 0,
        enabled: false,
        layer: 'layer-1',
        op: 'gaussian-blur',
        revision: 4,
      }],
    })).toMatchObject({ code: 'effect_goal_unproven', disposition: 'rejected' });
  });

  it('keeps locked and non-raster geometry targets unavailable', () => {
    const call = {
      name: 'gimpshop.transform_layer',
      arguments: { layer: 'layer-1', operation: 'set-position', x: 12, y: 7 },
    } as const;
    const locked = status();
    locked.activeLayer = { ...locked.activeLayer!, locked: true };
    expect(classifyWithGenuineProof(call, { basedOnStatus: locked, status: locked })).toMatchObject({
      code: 'transform_target_unavailable',
      disposition: 'capability-gap',
    });
    const nonRaster = status();
    nonRaster.activeLayer = { ...nonRaster.activeLayer!, type: 'adjustment' };
    expect(classifyWithGenuineProof(call, { basedOnStatus: nonRaster, status: nonRaster })).toMatchObject({
      code: 'transform_target_unavailable',
      disposition: 'capability-gap',
    });
  });

  it('does not let Autopilot resize away a live selection', () => {
    const selected = status();
    selected.selection = { active: true, bounds: { x: 2, y: 2, w: 20, h: 20 }, feather: 0, height: 100, width: 100 };
    const call = {
      name: 'gimpshop.resize_canvas',
      arguments: { anchor: 'center', height: 600, width: 800 },
    } as const;
    expect(classifyWithGenuineProof(call, { basedOnStatus: selected, status: selected })).toMatchObject({
      code: 'recipe_action_goal_unproven',
      disposition: 'rejected',
    });
  });

  it('requires the live active-layer handle for mask authoring', () => {
    const call = {
      name: 'gimpshop.manage_layer_mask',
      arguments: { operation: 'add-white-mask' },
    } as const;
    expect(classifyWithGenuineProof(call, { activeLayerHandle: null })).toMatchObject({
      code: 'layer_mask_goal_unproven',
      disposition: 'rejected',
    });
  });

  /**
   * ADR 0088 invariant 1 at the policy boundary: a region or steps grant mints
   * no exact-call proof, so the call the `task` rung runs unattended is the
   * ordinary unproven call here — the human gesture, not the model, is the
   * authority under those rungs.
   */
  it('leaves the model unproven under the marked-region and checked-local rungs', () => {
    const call = {
      name: 'gimpshop.manage_effect',
      arguments: {
        action: 'add',
        layer: 'layer-1',
        op: 'gaussian-blur',
        params: { stdDevX: 2, stdDevY: 2 },
        target: 'layer',
      },
    } as const;
    for (const proofRule of ['marked-region', 'checked-local'] as const) {
      const goal = 'Make a safe edit.';
      const policySnapshot = Object.freeze({ mode: 'autopilot' });
      const context = {
        actionDigest: 'action-digest-rung', actionId: 'action-rung', basedOnObservationDigest: 'observation-digest-rung',
        executionEpoch: 1, initialGoal: goal, nowMs: 10, operationPolicySnapshot: policySnapshot,
        outputDocument: { generation: 1, id: 'document-1', revision: 4 }, outputDocumentObject: {},
        proofRule, providerRecipient: 'configured-provider', runId: 'autopilot-run', runSource: 'gemini',
        sourceDocument: null, sourceDocumentObject: null,
      } as const;
      const grant = createAgentAutopilotTaskGrantV1(context);
      expect(grant).not.toBeNull();
      expect(agentAutopilotCallProofRefusalV1(grant)).toBe(AGENT_AUTOPILOT_PROOF_RULE_REFUSAL_V1);
      expect(deriveAgentAutopilotCallProofV1(grant, { ...context, toolCall: call })).toBeNull();
      const currentStatus = status();
      expect(classifyAgentExecutionCall(call, {
        activeLayerHandle: 'layer-1', basedOnStatus: currentStatus, goal, status: currentStatus,
        autopilotCallProof: null, autopilotCallProofContext: context,
      })).toMatchObject({ disposition: 'rejected' });
    }
  });
});
