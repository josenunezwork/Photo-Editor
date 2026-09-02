/**
 * The repair decision for a failed outcome assertion (ADR 0026).
 *
 * `agentOutcomeAssertion` measures whether a mutation achieved its stated goal
 * and deliberately holds zero authority: a verdict is a measurement, never a
 * token. This module is the other half — it reads that measurement and decides
 * whether the run should revert and re-attempt. It is equally powerless: every
 * function here is pure over already-captured local values, and a decision is a
 * recommendation the execution layer is free to refuse. Consent, budget,
 * witness, and checkpoint enforcement stay exactly where they were.
 *
 * Invariants (asserted by the colocated tests):
 *
 * 1. **Pure and local.** No provider calls, no I/O, no DOM, no pixels.
 * 2. **A refund requires proof.** Only a proven revert refunds a mutation-
 *    authority unit, because only a proven revert establishes the fact the
 *    refund rests on: the document is byte-identical to its pre-attempt state.
 * 3. **Repetition is not progress.** An attempt that does not move the
 *    governing metric strictly closer to its target ends the loop. A proposal
 *    that is not improving does not improve by being repeated.
 * 4. **Every terminal outcome is distinct.** Six reasons, never collapsed into
 *    a generic failure and never silently downgraded to success. A loop whose
 *    failures all look alike cannot be tuned.
 */

