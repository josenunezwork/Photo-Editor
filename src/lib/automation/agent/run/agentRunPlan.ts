/**
 * ADR 0013 Agent Run Plan Mode — the whole of the plan logic, as one pure
 * module.
 *
 * A plan is a *description* of an intended ordered run that the operator may
 * approve once. Approving it changes **when the human looks**, and only for
 * steps ADR 0010 already lists as deferrable. It is never authority:
 *
 * 1. **Mints nothing.** A plan proposal is not in `proposalSideEffectV1`'s
 *    mutation list, so it consumes no turn budget beyond its own turn, no
 *    mutation, and no visual observation. Approval mints nothing either.
 * 2. **Relief is a strict subset of ADR 0010's envelope.** A step is
 *    deferrable only if its operation class is in
 *    `AGENT_PLAN_DEFERRABLE_OPERATION_CLASSES_V1` (inspection plus the live
 *    ADR 0010 allowlistable intersection) AND the trust dial sits at
 *    `review-at-milestones`. Every step a plan can defer is a step a class
 *    grant could already have deferred; a plan additionally constrains the
 *    tool, the target, the order, and the count.
 * 3. **The ADR 0014 policy is a leading guard, not a peer.** This module never
 *    sees a `policy-blocked`/`policy-forces-review` decision at match time —
 *    the call site keeps every relief source strictly inside
 *    `policyDecision === 'no-policy-opinion'`. Admission additionally consults
 *    the policy per step so a class the operator blocked or asked about can
 *    never be planned in the first place.
 * 4. **Drift fails closed and never aborts.** A post-approval proposal that
 *    does not match the cursor tears the plan down and drops the run back to
 *    review-every-change. The proposal is not rejected, the run is not
 *    aborted, and nothing is undone.
 * 5. **No free text anywhere.** Steps are closed enums only; there is no
 *    handle, coordinate, parameter, identifier, or narration in a plan, so a
 *    plan cannot name a target or a treatment.
 * 6. **In-tab only.** Plan state is scoped to one document and one run, ages
 *    out on a bounded in-session lifetime, and is never persisted or placed in
 *    a receipt, a provider request, a companion POST, or any fetch.
 *
 * Pure and synchronous: no DOM, no React, no storage, no I/O, no clock. Every time value
 * arrives through an injected `now` or an explicit `nowMs`.
 */
