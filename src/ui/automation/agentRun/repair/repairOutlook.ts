import type {
  AgentRepairFailureContextEntryV1,
} from '@/lib/automation/agent/review/agentRepairLoop';
import type { AgentOutcomeMetricV1 } from '@/lib/automation/agent/agentOutcomeAssertion';

/**
 * AX25 — the retry outlook: a presentation projection of what the operator is
 * deciding about when the repair offer asks Undo & Try Again.
 *
 * This module belongs in `agentRun/repair/` on purpose: it renders no authority
 * and moves no cap. The measured aggregate distance, the previous attempt's
 * distance, and the signed per-metric shortfall already exist in
 * `agentRepairLoop`; this projection only phrases them as the decision the
 * card is asking — is the loop converging, how many attempts remain, and what
 * instruction the *next provider turn* will be given. The corrective value
 * itself does not exist yet at offer time (it is authored by the next turn),
 * so nothing here predicts a number; the per-metric line says only which way
 * the planner will be asked to move.
 *
 * Two nulls with different meanings, never collapsed to zero:
 * `previousDistanceBp: null` is "no earlier attempt to compare against";
 * `distanceBp: null` is "unmeasurable". Both render as absence — reading a
 * null as 0 would make every first miss look non-converging and every
 * unmeasurable miss look satisfied.
 */

export type RepairTrendV1 =
  | 'first-attempt'
  | 'closer'
  | 'no-closer'
  | 'unmeasured';

export interface RepairOutlookV1 {
  readonly trend: RepairTrendV1;
  /** Rendered only when a number; never defaulted to 0. */
  readonly distanceBp: number | null;
  readonly attemptsRemaining: number;
  readonly corrections: readonly Readonly<{
    metric: AgentOutcomeMetricV1;
    direction: 'raise' | 'lower';
  }>[];
}

export function repairOutlookV1(input: {
  readonly attemptsUsed: number;
  readonly maxAttempts: number;
  readonly distanceBp: number | null;
  /** Workspace handoff. `null` until supplied; never guessed, never read as 0. */
  readonly previousDistanceBp: number | null;
  readonly shortfall: readonly AgentRepairFailureContextEntryV1[];
}): RepairOutlookV1 {
  // Unmeasurable outranks comparison: with no aggregate distance there is
  // nothing to call closer or further, whatever the previous attempt measured.
  const trend: RepairTrendV1 =
    input.distanceBp === null
      ? 'unmeasured'
      : input.previousDistanceBp === null
        ? 'first-attempt'
        : input.distanceBp < input.previousDistanceBp
          ? 'closer'
          : 'no-closer';
  return Object.freeze({
    trend,
    distanceBp: input.distanceBp,
    attemptsRemaining: Math.max(0, input.maxAttempts - input.attemptsUsed),
    corrections: Object.freeze(
      input.shortfall
        // A zero shortfall never enters the failure context
        // (`agentRepairFailureContextV1` records only missed assertions), so
        // no third direction exists to phrase; filtering asserts that rather
        // than inventing a "hold" instruction for an unreachable case.
        .filter((entry) => entry.shortfallBp !== 0)
        .map((entry) =>
          Object.freeze({
            metric: entry.metric,
            // Positive means the governing value must rise (the documented
            // sign convention of `shortfallBp`).
            direction:
              entry.shortfallBp > 0 ? ('raise' as const) : ('lower' as const),
          }),
        ),
    ),
  });
}
