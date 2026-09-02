/**
 * ADR 0067 numeric verification records (AX22 substrate — inert until wired).
 *
 * After a committed mutation the harness already holds honest numbers about
 * that exact edit: the model's own expectation evaluated against local
 * before/after inspections, and the checkpoint-diff raster's collateral
 * counts. This module folds those receipts into one bound, frozen
 * **verification record** that the inspect → act → verify fence may read as
 * post-mutation evidence — under exact, closed conditions, and under nothing
 * else (ADR 0067 decision 1).
 *
 * Invariants (enforced here and asserted by the tests):
 *
 * 1. **The record, never the verdict, is the evidence** (ADR 0067 decision 2).
 *    `agentOutcomeAssertion.ts` invariant 2 stands unamended: an evaluation's
 *    pass/fail verdict stays a legibility artifact with zero authority. What
 *    the fence may read is this module's harness-written record — a local
 *    fact of the same kind as a visual-observation journal row — and the
 *    builder re-derives every condition from the underlying measurements
 *    rather than trusting a caller-supplied verdict.
 * 2. **Fail closed.** Every unmet condition — harness-authored expectation,
 *    unverifiable assertion, non-pass measurement, missing or insane
 *    collateral numbers, zero-coverage edit, saturated channel delta,
 *    non-allowlistable operation class, near-band margin, or a binding that
 *    does not match the journal's latest non-skipped mutation — yields a
 *    non-`'verified'` record with a closed `reasonCode`, and the fence falls
 *    through to the visual path unchanged, never open.
 * 3. **Model-authored only.** A harness-authored default expectation can
 *    never verify (ADR 0067 decision 3), even when every assertion passes.
 * 4. **Live-run local only.** The record is never serialized, persisted, or
 *    sent; it carries no durable schema and no place in receipts or
 *    checkpoints. It grants no authority beyond the fence discharge: no
 *    mutation, no review skip, no consent, no budget.
 */

import { freezeDto } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import {
  AGENT_OUTCOME_BP_MAX,
  AGENT_OUTCOME_EVALUATION_V1,
  type AgentOutcomeAssertionResultV1,
  type AgentOutcomeEvaluationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { isAllowlistableOperationClassV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import type { AgentJournalEntryV1 } from '@/lib/automation/agent/agentRunProtocol';

export const AGENT_NUMERIC_VERIFICATION_V1 = 'agent-numeric-verification-v1' as const;

/**
 * A pass whose governing value sits within this margin of a violable
 * assertion bound is `'near-band'` and takes the visual path: a measurement
 * one breath away from failing is not decisive evidence. Pinned from both
 * directions by test; whether 250 bp (2.5% of full scale) is the right number
 * is an ADR 0067 open question with a revisit condition, not a settled fact.
 */
export const AGENT_NUMERIC_VERIFICATION_NEAR_BAND_BP = 250;

/**
 * A saturated per-channel delta means somewhere in the frame a pixel was
 * driven to (or from) a rail — damage a whole-image scalar expectation cannot
 * see. 250 of 255 leaves headroom below full saturation; like the near-band
 * margin, the exact number is pinned by test and named open in ADR 0067.
 */
export const AGENT_NUMERIC_VERIFICATION_MAX_CHANNEL_DELTA = 250;

export const AGENT_NUMERIC_VERIFICATION_VERDICTS = Object.freeze([
  'verified',
  'near-band',
  'unverifiable',
] as const);
export type AgentNumericVerificationVerdictV1 = typeof AGENT_NUMERIC_VERIFICATION_VERDICTS[number];

export type AgentNumericVerificationAuthorV1 = 'model' | 'harness';

export const AGENT_NUMERIC_VERIFICATION_REASON_CODES = Object.freeze([
  'binding-invalid',
  'harness-authored',
  'evaluation-missing',
  'assertion-unverifiable',
  'verdict-not-pass',
  'collateral-missing',
  'zero-coverage',
  'saturated-channel-delta',
  'destructive-class',
  'near-band-margin',
] as const);
export type AgentNumericVerificationReasonCodeV1 = typeof AGENT_NUMERIC_VERIFICATION_REASON_CODES[number];

/**
 * The checkpoint-diff raster's whole-frame collateral counts — computed by
 * `computeAgentCheckpointDiffImage` and, until now, discarded by its display
 * consumer. They are the half of the design that makes numbers-for-pixels
 * defensible: the expectation proves the intended axis moved, the collateral
 * numbers bound what else moved.
 */
export interface AgentNumericVerificationCollateralV1 {
  /** Changed pixels over total pixels in basis points (0..10,000). */
  readonly changedPixelCoverageBp: number;
  /** Largest per-channel absolute delta anywhere, alpha included (0..255). */
  readonly maxChannelDelta: number;
}

export interface AgentNumericVerificationInputV1 {
  /** Who authored the evaluated expectation. Only `'model'` can ever verify. */
  readonly authored: AgentNumericVerificationAuthorV1;
  /** The local evaluation of that expectation against captured receipts. */
  readonly evaluation: AgentOutcomeEvaluationV1 | null;
  /** The mutation's closed operation class; validated fail-closed here. */
  readonly operationClass: unknown;
  /** Whole-frame collateral numbers; absent numbers never verify. */
  readonly collateral: AgentNumericVerificationCollateralV1 | null;
  /** Binding triple: the journal row of the mutation this record is about. */
  readonly turn: number;
  readonly actionId: string;
  readonly revisionAfter: number;
}

export interface AgentNumericVerificationV1 {
  readonly version: typeof AGENT_NUMERIC_VERIFICATION_V1;
  readonly verdict: AgentNumericVerificationVerdictV1;
  readonly authored: AgentNumericVerificationAuthorV1;
  readonly turn: number;
  readonly actionId: string;
  readonly revisionAfter: number;
  /** Closed reason for any non-`'verified'` verdict; null exactly when verified. */
  readonly reasonCode: AgentNumericVerificationReasonCodeV1 | null;
}

function bpInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= AGENT_OUTCOME_BP_MAX;
}

function channelInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 255;
}