import { isExactDataRecord } from '@/lib/automation/guards';
import {
  AGENT_PLAN_MAX_STEPS_V1,
  AGENT_PLAN_MIN_STEPS_V1,
  AGENT_PLAN_TARGET_KINDS_V1,
  AGENT_TOOL_NAMES,
  type AgentPlanStepV1,
  type AgentPlanTargetKindV1,
  type AgentProposalV1,
  type AgentToolNameV1,
  type AgentRunBudgetV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1,
  type AgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  evaluateAgentOperationPolicyV1,
  type AgentOperationPolicyResolutionV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import { AGENT_STEP_TOOL_CLASS_V1, AGENT_STEP_TOOL_COPY_V1 } from '@/lib/automation/agent/capability/agentStepExplanation';
import { AGENT_ADJUSTMENT_OPS_V1 } from '@/lib/automation/agent/agentAdjustment';
import { AGENT_EFFECT_OPS_V1 } from '@/lib/automation/agent/agentEffect';
import { AGENT_LAYER_MASK_OPERATIONS_V1 } from '@/lib/automation/agent/layer/agentLayerMask';
import { AGENT_LAYER_STACK_ACTIONS_V1 } from '@/lib/automation/agent/layer/agentLayerStack';
import { AGENT_LAYER_TRANSFORM_OPERATIONS_V1 } from '@/lib/automation/agent/layer/agentLayerTransform';
import { AGENT_RASTER_TRANSFORM_OPERATIONS_V1 } from '@/lib/automation/agent/agentRasterTransform';
import { AGENT_DOCUMENT_GEOMETRY_OPERATIONS_V1 } from '@/lib/automation/agent/recipe/agentRecipeActions';
import { AGENT_SELECTION_OPERATIONS_V1 } from '@/lib/automation/agent/selection/agentSelection';
import { AI_TREATMENT_PORTABLE_LOOK_IDS } from '@/lib/automation/project/aiTreatmentPlan';
import { AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';
import type { AgentOutcomeMetricV1 } from '@/lib/automation/agent/agentOutcomeAssertion';

export const AGENT_RUN_PLAN_VERSION = 'agent-run-plan-v1' as const;

/** Closed per-tool operation vocabulary for ADR 0021 plan steps. */
export const AGENT_PLAN_STEP_OPERATIONS_V1: Readonly<Record<AgentToolNameV1, readonly string[]>> = Object.freeze({
  'gimpshop.get_status': [],
  'gimpshop.inspect_image': [],
  'gimpshop.inspect_rect': [],
  'gimpshop.validate_recipe': AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1,
  'gimpshop.apply_recipe': AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1,
  'gimpshop.set_layer_properties': [],
  'gimpshop.add_adjustment': AGENT_ADJUSTMENT_OPS_V1,
  'gimpshop.transform_layer': AGENT_LAYER_TRANSFORM_OPERATIONS_V1,
  'gimpshop.revert_last_agent_change': [],
  'gimpshop.resize_canvas': AGENT_DOCUMENT_GEOMETRY_OPERATIONS_V1,
  'gimpshop.apply_portable_look': AI_TREATMENT_PORTABLE_LOOK_IDS,
  'gimpshop.add_text_layer': [],
  'gimpshop.update_text_content': [],
  'gimpshop.manage_effect': AGENT_EFFECT_OPS_V1,
  'gimpshop.manage_selection': AGENT_SELECTION_OPERATIONS_V1,
  'gimpshop.manage_layer_stack': AGENT_LAYER_STACK_ACTIONS_V1,
  'gimpshop.manage_layer_mask': AGENT_LAYER_MASK_OPERATIONS_V1,
  'gimpshop.transform_raster_layer': AGENT_RASTER_TRANSFORM_OPERATIONS_V1,
  'gimpshop.request_export': [],
});

/**
 * Bounded in-session lifetime, deliberately the same 30 minutes an ADR 0010
 * grant gets: an abandoned tab must not hold a live relaxation of either kind.
 */
export const AGENT_RUN_PLAN_MAX_AGE_MS = 30 * 60_000;

/**
 * Inspection plus the live ADR 0010 allowlistable intersection. This is the
 * whole of the relief envelope; a class outside it refuses the plan at review
 * rather than silently reviewing every change under a plan that claimed
 * otherwise. Expanding this requires a new ADR, not a code change — and the
 * allowlistable half already fails closed against the capability catalog.
 */
/**
 * The literal deferrable vocabulary. It is spelled out rather than derived so
 * the class set is a *closed union* at compile time: `AGENT_PLAN_CLASS_COPY_V1`
 * is keyed off it, so a class cannot join the plan surface without copy, and
 * `agentRunPlanViewModelV1` needs no "no description" fallback branch. Widening
 * the live ADR 0010 intersection beyond this literal set therefore does not
 * silently degrade the card — the new class simply is not plan-deferrable, and
 * `agentRunPlan.test.ts` fails loudly so the widening is a deliberate edit here.
 */
const AGENT_PLAN_DEFERRABLE_CLASS_IDS_V1 = Object.freeze([
  'inspect-document',
  'non-destructive-effects',
  'layer-properties',
  'selection-algebra',
  'layer-mask-authoring',
  'text-creation',
] as const satisfies readonly AgentOperationClassV1[]);

export type AgentPlanDeferrableClassV1 = (typeof AGENT_PLAN_DEFERRABLE_CLASS_IDS_V1)[number];

export const AGENT_PLAN_DEFERRABLE_OPERATION_CLASSES_V1: readonly AgentPlanDeferrableClassV1[] =
  Object.freeze(
    AGENT_PLAN_DEFERRABLE_CLASS_IDS_V1.filter(
      (id) => id === 'inspect-document' || AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1.includes(id),
    ),
  );

/** Narrows an operation class to the closed deferrable union, or null. */
export function agentPlanDeferrableClassV1(
  operationClass: AgentOperationClassV1 | null,
): AgentPlanDeferrableClassV1 | null {
  if (operationClass === null) return null;
  return AGENT_PLAN_DEFERRABLE_OPERATION_CLASSES_V1
    .find((candidate) => candidate === operationClass) ?? null;
}

function classIsDeferrable(operationClass: AgentOperationClassV1 | null): boolean {
  return agentPlanDeferrableClassV1(operationClass) !== null;
}

/** The exhaustive tool→class map decides this; no tool name is spelled twice. */
export const AGENT_PLAN_ELIGIBLE_TOOLS_V1: readonly AgentToolNameV1[] = Object.freeze(
  AGENT_TOOL_NAMES.filter((tool) => classIsDeferrable(AGENT_STEP_TOOL_CLASS_V1[tool])),
);

export function agentPlanStepOperationClassV1(tool: unknown): AgentOperationClassV1 | null {
  if (typeof tool !== 'string') return null;
  const known = AGENT_TOOL_NAMES.find((candidate) => candidate === tool);
  return known === undefined ? null : AGENT_STEP_TOOL_CLASS_V1[known];
}

/** Inspection classes read; every other deferrable class changes the document. */
export function agentPlanStepMutatesV1(tool: unknown): boolean {
  const operationClass = agentPlanStepOperationClassV1(tool);
  return operationClass !== null && operationClass !== 'inspect-document';
}

/** Closed refusal set. No repair, no truncation, no coercion, no guess. */
export type AgentRunPlanRefusalCodeV1 =
  | 'plan-malformed'
  | 'plan-too-short'
  | 'plan-too-long'
  | 'unknown-tool'
  | 'unknown-target'
  | 'unknown-operation'
  | 'plan-not-armed'
  | 'plan-already-proposed'
  | 'plan-not-first-turn'
  | 'plan-after-mutation'
  | 'plan-step-forbidden'
  | 'plan-step-policy-blocked'
  | 'plan-step-policy-review-required'
  | 'plan-over-budget';

export const AGENT_RUN_PLAN_REFUSAL_CODES_V1 = Object.freeze([
  'plan-malformed',
  'plan-too-short',
  'plan-too-long',
  'unknown-tool',
  'unknown-target',
  'unknown-operation',
  'plan-not-armed',
  'plan-already-proposed',
  'plan-not-first-turn',
  'plan-after-mutation',
  'plan-step-forbidden',
  'plan-step-policy-blocked',
  'plan-step-policy-review-required',
  'plan-over-budget',
] as const satisfies readonly AgentRunPlanRefusalCodeV1[]);

/** Why an approved plan stopped applying. Never an abort, never an undo. */
export type AgentRunPlanTeardownCodeV1 = 'plan-drift' | 'plan-capability-gap';

export const AGENT_RUN_PLAN_TEARDOWN_CODES_V1 = Object.freeze([
  'plan-drift',
  'plan-capability-gap',
] as const satisfies readonly AgentRunPlanTeardownCodeV1[]);

export type AgentRunPlanStatusV1 =
  | 'proposed'
  | 'approved'
  | 'declined'
  | 'completed'
  | 'torn-down';

export interface AgentRunPlanStateV1 {
  readonly version: typeof AGENT_RUN_PLAN_VERSION;
  readonly status: AgentRunPlanStatusV1;
  readonly steps: readonly AgentPlanStepV1[];
  /** Index of the next step this plan expects; equals `steps.length` when done. */
  readonly cursor: number;
  /** The exact document this plan is scoped to. */
  readonly documentId: string;
  /** The exact run this plan is scoped to. */
  readonly runId: string;
  readonly proposedAtMs: number;
  readonly approvedAtMs: number | null;
  readonly teardownCode: AgentRunPlanTeardownCodeV1 | null;
  /** Structural marker: this state must never reach durable storage. */
  readonly durability: 'in-memory-session-only';
  /**
   * Always false: this state object is not executable authority. Human
   * approval separately installs the exact capped plan budget below; every
   * step still passes the ordinary consent, policy, checkpoint, and witness
   * gates.
   */
  readonly authorityGranted: false;
  /** Installed exactly at approval; never persisted or restored after teardown. */
  readonly budget: Readonly<AgentRunBudgetV1> | null;
}

export type AgentRunPlanStepsParseV1 =
  | Readonly<{ readonly ok: true; readonly steps: readonly AgentPlanStepV1[] }>
  | Readonly<{ readonly ok: false; readonly code: AgentRunPlanRefusalCodeV1 }>;

const TARGET_KINDS = new Set<string>(AGENT_PLAN_TARGET_KINDS_V1);

function hasExactOwnKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.getOwnPropertyNames(record);
  if (actual.length !== keys.length) return false;
  for (const key of actual) if (!keys.includes(key)) return false;
  return true;
}

function refuseSteps(code: AgentRunPlanRefusalCodeV1): AgentRunPlanStepsParseV1 {
  return Object.freeze({ ok: false as const, code });
}

/**
 * The operator-facing plan parse. It names *why*, from a closed set, where the
 * wire parser (`parseAgentProposalV1`) only answers value-or-null. A five-step
 * plan is `plan-too-long`; it is never trimmed to four.
 */
export function parseAgentRunPlanStepsV1(value: unknown): AgentRunPlanStepsParseV1 {
  if (!Array.isArray(value)) return refuseSteps('plan-malformed');
  if (Object.getOwnPropertySymbols(value).length > 0) return refuseSteps('plan-malformed');
  if (Object.keys(value).length !== value.length) return refuseSteps('plan-malformed');
  if (value.length < AGENT_PLAN_MIN_STEPS_V1) return refuseSteps('plan-too-short');
  if (value.length > AGENT_PLAN_MAX_STEPS_V1) return refuseSteps('plan-too-long');
  const steps: AgentPlanStepV1[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) return refuseSteps('plan-malformed');
    const step: unknown = descriptor.value;
    // `isExactDataRecord`, not the looser plain-record tier: this parse is
    // pinned to agree with the wire parse in `agentRunProtocol.ts`, whose
    // `ownRecord` demands the same enumerable-data descriptors the loop above
    // already demands of the array's own slots. Reading `step.tool` through an
    // accessor would run wire-supplied code; `hasExactOwnKeys` reads
    // `getOwnPropertyNames`, so a non-enumerable key would otherwise satisfy
    // the exact-key check and then be read.
    if (!isExactDataRecord(step) || (!hasExactOwnKeys(step, ['tool', 'targetKind']) && !hasExactOwnKeys(step, ['tool', 'targetKind', 'operation']))) return refuseSteps('plan-malformed');
    const tool = step.tool;
    // `typeof` first: a regex or a Set lookup on a non-string coerces, and a
    // coerced match is a silent guess.
    if (typeof tool !== 'string' || !AGENT_TOOL_NAMES.some((candidate) => candidate === tool)) {
      return refuseSteps('unknown-tool');
    }
    const targetKind = step.targetKind;
    if (typeof targetKind !== 'string' || !TARGET_KINDS.has(targetKind)) return refuseSteps('unknown-target');
    const operations = AGENT_PLAN_STEP_OPERATIONS_V1[tool as AgentToolNameV1];
    const operation = step.operation;
    if (operations.length === 0 ? operation !== undefined : typeof operation !== 'string' || !operations.includes(operation)) return refuseSteps('unknown-operation');
    const parsedOperation = typeof operation === 'string' ? operation : undefined;
    steps.push(Object.freeze({
      tool: tool as AgentToolNameV1,
      targetKind: targetKind as AgentPlanTargetKindV1,
      ...(parsedOperation === undefined ? {} : { operation: parsedOperation }),
    }));
  }
  return Object.freeze({ ok: true as const, steps: Object.freeze(steps) });
}

