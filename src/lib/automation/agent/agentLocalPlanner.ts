/**
 * Provider-free local planner for Agent Run (IMP15 lane E).
 *
 * `planLocalTurn` plays the role the Gemini provider plays — one bounded
 * proposal per turn — as a pure, deterministic state machine over the same
 * facts an `AgentTurnRequestV1` carries, minus anything outbound. It makes no
 * network request, reads no DOM, holds no state between calls, and its output
 * flows through the IDENTICAL downstream machinery as a provider turn:
 * `parseAgentTurnResponseV1`, the response-correlation digest, the unchanged
 * execution policy, consent, exact preview, human review, checkpoint, witness,
 * telemetry, receipt, and history. Nothing here approves, executes, or skips
 * anything; a local proposal has exactly as much authority as a remote one —
 * none.
 *
 * Invariants:
 *
 * 1. **Nothing outbound.** The input type has no `allowRemoteContent` field
 *    and this module never constructs an `AgentTurnRequestV1`; there is no
 *    payload to send and no code path that could send one.
 * 2. **No model impersonation.** The emitted envelope's `model` is the stable
 *    local identifier `AGENT_LOCAL_PLANNER_VERSION`, never a Gemini id, and
 *    the envelope NEVER carries the ADR 0009 `intent` narration field — the
 *    turn's `localIntent` display copy travels beside the envelope, from the
 *    closed enum table below, so it structurally cannot render inside the
 *    "Agent says" model-narration block (which reads only envelope `intent`).
 * 3. **Budgets are the provider's budgets.** The planner consumes turn and
 *    mutation budget exactly like the provider path: the workspace loop
 *    counts its turns identically, its mutation proposals consume the same
 *    mutation budget, and the planner itself emits `finish` /
 *    `budget-exhausted` at the same boundaries a well-behaved provider would.
 * 4. **Fail closed.** Every uncertain state resolves to a coded refusal from
 *    the closed set below — never a guessed intent, never a repaired value.
 *
 * Argument derivation (documented per the lane spec): mutation ARGUMENTS are
 * read from the goal text, because the unchanged execution policy proves every
 * numeric parameter against the reviewed goal
 * (`agentExecutionPolicy.ts`) and a value the operator never typed can never
 * execute. Measured metrics derive the EXPECTATION ranges instead: a brighten
 * request predicts a `luminance-p50` increase bounded by the measured
 * headroom `[1, 10000 - measuredP50]`, a darken request predicts a decrease
 * bounded by `[1, measuredP50]`, and an intent whose measured baseline is
 * already at its bound refuses with `no-safe-action` rather than proposing a
 * provably impossible change.
 */

import {
  AGENT_RUN_ID_PATTERN,
  AGENT_PLAN_MAX_STEPS_V1,
  AGENT_PLAN_MIN_STEPS_V1,
  fingerprintAgentResponseCorrelationV2,
  agentJournalHasPostMutationVisualEvidenceV1,
  parseAgentObservationV1,
  parseAgentProposalV1,
  parseAgentRunBudgetV1,
  parseAgentTurnResponseV1,
  type AgentJournalEntryV1,
  type AgentObservationV1,
  type AgentProposalV1,
  type AgentReadResultV1,
  type AgentRunBudgetV1,
  type AgentTurnResponseV1,
} from './agentRunProtocol';
import {
  AGENT_OUTCOME_BP_MAX,
  AGENT_OUTCOME_EXPECTATION_V1,
  AGENT_OUTCOME_METRIC_IDS,
  AGENT_OUTCOME_METRICS,
  parseAgentOutcomeExpectationV1,
  type AgentOutcomeMetricV1,
} from './agentOutcomeAssertion';
import {
  buildAgentLocalPlannerProposalV1,
  matchAgentLocalPlannerCompositeGoalV1,
  matchAgentLocalPlannerGoalV1,
  type AgentLocalPlannerCompositeRecipeV1,
  type AgentLocalPlannerBuildContextV1,
  type AgentLocalPlannerIntentV1,
} from './agentLocalPlannerLexicon';
import { ownValue } from './agentImageInspection';
import type { AgentDocumentGraphLayerV1 } from './agentDocumentGraph';