/**
 * The value each comparator actually tests, mirroring the evaluator exactly.
 * Non-null for every passing assertion by construction: a null governing
 * value can only ever grade unverifiable.
 */
function governingValueBp(result: AgentOutcomeAssertionResultV1): number | null {
  const delta = result.deltaBp;
  switch (result.expected.comparator) {
    case 'within':
      return result.observed.afterBp;
    case 'increase':
      return delta;
    case 'decrease':
      return delta === null ? null : -delta;
    case 'unchanged':
      return delta === null ? null : Math.abs(delta);
    default:
      return null;
  }
}

/**
 * Distance in basis points from a PASSING assertion's governing value to its
 * nearest **violable** bound. A bound is violable only where the governing
 * value's own domain could cross it: the low bound of an `increase`/`decrease`
 * band always (a delta can fall below it), a `within` low bound only when it
 * is above 0, an `unchanged` low bound never (|delta| cannot go below 0), and
 * any high bound only when it is below 10,000 (basis-point values cannot
 * exceed the domain). Null when the assertion has no violable bound at all —
 * an unconstrained pass has no margin to be near.
 */
function assertionBoundaryMarginBp(result: AgentOutcomeAssertionResultV1): number | null {
  const value = governingValueBp(result);
  if (value === null) return null;
  const comparator = result.expected.comparator;
  const lo = comparator === 'unchanged' ? 0 : result.expected.rangeBp[0];
  const hi = result.expected.rangeBp[1];
  const loViolable = comparator === 'increase' || comparator === 'decrease' || (comparator === 'within' && lo > 0);
  const hiViolable = hi < AGENT_OUTCOME_BP_MAX;
  let margin: number | null = null;
  if (loViolable) margin = value - lo;
  if (hiViolable) {
    const hiMargin = hi - value;
    margin = margin === null || hiMargin < margin ? hiMargin : margin;
  }
  return margin;
}

/**
 * The smallest boundary margin across an evaluation's assertions, or null
 * when no assertion has a violable bound. Meaningful only for a fully
 * measured pass; the builder checks those conditions first.
 */
export function agentOutcomeEvaluationBoundaryMarginBpV1(
  evaluation: AgentOutcomeEvaluationV1,
): number | null {
  let min: number | null = null;
  for (const result of evaluation.perAssertion) {
    const margin = assertionBoundaryMarginBp(result);
    if (margin !== null && (min === null || margin < min)) min = margin;
  }
  return min;
}

/**
 * Builds the verification record for one committed mutation. Returns
 * `'verified'` only when every closed condition holds; otherwise a
 * `'near-band'` or `'unverifiable'` record whose `reasonCode` names the first
 * unmet condition in a fixed, pinned order. Every condition is re-derived
 * from the underlying measurements — the caller's verdict is never trusted,
 * so a forged `'pass'` over an unverifiable assertion still fails closed.
 */