/**
 * Remaining-budget inputs for plan admission. Integers only; the caller reads
 * them from the run's own counters so this module needs no run object.
 */
export interface AgentRunPlanBudgetInputV1 {
  readonly maxTurns: number;
  readonly maxMutations: number;
  readonly maxVisualObservations: number;
  /** The turn the plan itself arrived on; it is already spent. */
  readonly planTurn: number;
  readonly mutationsConsumed: number;
  readonly visualsConsumed: number;
}

export interface AgentRunPlanBudgetFitV1 {
  readonly fits: boolean;
  readonly mutationSteps: number;
  readonly requiredTurns: number;
  readonly turnsRemaining: number;
  readonly mutationsRemaining: number;
  readonly visualsRemaining: number;
}

function integerOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : 0;
}

/**
 * A budget count is a non-negative safe integer or it is nothing. Substituting
 * zero for an unreadable count would make the *remaining* budget larger for
 * `planTurn`/`mutationsConsumed`/`visualsConsumed` — a guess in the permissive
 * direction, which this module never makes.
 */
function budgetCountOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * Conservative integer arithmetic. `requiredTurns` charges one verify turn per
 * mutation step because the post-mutation visual-evidence invariant will
 * demand one; on a fresh run that caps a plan at three mutation steps.
 *
 * Fail closed: any budget field that is not a non-negative safe integer makes
 * the whole fit `false` with every remainder reported as zero. Admission turns
 * that into a `plan-over-budget` refusal, so an unreadable counter can never
 * widen what a plan is allowed to cover.
 */
