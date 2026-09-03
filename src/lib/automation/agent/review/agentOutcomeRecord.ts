/**
 * The durable outcome verdict — the persisted form of one local outcome
 * evaluation.
 *
 * `agentOutcomeAssertion.ts` already measures, per assertion, the closed-
 * vocabulary metric id, the comparator, the expected basis-point range, the
 * before/after observations, the signed delta, and whether the assertion held
 * or could not be measured at all. Until this module existed every one of those
 * numbers lived only in React state: a finished run could report that it
 * ENDED, never whether it ACHIEVED what it said it would. This module is the
 * record; rendering it is somebody else's job.
 *
 * Invariants (enforced here, asserted by the tests):
 *
 * 1. **Sibling of the receipt, never part of it.** A record is persisted next
 *    to `AgentRunReceiptV1` on a history row, not inside it. ADR 0026 keeps the
 *    receipt at v1 precisely because its counts are journal-derived — "a count
 *    that is computed from the record cannot drift from the record". An outcome
 *    verdict is an evaluation over inspection metrics and is NOT journal-
 *    derivable, so carrying it on the receipt would force a version bump AND
 *    reintroduce the drift ADR 0026 avoids. `AGENT_RUN_RECEIPT_VERSION` is
 *    untouched by this module, and so is `AGENT_RUN_HISTORY_DB_VERSION` (the
 *    field is optional, so no migration).
 * 2. **Zero authority.** Exactly as for the evaluation it is built from, a
 *    persisted verdict can never approve, keep, undo, or revert a change, and
 *    it never grants or consumes budget. It is frozen, numeric, enum-coded data.
 * 3. **No copy.** Metric ids, comparators, and verdicts are enum values. All
 *    user-facing strings belong to the UI; none are stored here, and no
 *    model-authored text can enter a record.
 * 4. **Fail closed on read.** {@link parseAgentOutcomeRecordV1} treats its
 *    input as untrusted persisted data that may have been edited out of band.
 *    Every deviation returns `null`; a malformed record is NEVER repaired.
 * 5. **Nothing derivable is trusted.** The stored `verdict` must equal the
 *    verdict the stored assertions imply under the evaluator's own precedence,
 *    so a hand-edited row cannot claim "pass" over a failing assertion list.
 *
 * A note on a real quirk this must preserve: checkpoint-diff metrics have
 * `beforeBp === null` by construction (a diff is one observation, not a
 * before/after pair — see `AgentOutcomeObservedV1`). That is a valid record,
 * not a corrupt one.
 */

import { freezeDto, readDenseDataArray, readExactDataRecord } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import {
  AGENT_OUTCOME_BP_MAX,
  AGENT_OUTCOME_COMPARATORS,
  AGENT_OUTCOME_METRICS,
  MAX_AGENT_OUTCOME_ASSERTIONS,
  type AgentOutcomeComparatorV1,
  type AgentOutcomeEvaluationV1,
  type AgentOutcomeMetricV1,
  type AgentOutcomeVerdictV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';

export const AGENT_OUTCOME_RECORD_V1 = 'agent-outcome-record-v1' as const;

const own = Object.prototype.hasOwnProperty;

/**
 * The closed verdict set, pinned exhaustive by the `Record` annotation: adding
 * a member to `AgentOutcomeVerdictV1` without listing it here fails to compile.
 */
const AGENT_OUTCOME_VERDICT_SET: Readonly<Record<AgentOutcomeVerdictV1, true>> = freezeDto({
  pass: true,
  fail: true,
  unverifiable: true,
} as const);
export const AGENT_OUTCOME_VERDICTS = Object.freeze(
  Object.keys(AGENT_OUTCOME_VERDICT_SET) as readonly AgentOutcomeVerdictV1[],
);

export interface AgentOutcomeRecordAssertionV1 {
  readonly metric: AgentOutcomeMetricV1;
  readonly comparator: AgentOutcomeComparatorV1;
  /** The expected basis-point bounds, inclusive; semantics per comparator live on the evaluator. */
  readonly rangeBp: readonly [number, number];
  /** Always `null` for checkpoint-diff metrics, and whenever the observation was absent. */
  readonly beforeBp: number | null;
  readonly afterBp: number | null;
  /** Signed `afterBp - beforeBp` when both exist; `null` otherwise. */
  readonly deltaBp: number | null;
  readonly ok: boolean;
  readonly unverifiable: boolean;
}

export interface AgentOutcomeRecordV1 {
  readonly version: typeof AGENT_OUTCOME_RECORD_V1;
  readonly verdict: AgentOutcomeVerdictV1;
  readonly assertions: readonly AgentOutcomeRecordAssertionV1[];
}

function bpInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= AGENT_OUTCOME_BP_MAX;
}