export const AGENT_LOCAL_PLANNER_VERSION = 'agent-local-planner-v1' as const;
export const AGENT_LOCAL_PLANNER_SOURCE = 'local-planner' as const;

const freeze = <T,>(value: T): T => Object.freeze(value);

/** Repeated identical observe proposals stop here instead of spending turns. */
const MAX_LOCAL_PLANNER_INSPECT_ATTEMPTS = 3;

/* ------------------------------------------------------------------ *
 * Run source selection (workspace helper, pure)
 * ------------------------------------------------------------------ */

export type AgentRunSourceV1 = 'gemini' | typeof AGENT_LOCAL_PLANNER_SOURCE;
export type AgentRunSourceChoiceV1 = 'auto' | AgentRunSourceV1;

/**
 * Default to the local planner when the companion/provider surface is
 * unavailable, and to the existing Gemini behaviour otherwise. An explicit
 * choice always wins; only `auto` consults companion readiness.
 */
export function resolveAgentRunSourceV1(
  choice: AgentRunSourceChoiceV1,
  companionReady: boolean,
): AgentRunSourceV1 {
  if (choice === 'gemini' || choice === AGENT_LOCAL_PLANNER_SOURCE) return choice;
  return companionReady ? 'gemini' : AGENT_LOCAL_PLANNER_SOURCE;
}

/* ------------------------------------------------------------------ *
 * Closed refusal + display copy
 * ------------------------------------------------------------------ */

export const AGENT_LOCAL_PLANNER_REFUSAL_CODES = freeze([
  'goal-ambiguous',
  'goal-unmatched',
  'goal-unsafe-for-local-planner',
  'plan-declined',
  'plan-approval-missing',
  'observation-unavailable',
  'capability-unavailable',
  'budget-exhausted',
  'no-safe-action',
] as const);
export type AgentLocalPlannerRefusalCodeV1 = typeof AGENT_LOCAL_PLANNER_REFUSAL_CODES[number];

/**
 * Closed local copy for refusals. Fixed local strings only — the planner has
 * no model text anywhere, so nothing model-authored can ever enter this table.
 *
 * No entry names a provider. A shipped build has no provider source to switch
 * to, so telling that person to use one is a dead end; the presentation layer
 * appends the provider suggestion only where a companion is actually available
 * (`keylessLocalPlannerPresentation.ts`), and `agentLocalPlanner.test.ts`
 * guards this table against the name returning.
 */
export const AGENT_LOCAL_PLANNER_REFUSAL_COPY: Readonly<Record<AgentLocalPlannerRefusalCodeV1, string>> = freeze({
  'goal-ambiguous':
    'The goal matches more than one local planner command equally well, so nothing was proposed. Name one operation explicitly.',
  'goal-unmatched':
    'The local planner serves a small closed set of explicit non-destructive commands, and this goal matches none of them. Try a local planner starter, or use the manual editor.',
  'goal-unsafe-for-local-planner':
    'This goal is outside the local planner’s bounded edits. Try a local planner starter such as exposure, brightness and contrast, vibrance, temperature, sharpening, opacity, visibility, or blend mode; otherwise use the manual editor.',
  // The two plan-decision refusals name what actually happened: the goal
  // MATCHED a multi-step recipe, and only the plan decision blocks it. They
  // must never claim the goal was unsafe or unmatched.
  'plan-declined':
    'You declined this plan. Approve a plan to run a multi-step recipe, or state a single-step goal.',
  'plan-approval-missing':
    'This goal matches a multi-step recipe, which runs only under a plan you have approved, and no plan decision is recorded for this run. Start a new run to review the plan, or state a single-step goal.',
  'observation-unavailable':
    'The local planner could not read a valid current observation for this document, so nothing was proposed. Prepare a fresh exact preview and try again.',
  'capability-unavailable':
    'The current document state does not support this local planner command (for example there is no unlocked active layer).',
  'budget-exhausted':
    'This run has no remaining turn budget for the local planner.',
  'no-safe-action':
    'The local planner could not derive one complete bounded command from this goal, so it refuses rather than guessing. State the operation, target, and every value explicitly.',
});