export function agentRunPlanBudgetFitV1(
  steps: readonly AgentPlanStepV1[],
  budget: AgentRunPlanBudgetInputV1,
): AgentRunPlanBudgetFitV1 {
  let mutationSteps = 0;
  for (const step of steps) if (agentPlanStepMutatesV1(step.tool)) mutationSteps += 1;
  const requiredTurns = steps.length + mutationSteps;
  const maxTurns = budgetCountOrNull(budget.maxTurns);
  const maxMutations = budgetCountOrNull(budget.maxMutations);
  const maxVisualObservations = budgetCountOrNull(budget.maxVisualObservations);
  const planTurn = budgetCountOrNull(budget.planTurn);
  const mutationsConsumed = budgetCountOrNull(budget.mutationsConsumed);
  const visualsConsumed = budgetCountOrNull(budget.visualsConsumed);
  if (
    maxTurns === null || maxMutations === null || maxVisualObservations === null
    || planTurn === null || mutationsConsumed === null || visualsConsumed === null
  ) {
    return Object.freeze({
      fits: false,
      mutationSteps,
      requiredTurns,
      turnsRemaining: 0,
      mutationsRemaining: 0,
      visualsRemaining: 0,
    });
  }
  const turnsRemaining = Math.max(0, maxTurns - planTurn);
  const mutationsRemaining = Math.max(0, maxMutations - mutationsConsumed);
  const visualsRemaining = Math.max(0, maxVisualObservations - visualsConsumed);
  return Object.freeze({
    fits: mutationSteps <= mutationsRemaining
      && mutationSteps <= visualsRemaining
      && requiredTurns <= turnsRemaining,
    mutationSteps,
    requiredTurns,
    turnsRemaining,
    mutationsRemaining,
    visualsRemaining,
  });
}

export interface AgentRunPlanAdmissionInputV1 {
  /** Raw wire steps; re-parsed here so admission never trusts a caller's shape. */
  readonly steps: unknown;
  /** The operator's explicit Plan Mode gesture for this run. */
  readonly armed: boolean;
  /** At most one plan proposal per run, whatever its outcome. */
  readonly alreadyProposed: boolean;
  readonly policy: AgentOperationPolicyResolutionV1 | null;
  readonly budget: AgentRunPlanBudgetInputV1;
  readonly documentId: string;
  readonly runId: string;
  /** Injectable clock; this module reads none. */
  readonly now?: () => number;
}

/**
 * Admission carries its arithmetic out with it. The fit is what the operator is
 * actually being asked to approve — how many turns the plan needs and what is
 * left of each budget — so collapsing it into a bare code would ask for consent
 * to a number the card could not name. `fit` is non-null on every success and
 * on a `plan-over-budget` refusal; it is null for the refusals that happen
 * before any fit is computed (malformed input, an unarmed run, a forbidden or
 * policy-tightened step), where there is no arithmetic to report.
 */
export type AgentRunPlanAdmissionV1 =
  | Readonly<{
    readonly ok: true;
    readonly state: AgentRunPlanStateV1;
    readonly fit: AgentRunPlanBudgetFitV1;
  }>
  | Readonly<{
    readonly ok: false;
    readonly code: AgentRunPlanRefusalCodeV1;
    readonly fit: AgentRunPlanBudgetFitV1 | null;
  }>;

function refuseAdmission(
  code: AgentRunPlanRefusalCodeV1,
  fit: AgentRunPlanBudgetFitV1 | null = null,
): AgentRunPlanAdmissionV1 {
  return Object.freeze({ ok: false as const, code, fit });
}

function freezeState(state: {
  status: AgentRunPlanStatusV1;
  steps: readonly AgentPlanStepV1[];
  cursor: number;
  documentId: string;
  runId: string;
  proposedAtMs: number;
  approvedAtMs: number | null;
  teardownCode: AgentRunPlanTeardownCodeV1 | null;
  budget: Readonly<AgentRunBudgetV1> | null;
}): AgentRunPlanStateV1 {
  return Object.freeze({
    version: AGENT_RUN_PLAN_VERSION,
    status: state.status,
    steps: Object.freeze(state.steps.map((step) => Object.freeze({ ...step }))),
    cursor: state.cursor,
    documentId: state.documentId,
    runId: state.runId,
    proposedAtMs: state.proposedAtMs,
    approvedAtMs: state.approvedAtMs,
    teardownCode: state.teardownCode,
    budget: state.budget === null ? null : Object.freeze({ ...state.budget }),
    durability: 'in-memory-session-only' as const,
    authorityGranted: false as const,
  });
}

