import { describe, expect, it } from 'vitest';

import {
  AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1,
  type AgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  createDefaultAgentOperationPolicyV1,
  setAgentOperationPolicyClassV1,
  unreadableAgentOperationPolicyResolutionV1,
  type AgentOperationPolicyResolutionV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import {
  AGENT_PLAN_CLASS_COPY_V1,
  AGENT_PLAN_STEP_OPERATIONS_V1,
  AGENT_PLAN_DEFERRABLE_OPERATION_CLASSES_V1,
  AGENT_PLAN_ELIGIBLE_TOOLS_V1,
  AGENT_RUN_PLAN_MAX_AGE_MS,
  AGENT_RUN_PLAN_REFUSAL_CODES_V1,
  AGENT_RUN_PLAN_TEARDOWN_CODES_V1,
  admitAgentRunPlanV1,
  approvedAgentRunPlanPendingStepV1,
  agentPlanDeferrableClassV1,
  agentPlanProposalTargetKindV1,
  agentPlanProposalOperationV1,
  agentPlanStepMutatesV1,
  agentPlanStepOperationClassV1,
  deriveAgentRunPlanBudgetV1,
  agentRunPlanBudgetFitV1,
  agentRunPlanIsLiveV1,
  agentRunPlanViewModelV1,
  approveAgentRunPlanV1,
  declineAgentRunPlanV1,
  evaluateAgentRunPlanProposalV1,
  parseAgentRunPlanStepsV1,
  type AgentRunPlanBudgetInputV1,
  type AgentRunPlanScopeV1,
  type AgentRunPlanStateV1,
} from './agentRunPlan';
import { AGENT_EFFECT_OPS_V1 } from '@/lib/automation/agent/agentEffect';
import { AGENT_SELECTION_OPERATIONS_V1 } from '@/lib/automation/agent/selection/agentSelection';
import {
  AGENT_TOOL_NAMES,
  AGENT_PLAN_MAX_STEPS_V1,
  AGENT_PLAN_MIN_STEPS_V1,
  AGENT_RUN_PROFILE,
  AGENT_RUN_PROTOCOL_VERSION,
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  parseAgentProposalV1,
  proposalSideEffectV1,
  type AgentPlanStepV1,
  type AgentProposalV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  AgentProviderTurnError,
  runAgentProviderTurnV1,
} from '@/lib/automation/agent/agentProviderTurn';

const DOCUMENT_ID = 'doc-1';
const RUN_ID = 'run-1';
const APPROVED_AT = 100_000;
const ACTIVE_HANDLE = 'layer-2';

const readStep = { targetKind: 'none', tool: 'gimpshop.inspect_image' } as const;
const effectStep = { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop.manage_effect' } as const;
const propertiesStep = { targetKind: 'active-layer', tool: 'gimpshop.set_layer_properties' } as const;
const documentAdjustmentStep = { operation: 'exposure', targetKind: 'document', tool: 'gimpshop.add_adjustment' } as const;

const freshBudget: AgentRunPlanBudgetInputV1 = {
  maxTurns: MAX_AGENT_TURNS,
  maxMutations: MAX_AGENT_MUTATIONS,
  maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
  planTurn: 1,
  mutationsConsumed: 0,
  visualsConsumed: 0,
};

const readyPolicy: AgentOperationPolicyResolutionV1 = Object.freeze({
  status: 'ready' as const,
  origin: 'catalog-default' as const,
  policy: createDefaultAgentOperationPolicyV1(),
});

function admit(overrides: Partial<Parameters<typeof admitAgentRunPlanV1>[0]> = {}) {
  return admitAgentRunPlanV1({
    steps: [readStep, effectStep],
    armed: true,
    alreadyProposed: false,
    policy: readyPolicy,
    budget: freshBudget,
    documentId: DOCUMENT_ID,
    runId: RUN_ID,
    now: () => APPROVED_AT,
    ...overrides,
  });
}

function approvedPlan(steps: readonly AgentPlanStepV1[] = [readStep, effectStep]): AgentRunPlanStateV1 {
  const admission = admit({ steps });
  if (!admission.ok) throw new Error('fixture plan was refused: ' + admission.code);
  return approveAgentRunPlanV1(admission.state, () => APPROVED_AT);
}

const scope: AgentRunPlanScopeV1 = {
  documentId: DOCUMENT_ID,
  runId: RUN_ID,
  nowMs: APPROVED_AT + 1_000,
  activeLayerHandle: ACTIVE_HANDLE,
};

const effectProposal: AgentProposalV1 = {
  kind: 'tool-call',
  tool: 'gimpshop.manage_effect',
  args: { action: 'add', layer: ACTIVE_HANDLE, op: 'gaussian-blur', target: 'layer' },
};
const readProposal: AgentProposalV1 = {
  kind: 'tool-call',
  tool: 'gimpshop.inspect_image',
  args: { metrics: ['contrast'], scope: 'document' },
};

describe('agent run plan — vocabulary and envelope', () => {
  it('maps every tool in catalog order to its parser-owned operation vocabulary', () => {
    expect(Object.keys(AGENT_PLAN_STEP_OPERATIONS_V1)).toEqual([...AGENT_TOOL_NAMES]);
    expect(AGENT_PLAN_STEP_OPERATIONS_V1['gimpshop.manage_effect']).toBe(AGENT_EFFECT_OPS_V1);
    expect(AGENT_PLAN_STEP_OPERATIONS_V1['gimpshop.manage_selection']).toBe(AGENT_SELECTION_OPERATIONS_V1);
    expect(AGENT_PLAN_STEP_OPERATIONS_V1['gimpshop.inspect_image']).toEqual([]);
  });
  it('keeps the deferrable set to inspection plus the live ADR 0010 allowlistable intersection', () => {
    expect([...AGENT_PLAN_DEFERRABLE_OPERATION_CLASSES_V1]).toEqual([
      'inspect-document',
      ...AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1,
    ]);
    // ADR 0021 names this exact five-class envelope plus inspection.
    expect(AGENT_PLAN_DEFERRABLE_OPERATION_CLASSES_V1).toHaveLength(6);
  });

  // IMP18 lane C review fix. The copy table used to be keyed by `string`, so a
  // later widening of the ADR 0010 intersection would have compiled and then
  // rendered "No system description for this step" on a mutating step of a plan
  // the operator is being asked to approve.
  it('keys effect copy off the closed deferrable union, exhaustively', () => {
    expect(Object.keys(AGENT_PLAN_CLASS_COPY_V1).sort())
      .toEqual([...AGENT_PLAN_DEFERRABLE_OPERATION_CLASSES_V1].sort());
    for (const operationClass of AGENT_PLAN_DEFERRABLE_OPERATION_CLASSES_V1) {
      expect(AGENT_PLAN_CLASS_COPY_V1[operationClass].length).toBeGreaterThan(0);
      expect(agentPlanDeferrableClassV1(operationClass)).toBe(operationClass);
    }
    // A class outside the closed union narrows to null rather than reaching a
    // `string`-keyed lookup that would miss.
    expect(agentPlanDeferrableClassV1('layer-stack')).toBeNull();
    expect(agentPlanDeferrableClassV1(null)).toBeNull();
    // If ADR 0010's live intersection ever admits a class this literal set does
    // not name, the class stops being plan-deferrable (fail closed) and this
    // assertion fires so the widening has to be a deliberate edit with copy.
    for (const operationClass of AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1) {
      expect(AGENT_PLAN_DEFERRABLE_OPERATION_CLASSES_V1).toContain(operationClass);
    }
  });

  it('never renders a plan step without a system description', () => {
    const view = agentRunPlanViewModelV1(approvedPlan([readStep, effectStep, propertiesStep]));
    for (const step of view.steps) {
      expect(step.effectLabel).not.toBe('No system description for this step');
    }
  });

  it('derives the eligible tool set from the exhaustive tool-class map, not a literal', () => {
    expect([...AGENT_PLAN_ELIGIBLE_TOOLS_V1].sort()).toEqual([
      'gimpshop.add_adjustment',
      'gimpshop.add_text_layer',
      'gimpshop.get_status',
      'gimpshop.inspect_image',
      'gimpshop.inspect_rect',
      'gimpshop.manage_effect',
      'gimpshop.manage_layer_mask',
      'gimpshop.manage_selection',
      'gimpshop.set_layer_properties',
    ]);
    for (const tool of AGENT_PLAN_ELIGIBLE_TOOLS_V1) {
      const operationClass = agentPlanStepOperationClassV1(tool);
      expect(AGENT_PLAN_DEFERRABLE_OPERATION_CLASSES_V1).toContain(operationClass as AgentOperationClassV1);
    }
  });

  it('treats only inspection as non-mutating and an unknown tool as class-less', () => {
    expect(agentPlanStepMutatesV1('gimpshop.inspect_rect')).toBe(false);
    expect(agentPlanStepMutatesV1('gimpshop.manage_effect')).toBe(true);
    expect(agentPlanStepOperationClassV1('gimpshop.revert_last_agent_change')).toBeNull();
    expect(agentPlanStepOperationClassV1('gimpshop.not_a_tool')).toBeNull();
    expect(agentPlanStepOperationClassV1(42)).toBeNull();
  });

  it('keeps both code sets closed and free of overlap', () => {
    expect(new Set(AGENT_RUN_PLAN_REFUSAL_CODES_V1).size).toBe(AGENT_RUN_PLAN_REFUSAL_CODES_V1.length);
    expect(AGENT_RUN_PLAN_TEARDOWN_CODES_V1).toEqual(['plan-drift', 'plan-capability-gap']);
    for (const code of AGENT_RUN_PLAN_TEARDOWN_CODES_V1) {
      expect(AGENT_RUN_PLAN_REFUSAL_CODES_V1).not.toContain(code as never);
    }
  });
});

describe('agent run plan — closed parse', () => {
  it('accepts a well-formed plan and freezes every step', () => {
    const parsed = parseAgentRunPlanStepsV1([readStep, effectStep]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.steps).toHaveLength(2);
    expect(Object.isFrozen(parsed.steps)).toBe(true);
    expect(Object.isFrozen(parsed.steps[0])).toBe(true);
  });

  it('refuses rather than repairs every malformed shape', () => {
    expect(parseAgentRunPlanStepsV1(null)).toEqual({ ok: false, code: 'plan-malformed' });
    expect(parseAgentRunPlanStepsV1({ steps: [] })).toEqual({ ok: false, code: 'plan-malformed' });
    expect(parseAgentRunPlanStepsV1([{ ...readStep, extra: 1 }, effectStep]))
      .toEqual({ ok: false, code: 'plan-malformed' });
    expect(parseAgentRunPlanStepsV1([{ tool: 'gimpshop.inspect_image' }, effectStep]))
      .toEqual({ ok: false, code: 'plan-malformed' });
    const sparse = [readStep, effectStep];
    delete (sparse as unknown as Record<string, unknown>)['1'];
    expect(parseAgentRunPlanStepsV1(sparse).ok).toBe(false);
  });

  // IMP56: this parse used to accept a step whose own properties were accessors
  // or non-enumerable, because its local guard checked the prototype and symbol
  // keys but not the descriptors. The wire parse it is pinned to agree with
  // always refused both. These four shapes fail against that old body.
  it('refuses a step that is not an exact data record', () => {
    let accessorReads = 0;
    const accessorStep = Object.defineProperty({ targetKind: 'none' }, 'tool', {
      configurable: true,
      enumerable: true,
      get() {
        accessorReads += 1;
        return 'gimpshop.inspect_image';
      },
    });
    expect(parseAgentRunPlanStepsV1([accessorStep, effectStep]))
      .toEqual({ ok: false, code: 'plan-malformed' });
    // Refused without ever invoking the wire-supplied getter.
    expect(accessorReads).toBe(0);

    // `hasExactOwnKeys` reads `getOwnPropertyNames`, so a non-enumerable key
    // satisfies the exact-key check; only the descriptor tier catches it.
    const nonEnumerableStep = Object.defineProperty({ targetKind: 'none' }, 'tool', {
      configurable: true,
      enumerable: false,
      value: 'gimpshop.inspect_image',
      writable: true,
    });
    expect(Object.getOwnPropertyNames(nonEnumerableStep).sort()).toEqual(['targetKind', 'tool']);
    expect(parseAgentRunPlanStepsV1([nonEnumerableStep, effectStep]))
      .toEqual({ ok: false, code: 'plan-malformed' });

    // Still accepted: a frozen literal and a null-prototype bag are ordinary
    // data records, and the app builds both on purpose.
    expect(parseAgentRunPlanStepsV1([Object.freeze({ ...readStep }), Object.freeze({ ...effectStep })]).ok)
      .toBe(true);
    expect(parseAgentRunPlanStepsV1([Object.assign(Object.create(null), readStep), effectStep]).ok)
      .toBe(true);
  });

  it('agrees with the wire parser on the exact-data-record tier too', () => {
    const accessorStep = Object.defineProperty({ targetKind: 'none' }, 'tool', {
      configurable: true,
      enumerable: true,
      get: () => 'gimpshop.inspect_image',
    });
    const steps = [accessorStep, effectStep];
    expect(parseAgentProposalV1({ kind: 'plan-proposal', steps })).toBeNull();
    expect(parseAgentRunPlanStepsV1(steps).ok).toBe(false);
  });

  it('bounds the step count without truncating', () => {
    expect(parseAgentRunPlanStepsV1([readStep])).toEqual({ ok: false, code: 'plan-too-short' });
    const tooLong = Array.from({ length: AGENT_PLAN_MAX_STEPS_V1 + 1 }, (_, index) => index % 2 === 0 ? readStep : effectStep);
    expect(tooLong.length).toBeGreaterThan(AGENT_PLAN_MAX_STEPS_V1);
    expect(parseAgentRunPlanStepsV1(tooLong)).toEqual({ ok: false, code: 'plan-too-long' });
    expect(AGENT_PLAN_MIN_STEPS_V1).toBe(2);
  });

  it('names an unknown tool and an unknown target separately, and never coerces a non-string', () => {
    expect(parseAgentRunPlanStepsV1([{ targetKind: 'none', tool: 'gimpshop.not_a_tool' }, effectStep]))
      .toEqual({ ok: false, code: 'unknown-tool' });
    expect(parseAgentRunPlanStepsV1([{ targetKind: 'none', tool: 7 }, effectStep]))
      .toEqual({ ok: false, code: 'unknown-tool' });
    expect(parseAgentRunPlanStepsV1([{ targetKind: 'layer-handle', tool: 'gimpshop.manage_effect' }, effectStep]))
      .toEqual({ ok: false, code: 'unknown-target' });
    expect(parseAgentRunPlanStepsV1([{ targetKind: null, tool: 'gimpshop.manage_effect' }, effectStep]))
      .toEqual({ ok: false, code: 'unknown-target' });
  });

  it('requires, forbids, and validates the operation slot by its tool vocabulary', () => {
    expect(parseAgentRunPlanStepsV1([readStep, { targetKind: 'active-layer', tool: 'gimpshop.manage_effect' }]))
      .toEqual({ ok: false, code: 'unknown-operation' });
    expect(parseAgentRunPlanStepsV1([{ operation: 'gaussian-blur', ...readStep }, effectStep]))
      .toEqual({ ok: false, code: 'unknown-operation' });
    expect(parseAgentRunPlanStepsV1([{ operation: 'not-an-effect', targetKind: 'active-layer', tool: 'gimpshop.manage_effect' }, readStep]))
      .toEqual({ ok: false, code: 'unknown-operation' });
  });

  it('agrees with the wire parser on every accept and reject', () => {
    const cases: readonly unknown[] = [
      [readStep, effectStep],
      [readStep, effectStep, propertiesStep, documentAdjustmentStep],
      [readStep],
      Array.from({ length: AGENT_PLAN_MAX_STEPS_V1 + 1 }, (_, index) => index % 2 === 0 ? readStep : effectStep),
      [{ targetKind: 'none', tool: 'gimpshop.not_a_tool' }, effectStep],
      [{ targetKind: 'layer-handle', tool: 'gimpshop.manage_effect' }, effectStep],
      [{ ...readStep, extra: 1 }, effectStep],
      'not an array',
    ];
    for (const steps of cases) {
      const wire = parseAgentProposalV1({ kind: 'plan-proposal', steps });
      const coded = parseAgentRunPlanStepsV1(steps);
      expect(wire !== null).toBe(coded.ok);
    }
  });
});

describe('agent run plan — budget arithmetic', () => {
  it('derives plan-scoped caps from mutation count and validates against that derived budget', () => {
    const three = agentRunPlanBudgetFitV1([effectStep, propertiesStep, documentAdjustmentStep], freshBudget);
    expect(three).toMatchObject({ fits: true, mutationSteps: 3, requiredTurns: 6, turnsRemaining: 31 });
    const four = agentRunPlanBudgetFitV1(
      [effectStep, propertiesStep, documentAdjustmentStep, effectStep],
      freshBudget,
    );
    expect(four).toMatchObject({ fits: true, mutationSteps: 4, requiredTurns: 8, turnsRemaining: 31 });
    expect(deriveAgentRunPlanBudgetV1([readStep, effectStep])).toEqual({ maxTurns: 6, maxMutations: 1, maxVisualObservations: 2 });
    expect(deriveAgentRunPlanBudgetV1(Array.from({ length: 8 }, () => effectStep))).toEqual({ maxTurns: 16, maxMutations: 8, maxVisualObservations: 9 });
  });

  it('admits every legal step and mutation shape within the 16-turn plan cap', () => {
    let legalShapes = 0;
    for (
      let stepCount = AGENT_PLAN_MIN_STEPS_V1;
      stepCount <= AGENT_PLAN_MAX_STEPS_V1;
      stepCount += 1
    ) {
      for (let mutationCount = 0; mutationCount <= stepCount; mutationCount += 1) {
        legalShapes += 1;
        const steps = Array.from({ length: stepCount }, (_, index) =>
          index < mutationCount ? effectStep : readStep,
        );
        const budget = deriveAgentRunPlanBudgetV1(steps);
        const fit = agentRunPlanBudgetFitV1(steps, {
          ...budget,
          planTurn: 0,
          mutationsConsumed: 0,
          visualsConsumed: 0,
        });
        expect(fit.fits).toBe(true);
        expect(fit.requiredTurns).toBe(stepCount + mutationCount);
      }
    }
    expect(legalShapes).toBe(42);
  });

  it('keeps plan visual observations at the ADR 0022 reachability minimum', () => {
    for (let mutationCount = 1; mutationCount <= AGENT_PLAN_MAX_STEPS_V1; mutationCount += 1) {
      const steps = Array.from({ length: AGENT_PLAN_MAX_STEPS_V1 }, (_, index) =>
        index < mutationCount ? effectStep : readStep,
      );
      const budget = deriveAgentRunPlanBudgetV1(steps);
      // The initial reviewed preview spends one observation, leaving exactly
      // one per mutation and no spare slot for an ADR 0026 repair attempt.
      expect(budget.maxVisualObservations - 1).toBe(mutationCount);
      expect(
        agentRunPlanBudgetFitV1(steps, {
          ...budget,
          planTurn: 0,
          mutationsConsumed: 0,
          visualsConsumed: 1,
        }).fits,
      ).toBe(true);
      expect(
        agentRunPlanBudgetFitV1(steps, {
          ...budget,
          planTurn: 0,
          mutationsConsumed: 0,
          visualsConsumed: 2,
        }).fits,
      ).toBe(false);
    }
  });

  it('refuses when mutations, visual observations, or turns are already spent', () => {
    expect(agentRunPlanBudgetFitV1([effectStep, propertiesStep], {
      ...freshBudget,
      mutationsConsumed: MAX_AGENT_MUTATIONS - 1,
    }).fits).toBe(false);
    expect(agentRunPlanBudgetFitV1([effectStep, propertiesStep], {
      ...freshBudget,
      visualsConsumed: MAX_AGENT_VISUAL_OBSERVATIONS - 1,
    }).fits).toBe(false);
    expect(agentRunPlanBudgetFitV1([readStep, readStep], {
      ...freshBudget,
      planTurn: MAX_AGENT_TURNS - 1,
    }).fits).toBe(false);
  });

  // IMP18 lane C review fix. `integerOrZero` used to substitute 0 for an
  // unreadable count, which for planTurn/mutationsConsumed/visualsConsumed makes
  // the REMAINING budget larger — a guess in the permissive direction inside a
  // fail-closed module.
  it('fails closed on any budget field that is not a non-negative safe integer', () => {
    const unreadable: readonly Partial<AgentRunPlanBudgetInputV1>[] = [
      { mutationsConsumed: Number.NaN },
      { visualsConsumed: Number.NaN },
      { planTurn: Number.NaN },
      { planTurn: 1.5 },
      { planTurn: -1 },
      { mutationsConsumed: Number.POSITIVE_INFINITY },
      { maxTurns: Number.NaN },
      { maxMutations: undefined as unknown as number },
      { maxVisualObservations: '5' as unknown as number },
    ];
    for (const override of unreadable) {
      const fit = agentRunPlanBudgetFitV1(
        [effectStep, propertiesStep, documentAdjustmentStep],
        { ...freshBudget, ...override },
      );
      expect(fit.fits).toBe(false);
      expect(fit.turnsRemaining).toBe(0);
      expect(fit.mutationsRemaining).toBe(0);
      expect(fit.visualsRemaining).toBe(0);
    }
    // And the refusal reaches admission as a code, never as a silent admit.
    const refused = admit({ budget: { ...freshBudget, visualsConsumed: Number.NaN } });
    expect(refused).toMatchObject({ ok: false, code: 'plan-over-budget' });
    // The fail-closed fit still travels out, so the card names zeroes rather
    // than only saying the plan "does not fit".
    expect(refused.fit).toMatchObject({
      fits: false,
      turnsRemaining: 0,
      mutationsRemaining: 0,
      visualsRemaining: 0,
    });
  });

  it('never reports a negative remaining budget', () => {
    const fit = agentRunPlanBudgetFitV1([readStep, readStep], {
      ...freshBudget,
      planTurn: MAX_AGENT_TURNS + 5,
      mutationsConsumed: MAX_AGENT_MUTATIONS + 5,
      visualsConsumed: MAX_AGENT_VISUAL_OBSERVATIONS + 5,
    });
    expect(fit.turnsRemaining).toBe(0);
    expect(fit.mutationsRemaining).toBe(0);
    expect(fit.visualsRemaining).toBe(0);
  });
});

// IMP30 lane R0-P3. Admission used to compute the whole fit and then throw it
// away, so the operator approved a plan without being told what it would cost
// and a rejected plan said only that it "does not fit" — never a number.
describe('agent run plan — admission carries its arithmetic', () => {
  it('hands a fitting plan its own fit, with one verify turn charged per change', () => {
    const admission = admit();
    expect(admission.ok).toBe(true);
    if (!admission.ok) return;
    expect(admission.fit).toMatchObject({
      fits: true,
      mutationSteps: 1,
      // The documented arithmetic, restated from its parts rather than pasted.
      requiredTurns: 2 + 1,
      mutationsRemaining: 1,
      visualsRemaining: 2,
    });
    expect(admission.fit.requiredTurns).toBe(
      admission.state.steps.length + admission.fit.mutationSteps,
    );
    expect(Object.isFrozen(admission.fit)).toBe(true);
  });

  it('hands an over-budget refusal the figures it was refused on', () => {
    // Two visual observations already spent against a plan whose derived
    // approval budget grants exactly two: the one mutating step has no evidence
    // slot left, so the plan cannot fit.
    const refusal = admit({ budget: { ...freshBudget, visualsConsumed: 2 } });
    expect(refusal.ok).toBe(false);
    if (refusal.ok) return;
    expect(refusal.code).toBe('plan-over-budget');
    expect(refusal.fit).not.toBeNull();
    expect(refusal.fit).toMatchObject({
      fits: false,
      mutationSteps: 1,
      requiredTurns: 3,
      turnsRemaining: 6,
      mutationsRemaining: 1,
      visualsRemaining: 0,
    });
  });

  it('reports no fit at all for a refusal decided before the arithmetic runs', () => {
    for (const refusal of [
      admit({ armed: false }),
      admit({ alreadyProposed: true }),
      admit({ documentId: '' }),
      admit({ steps: 'nope' }),
      admit({ steps: [readStep, { targetKind: 'document', tool: 'gimpshop.resize_canvas', operation: 'resize-canvas' }] }),
    ]) {
      expect(refusal.ok).toBe(false);
      if (refusal.ok) continue;
      expect(refusal.code).not.toBe('plan-over-budget');
      // Null, never a fabricated zero-fit that a card could render as a cost.
      expect(refusal.fit).toBeNull();
    }
  });
});

describe('agent run plan — admission', () => {
  it('admits a well-formed armed plan and mints nothing', () => {
    const admission = admit();
    expect(admission.ok).toBe(true);
    if (!admission.ok) return;
    expect(admission.state).toMatchObject({
      status: 'proposed',
      cursor: 0,
      authorityGranted: false,
      durability: 'in-memory-session-only',
      approvedAtMs: null,
    });
    expect(Object.isFrozen(admission.state)).toBe(true);
  });

  // IMP18 lane C review fix. Admission had no arrival precondition at all, so a
  // plan emitted on turn 4 of a run that had already mutated the document twice
  // was admitted and given a review card — after the document had changed,
  // which is exactly what ADR 0013 and docs/AUTOMATION.md say cannot happen.
  it('refuses a plan that arrives after turn one or after a mutation has landed', () => {
    expect(admit({ budget: { ...freshBudget, planTurn: 4, mutationsConsumed: 2 } }))
      .toEqual({ ok: false, code: 'plan-not-first-turn', fit: null });
    expect(admit({ budget: { ...freshBudget, planTurn: 2 } }))
      .toEqual({ ok: false, code: 'plan-not-first-turn', fit: null });
    expect(admit({ budget: { ...freshBudget, planTurn: 0 } }))
      .toEqual({ ok: false, code: 'plan-not-first-turn', fit: null });
    expect(admit({ budget: { ...freshBudget, planTurn: Number.NaN } }))
      .toEqual({ ok: false, code: 'plan-not-first-turn', fit: null });
    expect(admit({ budget: { ...freshBudget, mutationsConsumed: 1 } }))
      .toEqual({ ok: false, code: 'plan-after-mutation', fit: null });
    expect(admit({ budget: { ...freshBudget, mutationsConsumed: Number.NaN } }))
      .toEqual({ ok: false, code: 'plan-after-mutation', fit: null });
    expect(admit({ budget: undefined as unknown as AgentRunPlanBudgetInputV1 }))
      .toEqual({ ok: false, code: 'plan-malformed', fit: null });
    // The gesture still outranks arrival: an un-armed run refuses first.
    expect(admit({ armed: false, budget: { ...freshBudget, planTurn: 4 } }))
      .toEqual({ ok: false, code: 'plan-not-armed', fit: null });
  });

  it('refuses an unarmed run, a second plan, and a dial that is not at milestones', () => {
    expect(admit({ armed: false })).toEqual({ ok: false, code: 'plan-not-armed', fit: null });
    expect(admit({ alreadyProposed: true })).toEqual({ ok: false, code: 'plan-already-proposed', fit: null });
    // ADR 0021 §Decision 4: the plan card is the re-timing consent, so
    // admission no longer reads the trust dial at all.
    expect(admit({}).ok).toBe(true);
  });

  it('refuses a whole plan for one forbidden step rather than trimming to the permitted prefix', () => {
    const withCanvasResize = admit({
      steps: [readStep, { operation: 'flip-horizontal', targetKind: 'document', tool: 'gimpshop.resize_canvas' }],
    });
    expect(withCanvasResize).toEqual({ ok: false, code: 'plan-step-forbidden', fit: null });
    const withClasslessUndo = admit({
      steps: [readStep, { targetKind: 'none', tool: 'gimpshop.revert_last_agent_change' }],
    });
    expect(withClasslessUndo).toEqual({ ok: false, code: 'plan-step-forbidden', fit: null });
  });

  it('lets an ADR 0014 policy refuse a plan before any mutation turn is spent', () => {
    const blocked = setAgentOperationPolicyClassV1(
      createDefaultAgentOperationPolicyV1(),
      'non-destructive-effects',
      'block',
    );
    expect(blocked.ok).toBe(true);
    expect(admit({
      policy: { status: 'ready', origin: 'stored', policy: blocked.policy },
    })).toEqual({ ok: false, code: 'plan-step-policy-blocked', fit: null });

    const asked = setAgentOperationPolicyClassV1(
      createDefaultAgentOperationPolicyV1(),
      'non-destructive-effects',
      'ask',
    );
    expect(asked.ok).toBe(true);
    expect(admit({
      policy: { status: 'ready', origin: 'stored', policy: asked.policy },
    })).toEqual({ ok: false, code: 'plan-step-policy-review-required', fit: null });

    expect(admit({ policy: unreadableAgentOperationPolicyResolutionV1('policy-malformed') }))
      .toEqual({ ok: false, code: 'plan-step-policy-review-required', fit: null });
  });

  it('fits eight approved mutations against its derived budget and rejects malformed scope', () => {
    expect(admit({
      steps: Array.from({ length: 8 }, () => effectStep),
    }).ok).toBe(true);
    expect(admit({ documentId: '' })).toEqual({ ok: false, code: 'plan-malformed', fit: null });
    expect(admit({ runId: '' })).toEqual({ ok: false, code: 'plan-malformed', fit: null });
  });

  it('re-parses its own input rather than trusting a caller-supplied shape', () => {
    expect(admit({ steps: [readStep] })).toEqual({ ok: false, code: 'plan-too-short', fit: null });
    expect(admit({ steps: 'nope' })).toEqual({ ok: false, code: 'plan-malformed', fit: null });
  });
});

describe('agent run plan — approval, expiry, and scope', () => {
  it('approves only from proposed, and declines only from proposed', () => {
    const admission = admit();
    if (!admission.ok) throw new Error('unreachable');
    const approved = approveAgentRunPlanV1(admission.state, () => APPROVED_AT);
    expect(approved).toMatchObject({ status: 'approved', approvedAtMs: APPROVED_AT, authorityGranted: false });
    // Re-approving an already-approved plan is a no-op, not a refreshed grant.
    expect(approveAgentRunPlanV1(approved, () => APPROVED_AT + 10)).toBe(approved);
    expect(declineAgentRunPlanV1(approved)).toBe(approved);
    expect(declineAgentRunPlanV1(admission.state)).toMatchObject({ status: 'declined' });
  });

  it('is live only inside its own document, run, and bounded lifetime', () => {
    const plan = approvedPlan();
    expect(agentRunPlanIsLiveV1(plan, scope)).toBe(true);
    expect(agentRunPlanIsLiveV1(null, scope)).toBe(false);
    expect(agentRunPlanIsLiveV1(plan, { ...scope, documentId: 'other-doc' })).toBe(false);
    expect(agentRunPlanIsLiveV1(plan, { ...scope, runId: 'other-run' })).toBe(false);
    expect(agentRunPlanIsLiveV1(plan, { ...scope, documentId: '' })).toBe(false);
    // A clock observed before approval is skew evidence, not a live plan.
    expect(agentRunPlanIsLiveV1(plan, { ...scope, nowMs: APPROVED_AT - 1 })).toBe(false);
    expect(agentRunPlanIsLiveV1(plan, { ...scope, nowMs: -1 })).toBe(false);
    expect(agentRunPlanIsLiveV1(plan, { ...scope, nowMs: APPROVED_AT + AGENT_RUN_PLAN_MAX_AGE_MS - 1 })).toBe(true);
    expect(agentRunPlanIsLiveV1(plan, { ...scope, nowMs: APPROVED_AT + AGENT_RUN_PLAN_MAX_AGE_MS })).toBe(false);
  });

  it('never treats a proposed, declined, completed, or torn-down plan as live', () => {
    const admission = admit();
    if (!admission.ok) throw new Error('unreachable');
    expect(agentRunPlanIsLiveV1(admission.state, scope)).toBe(false);
    expect(agentRunPlanIsLiveV1(declineAgentRunPlanV1(admission.state), scope)).toBe(false);
  });

  it('supplies a pending step only from a live approved plan', () => {
    const plan = approvedPlan();
    expect(approvedAgentRunPlanPendingStepV1(plan, scope)).toEqual(readStep);
    expect(approvedAgentRunPlanPendingStepV1(plan, {
      ...scope,
      nowMs: APPROVED_AT + AGENT_RUN_PLAN_MAX_AGE_MS,
    })).toBeUndefined();
    const tornDown = evaluateAgentRunPlanProposalV1(plan, effectProposal, scope).state;
    expect(approvedAgentRunPlanPendingStepV1(tornDown, scope)).toBeUndefined();
  });
});

describe('agent run plan — signature derivation', () => {
  it('resolves only the eligible tools, and only against the observed active layer', () => {
    expect(agentPlanProposalTargetKindV1(readProposal, ACTIVE_HANDLE)).toBe('none');
    expect(agentPlanProposalTargetKindV1(effectProposal, ACTIVE_HANDLE)).toBe('active-layer');
    expect(agentPlanProposalTargetKindV1(effectProposal, 'layer-9')).toBeNull();
    expect(agentPlanProposalTargetKindV1(effectProposal, null)).toBeNull();
    expect(agentPlanProposalTargetKindV1({
      kind: 'tool-call',
      tool: 'gimpshop.add_adjustment',
      args: { action: 'add', op: 'exposure', params: { exposure: 1 }, target: 'document' },
    }, ACTIVE_HANDLE)).toBe('document');
    expect(agentPlanProposalTargetKindV1({
      kind: 'tool-call',
      tool: 'gimpshop.set_layer_properties',
      args: { layer: ACTIVE_HANDLE, visible: false },
    }, ACTIVE_HANDLE)).toBe('active-layer');
    expect(agentPlanProposalTargetKindV1({
      kind: 'tool-call',
      tool: 'gimpshop.manage_selection',
      args: { operation: 'select-all' },
    }, ACTIVE_HANDLE)).toBe('document');
    expect(agentPlanProposalTargetKindV1({
      kind: 'tool-call',
      tool: 'gimpshop.manage_layer_mask',
      args: { operation: 'add-white-mask' },
    }, ACTIVE_HANDLE)).toBe('active-layer');
    expect(agentPlanProposalTargetKindV1({
      kind: 'tool-call',
      tool: 'gimpshop.add_text_layer',
      args: { content: 'Sale' },
    }, ACTIVE_HANDLE)).toBe('document');
    expect(agentPlanProposalTargetKindV1({ kind: 'finish', outcomeCode: 'completed' }, ACTIVE_HANDLE)).toBeNull();
  });
});

describe('agent run plan — matcher', () => {
  it('is inactive without a live approved plan', () => {
    expect(evaluateAgentRunPlanProposalV1(null, effectProposal, scope)).toMatchObject({
      outcome: 'plan-inactive',
      timing: 'review-now',
    });
    const stale = approvedPlan();
    expect(evaluateAgentRunPlanProposalV1(stale, effectProposal, { ...scope, runId: 'other-run' }))
      .toMatchObject({ outcome: 'plan-inactive', timing: 'review-now' });
  });

  it('advances the cursor on a match and defers only a deferrable mutating step', () => {
    const plan = approvedPlan();
    const first = evaluateAgentRunPlanProposalV1(plan, readProposal, scope);
    expect(first).toMatchObject({ outcome: 'plan-step-matched', timing: 'review-now' });
    expect(first.state?.cursor).toBe(1);
    const second = evaluateAgentRunPlanProposalV1(first.state, effectProposal, scope);
    expect(second).toMatchObject({ outcome: 'plan-completed', timing: 'defer-to-milestone' });
    expect(second.state?.status).toBe('completed');
    expect(second.state?.cursor).toBe(2);
  });

  it('defers a matched step regardless of the trust dial (ADR 0021 §Decision 4)', () => {
    const plan = approvedPlan([effectStep, propertiesStep]);
    const evaluated = evaluateAgentRunPlanProposalV1(plan, effectProposal, {
      ...scope,
    });
    // The approved plan card is itself the re-timing consent for its own
    // steps; the dial is no longer part of plan liveness.
    expect(evaluated.timing).toBe('defer-to-milestone');
  });

  it('permits visual checks, local region reviews, and finishes without advancing', () => {
    const plan = approvedPlan();
    for (const proposal of [
      { kind: 'visual-check', reasonCode: 'verify-result' },
      { kind: 'local-region-review', reasonCode: 'ambiguous-region' },
      { kind: 'finish', outcomeCode: 'completed' },
    ] as const) {
      const evaluated = evaluateAgentRunPlanProposalV1(plan, proposal, scope);
      expect(evaluated).toMatchObject({ outcome: 'plan-interleave', timing: 'review-now', teardownCode: null });
      expect(evaluated.state?.cursor).toBe(0);
      expect(evaluated.state?.status).toBe('approved');
    }
  });

  it('tears down on drift and on a capability gap, without aborting anything', () => {
    const plan = approvedPlan();
    expect(plan.budget).toEqual(deriveAgentRunPlanBudgetV1(plan.steps));
    const wrongTool = evaluateAgentRunPlanProposalV1(plan, effectProposal, scope);
    // The first step is the read, so an effect call here is drift.
    expect(wrongTool).toMatchObject({ outcome: 'plan-torn-down', timing: 'review-now', teardownCode: 'plan-drift' });
    expect(wrongTool.state).toMatchObject({ status: 'torn-down', teardownCode: 'plan-drift' });
    // Teardown revokes timing relief; it never restores or mutates the budget
    // counters that were already created at approval.
    expect(wrongTool.state?.budget).toEqual(plan.budget);

    const gap = evaluateAgentRunPlanProposalV1(
      plan,
      { kind: 'capability-gap', reasonCode: 'unsupported-command' },
      scope,
    );
    expect(gap).toMatchObject({ outcome: 'plan-torn-down', teardownCode: 'plan-capability-gap' });

    // A torn-down plan is no longer live, so the next proposal is inactive
    // rather than a second teardown: the run is simply review-every-change.
    expect(evaluateAgentRunPlanProposalV1(wrongTool.state, readProposal, scope))
      .toMatchObject({ outcome: 'plan-inactive', timing: 'review-now' });
  });

  it('treats a right tool with the wrong target as drift', () => {
    const plan = approvedPlan([effectStep, propertiesStep]);
    const documentTargeted: AgentProposalV1 = {
      kind: 'tool-call',
      tool: 'gimpshop.manage_effect',
      args: { action: 'add', op: 'gaussian-blur', target: 'document' },
    };
    expect(evaluateAgentRunPlanProposalV1(plan, documentTargeted, scope))
      .toMatchObject({ outcome: 'plan-torn-down', teardownCode: 'plan-drift' });
  });

  it('tears down when a tool call changes the approved operation', () => {
    const state = approvedPlan([readStep, effectStep]);
    const first = evaluateAgentRunPlanProposalV1(state, readProposal, scope);
    const wrongOperation = { ...effectProposal, args: { ...effectProposal.args, op: 'vignette' } } as AgentProposalV1;
    expect(agentPlanProposalOperationV1(wrongOperation)).toBe('vignette');
    expect(evaluateAgentRunPlanProposalV1(first.state, wrongOperation, scope)).toMatchObject({ outcome: 'plan-torn-down', teardownCode: 'plan-drift' });
  });
});

// Reachability, not behaviour: the plan subsystem is only worth anything if an
// armed run can actually arrive at it. This walks the real path end to end —
// the armed first turn declares the plan function, a provider call collapses
// into the sixth proposal kind, admission accepts those exact steps, approval
// arms the matcher, and a matching mutation is re-timed. Every one of these
// links is dead code if the arming wire is missing, so this test fails loudly
// rather than the subsystem going quietly unreachable again.
describe('agent run plan — reachability from an armed provider turn', () => {
  const providerRequest = {
    allowRemoteContent: true,
    budget: {
      maxMutations: MAX_AGENT_MUTATIONS,
      maxTurns: MAX_AGENT_TURNS,
      maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
    },
    goal: 'Measure the contrast, then soften the active layer.',
    journal: [],
    observation: {
      commandCatalogGeneration: 'b'.repeat(64),
      localBinding: { documentId: DOCUMENT_ID, height: 480, revision: 4, width: 640 },
      observationDigest: 'a'.repeat(64),
      summary: {
        activeLayer: { effectCount: 1, locked: false, maskCount: 0, styleCount: 0, type: 'raster', visible: true },
        document: { height: 480, revision: 4, width: 640 },
        selection: null,
        structure: { groupCount: 0, layerCount: 2, visibleLayerCount: 2 },
      },
    },
    runId: RUN_ID,
    turn: 1,
    version: AGENT_RUN_PROTOCOL_VERSION,
  };
  const planCall = {
    output: [{
      arguments: JSON.stringify({
        steps: [
          { targetKind: 'none', tool: 'gimpshop_inspect_image' },
          { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop_manage_effect' },
        ],
      }),
      call_id: 'provider-call',
      name: 'gimpshop_propose_plan',
      type: 'function_call',
    }],
  };

  it('carries an armed first turn all the way to an approved, matching plan', async () => {
    const response = await runAgentProviderTurnV1({
      idFactory: () => 'action-local',
      planArmed: true,
      request: providerRequest,
      responder: async () => planCall,
      route: { model: 'gemini-3.5-flash-lite', profile: AGENT_RUN_PROFILE },
    });
    expect(response.proposal.kind).toBe('plan-proposal');
    if (response.proposal.kind !== 'plan-proposal') return;

    const admission = admitAgentRunPlanV1({
      steps: response.proposal.steps,
      armed: true,
      alreadyProposed: false,
      policy: readyPolicy,
      budget: { ...freshBudget, planTurn: providerRequest.turn },
      documentId: DOCUMENT_ID,
      runId: RUN_ID,
      now: () => APPROVED_AT,
    });
    expect(admission.ok).toBe(true);
    if (!admission.ok) return;

    const approved = approveAgentRunPlanV1(admission.state, () => APPROVED_AT);
    expect(approved.status).toBe('approved');
    // The read step matches first and is never re-timed; the effect step then
    // matches and is the one an approved plan may defer.
    const afterRead = evaluateAgentRunPlanProposalV1(approved, readProposal, scope);
    expect(afterRead).toMatchObject({ outcome: 'plan-step-matched', timing: 'review-now' });
    const afterEffect = evaluateAgentRunPlanProposalV1(afterRead.state, effectProposal, scope);
    expect(afterEffect).toMatchObject({ outcome: 'plan-completed', timing: 'defer-to-milestone' });
  });

  it('never reaches admission for the same run un-armed', async () => {
    // Same request, same provider reply, arming withheld: the plan function is
    // not declared, so the turn fails closed before a plan proposal exists.
    await expect(runAgentProviderTurnV1({
      idFactory: () => 'action-local',
      request: providerRequest,
      responder: async () => planCall,
      route: { model: 'gemini-3.5-flash-lite', profile: AGENT_RUN_PROFILE },
    })).rejects.toBeInstanceOf(AgentProviderTurnError);
  });
});

describe('agent run plan — budget neutrality and view model', () => {
  it('mints no budget: a plan proposal has no side effect', () => {
    const proposal = parseAgentProposalV1({ kind: 'plan-proposal', steps: [readStep, effectStep] });
    expect(proposal).not.toBeNull();
    expect(proposalSideEffectV1(proposal!)).toBe('none');
  });

  it('renders a frozen, enum-only view model', () => {
    const view = agentRunPlanViewModelV1(approvedPlan([readStep, effectStep]));
    expect(Object.isFrozen(view)).toBe(true);
    expect(view).toMatchObject({ status: 'approved', stepCount: 2, mutationStepCount: 1, cursor: 0 });
    expect(view.steps[0]).toMatchObject({
      index: 0,
      tool: 'gimpshop.inspect_image',
      targetKind: 'none',
      operationClass: 'inspect-document',
      mutates: false,
      state: 'pending',
    });
    for (const step of view.steps) {
      expect(step.toolLabel.length).toBeGreaterThan(0);
      expect(step.targetLabel.length).toBeGreaterThan(0);
      expect(step.effectLabel.length).toBeGreaterThan(0);
    }
  });

  it('carries frozen directional storyboard copy without putting it in plan authority', () => {
    const state = approvedPlan([readStep, effectStep]);
    const view = agentRunPlanViewModelV1(
      state,
      null,
      null,
      [
        [],
        [
          { metric: 'channel-mean-red', sign: 1 },
          { metric: 'channel-mean-blue', sign: -1 },
        ],
      ],
    );
    expect(view.steps[0]?.predictions).toEqual([]);
    expect(view.steps[1]?.predictions).toEqual([
      { metric: 'channel-mean-red', direction: 'increase' },
      { metric: 'channel-mean-blue', direction: 'decrease' },
    ]);
    expect(Object.isFrozen(view.steps[1]?.predictions)).toBe(true);
    expect(Object.isFrozen(view.steps[1]?.predictions[0])).toBe(true);
    // The approved state — the only object admission and drift matching read
    // — remains exactly the closed tool/target/operation grammar.
    expect(JSON.stringify(state)).not.toContain('channel-mean-red');
    expect(Object.prototype.hasOwnProperty.call(state.steps[1] ?? {}, 'predictions')).toBe(false);
  });

  it('drops a misaligned prediction matrix atomically instead of decorating the wrong step', () => {
    const view = agentRunPlanViewModelV1(
      approvedPlan([readStep, effectStep]),
      null,
      null,
      [[{ metric: 'luminance-p50', sign: 1 }]],
    );
    expect(view.steps.map((step) => step.predictions)).toEqual([[], []]);
  });

  it('marks consumed steps done as the cursor advances', () => {
    const plan = approvedPlan();
    const advanced = evaluateAgentRunPlanProposalV1(plan, readProposal, scope).state;
    expect(advanced).not.toBeNull();
    const view = agentRunPlanViewModelV1(advanced!);
    expect(view.steps.map((step) => step.state)).toEqual(['done', 'pending']);
  });

  it('leaves the budget null for a one-argument caller and carries the fit for a two-argument one', () => {
    // The single-argument call is every existing caller; it must keep compiling
    // and must not invent a cost it was never handed.
    expect(agentRunPlanViewModelV1(approvedPlan()).budget).toBeNull();
    const admission = admit();
    expect(admission.ok).toBe(true);
    if (!admission.ok) return;
    const view = agentRunPlanViewModelV1(admission.state, admission.fit);
    expect(view.budget).toEqual(admission.fit);
    expect(Object.isFrozen(view.budget)).toBe(true);
    // Counts only. Nothing on this surface is a token or a price — the client
    // never observes provider token usage, so any such figure would be invented.
    for (const value of Object.values(view.budget ?? {})) {
      expect(typeof value === 'number' ? Number.isSafeInteger(value) : typeof value === 'boolean').toBe(true);
    }
  });
});