export type AgentLocalPlannerPhaseV1 = 'observe' | 'act' | 'verify' | 'complete' | 'budget-complete';

/**
 * Closed, clearly-local display copy per emitted phase. This is the turn's
 * `localIntent`. It is deliberately NOT placed on the envelope `intent`
 * field: envelope `intent` is the ADR 0009 model-narration channel and the
 * planner must never impersonate model narration.
 */
export const AGENT_LOCAL_PLANNER_INTENT_COPY: Readonly<Record<AgentLocalPlannerPhaseV1, string>> = freeze({
  observe:
    'Local planner: reading bounded numeric measurements of the current document before proposing an edit. Nothing leaves the browser.',
  act:
    'Local planner: proposing the one bounded edit stated in the goal, for your exact review. Nothing leaves the browser.',
  verify:
    'Local planner: requesting a fresh exact visual check of the last committed edit. Nothing leaves the browser.',
  complete:
    'Local planner: the goal’s single bounded edit is committed and visually verified, so the run is complete. Nothing leaves the browser.',
  'budget-complete':
    'Local planner: the bounded run budget is exhausted, so the run is finishing without another edit. Nothing leaves the browser.',
});

/* ------------------------------------------------------------------ *
 * Turn input / output
 * ------------------------------------------------------------------ */

/**
 * The same facts an `AgentTurnRequestV1` carries, minus anything outbound:
 * no `allowRemoteContent`, no operator feedback, no preview requirement.
 */
export interface AgentLocalPlannerInputV1 {
  readonly goal: string;
  readonly runId: string;
  readonly turn: number;
  readonly budget: AgentRunBudgetV1;
  readonly observation: AgentObservationV1;
  readonly journal: readonly AgentJournalEntryV1[];
  /** Latest-first bounded local inspection receipts, as on the request. */
  readonly readResults: readonly AgentReadResultV1[];
  /**
   * Local-only Plan Mode gesture; it is never part of an outbound request.
   * Since the 2026-08-12 amendment to ADR 0013 it does not gate the composite
   * plan-proposal offer — the offer is inert by protocol — and it remains the
   * gate only for the single-intent descriptive plan below.
   */
  readonly planArmed?: boolean;
}

export type AgentLocalPlannerTurnV1 =
  | Readonly<{
      kind: 'turn';
      phase: AgentLocalPlannerPhaseV1;
      /** Validated response envelope; `intent` is structurally never set. */
      envelope: AgentTurnResponseV1;
      /** Enum-driven local display copy for the distinct local-planner block. */
      localIntent: string;
    }>
  | Readonly<{ kind: 'refusal'; reasonCode: AgentLocalPlannerRefusalCodeV1; copy: string }>;

function refusal(reasonCode: AgentLocalPlannerRefusalCodeV1): AgentLocalPlannerTurnV1 {
  return freeze({ kind: 'refusal', reasonCode, copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY[reasonCode] });
}

/* ------------------------------------------------------------------ *
 * Baselines from prior local reads
 * ------------------------------------------------------------------ */

function bpValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= AGENT_OUTCOME_BP_MAX
    ? value
    : null;
}

/**
 * Merges latest-first, current-revision, whole-image inspection receipts into
 * one baseline record keyed by outcome metric id. First (newest) hit wins.
 */
function baselineMetrics(
  readResults: readonly AgentReadResultV1[],
  revision: number,
): Readonly<Partial<Record<AgentOutcomeMetricV1, number>>> {
  const output: Partial<Record<AgentOutcomeMetricV1, number>> = Object.create(null);
  for (const read of readResults) {
    if (read.documentRevision !== revision || read.result.scope !== 'document') continue;
    for (const id of AGENT_OUTCOME_METRIC_IDS) {
      const spec = AGENT_OUTCOME_METRICS[id];
      if (spec.source !== 'inspection' || output[id] !== undefined) continue;
      const value = bpValue(ownValue(ownValue(read.result.metrics, spec.group), spec.field));
      if (value !== null) output[id] = value;
    }
  }
  return freeze(output);
}