/** ADR 0022 candidate budget. This is the only source for plan-scoped caps. */
export function deriveAgentRunPlanBudgetV1(
  steps: readonly AgentPlanStepV1[],
): Readonly<AgentRunBudgetV1> {
  let maxMutations = 0;
  for (const step of steps) if (agentPlanStepMutatesV1(step.tool)) maxMutations += 1;
  maxMutations = Math.min(maxMutations, MAX_AGENT_PLAN_MUTATIONS_V1);
  return Object.freeze({
    maxMutations,
    maxVisualObservations: Math.min(maxMutations + 1, MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1),
    maxTurns: Math.min(MAX_AGENT_PLAN_TURNS_V1, 2 * steps.length + 2),
  });
}

const MAX_AGENT_PLAN_MUTATIONS_V1 = 8;
const MAX_AGENT_PLAN_VISUAL_OBSERVATIONS_V1 = 9;
const MAX_AGENT_PLAN_TURNS_V1 = 16;

/**
 * The single admission gate. Every refusal happens here, at plan review, BEFORE
 * any mutation turn is spent — a forbidden or policy-tightened class can never
 * reach an executor under a plan, because the plan never becomes approvable.
 */
export function admitAgentRunPlanV1(input: AgentRunPlanAdmissionInputV1): AgentRunPlanAdmissionV1 {
  if (typeof input.documentId !== 'string' || input.documentId.length === 0) return refuseAdmission('plan-malformed');
  if (typeof input.runId !== 'string' || input.runId.length === 0) return refuseAdmission('plan-malformed');
  if (input.armed !== true) return refuseAdmission('plan-not-armed');
  if (input.alreadyProposed === true) return refuseAdmission('plan-already-proposed');
  // ADR 0013 §Arrival, enforced here rather than assumed from the call site: a
  // plan describes a run *before it changes anything*. A plan that arrives on
  // any turn but the first, or after a mutation has already landed, is not a
  // description of this run and is refused with a coded reason — it is never
  // admitted, and no review card is ever built for it. `budget.planTurn` is
  // 1-based and the arriving plan's own turn is already spent.
  const budget: unknown = input.budget;
  if (budget === null || typeof budget !== 'object') return refuseAdmission('plan-malformed');
  const budgetRecord = budget as AgentRunPlanBudgetInputV1;
  if (budgetCountOrNull(budgetRecord.planTurn) !== 1) return refuseAdmission('plan-not-first-turn');
  if (budgetCountOrNull(budgetRecord.mutationsConsumed) !== 0) return refuseAdmission('plan-after-mutation');
  // ADR 0021 §Decision 4: the approved plan card IS the milestone evidence
  // for its own steps. Admission no longer requires the trust dial to sit at
  // review-at-milestones — a gate that was browser-unreachable for a fresh
  // document (grants need a live run id; plans must arrive on turn 1).
  const parsed = parseAgentRunPlanStepsV1(input.steps);
  if (!parsed.ok) return refuseAdmission(parsed.code);
  for (const step of parsed.steps) {
    const operationClass = agentPlanStepOperationClassV1(step.tool);
    if (!classIsDeferrable(operationClass)) return refuseAdmission('plan-step-forbidden');
    const decision = evaluateAgentOperationPolicyV1(input.policy, operationClass);
    if (decision === 'policy-blocked') return refuseAdmission('plan-step-policy-blocked');
    if (decision !== 'no-policy-opinion') return refuseAdmission('plan-step-policy-review-required');
  }
  // Fit against the candidate approval budget, not the flat default that the
  // approval will replace. Counters remain from the current run.
  const candidateBudget = deriveAgentRunPlanBudgetV1(parsed.steps);
  // The proposal turn happened before the approval and therefore is not part
  // of the approved plan segment. Its mutation/visual counters remain part of
  // the fail-closed check (and must both be zero above).
  const fit = agentRunPlanBudgetFitV1(parsed.steps, { ...input.budget, ...candidateBudget, planTurn: 0 });
  if (!fit.fits) return refuseAdmission('plan-over-budget', fit);
  const nowMs = integerOrZero(input.now?.() ?? 0);
  return Object.freeze({
    ok: true as const,
    fit,
    state: freezeState({
      status: 'proposed',
      steps: parsed.steps,
      cursor: 0,
      documentId: input.documentId,
      runId: input.runId,
      proposedAtMs: nowMs,
      approvedAtMs: null,
      teardownCode: null,
      budget: null,
    }),
  });
}

/** The only path from `proposed` to `approved`; the caller's gesture is human. */
export function approveAgentRunPlanV1(
  state: AgentRunPlanStateV1,
  now?: () => number,
): AgentRunPlanStateV1 {
  if (state.status !== 'proposed') return state;
  return freezeState({
    status: 'approved',
    steps: state.steps,
    cursor: 0,
    documentId: state.documentId,
    runId: state.runId,
    proposedAtMs: state.proposedAtMs,
    approvedAtMs: integerOrZero(now?.() ?? 0),
    teardownCode: null,
    budget: deriveAgentRunPlanBudgetV1(state.steps),
  });
}

export function declineAgentRunPlanV1(state: AgentRunPlanStateV1): AgentRunPlanStateV1 {
  if (state.status !== 'proposed') return state;
  return freezeState({
    status: 'declined',
    steps: state.steps,
    cursor: 0,
    documentId: state.documentId,
    runId: state.runId,
    proposedAtMs: state.proposedAtMs,
    approvedAtMs: null,
    teardownCode: null,
    budget: state.budget,
  });
}

/** Teardown drops the run to review-every-change. It aborts and undoes nothing. */
export function tearDownAgentRunPlanV1(
  state: AgentRunPlanStateV1,
  code: AgentRunPlanTeardownCodeV1,
): AgentRunPlanStateV1 {
  return freezeState({
    status: 'torn-down',
    steps: state.steps,
    cursor: state.cursor,
    documentId: state.documentId,
    runId: state.runId,
    proposedAtMs: state.proposedAtMs,
    approvedAtMs: state.approvedAtMs,
    teardownCode: code,
    budget: state.budget,
  });
}

