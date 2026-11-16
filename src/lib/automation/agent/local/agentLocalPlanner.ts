/**
 * Provider-free local planner for Agent Run.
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
 * Argument derivation: mutation ARGUMENTS are read from the goal text and
 * measured metrics derive the EXPECTATION ranges instead. The reason is stated
 * once, in `agentLocalPlannerLexicon.ts`'s header. The ranges are: a brighten
 * request predicts a `luminance-p50` increase bounded by the measured headroom
 * `[1, 10000 - measuredP50]`, a darken request predicts a decrease bounded by
 * `[1, measuredP50]`, and an intent whose measured baseline is already at its
 * bound refuses with `no-safe-action` rather than proposing a provably
 * impossible change.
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
} from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_OUTCOME_BP_MAX,
  AGENT_OUTCOME_EXPECTATION_V1,
  AGENT_OUTCOME_METRIC_IDS,
  AGENT_OUTCOME_METRICS,
  parseAgentOutcomeExpectationV1,
  type AgentOutcomeMetricV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import {
  AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1,
  buildAgentLocalPlannerProposalV1,
  classifyAgentLocalPlannerMatchedCompoundV1,
  hasUnsegmentedCompleteImperativeFragmentsV1,
  matchAgentLocalPlannerCompositeGoalV1,
  matchAgentLocalPlannerGoalV1,
  matchAgentLocalPlannerNegatedCompositeGoalV1,
  partitionAgentLocalPlannerGoalClausesV1,
  synthesizeAgentLocalPlannerGoalV1,
  type AgentLocalPlannerCompositeRecipeV1,
  type AgentLocalPlannerBuildContextV1,
  type AgentLocalPlannerExpectationPredictionV1,
  type AgentLocalPlannerIntentV1,
  type AgentLocalPlannerSupportedClauseV1,
  type AgentLocalPlannerUnservedClauseV1,
} from './agentLocalPlannerLexicon';
import { AGENT_LOCAL_PLANNER_NEGATED_CONSTRAINT_COPY_V1 } from './agentLocalPlannerRefusalCopy';
import {
  resolveAgentLocalPlannerPresetRouteV1,
  type AgentLocalPlannerPresetRouteOutcomeV1,
} from './agentLocalPlannerPresetRouting';
import { ownValue, type AgentImageInspectionMetric } from '@/lib/automation/agent/agentImageInspectionProtocol';
import { parseAgentAddAdjustmentV1, type AgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import {
  buildSelectionScopedAdjustmentPlanV1,
  type ReviewedRegionSourceV1,
  type SelectionScopedAdjustmentPlanV1,
} from './agentSelectionScopedAdjustmentPlan';
import type { AgentDocumentGraphLayerV1 } from '@/lib/automation/agent/agentDocumentGraph';
import type { AgentToolNameV1 } from '@/lib/automation/agent/agentToolSurface';

export const AGENT_LOCAL_PLANNER_VERSION = 'agent-local-planner-v1' as const;
export const AGENT_LOCAL_PLANNER_SOURCE = 'local-planner' as const;

const freeze = <T,>(value: T): T => Object.freeze(value);

/** Repeated identical observe proposals stop here instead of spending turns. */
const MAX_LOCAL_PLANNER_INSPECT_ATTEMPTS = 3;

/* ------------------------------------------------------------------ *
 * Run source selection (workspace helper, pure)
 * ------------------------------------------------------------------ */

/**
 * ADR 0046 browser transports, reachable only in the agentic artifact and only
 * with a key the operator stored. Named distinctly from `'gemini'` — that
 * member is the loopback dev companion / hosted route, which holds no key of
 * the operator's and spends nothing of theirs.
 */
export const AGENT_BROWSER_PROVIDER_SOURCES_V1 = ['openai-browser', 'gemini-browser'] as const;
export type AgentBrowserProviderSourceV1 = typeof AGENT_BROWSER_PROVIDER_SOURCES_V1[number];

export type AgentRunSourceV1 =
  | 'gemini'
  | typeof AGENT_LOCAL_PLANNER_SOURCE
  | AgentBrowserProviderSourceV1;
export type AgentRunSourceChoiceV1 = 'auto' | AgentRunSourceV1;

/**
 * True for the two ADR 0046 sources that spend the operator's own provider key.
 * Accepts a choice as well as a resolved source, because the picker has to ask
 * this question of `'auto'` too — and the answer there is always false, which
 * is the whole point: `auto` can never select one.
 */
export function isAgentBrowserProviderSourceV1(
  source: AgentRunSourceChoiceV1,
): source is AgentBrowserProviderSourceV1 {
  return AGENT_BROWSER_PROVIDER_SOURCES_V1.includes(source as AgentBrowserProviderSourceV1);
}

/**
 * Default to the local planner when the companion/provider surface is
 * unavailable, and to the existing Gemini behaviour otherwise. An explicit
 * choice always wins; only `auto` consults companion readiness.
 *
 * `auto` can never resolve to a browser provider (ADR 0046): that path sends
 * the goal off-device and spends the operator's own quota, so it is reachable
 * only by naming it. The auto arm below is deliberately unchanged.
 */