function observedGroups(readResults: readonly AgentReadResultV1[], revision: number): ReadonlySet<string> {
  const groups = new Set<string>();
  for (const read of readResults) {
    if (read.documentRevision !== revision || read.result.scope !== 'document') continue;
    for (const key of Object.keys(read.result.metrics)) groups.add(key);
  }
  return groups;
}

/* ------------------------------------------------------------------ *
 * Envelope construction
 * ------------------------------------------------------------------ */

async function buildEnvelope(
  input: AgentLocalPlannerInputV1,
  observation: AgentObservationV1,
  proposalCandidate: unknown,
  expectation: string | null,
): Promise<AgentTurnResponseV1 | null> {
  const proposal: AgentProposalV1 | null = parseAgentProposalV1(proposalCandidate);
  if (!proposal) return null;
  const fingerprint = await fingerprintAgentResponseCorrelationV2(proposal, null, {
    expectation,
    intent: null,
  });
  const actionId = `local-planner-t${input.turn}-${fingerprint.actionDigest.slice(0, 16)}`;
  const envelope = {
    version: 'agent-run-v1' as const,
    runId: input.runId,
    turn: input.turn,
    model: AGENT_LOCAL_PLANNER_VERSION,
    profile: 'agentic-reasoning-v1' as const,
    proposal: proposalCandidate,
    actionId,
    actionDigest: fingerprint.actionDigest,
    basedOnObservationDigest: observation.observationDigest,
    ...(expectation !== null ? { expectation } : {}),
  };
  // Self-check through the SAME trust-boundary parser the companion reply
  // passes; a self-invalid envelope fails closed instead of reaching the UI.
  return parseAgentTurnResponseV1(envelope, observation.localBinding?.documentId);
}

async function emitTurn(
  input: AgentLocalPlannerInputV1,
  observation: AgentObservationV1,
  phase: AgentLocalPlannerPhaseV1,
  proposalCandidate: unknown,
  expectation: string | null = null,
): Promise<AgentLocalPlannerTurnV1> {
  const envelope = await buildEnvelope(input, observation, proposalCandidate, expectation);
  if (!envelope) return refusal('no-safe-action');
  return freeze({ kind: 'turn', phase, envelope, localIntent: AGENT_LOCAL_PLANNER_INTENT_COPY[phase] });
}

/* ------------------------------------------------------------------ *
 * Expectation derivation (metric-derived, measured-baseline bounded)
 * ------------------------------------------------------------------ */

function deriveExpectation(
  predictions: readonly Readonly<{ metric: AgentOutcomeMetricV1; sign: 1 | -1 }>[],
  baselines: Readonly<Partial<Record<AgentOutcomeMetricV1, number>>>,
): Readonly<{ expectation: string | null; allBlockedAtBounds: boolean }> {
  const assertions: { metric: AgentOutcomeMetricV1; comparator: 'increase' | 'decrease'; rangeBp: [number, number] }[] = [];
  let considered = 0;
  let blocked = 0;
  for (const prediction of predictions) {
    const baseline = baselines[prediction.metric];
    if (baseline === undefined) continue;
    considered += 1;
    const headroom = prediction.sign > 0 ? AGENT_OUTCOME_BP_MAX - baseline : baseline;
    if (headroom < 1) {
      blocked += 1;
      continue;
    }
    assertions.push({
      metric: prediction.metric,
      comparator: prediction.sign > 0 ? 'increase' : 'decrease',
      rangeBp: [1, headroom],
    });
  }
  if (assertions.length === 0) {
    return freeze({ expectation: null, allBlockedAtBounds: considered > 0 && blocked === considered });
  }
  const expectation = JSON.stringify({
    version: AGENT_OUTCOME_EXPECTATION_V1,
    scope: 'whole-image',
    assertions,
  });
  // Round-trip through the real closed grammar; an unparseable document is
  // dropped (never emitted) rather than repaired.
  return freeze({
    expectation: parseAgentOutcomeExpectationV1(expectation).ok ? expectation : null,
    allBlockedAtBounds: false,
  });
}