export interface AgentRunPlanScopeV1 {
  readonly documentId: string;
  readonly runId: string;
  readonly nowMs: number;
  /**
   * The observed active layer handle, or null when no document graph is
   * available. A plan step can only name the active layer, so an absent handle
   * fails closed to "no signature" and therefore to drift.
   */
  readonly activeLayerHandle: string | null;
}

function isValidTimeMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Fail-closed liveness: absent state, version drift, wrong document, wrong run,
 * invalid clock, a clock observed before approval, and age-out all evaluate
 * false. An approved plan is live only inside its own document, run, and
 * bounded lifetime.
 */
export function agentRunPlanIsLiveV1(
  state: AgentRunPlanStateV1 | null | undefined,
  scope: AgentRunPlanScopeV1,
): boolean {
  if (!state || state.version !== AGENT_RUN_PLAN_VERSION) return false;
  if (state.status !== 'approved') return false;
  if (typeof scope.documentId !== 'string' || scope.documentId.length === 0) return false;
  if (typeof scope.runId !== 'string' || scope.runId.length === 0) return false;
  if (state.documentId !== scope.documentId || state.runId !== scope.runId) return false;
  if (!isValidTimeMs(scope.nowMs) || !isValidTimeMs(state.approvedAtMs)) return false;
  // A clock observed before the approval existed is evidence of skew.
  if (scope.nowMs < state.approvedAtMs) return false;
  return scope.nowMs - state.approvedAtMs < AGENT_RUN_PLAN_MAX_AGE_MS;
}

/**
 * The only run-loop projection of plan authority: its current pending step.
 * This remains undefined for a proposed, completed, torn-down, wrong-scope,
 * or expired plan, so consumers cannot accidentally revive its proof relief.
 */
export function approvedAgentRunPlanPendingStepV1(
  state: AgentRunPlanStateV1 | null | undefined,
  scope: AgentRunPlanScopeV1,
): AgentPlanStepV1 | undefined {
  if (!agentRunPlanIsLiveV1(state, scope) || !state) return undefined;
  return state.steps[state.cursor];
}

/**
 * Derives a proposal's plan signature. Returns null whenever the proposal
 * cannot be described as a plan step at all — a non-eligible tool, a layer
 * handle that is not the observed active layer, a missing or unrecognized
 * target. Null means drift, never a lenient match.
 */
export function agentPlanProposalTargetKindV1(
  proposal: AgentProposalV1,
  activeLayerHandle: string | null,
): AgentPlanTargetKindV1 | null {
  if (proposal.kind !== 'tool-call') return null;
  if (!AGENT_PLAN_ELIGIBLE_TOOLS_V1.includes(proposal.tool)) return null;
  if (agentPlanStepOperationClassV1(proposal.tool) === 'inspect-document') return 'none';
  const args = proposal.args;
  if (proposal.tool === 'gimpshop.manage_selection' || proposal.tool === 'gimpshop.add_text_layer') {
    return 'document';
  }
  const layer = typeof args.layer === 'string' ? args.layer : null;
  const matchesActiveLayer = layer !== null
    && typeof activeLayerHandle === 'string'
    && activeLayerHandle.length > 0
    && layer === activeLayerHandle;
  if (proposal.tool === 'gimpshop.set_layer_properties') {
    return matchesActiveLayer ? 'active-layer' : null;
  }
  if (proposal.tool === 'gimpshop.manage_layer_mask') {
    return activeLayerHandle === null ? null : 'active-layer';
  }
  // add_adjustment / manage_effect declare their own closed target.
  const target = typeof args.target === 'string' ? args.target : null;
  if (target === 'document') return layer === null ? 'document' : null;
  if (target === 'layer') return matchesActiveLayer ? 'active-layer' : null;
  return null;
}

/** Returns the closed operation signature a concrete proposal declares. */
export function agentPlanProposalOperationV1(proposal: AgentProposalV1): string | undefined | null {
  if (proposal.kind !== 'tool-call') return null;
  const vocabulary = AGENT_PLAN_STEP_OPERATIONS_V1[proposal.tool];
  if (vocabulary.length === 0) return undefined;
  const key = proposal.tool === 'gimpshop.manage_effect' || proposal.tool === 'gimpshop.add_adjustment'
    ? 'op'
    : proposal.tool === 'gimpshop.manage_layer_stack' ? 'action'
      : proposal.tool === 'gimpshop.apply_portable_look' ? 'presetId'
        : 'operation';
  const operation = proposal.args[key];
  return typeof operation === 'string' && vocabulary.includes(operation) ? operation : null;
}

export type AgentRunPlanOutcomeV1 =
  | 'plan-inactive'
  | 'plan-interleave'
  | 'plan-step-matched'
  | 'plan-completed'
  | 'plan-torn-down';

export type AgentRunPlanTimingV1 = 'review-now' | 'defer-to-milestone';

export interface AgentRunPlanEvaluationV1 {
  readonly outcome: AgentRunPlanOutcomeV1;
  readonly timing: AgentRunPlanTimingV1;
  readonly state: AgentRunPlanStateV1 | null;
  readonly teardownCode: AgentRunPlanTeardownCodeV1 | null;
}

function evaluation(
  outcome: AgentRunPlanOutcomeV1,
  timing: AgentRunPlanTimingV1,
  state: AgentRunPlanStateV1 | null,
  teardownCode: AgentRunPlanTeardownCodeV1 | null = null,
): AgentRunPlanEvaluationV1 {
  return Object.freeze({ outcome, timing, state, teardownCode });
}

