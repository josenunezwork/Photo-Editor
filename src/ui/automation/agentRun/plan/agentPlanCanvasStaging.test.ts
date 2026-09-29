/**
 * CR3c — the plan rail's seat rule, held by behaviour rather than by prose.
 *
 * `PendingPlanCanvasStagingV1.strength` is the rail's binding, and it exists
 * only for a plan with EXACTLY ONE mutating step. Both the region comment and
 * the spec's deviation say so, but until this file the rule was unprotected:
 * neither `AgentRunWorkspace.test.tsx` nor `AgentRunWorkspace.localPlanner.
 * test.tsx` ever builds a plan view with two mutating steps, so widening the
 * count guard to "one or more" left 106 tests green.
 *
 * The two-mutating-step case is the load-bearing one. cr2b's staged frame is
 * per-plan and the rail is per-step, so the correct answer for a two-step plan
 * is a real frame with NO seat — not a refused frame, and not a seat on the
 * first step. Both halves are asserted here so neither can drift into the
 * other.
 *
 * Nothing below renders the workspace, touches the editor store, or executes
 * anything: the staging builder and the seat rule are pure functions over an
 * admitted plan, its admitted preset resolutions, and an observed document.
 */
import { describe, expect, it } from 'vitest';

import type { AgentPlanStepV1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  createDefaultAgentOperationPolicyV1,
  type AgentOperationPolicyResolutionV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import {
  admitAgentRunPlanV1,
  agentRunPlanViewModelV1,
  type AgentRunPlanStateV1,
  type AgentRunPlanViewV1,
} from '@/lib/automation/agent/run/agentRunPlan';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import {
  agentPlanCanvasStagingV1,
  agentPlanRailSeatStepIndexV1,
} from './agentPlanCanvasStaging';
import {
  admitAgentPresetPlanStepV1,
  type AgentPresetPlanResolutionV1,
} from './presetPlanAdmission';
import type { ProposalPreviewableRequestV1 } from '@/automationRuntime/proposalPreviewCoordinator';
import { proposalPreviewableRequest } from '@/ui/automation/agentRun/proposal/proposalReview';
import type { AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';

const GOAL = 'make the photo a little brighter';

const READY_POLICY: AgentOperationPolicyResolutionV1 = Object.freeze({
  status: 'ready' as const,
  origin: 'catalog-default' as const,
  policy: createDefaultAgentOperationPolicyV1(),
});

/** The one read-only step every fixture opens with (plans need two steps). */
const INSPECT_STEP = Object.freeze({
  tool: 'gimpshop.inspect_image',
  targetKind: 'none',
}) as unknown as AgentPlanStepV1;

/** A document-target adjustment step, in the shape its preset resolves to. */
function adjustmentStep(): AgentPlanStepV1 {
  return Object.freeze({
    tool: 'gimpshop.add_adjustment',
    targetKind: 'document',
    operation: 'exposure',
  }) as unknown as AgentPlanStepV1;
}

function resolutionFor(presetId: string, step: Record<string, unknown>): AgentPresetPlanResolutionV1 {
  const admission = admitAgentPresetPlanStepV1({ presetId, ...step }, GOAL);
  if (!admission.ok) throw new Error(`fixture preset refused: ${admission.code}`);
  return admission.resolution;
}

function observedDocument(): Document {
  const raster = createRasterLayer({ id: 'raster-layer', name: 'Photo', width: 16, height: 16 });
  const document = createDocument({
    id: 'seat-document',
    name: 'Seat',
    width: 16,
    height: 16,
    layers: [raster],
    activeLayerId: raster.id,
  });
  document.revision = 4;
  return document;
}

/** An admitted, still-proposed plan plus the card's view over it. */
function proposedPlan(
  steps: readonly AgentPlanStepV1[],
  resolutions: readonly (AgentPresetPlanResolutionV1 | null)[],
): { state: AgentRunPlanStateV1; view: AgentRunPlanViewV1 } {
  const admission = admitAgentRunPlanV1({
    steps,
    armed: true,
    alreadyProposed: false,
    policy: READY_POLICY,
    budget: {
      maxTurns: MAX_AGENT_TURNS,
      maxMutations: MAX_AGENT_MUTATIONS,
      maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
      planTurn: 1,
      mutationsConsumed: 0,
      visualsConsumed: 0,
    },
    documentId: 'seat-document',
    runId: 'seat-run',
    now: () => 1_000,
  });
  if (!admission.ok) throw new Error(`fixture plan refused: ${admission.code}`);
  return {
    state: admission.state,
    view: agentRunPlanViewModelV1(
      admission.state,
      admission.fit,
      resolutions.map((resolution) => resolution?.display ?? null),
    ),
  };
}

describe('CR3c plan rail seat rule', () => {
  it('seats the rail on the single mutating step, at that step index', () => {
    const document = observedDocument();
    const resolution = resolutionFor('exposure-brighten', {
      tool: 'gimpshop.add_adjustment',
      targetKind: 'document',
      operation: 'exposure',
    });
    const { state, view } = proposedPlan(
      [INSPECT_STEP, adjustmentStep()],
      [null, resolution],
    );
    // The mutating step is the SECOND one, so a seat that answered "0" or
    // "the first request" rather than "the mutating step's plan index" is
    // visible here.
    expect(view.steps.filter((step) => step.mutates).map((step) => step.index)).toEqual([1]);

    const staging = agentPlanCanvasStagingV1('action-1', view, [null, resolution], document, state);

    expect(staging, 'one previewable mutating step stages a frame').not.toBeNull();
    expect(staging!.requests).toHaveLength(1);
    expect(staging!.strength, 'the rail binds to the one mutating step').not.toBeNull();
    expect(staging!.strength!.stepIndex).toBe(1);
    expect(staging!.strength!.requestIndex).toBe(0);
    // Identity, not shape: the rail's release is sealed to this exact frozen
    // step object of this exact proposed plan.
    expect(staging!.strength!.step).toBe(state.steps[1]);
    expect(staging!.strength!.planProposed).toBe(state);
    expect(staging!.strength!.operationClass).toBe('non-destructive-effects');
  });

  it('keeps the exact parameterless edit frame without offering a strength seat', () => {
    const document = observedDocument();
    const step = {
      tool: 'gimpshop.manage_effect',
      targetKind: 'document',
      operation: 'invert-perceptual',
    } as const;
    const resolution = resolutionFor('invert-colors', step);
    const { state, view } = proposedPlan([INSPECT_STEP, step], [null, resolution]);

    const staging = agentPlanCanvasStagingV1('invert-action', view, [null, resolution], document, state);

    expect(staging).not.toBeNull();
    expect(staging!.document).toBe(document);
    expect(staging!.requests).toEqual([
      proposalPreviewableRequest({
        kind: 'tool-call',
        tool: resolution.act.tool,
        args: resolution.act.args,
      } as AgentProposalV1, document),
    ]);
    expect(staging!.title).toBe(resolution.display.label);
    expect(staging!.target).toBe(view.steps[1]!.targetLabel);
    expect(staging!.strength).toBeNull();
  });

  it('stages the frame but refuses the seat when two steps mutate', () => {
    const document = observedDocument();
    const brighten = resolutionFor('exposure-brighten', {
      tool: 'gimpshop.add_adjustment',
      targetKind: 'document',
      operation: 'exposure',
    });
    const darken = resolutionFor('exposure-darken', {
      tool: 'gimpshop.add_adjustment',
      targetKind: 'document',
      operation: 'exposure',
    });
    const resolutions = [brighten, darken];
    const { state, view } = proposedPlan(
      [adjustmentStep(), adjustmentStep()],
      resolutions,
    );
    expect(view.mutationStepCount, 'the fixture must really have two mutating steps').toBe(2);
    // Both steps are previewable on their own — the refusal below is the seat
    // rule, not a staging failure.
    for (const resolution of resolutions) {
      expect(
        proposalPreviewableRequest(
          { kind: 'tool-call', tool: resolution.act.tool, args: resolution.act.args } as unknown as AgentProposalV1,
          document,
        ),
      ).not.toBeNull();
    }

    const staging = agentPlanCanvasStagingV1('action-2', view, resolutions, document, state);

    // cr2b's frame is per-plan: it still exists, with both edits staged.
    expect(staging, 'a two-step plan still gets its staged frame').not.toBeNull();
    expect(staging!.requests).toHaveLength(2);
    expect(staging!.actionId).toBe('action-2');
    // cr3c's rail is per-step: a single-value control has no honest seat here.
    expect(staging!.strength, 'no rail may seat on a plan of two mutating steps').toBeNull();
  });

  it('refuses the whole frame when its one mutating step is not previewable', () => {
    const document = observedDocument();
    // A layer-property preset's act must name the OBSERVED active-layer
    // handle, which is run-time state rather than a shipped constant.
    const layerResolution = resolutionFor('layer-fade-subtle', {
      tool: 'gimpshop.set_layer_properties',
      targetKind: 'active-layer',
    });
    expect(layerResolution.actArgsNeedActiveLayer).toBe(true);
    const layerStep = Object.freeze({
      tool: 'gimpshop.set_layer_properties',
      targetKind: 'active-layer',
    }) as unknown as AgentPlanStepV1;
    const withLayer = proposedPlan([INSPECT_STEP, layerStep], [null, layerResolution]);

    expect(
      agentPlanCanvasStagingV1('action-3', withLayer.view, [null, layerResolution], document, withLayer.state),
      'an act that needs the observed handle has no reviewable frame',
    ).toBeNull();

    // Same shape for a mutating step that resolved to no shipped preset at all.
    const unresolved = proposedPlan([INSPECT_STEP, adjustmentStep()], [null, null]);
    expect(
      agentPlanCanvasStagingV1('action-4', unresolved.view, [null, null], document, unresolved.state),
      'a mutating step with no admitted resolution refuses the frame',
    ).toBeNull();
  });
});

describe('agentPlanRailSeatStepIndexV1', () => {
  const document = observedDocument();
  const request = proposalPreviewableRequest(
    {
      kind: 'tool-call',
      tool: 'gimpshop.add_adjustment',
      args: { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.5 } },
    } as unknown as AgentProposalV1,
    document,
  );
  if (!request) throw new Error('fixture request refused');
  const requests: readonly ProposalPreviewableRequestV1[] = [request, request, request];

  it('returns the one mutating step index for exactly one request', () => {
    expect(agentPlanRailSeatStepIndexV1(requests.slice(0, 1), [3])).toBe(3);
    expect(agentPlanRailSeatStepIndexV1(requests.slice(0, 1), [0])).toBe(0);
  });

  it('returns -1 for every request count but one', () => {
    expect(agentPlanRailSeatStepIndexV1([], [])).toBe(-1);
    expect(agentPlanRailSeatStepIndexV1(requests.slice(0, 2), [0, 1])).toBe(-1);
    expect(agentPlanRailSeatStepIndexV1(requests, [0, 1, 2])).toBe(-1);
  });

  it('returns -1 when the index list does not line up with the one request', () => {
    expect(agentPlanRailSeatStepIndexV1(requests.slice(0, 1), [])).toBe(-1);
  });
});