/* ------------------------------------------------------------------ *
 * The state machine
 * ------------------------------------------------------------------ */

function journalFacts(journal: readonly AgentJournalEntryV1[], intent: AgentLocalPlannerIntentV1) {
  let mutationsUsed = 0;
  let inspectAttempts = 0;
  let ourMutationCommitted = false;
  for (const entry of journal) {
    if (!entry) continue;
    if (entry.sideEffect === 'mutation' && entry.outcome !== 'skipped') mutationsUsed += 1;
    if (entry.tool === 'gimpshop.inspect_image') inspectAttempts += 1;
    if (entry.kind === 'execution' && entry.sideEffect === 'mutation' && entry.outcome === 'ok' && entry.tool === intent.tool) {
      ourMutationCommitted = true;
    }
  }
  return { mutationsUsed, inspectAttempts, ourMutationCommitted };
}

type LocalPlanDecisionV1 = 'absent' | 'approved' | 'declined';

/**
 * A local plan proposal reaches this helper only after the shared workspace
 * has journalled its explicit plan-card decision.  This is deliberately not a
 * second approval channel: the planner reads the existing receipt-shaped
 * journal fact and otherwise emits no composite mutation.
 */
function localPlanDecision(journal: readonly AgentJournalEntryV1[]): LocalPlanDecisionV1 {
  for (const entry of journal) {
    if (
      entry.kind === 'proposal'
      && entry.tool === 'none'
      && entry.summaryCode === 'proposed'
      && entry.actionId.startsWith('local-planner-t1-')
    ) {
      return entry.outcome === 'ok' ? 'approved' : 'declined';
    }
  }
  return 'absent';
}

function recipeProgress(
  journal: readonly AgentJournalEntryV1[],
  recipe: AgentLocalPlannerCompositeRecipeV1,
): Readonly<{ committedSteps: number; hasVisualEvidenceAfterLastStep: boolean }> {
  let committedSteps = 0;
  let lastCommittedIndex = -1;
  for (let index = 0; index < journal.length; index += 1) {
    const entry = journal[index];
    const expected = recipe.steps[committedSteps];
    if (
      expected
      && entry?.kind === 'execution'
      && entry.outcome === 'ok'
      && entry.sideEffect === 'mutation'
      && entry.actionId.startsWith('local-planner-t')
      && entry.tool === expected.tool
    ) {
      committedSteps += 1;
      lastCommittedIndex = index;
    }
  }
  if (lastCommittedIndex < 0) return freeze({ committedSteps, hasVisualEvidenceAfterLastStep: false });
  for (let index = lastCommittedIndex + 1; index < journal.length; index += 1) {
    const entry = journal[index];
    if (entry?.outcome === 'ok' && entry.sideEffect === 'visual-observation') {
      return freeze({ committedSteps, hasVisualEvidenceAfterLastStep: true });
    }
  }
  return freeze({ committedSteps, hasVisualEvidenceAfterLastStep: false });
}

function journalBudgetUse(journal: readonly AgentJournalEntryV1[]): Readonly<{ mutations: number; visuals: number }> {
  let mutations = 0;
  let visuals = 0;
  for (const entry of journal) {
    if (!entry || entry.outcome === 'skipped') continue;
    if (entry.sideEffect === 'mutation') mutations += 1;
    if (entry.sideEffect === 'visual-observation') visuals += 1;
  }
  return freeze({ mutations, visuals });
}