export function resolveAgentRunSourceV1(
  choice: AgentRunSourceChoiceV1,
  companionReady: boolean,
): AgentRunSourceV1 {
  if (choice !== 'auto') return choice;
  return companionReady ? 'gemini' : AGENT_LOCAL_PLANNER_SOURCE;
}

/* ------------------------------------------------------------------ *
 * Closed refusal + display copy
 * ------------------------------------------------------------------ */

export const AGENT_LOCAL_PLANNER_REFUSAL_CODES = freeze([
  'goal-ambiguous',
  'goal-unmatched',
  'goal-unsafe-for-local-planner',
  'goal-negated-constraint',
  'goal-clause-ambiguous',
  'goal-too-many-steps',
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
    'This goal is outside the local planner’s bounded edits. Try a local planner starter such as exposure, brightness and contrast, vibrance, temperature, sharpening, vignette, clarity, posterize, solarize, invert, sepia, opacity, visibility, or blend mode; otherwise use the manual editor.',
  // The negated-composite refusal names what actually happened: the goal DID
  // name a complete fixed treatment, and only its constraint clause blocks
  // the plan. It must never claim the goal was unsafe or unmatched.
  'goal-negated-constraint': AGENT_LOCAL_PLANNER_NEGATED_CONSTRAINT_COPY_V1,
  // The two plan-decision refusals name what actually happened: the goal
  // MATCHED a multi-step plan, and only the plan decision blocks it. They
  // must never claim the goal was unsafe or unmatched.
  // The two ADR 0027 synthesis refusals are honest about WHERE the goal
  // failed: the goal segmented into clause steps, and one specific clause (or
  // the clause count) is what blocked the plan. Neither may claim the goal
  // was unsafe or wholly unmatched — those are different diagnoses.
  'goal-clause-ambiguous':
    'One step of this goal matches more than one local planner command equally well, so no plan was proposed. Name one operation for that step.',
  'goal-too-many-steps':
    'This goal states more steps than one plan can hold (at most seven edits after the baseline reading). Run the extra steps as a second goal.',
  'plan-declined':
    'You declined this plan. Approve a plan to run a multi-step plan, or state a single-step goal.',
  'plan-approval-missing':
    'This goal matches a multi-step plan, which runs only under a plan you have approved, and no plan decision is recorded for this run. Start a new run to review the plan, or state a single-step goal.',
  'observation-unavailable':
    'The local planner could not read a valid current observation for this document, so nothing was proposed. Prepare a fresh exact preview and try again.',
  'capability-unavailable':
    'The current document state does not support this local planner command (for example there is no unlocked active layer).',
  'budget-exhausted':
    'This run has no remaining turn budget for the local planner.',
  'no-safe-action':
    'The local planner could not derive one complete bounded command from this goal, so it refuses rather than guessing. State one operation and target, with one value for each setting.',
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
      /**
       * ADR 0024 amendment (partition, not veto): the machine-readable
       * remainder of a partitioned goal, present ONLY on the plan-proposal
       * turn of a mixed goal. Each entry is a trimmed OPERATOR-AUTHORED
       * clause substring (never model text) plus a closed reason code. It
       * travels BESIDE the envelope, exactly like `localIntent` — never on
       * the wire envelope, so the closed protocol grammar is byte-unchanged
       * and needs no version bump. Display-only: nothing here executes, and
       * the receipt surface carrying it is the UI lane's follow-up.
       */
      unservedClauses?: readonly AgentLocalPlannerUnservedClauseV1[];
      /**
       * IMP52: index-aligned, closed directional templates for an initial
       * local plan storyboard. This rides beside the envelope exactly like
       * `localIntent`: display-only, local-only, and absent from every
       * provider request, receipt, plan authority check, and executable arg.
       * Empty inner arrays mean the planner cannot honestly predict a closed
       * metric for that step.
       */
      planPredictions?: readonly (readonly AgentLocalPlannerExpectationPredictionV1[])[];
    }>
  | Readonly<{
      kind: 'refusal';
      reasonCode: AgentLocalPlannerRefusalCodeV1;
      copy: string;
      /**
       * Optional operator-authored context quoted back from THEIR goal (the
       * exact clause a synthesis refusal names). Never model text: the
       * planner has no model text anywhere, and this field only ever carries
       * a substring the operator typed.
       */
      detail?: string;
    }>;

function refusal(reasonCode: AgentLocalPlannerRefusalCodeV1, detail?: string): AgentLocalPlannerTurnV1 {
  return freeze({
    kind: 'refusal',
    reasonCode,
    copy: AGENT_LOCAL_PLANNER_REFUSAL_COPY[reasonCode],
    ...(detail === undefined ? {} : { detail }),
  });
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
  unservedClauses?: readonly AgentLocalPlannerUnservedClauseV1[],
  planPredictions?: readonly (readonly AgentLocalPlannerExpectationPredictionV1[])[],
): Promise<AgentLocalPlannerTurnV1> {
  const envelope = await buildEnvelope(input, observation, proposalCandidate, expectation);
  if (!envelope) return refusal('no-safe-action');
  return freeze({
    kind: 'turn',
    phase,
    envelope,
    localIntent: AGENT_LOCAL_PLANNER_INTENT_COPY[phase],
    // The partitioned remainder rides beside the envelope (like localIntent),
    // never inside it — the wire grammar is untouched.
    ...(unservedClauses !== undefined && unservedClauses.length > 0 ? { unservedClauses } : {}),
    // Only an actually parsed plan may carry the storyboard, and the rows
    // must align exactly. A local construction bug drops display metadata
    // rather than attaching a prediction to the wrong approved step.
    ...(envelope.proposal.kind === 'plan-proposal'
      && planPredictions !== undefined
      && planPredictions.length === envelope.proposal.steps.length
      ? {
          planPredictions: freeze(planPredictions.map((predictions) =>
            freeze(predictions.map((prediction) => freeze({ ...prediction }))))),
        }
      : {}),
  });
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

function singleIntentPlanEligible(intent: AgentLocalPlannerIntentV1): boolean {
  // A plan needs at least two real steps. Exact layer-property proposals have
  // no honest numeric-read prelude, so keep them in ordinary one-at-a-time
  // review even when Plan Mode is armed.
  return intent.tool !== 'gimpshop.set_layer_properties';
}

/**
 * Observed active-layer facts as a build context. The parsed graph uses
 * detached null-prototype arrays (no inherited Array methods), so the active
 * layer is located with an index walk.
 */
function plannerBuildContext(observation: AgentObservationV1): AgentLocalPlannerBuildContextV1 {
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
  return freeze({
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

function planStepsProgress(
  journal: readonly AgentJournalEntryV1[],
  stepTools: readonly string[],
): Readonly<{ committedSteps: number; hasVisualEvidenceAfterLastStep: boolean }> {
  let committedSteps = 0;
  let lastCommittedIndex = -1;
  for (let index = 0; index < journal.length; index += 1) {
    const entry = journal[index];
    const expected = stepTools[committedSteps];
    if (
      expected !== undefined
      && entry?.kind === 'execution'
      && entry.outcome === 'ok'
      && entry.sideEffect === 'mutation'
      && entry.actionId.startsWith('local-planner-t')
      && entry.tool === expected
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

/**
 * One executable plan step for the shared plan driver below: the closed
 * plan-proposal step it appears as on the plan card, the mutation tool the
 * progress scan matches, and the act builder that produces the bounded args
 * and directional predictions when the step's turn arrives.
 */
interface LocalPlanStepSpecV1 {
  /**
   * The row as it appears on the plan card. `presetId` (ADR 0034, as amended
   * 2026-09-03 for the keyless direction-only case) is a REFERENCE to the
   * closed shipped-preset table, never a value channel: the workspace resolves
   * it against `AGENT_PLAN_PRESETS_V1` before admission and renders the
   * concrete values, so the operator approves exactly what will run.
   */
  readonly planStep: Readonly<{ tool: AgentToolNameV1; targetKind: 'document' | 'active-layer' | 'none'; operation?: string; presetId?: string }>;
  readonly tool: AgentToolNameV1;
  /**
   * Context-independent directions safe to show before any step runs. A
   * synthesized step deliberately leaves this empty: a later layer-property
   * direction can reverse after an earlier approved step changes the layer.
   * Runtime expectations still derive from the live context at act time.
   */
  readonly storyboardPredictions: readonly AgentLocalPlannerExpectationPredictionV1[];
  readonly buildAct: (context: AgentLocalPlannerBuildContextV1) =>
    | Readonly<{ ok: true; args: Readonly<Record<string, unknown>>; predictions: readonly AgentLocalPlannerExpectationPredictionV1[] }>
    | Readonly<{ ok: false; reason: 'incomplete-command' | 'target-unavailable' | 'no-op' }>;
}

/**
 * Turns a plan step's directional predictions into a bounded expectation in
 * the exact `agent-outcome-expectation-v1` grammar the outcome evaluator and
 * the ADR 0026 repair loop read. Ranges are deliberately conservative:
 *
 * - With a same-revision measured baseline (the plan's prepended observe step
 *   supplies one for every step before the first mutation), the range is
 *   `[1, headroom]` — any movement in the predicted direction, bounded by
 *   what the measurement proves is possible. A prediction whose baseline is
 *   already at its bound is DROPPED rather than asserted: a provably
 *   impossible assertion is a guaranteed false failure.
 * - Without a same-revision baseline (steps after an earlier mutation moved
 *   the revision), the range is `[1, AGENT_OUTCOME_BP_MAX]` — the direction
 *   and nothing else. Since no delta can exceed the basis-point domain, this
 *   band can never fail on overshoot; it fails only when the predicted
 *   direction did not happen, which is exactly the template's claim.
 *
 * A template that promised magnitudes it cannot know would turn the repair
 * loop into a false-positive machine; these two bands promise only what the
 * fixed args (composite steps) or goal-stated signs (synthesized steps)
 * actually justify.
 */
function derivePlanStepExpectation(
  predictions: readonly AgentLocalPlannerExpectationPredictionV1[],
  baselines: Readonly<Partial<Record<AgentOutcomeMetricV1, number>>>,
): string | null {
  const assertions: { metric: AgentOutcomeMetricV1; comparator: 'increase' | 'decrease'; rangeBp: [number, number] }[] = [];
  for (const prediction of predictions) {
    const comparator = prediction.sign > 0 ? 'increase' as const : 'decrease' as const;
    const baseline = baselines[prediction.metric];
    if (baseline === undefined) {
      assertions.push({ metric: prediction.metric, comparator, rangeBp: [1, AGENT_OUTCOME_BP_MAX] });
      continue;
    }
    const headroom = prediction.sign > 0 ? AGENT_OUTCOME_BP_MAX - baseline : baseline;
    if (headroom < 1) continue;
    assertions.push({ metric: prediction.metric, comparator, rangeBp: [1, headroom] });
  }
  if (assertions.length === 0) return null;
  const expectation = JSON.stringify({
    version: AGENT_OUTCOME_EXPECTATION_V1,
    scope: 'whole-image',
    assertions,
  });
  // Round-trip through the real closed grammar; an unparseable document is
  // dropped (never emitted) rather than repaired.
  return parseAgentOutcomeExpectationV1(expectation).ok ? expectation : null;
}

/** The whole-image inspection groups a prediction list needs a baseline for. */
function predictionInspectionGroups(
  predictionLists: readonly (readonly AgentLocalPlannerExpectationPredictionV1[])[],
): readonly AgentImageInspectionMetric[] {
  const groups = new Set<AgentImageInspectionMetric>();
  for (const predictions of predictionLists) {
    for (const prediction of predictions) {
      const spec = AGENT_OUTCOME_METRICS[prediction.metric];
      if (spec.source === 'inspection') groups.add(spec.group);
    }
  }
  return freeze([...groups]);
}

/**
 * The shared multi-step plan machine for composite recipes and ADR 0027
 * synthesized plans: offer the plan, then (after the journalled approval)
 * observe once, act step by step with a visual check after every mutation,
 * and finish. Refuses with a closed code whenever it cannot proceed safely.
 */
async function planSteppedLocalTurn(
  input: AgentLocalPlannerInputV1,
  observation: AgentObservationV1,
  budget: AgentRunBudgetV1,
  steps: readonly LocalPlanStepSpecV1[],
  observeGroups: readonly AgentImageInspectionMetric[],
  unservedClauses?: readonly AgentLocalPlannerUnservedClauseV1[],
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
    const predictionRows = steps.map((step) => step.storyboardPredictions);
    const hasBaselineRead = observeGroups.length > 0;
    return emitTurn(
      input,
      observation,
      'observe',
      {
        kind: 'plan-proposal',
        steps: [
          // ADR 0025: the baseline reading is COST, never authority — the
          // observe step spends a turn so the ADR 0026 repair loop has a
          // measured baseline to verify each step's expectation against; it
          // grants nothing and mutates nothing.
          ...(observeGroups.length > 0
            ? [{ tool: 'gimpshop.inspect_image' as const, targetKind: 'none' as const }]
            : []),
          ...steps.map((step) => ({ ...step.planStep })),
        ],
      },
      null,
      // ADR 0024 amendment: a partitioned goal's remainder rides on the
      // plan-proposal turn only, beside the envelope, display-only.
      unservedClauses,
      // IMP52: the optional baseline-read row predicts nothing; every
      // mutation row receives only the closed template its local act builder
      // already uses later to construct a measured expectation.
      [
        ...(hasBaselineRead ? [[]] : []),
        ...predictionRows,
      ],
    );
  }
  // A declined plan has no standing authority.  Refuse rather than falling
  // back to a sequence of ordinary calls that would resemble a bypass.
  if (decision === 'declined') return refusal('plan-declined');
  if (decision !== 'approved') return refusal('plan-approval-missing');
  const progress = planStepsProgress(journal, steps.map((step) => step.tool));
  const used = journalBudgetUse(journal);
  if (progress.committedSteps >= steps.length) {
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
  // The plan's single observe step, exactly once, before the first mutation
  // (ADR 0025: cost, not authority). It is not retried — the expectation
  // derivation degrades to direction-only assertions when no baseline lands —
  // because a second inspect proposal would drift off the approved cursor.
  let inspectAttempts = 0;
  for (const entry of journal) {
    if (entry?.tool === 'gimpshop.inspect_image') inspectAttempts += 1;
  }
  if (progress.committedSteps === 0 && observeGroups.length > 0 && inspectAttempts === 0) {
    return emitTurn(input, observation, 'observe', {
      kind: 'tool-call',
      tool: 'gimpshop.inspect_image',
      args: { scope: 'document', metrics: [...observeGroups] },
    });
  }
  const step = steps[progress.committedSteps]!;
  const act = step.buildAct(plannerBuildContext(observation));
  if (!act.ok) {
    if (act.reason === 'target-unavailable') return refusal('capability-unavailable');
    return refusal('no-safe-action');
  }
  const revision = observation.localBinding?.revision ?? -1;
  const baselines = baselineMetrics(input.readResults, revision);
  return emitTurn(
    input,
    observation,
    'act',
    { kind: 'tool-call', tool: step.tool, args: { ...act.args } },
    derivePlanStepExpectation(act.predictions, baselines),
  );
}

/**
 * CR2 — the plan-driver spec for one direction-only routed goal.
 *
 * Exactly one mutating step, carrying the shipped preset's id on its plan row
 * and the SAME preset's parameters as its act. The act is fixed for the whole
 * run (it is a shipped constant, not a live derivation), so its storyboard
 * predictions are the preset's own closed template and nothing else — never
 * the intent's groups, and never a substitute metric chosen to satisfy the
 * two-row plan minimum.
 */
function presetRouteStepSpecs(
  intent: AgentLocalPlannerIntentV1,
  route: Extract<AgentLocalPlannerPresetRouteOutcomeV1, { kind: 'preset' }>,
): readonly LocalPlanStepSpecV1[] {
  const operation = intent.adjustmentOp ?? intent.effectOp;
  return freeze([freeze({
    planStep: freeze({
      tool: intent.tool,
      // Every routed preset is a document-target add; the router refuses any
      // preset whose tool or target kind says otherwise, so this constant can
      // never disagree with what `agentPlanProposalTargetKindV1` derives at
      // act time from the act's own `target` arg.
      targetKind: 'document' as const,
      ...(operation === undefined ? {} : { operation }),
      presetId: route.presetId,
    }),
    tool: intent.tool,
    storyboardPredictions: route.expectationTemplate,
    buildAct: () => freeze({
      ok: true as const,
      args: route.act.args,
      predictions: route.expectationTemplate,
    }),
  })]);
}

/** A composite recipe's steps as plan-driver specs: fixed args, fixed templates. */
function compositeStepSpecs(recipe: AgentLocalPlannerCompositeRecipeV1): readonly LocalPlanStepSpecV1[] {
  return freeze(recipe.steps.map((step) => freeze({
    planStep: freeze({ tool: step.tool, targetKind: step.targetKind, operation: step.operation }),
    tool: step.tool,
    storyboardPredictions: step.expectationPredictions,
    buildAct: () => freeze({ ok: true as const, args: step.args, predictions: step.expectationPredictions }),
  })));
}

/**
 * ADR 0027 synthesized clause steps (also the ADR 0024 amendment's supported
 * partition clauses — the same shape, matched by the same single-intent
 * matcher). The plan step declares the closed tool (and, for adjustments, the
 * closed op) so the drift matcher's derived tool/target/operation triple
 * matches the act-time call; the act builder extracts every argument value
 * from the operator's own clause text via the unchanged
 * `buildAgentLocalPlannerProposalV1`, so the execution policy's
 * proof-against-goal-text holds byte-unchanged.
 */
function synthesizedStepSpecs(
  clauses: readonly AgentLocalPlannerSupportedClauseV1[],
): readonly LocalPlanStepSpecV1[] {
  return freeze(clauses.map(({ text, intent }) => freeze({
    planStep: intent.tool === 'gimpshop.add_adjustment'
      ? freeze({
          tool: intent.tool,
          targetKind: 'document' as const,
          ...(intent.adjustmentOp ? { operation: intent.adjustmentOp } : {}),
        })
      : intent.tool === 'gimpshop.manage_effect'
        ? freeze({
            // Effect intents build document-target adds, and the drift matcher
            // derives the operation from the act's own `op` arg — declare the
            // same closed pair here so acts match their approved step.
            tool: intent.tool,
            targetKind: 'document' as const,
            ...(intent.effectOp ? { operation: intent.effectOp } : {}),
          })
        : freeze({ tool: intent.tool, targetKind: 'active-layer' as const }),
    tool: intent.tool,
    // A synthesized plan may repeat or sequence context-dependent intents.
    // Do not simulate future document state during an inert offer; the exact
    // act-time builder below supplies the truthful live expectation later.
    storyboardPredictions: freeze([]),
    buildAct: (context: AgentLocalPlannerBuildContextV1) => {
      const build = buildAgentLocalPlannerProposalV1(intent, text, context);
      return build.ok
        ? freeze({ ok: true as const, args: build.args, predictions: build.predictions })
        : build;
    },
  })));
}

/** Union of the whole-image inspection groups the supported clauses observe. */
function clauseInspectionGroups(
  clauses: readonly AgentLocalPlannerSupportedClauseV1[],
): readonly AgentImageInspectionMetric[] {
  const groups = new Set<AgentImageInspectionMetric>();
  for (const clause of clauses) {
    for (const group of clause.intent.inspectionGroups) groups.add(group);
  }
  return freeze([...groups]);
}

/**
 * ADR 0024 amendment ("the honest ceiling is a partition, not a veto"): when
 * a goal is genuinely mixed — at least one clause the closed lexicon serves
 * AND at least one it does not — offer a plan for the supported clauses and
 * hand the rest back as a display-only remainder on the same turn. Returns
 * null when partition does not apply, so every existing whole-goal refusal
 * stands unchanged (zero supported clauses, single-clause goals, fully
 * supported goals). An unsafe clause is structurally excluded from the
 * supported steps by the partition function; nothing new executes here — the
 * supported clauses run through the identical plan-decision, drift, and
 * execution-policy gates as an ADR 0027 synthesized plan.
 */
async function partitionedLocalTurn(
  input: AgentLocalPlannerInputV1,
  observation: AgentObservationV1,
  budget: AgentRunBudgetV1,
): Promise<AgentLocalPlannerTurnV1 | null> {
  const partition = partitionAgentLocalPlannerGoalClausesV1(input.goal);
  if (partition.kind !== 'partitioned') return null;
  // The supported clauses are the plan's mutation steps, so ADR 0027's cap
  // applies to THEM; unserved clauses are text, not steps, and cost nothing.
  if (partition.supported.length > AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1) {
    return refusal('goal-too-many-steps');
  }
  return planSteppedLocalTurn(
    input,
    observation,
    budget,
    synthesizedStepSpecs(partition.supported),
    clauseInspectionGroups(partition.supported),
    partition.unserved,
  );
}

/**
 * Plans exactly one bounded turn: observe when evidence is meaningful, then
 * act → verify → complete, refusing with a closed code whenever it cannot
 * proceed safely. Pure and deterministic: identical inputs produce identical
 * outputs (the only await is WebCrypto SHA-256 over canonical JSON, which is
 * itself deterministic).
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
  if (compositeRecipe) {
    return planSteppedLocalTurn(
      input,
      observation,
      budget,
      compositeStepSpecs(compositeRecipe),
      predictionInspectionGroups(compositeRecipe.steps.map((step) => step.expectationPredictions)),
    );
  }

  // A trigger-complete composite carrying a negation constraint ("Make a warm
  // vintage look, do not touch the sky.") must never fall through to either
  // the single-intent matcher or generic clause partitioning. The former can
  // drop the constraint; the latter can reduce the recognized fixed recipe to
  // one of its component intents and silently omit the rest. A fixed recipe
  // is indivisible under this grammar, so every negated composite is refused
  // intact rather than partially planned (ADR 0024 / ADR 0027).
  if (matchAgentLocalPlannerNegatedCompositeGoalV1(input.goal)) {
    return refusal('goal-negated-constraint');
  }

  if (hasUnsegmentedCompleteImperativeFragmentsV1(input.goal)) {
    return refusal('no-safe-action');
  }

  // -- Match the goal against the closed lexicon. Never guess.
  const match = matchAgentLocalPlannerGoalV1(input.goal);
  if (match.kind === 'unsafe-shape') {
    // ADR 0024 amendment: an unsafe term no longer vetoes the clauses it does
    // not touch. A genuinely mixed goal partitions — plan for the supported
    // clauses, remainder for the rest — and only a goal with ZERO supported
    // clauses keeps today's whole-goal veto. The unsafe clause itself can
    // never become a step (per-clause matching puts unsafe-shape ahead of
    // matched), so nothing this branch emits executes unsafe work.
    const partitioned = await partitionedLocalTurn(input, observation, budget);
    if (partitioned) return partitioned;
    return refusal('goal-unsafe-for-local-planner');
  }
  if (match.kind === 'ambiguous' || match.kind === 'unmatched') {
    // ADR 0027: before refusing a multi-clause goal, TRY synthesizing a plan
    // from its clauses. Synthesis is strictly a fallback — a matched single
    // intent or a matched composite recipe never reaches this branch — and a
    // fully-supported multi-clause goal takes this path unchanged.
    const synthesis = synthesizeAgentLocalPlannerGoalV1(input.goal);
    if (synthesis.kind === 'synthesized') {
      return planSteppedLocalTurn(
        input,
        observation,
        budget,
        synthesizedStepSpecs(synthesis.clauses),
        clauseInspectionGroups(synthesis.clauses),
      );
    }
    // ADR 0024 amendment: synthesis failed, so the goal is not fully
    // supported — partition it if it is genuinely mixed (≥1 supported AND ≥1
    // unserved clause). Otherwise every pre-partition refusal below stands
    // byte-identical.
    const partitioned = await partitionedLocalTurn(input, observation, budget);
    if (partitioned) return partitioned;
    if (synthesis.kind === 'clause-ambiguous') return refusal('goal-clause-ambiguous', synthesis.clauseText);
    if (synthesis.kind === 'too-many-clauses') return refusal('goal-too-many-steps');
    // `clause-unmatched` / `not-applicable`: synthesis adds nothing over the
    // whole-goal diagnosis, so the original honest refusal stands.
    return refusal(match.kind === 'ambiguous' ? 'goal-ambiguous' : 'goal-unmatched');
  }
  const compound = classifyAgentLocalPlannerMatchedCompoundV1(input.goal);
  if (compound.kind === 'terminal-refusal') return refusal('no-safe-action');
  if (compound.kind === 'route-existing-plan' || compound.kind === 'route-existing-partition') {
    return planSteppedLocalTurn(
      input,
      observation,
      budget,
      synthesizedStepSpecs(compound.clauses),
      clauseInspectionGroups(compound.clauses),
      compound.kind === 'route-existing-partition' ? compound.unserved : undefined,
    );
  }
  const intent = match.intent;

  // CR2 — direction-only shipped-preset routing.
  //
  // When the closed lexicon matched exactly one intent but its direct builder
  // refuses `incomplete-command` because the operator stated no value, one
  // frozen intent/sign table may name an existing `AgentPlanPresetIdV1`. The
  // route resolves BEFORE the first observe, because a plan proposal is
  // first-turn-only (`plan-not-first-turn`): discovering the preset at act
  // time would produce an inadmissible second-turn plan.
  //
  // Nothing here relaxes anything. Direct construction still wins — this
  // branch is reachable only when the builder already refused — and the plan
  // it emits is inert: it consumes no budget, executes nothing, and becomes
  // review-timing relief only after the human presses `Approve Plan` on a card
  // that shows the repository-authored label and every concrete value. The
  // route is recomputed identically on every turn from the unchanged goal, so
  // the act the run finally proposes is the act the card displayed; a
  // divergence is ADR 0013 plan drift and executes nothing.
  //
  // The offer is not gated on `planArmed`, for the reason `planSteppedLocalTurn`
  // already records: the local workspace admits local plan proposals with
  // `armed: true` because nothing leaves the device and the card is the only
  // approval. This extends that existing local-only offer precedent to exactly
  // the enumerated CR2 routes; it does not auto-offer arbitrary single-intent
  // plans or change the provider arming requirement.
  const presetRoute = resolveAgentLocalPlannerPresetRouteV1(
    intent,
    input.goal,
    buildAgentLocalPlannerProposalV1(intent, input.goal, plannerBuildContext(observation)),
  );
  if (presetRoute.kind === 'preset') {
    return planSteppedLocalTurn(
      input,
      observation,
      budget,
      presetRouteStepSpecs(intent, presetRoute),
      // ADR 0025: the baseline read is COST, never authority. Its groups come
      // from the routed preset's OWN expectation template and nowhere else —
      // never the intent's `inspectionGroups`, and never a substitute metric
      // picked to manufacture the grammar-required second row.
      predictionInspectionGroups([presetRoute.expectationTemplate]),
    );
  }

  // ADR 0013 is equally useful without a provider: on the first, empty turn
  // an armed local run describes its deterministic observe-then-act sequence
  // when the matched intent is not an exact model-only layer-property edit.
  // Those edits have no honest read step, so they use the ordinary
  // one-at-a-time proposal instead of inventing a two-step plan to satisfy the
  // plan minimum. Pinned-empty effect templates retain their existing Plan
  // Mode sequence; this repair does not broaden that separate contract.
  // The proposal is still admitted, approved, and drift-checked by the shared
  // workspace path; this branch neither authorizes nor executes either step.
  if (
    input.planArmed === true &&
    input.turn === 1 &&
    input.journal.length === 0 &&
    singleIntentPlanEligible(intent)
  ) {
    // Declared kinds MUST match what `agentPlanProposalTargetKindV1` will derive at act time, or
    // the drift matcher reads the run's own acts as departures and tears the plan down mid-run:
    // inspect derives 'none' (inspect-document class), and add_adjustment derives its kind from
    // the proposal's own `target` arg — 'document' for the keyless builds. This block previously
    // declared 'document'/'active-layer' and was latent drift (found in the IMP35 synthesis work,
    // which maps the same tools the same way at `buildSynthesizedPlanSteps`).
    const steps = [
      { tool: 'gimpshop.inspect_image' as const, targetKind: 'none' as const },
      {
        tool: intent.tool,
        // Keyless adjustment AND effect intents build document-target args, so
        // both declare 'document'; only the layer-properties intents touch the
        // active layer. The declared operation must equal the act-time args'
        // own op or the drift matcher reads the act as a departure.
        targetKind:
          intent.tool === 'gimpshop.set_layer_properties'
            ? ('active-layer' as const)
            : ('document' as const),
        ...(intent.tool === 'gimpshop.add_adjustment' && intent.adjustmentOp
          ? { operation: intent.adjustmentOp }
          : {}),
        ...(intent.tool === 'gimpshop.manage_effect' && intent.effectOp
          ? { operation: intent.effectOp }
          : {}),
      },
    ];
    if (steps.length < AGENT_PLAN_MIN_STEPS_V1 || steps.length > AGENT_PLAN_MAX_STEPS_V1) {
      return refusal('no-safe-action');
    }
    // This plan has exactly one mutation after a read-only inspection, so the
    // current context is also the act context for its directional storyboard.
    // Multi-mutation synthesized plans intentionally do not use this shortcut.
    const plannedAct = buildAgentLocalPlannerProposalV1(
      intent,
      input.goal,
      plannerBuildContext(observation),
    );
    return emitTurn(
      input,
      observation,
      'observe',
      { kind: 'plan-proposal', steps },
      null,
      undefined,
      [[], plannedAct.ok ? plannedAct.predictions : []],
    );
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
  const build = buildAgentLocalPlannerProposalV1(intent, input.goal, plannerBuildContext(observation));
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

/* ------------------------------------------------------------------ *
 * CR7 / ADR 0073 — the reviewed-region route (Cut 1)
 * ------------------------------------------------------------------ */

/**
 * The keyless planner's one door onto the reviewed-region composite.
 *
 * The planner proposes an ordinary `gimpshop.add_adjustment` for a goal like
 * "raise exposure by 0.4". With a live selection that call is refused today —
 * `goalExplicitlyAllowsAdjustment` will not admit an adjustment while a
 * selection is active, and the exact executor refuses `selection-active` at
 * its acquired fence — because an ordinary effect has no immutable selection
 * scope. Circle It is what makes the same sentence answerable: the selection
 * the person already drew becomes the reviewed region, and the composite
 * duplicates, masks, and adjusts instead of clipping a node to a selection
 * that can move underneath it.
 *
 * This function is that recognition and nothing more. It returns an **inert**
 * plan: no capability, no preview, no mutation, no store read, and no
 * permission. The caller must still admit the call through the unchanged
 * execution policy, show the exact preview, and take an explicit labelled
 * approval before a single stage token exists.
 *
 * It is deliberately given the selection facts rather than reading them: the
 * planner is pure, and the one capture of the reviewed region belongs to the
 * caller that owns the canvas (`captureReviewedSelectionAlpha8V1`).
 */
export interface AgentReviewedRegionRouteInputV1 {
  /** The LIVE run source, read from state. Never a build default. */
  readonly runSource: AgentRunSourceV1;
  readonly tool: AgentToolNameV1;
  readonly args: unknown;
  readonly documentId: string;
  readonly basedOnRevision: number;
  readonly canvasGeneration: number;
  readonly activeLayerHandle: string;
  readonly selection: {
    readonly width: number;
    readonly height: number;
    readonly digest: string;
    readonly coverageBps: number;
    readonly provenance: ReviewedRegionSourceV1;
  };
}

export interface AgentReviewedRegionRouteV1 {
  readonly plan: SelectionScopedAdjustmentPlanV1;
  /**
   * The compiled, layer-bound adjustment. Its op and params are the operator's,
   * read from the goal by the shipped lexicon; only the TARGET is rebound, from
   * the whole document to the active raster the reviewed region sits on. That
   * rebinding is the composite: "raise exposure by 0.4" over a live selection
   * means the selected part of this layer, and the person approves an exact
   * preview of precisely that before anything is minted.
   */
  readonly adjustment: AgentAddAdjustmentV1;
  /**
   * The exact call the policy is asked about and the coordinator executes —
   * built here so the two can never be assembled differently.
   */
  readonly callArguments: Readonly<Record<string, unknown>>;
  /**
   * ADR 0021's ordinary approved-step hook, derived from the compiled plan's
   * own third step. Without it `classifyAddAdjustmentCall` falls through to
   * `goalExplicitlyAllowsAdjustment`, which refuses every live selection and
   * is deliberately left byte-unchanged by CR7. It proves one step of one
   * plan for one tool; it is not a general approval, and the live-source
   * fence beside it is what keeps the whole route keyless-only.
   */
  readonly approvedPlanStep: Readonly<{
    tool: AgentToolNameV1;
    targetKind: 'active-layer';
    operation: string;
  }>;
}

export function agentReviewedRegionLocalRouteV1(
  input: AgentReviewedRegionRouteInputV1,
): AgentReviewedRegionRouteV1 | null {
  if (input.runSource !== AGENT_LOCAL_PLANNER_SOURCE) return null;
  if (input.tool !== 'gimpshop.add_adjustment') return null;
  const proposed = parseAgentAddAdjustmentV1(input.args);
  if (!proposed || proposed.action !== 'add') return null;
  // A layer-target proposal must already name the active layer; a
  // document-target one is rebound to it, because that is what scoping the
  // whole-image request to the reviewed region means. Nothing else is
  // rebindable: a group or a foreign handle has unproven composite semantics.
  if (proposed.target === 'layer' && proposed.layer !== input.activeLayerHandle) return null;
  if (proposed.target !== 'layer' && proposed.target !== 'document') return null;
  if (typeof input.activeLayerHandle !== 'string' || input.activeLayerHandle.length === 0) return null;
  const adjustment: AgentAddAdjustmentV1 = Object.freeze({
    ...proposed,
    target: 'layer' as const,
    layer: input.activeLayerHandle,
  });
  const callArguments = Object.freeze({
    action: 'add' as const,
    target: 'layer' as const,
    layer: input.activeLayerHandle,
    op: adjustment.op,
    params: adjustment.params,
    ...(adjustment.opacityBps === undefined ? {} : { opacityBps: adjustment.opacityBps }),
  });
  const plan = buildSelectionScopedAdjustmentPlanV1({
    documentId: input.documentId,
    basedOnRevision: input.basedOnRevision,
    canvasGeneration: input.canvasGeneration,
    activeLayerHandle: input.activeLayerHandle,
    selection: input.selection,
    adjustment,
  });
  if (!plan) return null;
  return freeze({
    plan,
    adjustment,
    callArguments,
    approvedPlanStep: freeze({
      tool: 'gimpshop.add_adjustment' as const,
      targetKind: 'active-layer' as const,
      operation: adjustment.op,
    }),
  });
}