/**
 * The single plan review-timing decision, composed at the one admission call
 * site alongside `evaluateAgentProposalReviewV1`. Pure and fail-closed:
 * `defer-to-milestone` requires a live approved plan, a cursor match, a
 * deferrable class, and the dial at `review-at-milestones`. Everything else —
 * no plan, an expired plan, a wrong-scope plan, an interleave, a drift — is
 * `review-now`. Deferral never skips the per-mutation checkpoint or witness.
 */
export function evaluateAgentRunPlanProposalV1(
  state: AgentRunPlanStateV1 | null | undefined,
  proposal: AgentProposalV1,
  scope: AgentRunPlanScopeV1,
): AgentRunPlanEvaluationV1 {
  if (!agentRunPlanIsLiveV1(state, scope) || !state) return evaluation('plan-inactive', 'review-now', state ?? null);
  // A visual check is required by the post-mutation evidence invariant, so it
  // is always permitted mid-plan and never advances the cursor.
  if (proposal.kind === 'visual-check') return evaluation('plan-interleave', 'review-now', state);
  // These pause through the ordinary path. Neither advances nor tears down.
  if (proposal.kind === 'local-region-review' || proposal.kind === 'finish') {
    return evaluation('plan-interleave', 'review-now', state);
  }
  // The provider just said it cannot do what it planned: the plan is no longer
  // a description of this run.
  if (proposal.kind === 'capability-gap') {
    return evaluation('plan-torn-down', 'review-now', tearDownAgentRunPlanV1(state, 'plan-capability-gap'), 'plan-capability-gap');
  }
  if (proposal.kind !== 'tool-call') {
    return evaluation('plan-torn-down', 'review-now', tearDownAgentRunPlanV1(state, 'plan-drift'), 'plan-drift');
  }
  const expected = state.steps[state.cursor];
  const targetKind = agentPlanProposalTargetKindV1(proposal, scope.activeLayerHandle);
  const operation = agentPlanProposalOperationV1(proposal);
  if (!expected || targetKind === null || operation === null || expected.tool !== proposal.tool || expected.targetKind !== targetKind || expected.operation !== operation) {
    return evaluation('plan-torn-down', 'review-now', tearDownAgentRunPlanV1(state, 'plan-drift'), 'plan-drift');
  }
  const cursor = state.cursor + 1;
  const completed = cursor >= state.steps.length;
  const advanced = freezeState({
    status: completed ? 'completed' : 'approved',
    steps: state.steps,
    cursor,
    documentId: state.documentId,
    runId: state.runId,
    proposedAtMs: state.proposedAtMs,
    approvedAtMs: state.approvedAtMs,
    teardownCode: null,
    budget: state.budget,
  });
  // Only a mutating step can be re-timed. A read is never deferred here, and
  // the call site's own `proposalConsumesMutationV1` gate says the same thing
  // independently, so the two can never disagree about a non-mutating step.
  // ADR 0021 §Decision 4: the operator's plan approval, not the dial, is the
  // re-timing consent for exactly these named steps.
  const deferrable = agentPlanStepMutatesV1(expected.tool)
    && classIsDeferrable(agentPlanStepOperationClassV1(expected.tool));
  return evaluation(
    completed ? 'plan-completed' : 'plan-step-matched',
    deferrable ? 'defer-to-milestone' : 'review-now',
    advanced,
  );
}

/** Closed local copy for the plan card. No value here is provider-authored. */
export const AGENT_PLAN_TARGET_COPY_V1: Readonly<Record<AgentPlanTargetKindV1, string>> =
  Object.freeze({
    document: 'The whole document',
    'active-layer': 'The active layer',
    none: 'Nothing — a read only',
  });

/**
 * Closed effect copy keyed by the deferrable class union. Because the key type
 * is the union and not `string`, a class added to
 * `AGENT_PLAN_DEFERRABLE_CLASS_IDS_V1` cannot compile without copy — the
 * pattern `agentStepExplanation.ts` uses for tool copy.
 */
export const AGENT_PLAN_CLASS_COPY_V1: Readonly<Record<AgentPlanDeferrableClassV1, string>> = Object.freeze({
  'inspect-document': 'Reads local measurements; changes nothing',
  'non-destructive-effects': 'Reversible parameter change on the effect stack',
  'layer-properties': 'Reversible layer opacity, blend mode, or visibility change',
  'selection-algebra': 'Reversible whole-document selection change',
  'layer-mask-authoring': 'Reversible mask change on the active layer',
  'text-creation': 'Reversible text layer added to the document',
});

/**
 * ADR 0034: one shipped-preset value row for the plan card. Structurally the
 * same shape `presetPlanAdmission.ts` builds from the closed preset table —
 * local copy derived from system-shipped constants, never model text.
 */
export interface AgentRunPlanStepPresetValueV1 {
  readonly name: string;
  readonly value: string;
}

/** ADR 0034: a step's shipped-preset display — the label and every concrete value. */
export interface AgentRunPlanStepPresetDisplayV1 {
  readonly label: string;
  readonly values: readonly AgentRunPlanStepPresetValueV1[];
}

/**
 * A closed, directional prediction that may be shown before plan approval.
 *
 * This is display metadata only. It is deliberately weaker than an outcome
 * expectation: there is no magnitude, threshold, provider prose, target, or
 * execution argument here. The later proposal review remains the only place
 * a measured `agent-outcome-expectation-v1` assertion can appear.
 */