async function planCompositeLocalTurn(
  input: AgentLocalPlannerInputV1,
  observation: AgentObservationV1,
  budget: AgentRunBudgetV1,
  recipe: AgentLocalPlannerCompositeRecipeV1,
): Promise<AgentLocalPlannerTurnV1> {
  const journal = Array.isArray(input.journal) ? input.journal : [];
  const decision = localPlanDecision(journal);
  // ADR 0013 (as amended 2026-08-12): the OFFER is not gated on `planArmed`.
  // The protocol declares a plan-proposal inert — it consumes no budget,
  // executes nothing, and becomes review-timing relief only after an explicit
  // human approval on the plan card — so gating the offer bought no safety and
  // cost the composite lexicon its discoverability. Arming remains a UI
  // preference (pre-expanding plan surfaces), never a gate on this branch.
  if (input.turn === 1 && journal.length === 0) {
    return emitTurn(input, observation, 'observe', {
      kind: 'plan-proposal',
      steps: recipe.steps.map((step) => ({ tool: step.tool, targetKind: step.targetKind, operation: step.operation })),
    });
  }
  // A declined plan has no standing authority.  Refuse rather than falling
  // back to a sequence of ordinary calls that would resemble a bypass.
  if (decision === 'declined') return refusal('plan-declined');
  if (decision !== 'approved') return refusal('plan-approval-missing');
  const progress = recipeProgress(journal, recipe);
  const used = journalBudgetUse(journal);
  if (progress.committedSteps >= recipe.steps.length) {
    return progress.hasVisualEvidenceAfterLastStep
      ? emitTurn(input, observation, 'complete', { kind: 'finish', outcomeCode: 'completed' })
      : used.visuals >= budget.maxVisualObservations
        ? emitTurn(input, observation, 'budget-complete', { kind: 'finish', outcomeCode: 'budget-exhausted' })
        : emitTurn(input, observation, 'verify', { kind: 'visual-check', reasonCode: 'verify-result' });
  }
  if (!progress.hasVisualEvidenceAfterLastStep && progress.committedSteps > 0) {
    if (used.visuals >= budget.maxVisualObservations) {
      return emitTurn(input, observation, 'budget-complete', { kind: 'finish', outcomeCode: 'budget-exhausted' });
    }
    return emitTurn(input, observation, 'verify', { kind: 'visual-check', reasonCode: 'verify-result' });
  }
  if (input.turn >= budget.maxTurns || used.mutations >= budget.maxMutations) {
    return emitTurn(input, observation, 'budget-complete', { kind: 'finish', outcomeCode: 'budget-exhausted' });
  }
  const step = recipe.steps[progress.committedSteps]!;
  return emitTurn(input, observation, 'act', {
    kind: 'tool-call', tool: step.tool, args: { ...step.args },
  });
}

/**
 * Plans exactly one bounded turn: observe → act → verify → complete, refusing
 * with a closed code whenever it cannot proceed safely. Pure and
 * deterministic: identical inputs produce identical outputs (the only await
 * is WebCrypto SHA-256 over canonical JSON, which is itself deterministic).
 */