export function buildAgentNumericVerificationV1(
  input: AgentNumericVerificationInputV1,
): AgentNumericVerificationV1 {
  const authored: AgentNumericVerificationAuthorV1 = input.authored === 'model' ? 'model' : 'harness';
  const turn = input.turn;
  const actionId = input.actionId;
  const revisionAfter = input.revisionAfter;
  const record = (
    verdict: AgentNumericVerificationVerdictV1,
    reasonCode: AgentNumericVerificationReasonCodeV1 | null,
  ): AgentNumericVerificationV1 =>
    freezeDto({ version: AGENT_NUMERIC_VERIFICATION_V1, verdict, authored, turn, actionId, revisionAfter, reasonCode });
  const unverifiable = (reasonCode: AgentNumericVerificationReasonCodeV1): AgentNumericVerificationV1 =>
    record('unverifiable', reasonCode);
  if (
    !Number.isSafeInteger(turn) || turn < 0 ||
    typeof actionId !== 'string' || actionId.length === 0 ||
    !Number.isSafeInteger(revisionAfter) || revisionAfter < 0
  ) {
    return unverifiable('binding-invalid');
  }
  if (authored !== 'model') return unverifiable('harness-authored');
  const evaluation = input.evaluation;
  if (!evaluation || evaluation.version !== AGENT_OUTCOME_EVALUATION_V1) return unverifiable('evaluation-missing');
  // Deliberately redundant with the evaluator's own verdict precedence
  // (`agentOutcomeAssertion.ts`): a defence that depends on another module's
  // precedence is not a defence, and a forged evaluation whose verdict says
  // 'pass' over an unverifiable assertion must still fail closed here.
  if (evaluation.perAssertion.length === 0) return unverifiable('assertion-unverifiable');
  for (const result of evaluation.perAssertion) {
    if (result.unverifiable || (result.deltaBp === null && result.observed.afterBp === null)) {
      return unverifiable('assertion-unverifiable');
    }
  }
  if (evaluation.verdict !== 'pass') return unverifiable('verdict-not-pass');
  for (const result of evaluation.perAssertion) {
    if (!result.ok) return unverifiable('verdict-not-pass');
  }
  const collateral = input.collateral;
  if (!collateral || !bpInt(collateral.changedPixelCoverageBp) || !channelInt(collateral.maxChannelDelta)) {
    return unverifiable('collateral-missing');
  }
  if (collateral.changedPixelCoverageBp < 1) return unverifiable('zero-coverage');
  if (collateral.maxChannelDelta > AGENT_NUMERIC_VERIFICATION_MAX_CHANNEL_DELTA) return unverifiable('saturated-channel-delta');
  if (!isAllowlistableOperationClassV1(input.operationClass)) return unverifiable('destructive-class');
  const margin = agentOutcomeEvaluationBoundaryMarginBpV1(evaluation);
  if (margin !== null && margin < AGENT_NUMERIC_VERIFICATION_NEAR_BAND_BP) return record('near-band', 'near-band-margin');
  return record('verified', null);
}

/**
 * The fence-side check (ADR 0067 decisions 1 and 4): true only for a
 * `'verified'`, model-authored record whose binding triple matches the
 * journal's LATEST non-skipped, successful mutation row. A stale record from
 * an earlier mutation can never discharge a later one; an empty journal, a
 * null record, or any single-field mismatch is false. This composes with —
 * and never replaces — `agentJournalHasPostMutationVisualEvidenceV1` at the
 * fence call site: visual evidence keeps its meaning unchanged.
 */
export function agentNumericVerificationDischargesFenceV1(
  record: AgentNumericVerificationV1 | null,
  journal: readonly AgentJournalEntryV1[],
): boolean {
  if (!record || record.version !== AGENT_NUMERIC_VERIFICATION_V1) return false;
  if (record.verdict !== 'verified') return false;
  if (record.authored !== 'model') return false;
  let last: AgentJournalEntryV1 | null = null;
  for (const entry of journal) {
    if (entry.sideEffect === 'mutation' && entry.outcome !== 'skipped') last = entry;
  }
  if (!last || last.outcome !== 'ok') return false;
  if (last.turn !== record.turn) return false;
  if (last.actionId !== record.actionId) return false;
  if (last.revisionAfter !== record.revisionAfter) return false;
  return true;
}