import { freezeDto } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import {
  type AgentOutcomeAssertionResultV1,
  type AgentOutcomeComparatorV1,
  type AgentOutcomeEvaluationV1,
  type AgentOutcomeMetricV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';

/**
 * Per-run ceiling on refunded attempts (ADR 0026). This is the bound that keeps
 * unreviewed reach finite once attempts may repeat: without it, a loop that
 * always reverts could attempt without limit.
 */
export const MAX_AGENT_REFUNDED_ATTEMPTS = 8;

/** Attempts allowed for one target, counting the first (non-repair) attempt. */
export const MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET = 3;

export const AGENT_REPAIR_TERMINAL_OUTCOMES = Object.freeze([
  'repaired',
  'non-converging',
  'retry-budget-exhausted',
  'refund-cap-reached',
  'revert-failed',
  'not-retry-eligible',
] as const);
export type AgentRepairTerminalOutcomeV1 = typeof AGENT_REPAIR_TERMINAL_OUTCOMES[number];

/** Closed local copy table. Model-authored text never enters it. */
export const AGENT_REPAIR_TERMINAL_COPY = freezeDto({
  'repaired': 'A later attempt satisfied every expected measurement.',
  'non-converging': 'An attempt did not move the measurement closer to its target, so the run stopped instead of repeating it.',
  'retry-budget-exhausted': 'The attempt limit for this target was reached.',
  'refund-cap-reached': 'This run has used all of its reverted-attempt allowance.',
  'revert-failed': 'The attempt could not be proven undone, so no further attempt was made.',
  'not-retry-eligible': 'This step cannot be re-attempted automatically.',
} as const);

/** Whether the caller proved the failed attempt was undone. */
export type AgentRepairRevertProofV1 = 'proven' | 'failed';

export interface AgentRepairContextV1 {
  /** The evaluated verdict for the attempt that just ran. */
  readonly verdict: AgentOutcomeEvaluationV1['verdict'];
  /** Aggregate distance-to-target for this attempt; null when unmeasurable. */
  readonly distanceBp: number | null;
  /** The previous attempt's distance, or null on the first attempt. */
  readonly previousDistanceBp: number | null;
  /** Attempts already made for this target, including the one just evaluated. */
  readonly attemptsUsed: number;
  /** Refunds already granted across this run. */
  readonly refundedThisRun: number;
  /**
   * False for `destructive` / `external` commands and for steps carrying no
   * assertions. A retry is not a standing authorization: an operator's
   * confirmation of one attempt never authorizes another.
   */
  readonly retryEligible: boolean;
  /** Whether the failed attempt's checkpoint revert was proven. */
  readonly revert: AgentRepairRevertProofV1;
}

export type AgentRepairDecisionV1 =
  | Readonly<{ kind: 'accept'; repaired: boolean }>
  | Readonly<{ kind: 'retry'; refund: true }>
  | Readonly<{ kind: 'terminal'; outcome: AgentRepairTerminalOutcomeV1 }>;

function bounds(
  comparator: AgentOutcomeComparatorV1,
  rangeBp: readonly [number, number],
): readonly [number, number] {
  // `unchanged` is a magnitude ceiling: the evaluator tests `|delta| <= hi` and
  // rejects any expectation whose low bound is non-zero, so its effective
  // target band starts at zero rather than at `lo`.
  return comparator === 'unchanged' ? [0, rangeBp[1]] : rangeBp;
}

/**
 * The value each comparator actually tests, mirroring the evaluator exactly:
 * `increase` tests `after - before`, `decrease` tests `before - after`,
 * `within` tests the observed value itself, `unchanged` tests `|after - before|`.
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
  }
}

/**
 * Basis points by which one assertion misses its target: 0 when satisfied,
 * null when unmeasurable. Distance is measured against the nearer bound, so a
 * value below the band and a value above it are both positive misses.
 */
export function agentAssertionDistanceBpV1(
  result: AgentOutcomeAssertionResultV1,
): number | null {
  if (result.unverifiable) return null;
  if (result.ok) return 0;
  const value = governingValueBp(result);
  if (value === null) return null;
  const [lo, hi] = bounds(result.expected.comparator, result.expected.rangeBp);
  if (value < lo) return lo - value;
  if (value > hi) return value - hi;
  return 0;
}

/**
 * Aggregate distance across an evaluation. Null when any assertion is
 * unmeasurable — a partial distance would make an unmeasurable outcome look
 * like a converging one.
 */
export function agentOutcomeDistanceBpV1(
  evaluation: AgentOutcomeEvaluationV1,
): number | null {
  let total = 0;
  for (const result of evaluation.perAssertion) {
    const distance = agentAssertionDistanceBpV1(result);
    if (distance === null) return null;
    total += distance;
  }
  return total;
}

export interface AgentRepairFailureContextEntryV1 {
  readonly metric: AgentOutcomeMetricV1;
  readonly comparator: AgentOutcomeComparatorV1;
  readonly targetBp: readonly [number, number];
  readonly observedBp: number | null;
  readonly deltaBp: number | null;
  /**
   * Signed basis points needed to reach the nearer bound: positive means the
   * governing value must rise, negative means it must fall. The sign is the
   * point — "that failed" is not enough for the provider to adjust a parameter.
   */
  readonly shortfallBp: number;
}

/**
 * The failed assertions, shaped so a provider can adjust a parameter rather
 * than merely learn that something went wrong. Satisfied and unmeasurable
 * assertions are omitted: they carry no correction.
 */
export function agentRepairFailureContextV1(
  evaluation: AgentOutcomeEvaluationV1,
): readonly AgentRepairFailureContextEntryV1[] {
  const entries: AgentRepairFailureContextEntryV1[] = [];
  for (const result of evaluation.perAssertion) {
    if (result.ok || result.unverifiable) continue;
    const value = governingValueBp(result);
    if (value === null) continue;
    const [lo, hi] = bounds(result.expected.comparator, result.expected.rangeBp);
    const shortfallBp = value < lo ? lo - value : value > hi ? hi - value : 0;
    entries.push(freezeDto({
      metric: result.metric,
      comparator: result.expected.comparator,
      targetBp: [lo, hi] as const,
      observedBp: value,
      deltaBp: result.deltaBp,
      shortfallBp,
    }));
  }
  return Object.freeze(entries);
}

/**
 * Decide what a run should do after an attempt's outcome was evaluated.
 *
 * Check order is deliberate and is asserted by the tests: an accepted outcome
 * short-circuits everything; ineligibility outranks budget because an
 * ineligible step was never repairable; the attempt limit outranks revert proof
 * because a run out of attempts should not revert a result it intends to keep;
 * and non-convergence outranks the refund cap because "this is not working" is
 * the more actionable report when both are true.
 */
export function agentRepairDecisionV1(
  context: AgentRepairContextV1,
): AgentRepairDecisionV1 {
  if (context.verdict === 'pass') {
    return freezeDto({ kind: 'accept', repaired: context.attemptsUsed > 1 } as const);
  }
  // An outcome that cannot be measured cannot be repaired: retrying would be
  // guessing, and guessing against an unmeasurable target never terminates.
  if (!context.retryEligible || context.verdict === 'unverifiable') {
    return freezeDto({ kind: 'terminal', outcome: 'not-retry-eligible' } as const);
  }
  if (context.attemptsUsed >= MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET) {
    return freezeDto({ kind: 'terminal', outcome: 'retry-budget-exhausted' } as const);
  }
  if (context.revert !== 'proven') {
    return freezeDto({ kind: 'terminal', outcome: 'revert-failed' } as const);
  }
  if (
    context.previousDistanceBp !== null &&
    context.distanceBp !== null &&
    context.distanceBp >= context.previousDistanceBp
  ) {
    return freezeDto({ kind: 'terminal', outcome: 'non-converging' } as const);
  }
  if (context.refundedThisRun >= MAX_AGENT_REFUNDED_ATTEMPTS) {
    return freezeDto({ kind: 'terminal', outcome: 'refund-cap-reached' } as const);
  }
  return freezeDto({ kind: 'retry', refund: true } as const);
}