export async function planLocalTurn(input: AgentLocalPlannerInputV1): Promise<AgentLocalPlannerTurnV1> {
  // -- Validate the local facts with the same closed parsers the wire uses.
  const budget = parseAgentRunBudgetV1(input.budget);
  const observation = parseAgentObservationV1(input.observation, true);
  if (!budget || typeof input.runId !== 'string' || !AGENT_RUN_ID_PATTERN.test(input.runId)) {
    return refusal('observation-unavailable');
  }
  if (!Number.isSafeInteger(input.turn) || input.turn < 1) return refusal('observation-unavailable');
  if (input.turn > budget.maxTurns) return refusal('budget-exhausted');
  if (!observation || !observation.localBinding || !observation.summary.document) {
    return refusal('observation-unavailable');
  }
  const revision = observation.localBinding.revision;

  const compositeRecipe = matchAgentLocalPlannerCompositeGoalV1(input.goal);
  if (compositeRecipe) return planCompositeLocalTurn(input, observation, budget, compositeRecipe);

  // -- Match the goal against the closed lexicon. Never guess.
  const match = matchAgentLocalPlannerGoalV1(input.goal);
  if (match.kind === 'unsafe-shape') return refusal('goal-unsafe-for-local-planner');
  if (match.kind === 'ambiguous') return refusal('goal-ambiguous');
  if (match.kind === 'unmatched') return refusal('goal-unmatched');
  const intent = match.intent;

  // ADR 0013 is equally useful without a provider: on the first, empty turn
  // an armed local run describes its deterministic observe-then-act sequence.
  // The proposal is still admitted, approved, and drift-checked by the shared
  // workspace path; this branch neither authorizes nor executes either step.
  if (input.planArmed === true && input.turn === 1 && input.journal.length === 0) {
    const steps = [
      { tool: 'gimpshop.inspect_image' as const, targetKind: 'document' as const },
      {
        tool: intent.tool,
        targetKind: 'active-layer' as const,
        ...(intent.tool === 'gimpshop.add_adjustment' && intent.adjustmentOp
          ? { operation: intent.adjustmentOp }
          : {}),
      },
    ];
    if (steps.length < AGENT_PLAN_MIN_STEPS_V1 || steps.length > AGENT_PLAN_MAX_STEPS_V1) {
      return refusal('no-safe-action');
    }
    return emitTurn(input, observation, 'observe', { kind: 'plan-proposal', steps });
  }

  const journal = Array.isArray(input.journal) ? input.journal : [];
  const { mutationsUsed, inspectAttempts, ourMutationCommitted } = journalFacts(journal, intent);
  const visualEvidence = agentJournalHasPostMutationVisualEvidenceV1(journal);

  // -- Complete / verify after a committed mutation.
  if (ourMutationCommitted) {
    if (visualEvidence) {
      return emitTurn(input, observation, 'complete', { kind: 'finish', outcomeCode: 'completed' });
    }
    return emitTurn(input, observation, 'verify', { kind: 'visual-check', reasonCode: 'verify-result' });
  }

  // -- No mutation may start on the final turn, and none beyond the budget.
  if (input.turn >= budget.maxTurns || mutationsUsed >= budget.maxMutations) {
    return emitTurn(input, observation, 'budget-complete', { kind: 'finish', outcomeCode: 'budget-exhausted' });
  }

  // -- Observe before acting: one bounded numeric read of the whole image.
  if (intent.inspectionGroups.length > 0) {
    const groups = observedGroups(input.readResults, revision);
    const missing = intent.inspectionGroups.filter((group) => !groups.has(group));
    if (missing.length > 0) {
      if (inspectAttempts >= MAX_LOCAL_PLANNER_INSPECT_ATTEMPTS) return refusal('observation-unavailable');
      return emitTurn(input, observation, 'observe', {
        kind: 'tool-call',
        tool: 'gimpshop.inspect_image',
        args: { scope: 'document', metrics: [...intent.inspectionGroups] },
      });
    }
  }

  // -- Act: one bounded mutation whose values come from the goal text.
  // The parsed graph uses detached null-prototype arrays (no inherited Array
  // methods), so locate the active layer with an index walk.
  const graph = observation.documentGraph;
  let activeGraphLayer: AgentDocumentGraphLayerV1 | null = null;
  if (graph?.activeHandle) {
    for (let index = 0; index < graph.layers.length; index += 1) {
      const layer = graph.layers[index];
      if (layer && layer.handle === graph.activeHandle) {
        activeGraphLayer = layer;
        break;
      }
    }
  }
  const context: AgentLocalPlannerBuildContextV1 = freeze({
    activeLayerHandle: graph?.activeHandle ?? null,
    activeLayer: activeGraphLayer
      ? freeze({
          visible: activeGraphLayer.visible,
          locked: activeGraphLayer.locked,
          opacityBps: activeGraphLayer.opacityBps,
          blendMode: activeGraphLayer.blendMode,
        })
      : null,
  });
  const build = buildAgentLocalPlannerProposalV1(intent, input.goal, context);
  if (!build.ok) {
    if (build.reason === 'target-unavailable') return refusal('capability-unavailable');
    return refusal('no-safe-action');
  }
  const baselines = baselineMetrics(input.readResults, revision);
  const derived = deriveExpectation(build.predictions, baselines);
  // Every measurable prediction is already at its bound: the requested change
  // is provably impossible, so refuse instead of proposing a no-op.
  if (derived.allBlockedAtBounds) return refusal('no-safe-action');
  return emitTurn(
    input,
    observation,
    'act',
    { kind: 'tool-call', tool: build.tool, args: { ...build.args } },
    derived.expectation,
  );
}