function nullableBpInt(value: unknown): value is number | null {
  return value === null || bpInt(value);
}

/** A signed basis-point difference spans the whole domain in both directions. */
function nullableDeltaBp(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      value >= -AGENT_OUTCOME_BP_MAX &&
      value <= AGENT_OUTCOME_BP_MAX)
  );
}

function isVerdict(value: unknown): value is AgentOutcomeVerdictV1 {
  return typeof value === 'string' && own.call(AGENT_OUTCOME_VERDICT_SET, value);
}

function isMetric(value: unknown): value is AgentOutcomeMetricV1 {
  return typeof value === 'string' && own.call(AGENT_OUTCOME_METRICS, value);
}

function isComparator(value: unknown): value is AgentOutcomeComparatorV1 {
  for (let index = 0; index < AGENT_OUTCOME_COMPARATORS.length; index += 1) {
    if (AGENT_OUTCOME_COMPARATORS[index] === value) return true;
  }
  return false;
}

/** The evaluator's own verdict precedence, re-derived from stored assertions. */
function derivedVerdict(anyUnverifiable: boolean, anyMissed: boolean): AgentOutcomeVerdictV1 {
  return anyUnverifiable ? 'unverifiable' : anyMissed ? 'fail' : 'pass';
}

/**
 * Projects a live evaluation into the flat, persistable record: one row per
 * assertion carrying exactly the numbers the evaluator measured, with the
 * expected range lifted out of its `expected` wrapper and the observations
 * lifted out of `observed`. Nothing is recomputed and nothing is dropped, so a
 * record says precisely what the run measured at the moment it finished.
 */
export function agentOutcomeRecordV1(evaluation: AgentOutcomeEvaluationV1): AgentOutcomeRecordV1 {
  const source = evaluation.perAssertion;
  const assertions: AgentOutcomeRecordAssertionV1[] = [];
  for (let index = 0; index < source.length && index < MAX_AGENT_OUTCOME_ASSERTIONS; index += 1) {
    const entry = source[index];
    if (!entry) continue;
    assertions.push(
      freezeDto({
        metric: entry.metric,
        comparator: entry.expected.comparator,
        rangeBp: [entry.expected.rangeBp[0], entry.expected.rangeBp[1]] as const,
        beforeBp: entry.observed.beforeBp,
        afterBp: entry.observed.afterBp,
        deltaBp: entry.deltaBp,
        ok: entry.ok,
        unverifiable: entry.unverifiable,
      }),
    );
  }
  return freezeDto({
    version: AGENT_OUTCOME_RECORD_V1,
    verdict: evaluation.verdict,
    assertions: Object.freeze(assertions),
  });
}

/**
 * Strict decode of a persisted record. Returns `null` — never a repaired
 * record — for every one of:
 *
 * - a non-object, an array, a prototype-polluted or symbol-keyed object, or one
 *   whose own names are not exactly the documented set (`readExactDataRecord`);
 * - an object carrying a getter instead of a data property, at any level;
 * - a missing or unrecognized `version` or `verdict`;
 * - `assertions` that is not a dense plain array, or holds more than
 *   {@link MAX_AGENT_OUTCOME_ASSERTIONS} entries;
 * - a metric or comparator outside the closed vocabularies;
 * - a `rangeBp` that is not two basis-point integers with `lo <= hi`;
 * - a `beforeBp`/`afterBp` that is neither `null` nor a basis-point integer, or
 *   a `deltaBp` outside the signed basis-point domain;
 * - a `deltaBp` that contradicts `afterBp - beforeBp` when both are present;
 * - a non-boolean `ok`/`unverifiable`, or the contradiction `ok && unverifiable`;
 * - a `verdict` that disagrees with the assertions it summarizes.
 *
 * `beforeBp === null` alongside a present `afterBp` is VALID: that is exactly
 * how every checkpoint-diff metric is recorded.
 */
