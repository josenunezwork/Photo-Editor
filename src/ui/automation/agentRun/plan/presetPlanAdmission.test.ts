import { describe, expect, it } from 'vitest';

import {
  AGENT_PRESET_PLAN_REFUSAL_CODES_V1,
  admitAgentPresetPlanStepV1,
  admitAgentPresetPlanStepsV1,
  agentPresetPlanActMatchesV1,
  agentPresetPlanReleasedResolutionV1,
  pinAgentPresetPlanEvaluationV1,
  type AgentPresetPlanRefusalCodeV1,
} from './presetPlanAdmission';
import {
  deriveProposalStrengthVariants,
  fingerprintProposalStrengthSourceV2,
} from '@/automationRuntime/proposalPreviewCoordinator';
import type { ProposalPreviewableRequestV1 } from '@/lib/automation/agent/review/agentProposalPreviewDocument';
import { mintAgentProposalStrengthReleaseV1 } from '@/lib/automation/agent/trust/agentProposalStrengthRelease';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import {
  AGENT_RUN_PLAN_VERSION,
  admitAgentRunPlanV1,
  approveAgentRunPlanV1,
  evaluateAgentRunPlanProposalV1,
  type AgentRunPlanStateV1,
} from '@/lib/automation/agent/run/agentRunPlan';
import { createDefaultAgentOperationPolicyV1 } from '@/lib/automation/agent/operation/agentOperationPolicy';
import {
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  type AgentProposalV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_PLAN_PRESET_IDS_V1,
  AGENT_PLAN_PRESETS_V1,
  type AgentPlanPresetV1,
} from '@/lib/automation/agent/plan/agentPlanPresets';
import { parseAgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import { parseAgentManageEffectV1 } from '@/lib/automation/agent/agentEffect';
import { parseAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { parseAgentRunPlanStepsV1 } from '@/lib/automation/agent/run/agentRunPlan';
import {
  buildAgentLocalPlannerProposalV1,
  matchAgentLocalPlannerGoalV1,
} from '@/lib/automation/agent/local/agentLocalPlannerLexicon';
import { resolveAgentLocalPlannerPresetRouteV1 } from '@/lib/automation/agent/local/agentLocalPlannerPresetRouting';

const GOAL = 'Warm this up a bit.';

function wireStep(preset: AgentPlanPresetV1): Record<string, unknown> {
  return {
    tool: preset.tool,
    targetKind: preset.targetKind,
    ...(preset.operation === undefined ? {} : { operation: preset.operation }),
    presetId: preset.id,
  };
}

function refusalCode(result: ReturnType<typeof admitAgentPresetPlanStepV1>): AgentPresetPlanRefusalCodeV1 | null {
  return result.ok ? null : result.code;
}

describe('presetPlanAdmission', () => {
  it('every shipped preset resolves through admission', () => {
    for (const id of AGENT_PLAN_PRESET_IDS_V1) {
      const preset = AGENT_PLAN_PRESETS_V1[id];
      const admission = admitAgentPresetPlanStepV1(wireStep(preset), GOAL);
      expect(admission.ok, `preset ${id} failed admission`).toBe(true);
      if (!admission.ok) continue;
      const { resolution } = admission;
      expect(resolution.presetId).toBe(id);
      // The exact AgentPlanStepV1 shape: no presetId key survives resolution,
      // operation present only where the tool has a vocabulary.
      expect(Object.keys(resolution.planStep).sort()).toEqual(
        preset.operation === undefined ? ['targetKind', 'tool'] : ['operation', 'targetKind', 'tool'],
      );
      expect(resolution.planStep.tool).toBe(preset.tool);
      expect(resolution.planStep.targetKind).toBe(preset.targetKind);
      expect(resolution.planStep.operation).toBe(preset.operation);
      // The resolved step admits through the operator-facing plan parse.
      const parsed = parseAgentRunPlanStepsV1([
        { tool: 'gimpshop.inspect_image', targetKind: 'none' },
        { ...resolution.planStep },
      ]);
      expect(parsed.ok).toBe(true);
      // Display copy names the label and one row per shipped value.
      expect(resolution.display.label).toBe(preset.label);
      expect(resolution.display.values).toHaveLength(Object.keys(preset.params).length);
      // The expectation template rides through verbatim.
      expect(resolution.expectationTemplate).toBe(preset.expectationTemplate);
    }
  });

  it('resolved acts pass the same parsers the equivalent direct calls face', () => {
    for (const id of AGENT_PLAN_PRESET_IDS_V1) {
      const admission = admitAgentPresetPlanStepV1(wireStep(AGENT_PLAN_PRESETS_V1[id]), GOAL);
      expect(admission.ok).toBe(true);
      if (!admission.ok) continue;
      const { act, actArgsNeedActiveLayer } = admission.resolution;
      if (act.tool === 'gimpshop.add_adjustment') {
        expect(actArgsNeedActiveLayer).toBe(false);
        expect(parseAgentAddAdjustmentV1({ ...act.args, params: { ...(act.args.params as object) } })).not.toBeNull();
      } else if (act.tool === 'gimpshop.manage_effect') {
        expect(actArgsNeedActiveLayer).toBe(false);
        expect(parseAgentManageEffectV1({ ...act.args, params: { ...(act.args.params as object) } })).not.toBeNull();
      } else {
        expect(actArgsNeedActiveLayer).toBe(true);
        expect(Object.keys(act.args)).not.toContain('layer');
        expect(parseAgentSetLayerPropertiesV1({ layer: 'layer-2', ...act.args })).not.toBeNull();
      }
    }
  });

  it('resolutions are Object.is-stable across calls', () => {
    for (const id of AGENT_PLAN_PRESET_IDS_V1) {
      const step = wireStep(AGENT_PLAN_PRESETS_V1[id]);
      const first = admitAgentPresetPlanStepV1(step, GOAL);
      const second = admitAgentPresetPlanStepV1({ ...step }, 'A different well-formed goal.');
      expect(first.ok && second.ok).toBe(true);
      if (first.ok && second.ok) {
        expect(Object.is(first.resolution, second.resolution)).toBe(true);
        expect(Object.is(first.resolution.act.args, second.resolution.act.args)).toBe(true);
      }
    }
  });

  it('an unknown pattern-valid id refuses unknown-preset', () => {
    const step = { ...wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']), presetId: 'no-such-preset' };
    expect(refusalCode(admitAgentPresetPlanStepV1(step, GOAL))).toBe('unknown-preset');
  });

  it('a malformed id refuses preset-id-malformed', () => {
    const base = wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']);
    for (const bad of ['Warm-Subtle', 'x', '-warm', 'a'.repeat(60), 7, null, undefined, ['warm-subtle']]) {
      expect(refusalCode(admitAgentPresetPlanStepV1({ ...base, presetId: bad }, GOAL))).toBe('preset-id-malformed');
    }
  });

  it('tool, operation, and target mismatches refuse with their own codes', () => {
    const base = wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']);
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...base, tool: 'gimpshop.manage_effect' }, GOAL)))
      .toBe('preset-tool-mismatch');
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...base, tool: undefined }, GOAL)))
      .toBe('preset-tool-mismatch');
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...base, operation: 'vibrance' }, GOAL)))
      .toBe('preset-operation-mismatch');
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...base, operation: undefined }, GOAL)))
      .toBe('preset-operation-mismatch');
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...base, targetKind: 'active-layer' }, GOAL)))
      .toBe('preset-target-mismatch');
    // A layer preset must not name an operation (its vocabulary is empty).
    const layerStep = wireStep(AGENT_PLAN_PRESETS_V1['layer-hide']);
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...layerStep, operation: 'clarity' }, GOAL)))
      .toBe('preset-operation-mismatch');
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...layerStep, targetKind: 'document' }, GOAL)))
      .toBe('preset-target-mismatch');
  });

  it('a malformed goal refuses goal-malformed before anything resolves', () => {
    const step = wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']);
    for (const badGoal of [undefined, null, 7, '', '   ', 'g'.repeat(2_001), 'warm it ‮ up']) {
      expect(refusalCode(admitAgentPresetPlanStepV1(step, badGoal))).toBe('goal-malformed');
    }
  });

  it('the refusal codes are exhaustive: every closed code is producible', () => {
    const base = wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']);
    const produced = new Set<AgentPresetPlanRefusalCodeV1>();
    const collect = (result: ReturnType<typeof admitAgentPresetPlanStepV1>): void => {
      if (!result.ok) produced.add(result.code);
    };
    collect(admitAgentPresetPlanStepV1(base, ''));
    collect(admitAgentPresetPlanStepV1({ ...base, presetId: 'Nope' }, GOAL));
    collect(admitAgentPresetPlanStepV1({ ...base, presetId: 'no-such-preset' }, GOAL));
    collect(admitAgentPresetPlanStepV1({ ...base, tool: 'gimpshop.manage_selection' }, GOAL));
    collect(admitAgentPresetPlanStepV1({ ...base, operation: 'exposure' }, GOAL));
    collect(admitAgentPresetPlanStepV1({ ...base, targetKind: 'none' }, GOAL));
    expect([...produced].sort()).toEqual([...AGENT_PRESET_PLAN_REFUSAL_CODES_V1].sort());
  });

  it('batch admission passes preset-free steps through untouched', () => {
    const plain = Object.freeze({ tool: 'gimpshop.inspect_image', targetKind: 'none' });
    const preset = wireStep(AGENT_PLAN_PRESETS_V1['vignette-subtle']);
    const result = admitAgentPresetPlanStepsV1([plain, preset], GOAL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.is(result.steps[0], plain)).toBe(true);
    expect(result.resolutions[0]).toBeNull();
    expect(result.resolutions[1]?.presetId).toBe('vignette-subtle');
    expect(result.steps[1]).toEqual({
      tool: 'gimpshop.manage_effect', targetKind: 'document', operation: 'vignette',
    });
  });

  it('batch admission refuses the whole plan with the failing step index', () => {
    const plain = { tool: 'gimpshop.inspect_image', targetKind: 'none' };
    const bad = { ...wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']), presetId: 'no-such-preset' };
    const result = admitAgentPresetPlanStepsV1([plain, bad], GOAL);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('unknown-preset');
    expect(result.stepIndex).toBe(1);
  });

  it('act pinning: only the exact displayed values match', () => {
    const warm = admitAgentPresetPlanStepV1(wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']), GOAL);
    expect(warm.ok).toBe(true);
    if (!warm.ok) return;
    const resolution = warm.resolution;
    const exact = {
      action: 'add', target: 'document', op: 'color-temperature',
      params: { temperature: 0.18, tint: 0.04 },
    };
    expect(agentPresetPlanActMatchesV1(resolution, 'gimpshop.add_adjustment', exact, null)).toBe(true);
    // A deviated value, an extra key, a dropped key, or the wrong tool all fail.
    expect(agentPresetPlanActMatchesV1(resolution, 'gimpshop.add_adjustment', {
      ...exact, params: { temperature: 0.4, tint: 0.04 },
    }, null)).toBe(false);
    expect(agentPresetPlanActMatchesV1(resolution, 'gimpshop.add_adjustment', {
      ...exact, opacityBps: 5_000,
    }, null)).toBe(false);
    expect(agentPresetPlanActMatchesV1(resolution, 'gimpshop.add_adjustment', {
      ...exact, params: { temperature: 0.18 },
    }, null)).toBe(false);
    expect(agentPresetPlanActMatchesV1(resolution, 'gimpshop.manage_effect', exact, null)).toBe(false);
  });

  it('act pinning for layer presets requires the observed active-layer handle', () => {
    const hide = admitAgentPresetPlanStepV1(wireStep(AGENT_PLAN_PRESETS_V1['layer-hide']), GOAL);
    expect(hide.ok).toBe(true);
    if (!hide.ok) return;
    const resolution = hide.resolution;
    expect(agentPresetPlanActMatchesV1(
      resolution, 'gimpshop.set_layer_properties', { layer: 'layer-3', visible: false }, 'layer-3',
    )).toBe(true);
    expect(agentPresetPlanActMatchesV1(
      resolution, 'gimpshop.set_layer_properties', { layer: 'layer-4', visible: false }, 'layer-3',
    )).toBe(false);
    expect(agentPresetPlanActMatchesV1(
      resolution, 'gimpshop.set_layer_properties', { layer: 'layer-3', visible: true }, 'layer-3',
    )).toBe(false);
    expect(agentPresetPlanActMatchesV1(
      resolution, 'gimpshop.set_layer_properties', { layer: 'layer-3', visible: false, opacityBps: 1 }, 'layer-3',
    )).toBe(false);
    expect(agentPresetPlanActMatchesV1(
      resolution, 'gimpshop.set_layer_properties', { layer: 'layer-3', visible: false }, null,
    )).toBe(false);
  });

  // ADR 0034 §Decision 4, the recommended tighten: where the ADR 0013 matcher
  // advanced its cursor on a preset-born step, the act must ALSO byte-match
  // the values the operator saw on the card, or the plan departs exactly as
  // any other drift — `plan-drift` teardown, review-now, no new codes.
  describe('pinAgentPresetPlanEvaluationV1 (drift act pinning)', () => {
    const scope = Object.freeze({
      documentId: 'doc-1', runId: 'run-1', nowMs: 2_000, activeLayerHandle: 'layer-2',
    });

    function approvedPresetPlan() {
      const admission = admitAgentPresetPlanStepV1(wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']), GOAL);
      if (!admission.ok) throw new Error('fixture preset refused: ' + admission.code);
      const resolution = admission.resolution;
      const planAdmission = admitAgentRunPlanV1({
        steps: [{ targetKind: 'none', tool: 'gimpshop.inspect_image' }, resolution.planStep],
        armed: true,
        alreadyProposed: false,
        policy: {
          status: 'ready' as const,
          origin: 'catalog-default' as const,
          policy: createDefaultAgentOperationPolicyV1(),
        },
        budget: {
          maxTurns: MAX_AGENT_TURNS,
          maxMutations: MAX_AGENT_MUTATIONS,
          maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
          planTurn: 1,
          mutationsConsumed: 0,
          visualsConsumed: 0,
        },
        documentId: 'doc-1',
        runId: 'run-1',
        now: () => 1_000,
      });
      if (!planAdmission.ok) throw new Error('fixture plan refused: ' + planAdmission.code);
      const approved = approveAgentRunPlanV1(planAdmission.state, () => 1_000);
      // Index-aligned exactly as the workspace holds them: null for the read.
      const resolutions = Object.freeze([null, resolution]);
      // Advance past the read step; a null resolution keeps pinning inert.
      const inspect: AgentProposalV1 = {
        kind: 'tool-call',
        tool: 'gimpshop.inspect_image',
        args: { metrics: ['channel-means'], scope: 'document' },
      };
      const readEvaluation = evaluateAgentRunPlanProposalV1(approved, inspect, scope);
      expect(readEvaluation.outcome).toBe('plan-step-matched');
      expect(Object.is(
        pinAgentPresetPlanEvaluationV1(readEvaluation, approved, resolutions, inspect.tool, inspect.args, scope.activeLayerHandle),
        readEvaluation,
      )).toBe(true);
      if (!readEvaluation.state) throw new Error('fixture read step lost the plan state');
      return { advanced: readEvaluation.state, resolutions };
    }

    function presetAct(params: Record<string, number>): AgentProposalV1 {
      return {
        kind: 'tool-call',
        tool: 'gimpshop.add_adjustment',
        args: { action: 'add', target: 'document', op: 'color-temperature', params },
      };
    }

    it('a byte-matching act keeps the matched evaluation Object.is-unchanged', () => {
      const { advanced, resolutions } = approvedPresetPlan();
      const proposal = presetAct({ temperature: 0.18, tint: 0.04 });
      const evaluation = evaluateAgentRunPlanProposalV1(advanced, proposal, scope);
      expect(evaluation.outcome).toBe('plan-completed');
      const pinned = pinAgentPresetPlanEvaluationV1(
        evaluation, advanced, resolutions,
        proposal.kind === 'tool-call' ? proposal.tool : null,
        proposal.kind === 'tool-call' ? proposal.args : null,
        scope.activeLayerHandle,
      );
      expect(Object.is(pinned, evaluation)).toBe(true);
      expect(pinned.teardownCode).toBeNull();
    });

    it('an act deviating from the displayed values departs exactly like plan drift', () => {
      const { advanced, resolutions } = approvedPresetPlan();
      // Same tool · operation · target — the ADR 0013 matcher alone advances —
      // but a value the operator never saw on the card.
      const proposal = presetAct({ temperature: 0.4, tint: 0.04 });
      const evaluation = evaluateAgentRunPlanProposalV1(advanced, proposal, scope);
      expect(evaluation.outcome).toBe('plan-completed');
      const pinned = pinAgentPresetPlanEvaluationV1(
        evaluation, advanced, resolutions,
        proposal.kind === 'tool-call' ? proposal.tool : null,
        proposal.kind === 'tool-call' ? proposal.args : null,
        scope.activeLayerHandle,
      );
      // The existing departure evaluation, no new vocabulary anywhere.
      expect(pinned.outcome).toBe('plan-torn-down');
      expect(pinned.timing).toBe('review-now');
      expect(pinned.teardownCode).toBe('plan-drift');
      expect(pinned.state?.status).toBe('torn-down');
      expect(pinned.state?.teardownCode).toBe('plan-drift');
    });

    it('stays inert for a non-advancing evaluation and an empty resolution set', () => {
      const { advanced } = approvedPresetPlan();
      const proposal = presetAct({ temperature: 0.4, tint: 0.04 });
      const evaluation = evaluateAgentRunPlanProposalV1(advanced, proposal, scope);
      // No resolutions recorded (a preset-free plan): nothing to pin.
      expect(Object.is(
        pinAgentPresetPlanEvaluationV1(evaluation, advanced, [], 'gimpshop.add_adjustment', {}, scope.activeLayerHandle),
        evaluation,
      )).toBe(true);
      // A torn-down evaluation is returned unchanged, whatever the act.
      const drifted = evaluateAgentRunPlanProposalV1(
        advanced,
        { kind: 'tool-call', tool: 'gimpshop.manage_effect', args: { action: 'add', target: 'document', op: 'vignette', params: {} } },
        scope,
      );
      expect(drifted.outcome).toBe('plan-torn-down');
      expect(Object.is(
        pinAgentPresetPlanEvaluationV1(drifted, advanced, [], 'gimpshop.manage_effect', {}, scope.activeLayerHandle),
        drifted,
      )).toBe(true);
      // No live plan at all: identity, never a throw.
      expect(Object.is(
        pinAgentPresetPlanEvaluationV1(evaluation, null, [], 'gimpshop.add_adjustment', {}, scope.activeLayerHandle),
        evaluation,
      )).toBe(true);
    });
  });

  /* ---------------------------------------------------------------- *
   * CR2 — the keyless local route uses this same admission, unchanged
   * ---------------------------------------------------------------- */

  describe('CR2 locally routed preset steps', () => {
    const LOCAL_GOAL = 'Make it a little warmer.';

    /** The router's own output for a direction-only keyless goal. */
    function routedAct(goal: string) {
      const match = matchAgentLocalPlannerGoalV1(goal);
      if (match.kind !== 'matched') throw new Error(`fixture goal did not match: ${match.kind}`);
      const build = buildAgentLocalPlannerProposalV1(match.intent, goal, {
        activeLayerHandle: 'layer-2',
        activeLayer: { visible: true, locked: false, opacityBps: 8000, blendMode: 'normal' },
      });
      const route = resolveAgentLocalPlannerPresetRouteV1(match.intent, goal, build);
      if (route.kind !== 'preset') throw new Error(`fixture goal did not route: ${route.reason}`);
      return route;
    }

    it('admits a locally routed step identically to a provider one', () => {
      const route = routedAct(LOCAL_GOAL);
      const local = admitAgentPresetPlanStepV1(
        { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'color-temperature', presetId: route.presetId },
        LOCAL_GOAL,
      );
      const provider = admitAgentPresetPlanStepV1(wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']), GOAL);
      expect(local.ok && provider.ok).toBe(true);
      if (!local.ok || !provider.ok) return;
      // The SAME frozen resolution object: admission is source-independent, so
      // the card shows one set of values whoever proposed the id.
      expect(Object.is(local.resolution, provider.resolution)).toBe(true);
      expect(local.resolution.display.label).toBe('Warm slightly');
      expect(local.resolution.display.values).toEqual([
        { name: 'temperature', value: '0.18' },
        { name: 'tint', value: '0.04' },
      ]);
    });

    it('rejects a locally routed act that differs from displayed shipped values', () => {
      // The router re-derives the act shape instead of importing
      // `buildResolution`, so this is the integration guard on that
      // duplication: the act the local planner will propose must be the act
      // the card displayed, or the plan departs and nothing executes.
      const route = routedAct(LOCAL_GOAL);
      const admission = admitAgentPresetPlanStepV1(
        { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'color-temperature', presetId: route.presetId },
        LOCAL_GOAL,
      );
      expect(admission.ok).toBe(true);
      if (!admission.ok) return;
      expect(agentPresetPlanActMatchesV1(
        admission.resolution, route.act.tool, route.act.args, 'layer-2',
      )).toBe(true);

      // And through the live drift pin: a routed act equal to the displayed
      // values leaves the evaluation Object.is-unchanged; anything else is
      // `plan-drift` teardown, review-now, and no mutation.
      const { advanced, resolutions } = approvedLocallyRoutedPlan(route.presetId);
      const proposal: AgentProposalV1 = {
        kind: 'tool-call',
        tool: route.act.tool,
        args: { ...route.act.args },
      };
      const evaluation = evaluateAgentRunPlanProposalV1(advanced, proposal, LOCAL_SCOPE);
      expect(evaluation.outcome).toBe('plan-completed');
      const pinned = pinAgentPresetPlanEvaluationV1(
        evaluation, advanced, resolutions, proposal.tool, proposal.args, LOCAL_SCOPE.activeLayerHandle,
      );
      expect(pinned.teardownCode).toBeNull();
      expect(Object.is(pinned, evaluation)).toBe(true);
    });

    const LOCAL_SCOPE = Object.freeze({
      documentId: 'doc-1', runId: 'run-1', nowMs: 2_000, activeLayerHandle: 'layer-2',
    });

    function approvedLocallyRoutedPlan(presetId: AgentPlanPresetV1['id']) {
      const admission = admitAgentPresetPlanStepV1(wireStep(AGENT_PLAN_PRESETS_V1[presetId]), LOCAL_GOAL);
      if (!admission.ok) throw new Error('fixture preset refused: ' + admission.code);
      const resolution = admission.resolution;
      const planAdmission = admitAgentRunPlanV1({
        steps: [{ targetKind: 'none', tool: 'gimpshop.inspect_image' }, resolution.planStep],
        // The keyless seat admits local plan offers armed: nothing leaves the
        // device and the card is the only approval.
        armed: true,
        alreadyProposed: false,
        policy: {
          status: 'ready' as const,
          origin: 'catalog-default' as const,
          policy: createDefaultAgentOperationPolicyV1(),
        },
        budget: {
          maxTurns: MAX_AGENT_TURNS,
          maxMutations: MAX_AGENT_MUTATIONS,
          maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
          planTurn: 1,
          mutationsConsumed: 0,
          visualsConsumed: 0,
        },
        documentId: 'doc-1',
        runId: 'run-1',
        now: () => 1_000,
      });
      if (!planAdmission.ok) throw new Error('fixture plan refused: ' + planAdmission.code);
      const approved = approveAgentRunPlanV1(planAdmission.state, () => 1_000);
      const resolutions = Object.freeze([null, resolution]);
      const inspect: AgentProposalV1 = {
        kind: 'tool-call',
        tool: 'gimpshop.inspect_image',
        args: { metrics: ['channel-means'], scope: 'document' },
      };
      const readEvaluation = evaluateAgentRunPlanProposalV1(approved, inspect, LOCAL_SCOPE);
      if (!readEvaluation.state) throw new Error('fixture read step lost the plan state');
      return { advanced: readEvaluation.state, resolutions };
    }
  });
});

/* ------------------------------------------------------------------ *
 * CR3c — released strength, the ADR 0034 second amendment's superseding row
 * ------------------------------------------------------------------ */

describe('preset plan admission — a released strength supersedes the shipped values', () => {
  const RELEASE_DOCUMENT_ID = 'release-doc';
  const RELEASE_RUN_ID = 'release-run';
  const RELEASE_ACTION_ID = 'release-plan-action';

  function releaseDocument(): Document {
    const layer = createRasterLayer({ id: 'l1', name: 'Layer', width: 8, height: 8 });
    const document = createDocument({
      id: RELEASE_DOCUMENT_ID, name: 'Doc', width: 8, height: 8, layers: [layer], activeLayerId: layer.id,
    });
    document.revision = 2;
    return document;
  }

  function proposedPlanFor(preset: AgentPlanPresetV1): AgentRunPlanStateV1 {
    // A real plan carries the grammar's non-mutating baseline read first, so
    // the handle's step is at index 1 — exactly as it is in the browser.
    const parsed = parseAgentRunPlanStepsV1([
      { targetKind: 'none', tool: 'gimpshop.inspect_image' },
      {
        tool: preset.tool,
        targetKind: preset.targetKind,
        ...(preset.operation === undefined ? {} : { operation: preset.operation }),
      },
    ]);
    if (!parsed.ok) throw new Error('expected parsed steps');
    return Object.freeze({
      version: AGENT_RUN_PLAN_VERSION,
      status: 'proposed',
      steps: parsed.steps,
      cursor: 0,
      documentId: RELEASE_DOCUMENT_ID,
      runId: RELEASE_RUN_ID,
      proposedAtMs: 3,
      approvedAtMs: null,
      teardownCode: null,
      durability: 'in-memory-session-only',
      authorityGranted: false,
      budget: null,
    }) as AgentRunPlanStateV1;
  }

  /** The 170% variant of the warm preset, derived exactly as the rail does. */
  async function releasedWarmAct() {
    const preset = AGENT_PLAN_PRESETS_V1['warm-subtle'];
    const admission = admitAgentPresetPlanStepV1(wireStep(preset), GOAL);
    if (!admission.ok) throw new Error('expected an admitted preset');
    const resolution = admission.resolution;
    const request: ProposalPreviewableRequestV1 = {
      family: 'add-adjustment',
      documentBinding: { documentId: RELEASE_DOCUMENT_ID, revision: 2 },
      layerBinding: null,
      proposal: resolution.act.args,
    };
    const derivation = await deriveProposalStrengthVariants(request, { strengthsPermille: [1_700] });
    if (derivation.code !== 'derived') throw new Error(`expected derived, got ${derivation.code}`);
    const variant = derivation.variants[0]!;
    const sourceFingerprint = await fingerprintProposalStrengthSourceV2(request);
    if (sourceFingerprint === null) throw new Error('expected a source fingerprint');
    const plan = proposedPlanFor(preset);
    const document = releaseDocument();
    const minted = await mintAgentProposalStrengthReleaseV1({
      source: 'local-planner',
      family: 'add-adjustment',
      authority: { kind: 'proposed-plan-step', planProposed: plan, step: plan.steps[1], stepIndex: 1 },
      runId: RELEASE_RUN_ID,
      actionId: RELEASE_ACTION_ID,
      documentId: RELEASE_DOCUMENT_ID,
      expectedDocument: document,
      expectedRevision: 2,
      documentGeneration: 1,
      sourceProposal: resolution.act.args,
      sourceProposalFingerprint: sourceFingerprint,
      releasedProposal: variant.proposal,
      releasedProposalFingerprint: variant.fingerprint,
      strengthPermille: 1_700,
      displayedFrameProof: Object.freeze({ lease: 'frame' }),
      displayedFrameLive: true,
    });
    if (!minted.ok) throw new Error(`expected a token, got ${minted.code}`);
    return { resolution, release: minted.release, args: variant.proposal, plan };
  }

  it('replaces the act values and the displayed rows, and nothing else', async () => {
    const { resolution, release, args } = await releasedWarmAct();
    const released = agentPresetPlanReleasedResolutionV1(resolution, {
      release, args, strengthPermille: 1_700,
    });
    expect(released).not.toBeNull();
    // Identity terms are unchanged: same preset, same plan step object, same
    // tool, same closed arg shape, same expectation template.
    expect(released?.presetId).toBe(resolution.presetId);
    expect(released?.planStep).toBe(resolution.planStep);
    expect(released?.act.tool).toBe(resolution.act.tool);
    expect(released?.expectationTemplate).toBe(resolution.expectationTemplate);
    expect(released?.actArgsNeedActiveLayer).toBe(false);
    // The values moved, and the card's rows moved with them.
    expect(released?.act.args).toEqual(args);
    expect(released?.display.label).toBe(resolution.display.label);
    expect(released?.display.values.map((row) => row.name))
      .toEqual(resolution.display.values.map((row) => row.name));
    expect(released?.display.values).not.toEqual(resolution.display.values);
    // And the act check now holds the executed call to the RELEASED values:
    // the shipped ones no longer match.
    expect(agentPresetPlanActMatchesV1(released!, resolution.act.tool, args, null)).toBe(true);
    expect(agentPresetPlanActMatchesV1(released!, resolution.act.tool, resolution.act.args, null)).toBe(false);
  });

  it('refuses anything that is not a minted token bound to a proposed plan step', async () => {
    const { resolution, release, args, plan } = await releasedWarmAct();
    const call = (overrides: Partial<Parameters<typeof agentPresetPlanReleasedResolutionV1>[1]>) =>
      agentPresetPlanReleasedResolutionV1(resolution, {
        release, args, strengthPermille: 1_700, ...overrides,
      });
    // A structurally identical copy of a real token is not a token.
    expect(call({ release: { ...release } })).toBeNull();
    expect(call({ release: null })).toBeNull();
    expect(call({ release: JSON.parse(JSON.stringify(release)) as unknown })).toBeNull();
    // The strength must be the one the token sealed.
    expect(call({ strengthPermille: 1_699 })).toBeNull();
    expect(call({ strengthPermille: 2_001 })).toBeNull();
    expect(call({ strengthPermille: 1_700.5 })).toBeNull();
    // Only a magnitude may move: extra keys, missing keys, or a changed
    // non-numeric value are a different edit wearing the preset's name.
    const record = args as Record<string, unknown>;
    const params = record['params'] as Record<string, unknown>;
    expect(call({ args: { ...record, extra: 1 } })).toBeNull();
    expect(call({ args: { ...record, op: 'exposure' } })).toBeNull();
    expect(call({ args: { ...record, target: 'layer' } })).toBeNull();
    expect(call({ args: { ...record, params: { ...params, temperature: 'warm' } } })).toBeNull();
    expect(call({ args: { ...record, params: { ...params, extra: 1 } } })).toBeNull();
    expect(call({ args: { ...record, params: { temperature: params['temperature'] } } })).toBeNull();
    expect(call({ args: null })).toBeNull();
    // A layer-property preset never reaches the plan seat at all.
    const layerAdmission = admitAgentPresetPlanStepV1(
      wireStep(AGENT_PLAN_PRESETS_V1['layer-fade-subtle']),
      GOAL,
    );
    if (!layerAdmission.ok) throw new Error('expected an admitted preset');
    expect(agentPresetPlanReleasedResolutionV1(layerAdmission.resolution, {
      release, args, strengthPermille: 1_700,
    })).toBeNull();
    expect(plan.steps[1]).toBe(release.authority.kind === 'proposed-plan-step' ? release.authority.step : null);
  });
});
