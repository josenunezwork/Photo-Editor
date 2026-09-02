/**
 * The attempt ledger a repair loop counts against (ADR 0026).
 *
 * `agentRepairLoop` decides what to do after a failed outcome assertion, and its
 * check order assumes two counters with *different scopes*: `attemptsUsed` is
 * per target, `refundedThisRun` is per run. That distinction is load-bearing and
 * easy to lose. Hold the attempt count per run instead of per target and
 * `MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET` is reached long before
 * `MAX_AGENT_REFUNDED_ATTEMPTS` can be, so `refund-cap-reached` becomes
 * unreachable and every multi-step run terminates as `retry-budget-exhausted`
 * instead. Worse, one step's distance-to-target leaks into the next, and an
 * unrelated later step gets terminated as `non-converging` on its first attempt
 * for failing to improve on a measurement it never took.
 *
 * This module exists so that failure mode is a type error rather than a comment.
 * Every attempt read and write is keyed by a target; only refunds are run-wide.
 *
 * Invariants (asserted by the colocated tests):
 *
 * 1. **Attempts are per target.** Two targets never share a count, and one
 *    target's distance history is never visible to another.
 * 2. **Refunds are per run.** They survive `forgetTarget` — a refund already
 *    granted is spent whether or not its target is still being worked on.
 * 3. **Bounded.** A pathological run cannot grow the ledger without limit.
 * 4. **Local and inert.** No I/O, no clock, no authority. The ledger counts; it
 *    never decides, and it never grants anything.
 */

import {
  canonicalAgentOutcomeExpectationV1,
  type AgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';

/**
 * Distinct targets tracked at once. A run is bounded to a handful of steps by
 * its turn budget long before this bites; the cap exists so a malformed or
 * adversarial sequence cannot grow the map without limit. The oldest key is
 * evicted, which at worst restarts one stale target's attempt count — a strictly
 * more conservative outcome than unbounded growth.
 */
export const MAX_AGENT_REPAIR_LEDGER_TARGETS = 16;

export interface AgentRepairLedgerV1 {
  /** Records an attempt against `targetKey` and returns the new total. */
  noteAttempt(targetKey: string): number;
  /** The previous attempt's distance for this target; null if none recorded. */
  previousDistanceBp(targetKey: string): number | null;
  /** Stores this attempt's distance so the next one can be compared to it. */
  noteDistance(targetKey: string, distanceBp: number | null): void;
  /** Records one refunded authority unit for the run and returns the new total. */
  noteRefund(): number;
  /** Refunds granted so far in this run. */
  refundedThisRun(): number;
  /** Drops one target's attempt count and distance history. Refunds are kept. */
  forgetTarget(targetKey: string): void;
  /** Clears everything. Call when run identity changes, never between steps. */
  reset(): void;
}

interface TargetState {
  attempts: number;
  previousDistanceBp: number | null;
}

/**
 * The stable identity of a repair target: the canonical form of the expectation
 * the step asserted. Two steps asserting different expectations are different
 * targets; a re-attempt at the same expectation is the same target. Bounded to
 * `MAX_AGENT_OUTCOME_EXPECTATION_BYTES` by the canonicaliser itself.
 */
export function agentRepairTargetKeyV1(
  expectation: AgentOutcomeExpectationV1,
): string {
  return canonicalAgentOutcomeExpectationV1(expectation);
}

export function createAgentRepairLedgerV1(): AgentRepairLedgerV1 {
  // Insertion-ordered, which is what makes "evict the oldest" a first-key read.
  const targets = new Map<string, TargetState>();
  let refunds = 0;

  const stateFor = (targetKey: string): TargetState => {
    const existing = targets.get(targetKey);
    if (existing) return existing;
    if (targets.size >= MAX_AGENT_REPAIR_LEDGER_TARGETS) {
      const oldest = targets.keys().next();
      if (!oldest.done) targets.delete(oldest.value);
    }
    const created: TargetState = { attempts: 0, previousDistanceBp: null };
    targets.set(targetKey, created);
    return created;
  };

  return {
    noteAttempt(targetKey) {
      const state = stateFor(targetKey);
      state.attempts += 1;
      return state.attempts;
    },
    previousDistanceBp(targetKey) {
      return targets.get(targetKey)?.previousDistanceBp ?? null;
    },
    noteDistance(targetKey, distanceBp) {
      stateFor(targetKey).previousDistanceBp = distanceBp;
    },
    noteRefund() {
      refunds += 1;
      return refunds;
    },
    refundedThisRun() {
      return refunds;
    },
    forgetTarget(targetKey) {
      targets.delete(targetKey);
    },
    reset() {
      targets.clear();
      refunds = 0;
    },
  };
}