export function parseAgentOutcomeRecordV1(value: unknown): AgentOutcomeRecordV1 | null {
  try {
    const record = readExactDataRecord(value, ['version', 'verdict', 'assertions']);
    if (!record || record.version !== AGENT_OUTCOME_RECORD_V1) return null;
    const verdict = record.verdict;
    if (!isVerdict(verdict)) return null;
    const rows = readDenseDataArray(record.assertions, MAX_AGENT_OUTCOME_ASSERTIONS);
    if (!rows) return null;
    const assertions: AgentOutcomeRecordAssertionV1[] = [];
    let anyUnverifiable = rows.length === 0;
    let anyMissed = false;
    for (let index = 0; index < rows.length; index += 1) {
      const row = readExactDataRecord(rows[index], [
        'metric',
        'comparator',
        'rangeBp',
        'beforeBp',
        'afterBp',
        'deltaBp',
        'ok',
        'unverifiable',
      ]);
      if (!row) return null;
      const metric = row.metric;
      if (!isMetric(metric)) return null;
      const comparator = row.comparator;
      if (!isComparator(comparator)) return null;
      const range = readDenseDataArray(row.rangeBp, 2);
      if (!range || range.length !== 2) return null;
      const lo = range[0];
      const hi = range[1];
      if (!bpInt(lo) || !bpInt(hi) || lo > hi) return null;
      const beforeBp = row.beforeBp;
      const afterBp = row.afterBp;
      const deltaBp = row.deltaBp;
      if (!nullableBpInt(beforeBp) || !nullableBpInt(afterBp) || !nullableDeltaBp(deltaBp)) return null;
      // The delta is a measurement, not a restatement: when both endpoints
      // survive, it must be the arithmetic they imply.
      if (beforeBp !== null && afterBp !== null && deltaBp !== afterBp - beforeBp) return null;
      const ok = row.ok;
      const unverifiable = row.unverifiable;
      if (typeof ok !== 'boolean' || typeof unverifiable !== 'boolean' || (ok && unverifiable)) return null;
      if (unverifiable) anyUnverifiable = true;
      else if (!ok) anyMissed = true;
      assertions.push(
        freezeDto({
          metric,
          comparator,
          rangeBp: [lo, hi] as const,
          beforeBp,
          afterBp,
          deltaBp,
          ok,
          unverifiable,
        }),
      );
    }
    // A stored verdict that its own assertions do not imply was edited out of
    // band; the record refuses rather than being trusted over its evidence.
    if (verdict !== derivedVerdict(anyUnverifiable, anyMissed)) return null;
    return freezeDto({
      version: AGENT_OUTCOME_RECORD_V1,
      verdict,
      assertions: Object.freeze(assertions),
    });
  } catch {
    return null;
  }
}

/**
 * How the record's assertions landed: `met` held, `missed` was measured and out
 * of range, `unmeasured` could not be observed locally at all. The three always
 * sum to `record.assertions.length`.
 */
export function agentOutcomeMetCountV1(
  record: AgentOutcomeRecordV1,
): Readonly<{ met: number; missed: number; unmeasured: number }> {
  let met = 0;
  let missed = 0;
  let unmeasured = 0;
  for (let index = 0; index < record.assertions.length; index += 1) {
    const assertion = record.assertions[index];
    if (!assertion) continue;
    if (assertion.unverifiable) unmeasured += 1;
    else if (assertion.ok) met += 1;
    else missed += 1;
  }
  return freezeDto({ met, missed, unmeasured });
}