export interface AgentRunPlanPredictionTemplateV1 {
  readonly metric: AgentOutcomeMetricV1;
  readonly sign: 1 | -1;
}

/** Closed presentation shape for one directional plan prediction. */
export interface AgentRunPlanPredictionDisplayV1 {
  readonly metric: AgentOutcomeMetricV1;
  readonly direction: 'increase' | 'decrease';
}

export interface AgentRunPlanStepViewV1 {
  readonly index: number;
  readonly tool: AgentToolNameV1;
  readonly toolLabel: string;
  readonly targetKind: AgentPlanTargetKindV1;
  readonly targetLabel: string;
  readonly operation: string | null;
  readonly operationLabel: string | null;
  readonly operationClass: AgentOperationClassV1 | null;
  readonly effectLabel: string;
  readonly mutates: boolean;
  readonly state: 'pending' | 'done';
  /**
   * Trusted local directional copy for the pre-approval storyboard. Empty
   * means the result will be checked after the edit rather than guessed.
   */
  readonly predictions: readonly AgentRunPlanPredictionDisplayV1[];
  /**
   * ADR 0034: the shipped-preset values this step resolves to, or null for a
   * step that named no preset. The operator who approves the plan approves
   * these displayed values; the workspace's act pinning holds execution to
   * exactly them.
   */
  readonly preset: AgentRunPlanStepPresetDisplayV1 | null;
}

export interface AgentRunPlanViewV1 {
  readonly version: typeof AGENT_RUN_PLAN_VERSION;
  readonly status: AgentRunPlanStatusV1;
  readonly cursor: number;
  readonly stepCount: number;
  readonly mutationStepCount: number;
  readonly steps: readonly AgentRunPlanStepViewV1[];
  readonly teardownCode: AgentRunPlanTeardownCodeV1 | null;
  /**
   * The admission arithmetic behind this plan, or null when the caller did not
   * supply it. Every figure is an integer count this module computed; nothing
   * here is a token, a price, or a provider-authored value.
   */
  readonly budget: AgentRunPlanBudgetFitV1 | null;
}

/**
 * Frozen view-model for the thin card. Every string is local enum copy.
 *
 * `fit` is optional and defaults to null so a caller that only has a plan state
 * keeps working unchanged; supplying it is what lets the card say what the plan
 * costs instead of only what it does.
 *
 * `presetDisplays` (ADR 0034) is optional and index-aligned with the steps:
 * the shipped-preset display for each preset-born step, null elsewhere. A
 * caller that passes nothing gets the exact pre-ADR view (every step's
 * `preset` is null), so a preset-free plan renders byte-identically to today.
 *
 * `predictionTemplates` is also optional and index-aligned. It is local,
 * display-only metadata: omitting it gives every step an empty frozen list,
 * and neither admission nor plan matching ever reads it.
 */
export function agentRunPlanViewModelV1(
  state: AgentRunPlanStateV1,
  fit: AgentRunPlanBudgetFitV1 | null = null,
  presetDisplays: readonly (AgentRunPlanStepPresetDisplayV1 | null)[] | null = null,
  predictionTemplates: readonly (readonly AgentRunPlanPredictionTemplateV1[])[] | null = null,
): AgentRunPlanViewV1 {
  let mutationStepCount = 0;
  // Index is the binding between a prediction and the exact approved step.
  // A truncated or overlong matrix loses every prediction atomically rather
  // than shifting or partially decorating the wrong plan.
  const alignedPredictionTemplates =
    predictionTemplates !== null && predictionTemplates.length === state.steps.length
      ? predictionTemplates
      : null;
  const steps = state.steps.map((step, index) => {
    const presetDisplay = presetDisplays?.[index] ?? null;
    const predictions = alignedPredictionTemplates?.[index] ?? [];
    const operationClass = agentPlanStepOperationClassV1(step.tool);
    const deferrableClass = agentPlanDeferrableClassV1(operationClass);
    const mutates = agentPlanStepMutatesV1(step.tool);
    if (mutates) mutationStepCount += 1;
    return Object.freeze({
      index,
      tool: step.tool,
      toolLabel: AGENT_STEP_TOOL_COPY_V1[step.tool],
      targetKind: step.targetKind,
      targetLabel: AGENT_PLAN_TARGET_COPY_V1[step.targetKind],
      operation: step.operation ?? null,
      operationLabel: step.operation === undefined ? null : step.operation.replace(/-/gu, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()),
      operationClass,
      // Every admitted step is deferrable, so this lookup is total. The null
      // arm exists only because the view model is exported and could be handed
      // a state that admission would have refused.
      effectLabel: deferrableClass === null
        ? 'No system description for this step'
        : AGENT_PLAN_CLASS_COPY_V1[deferrableClass],
      mutates,
      state: (index < state.cursor ? 'done' : 'pending') as 'pending' | 'done',
      predictions: Object.freeze(predictions.map((prediction) => Object.freeze({
        metric: prediction.metric,
        direction: prediction.sign > 0 ? 'increase' as const : 'decrease' as const,
      }))),
      preset: presetDisplay === null
        ? null
        : Object.freeze({
            label: presetDisplay.label,
            values: Object.freeze(presetDisplay.values.map((row) =>
              Object.freeze({ name: row.name, value: row.value }))),
          }),
    });
  });
  return Object.freeze({
    version: AGENT_RUN_PLAN_VERSION,
    status: state.status,
    cursor: state.cursor,
    stepCount: steps.length,
    mutationStepCount,
    steps: Object.freeze(steps),
    teardownCode: state.teardownCode,
    budget: fit === null ? null : Object.freeze({ ...fit }),
  });
}
