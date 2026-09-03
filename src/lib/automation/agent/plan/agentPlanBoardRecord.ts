/**
 * AX26 — the durable plan-board tally: the persisted sibling of one run's
 * plan prediction scorecard.
 *
 * `AgentRunPlanStateV1.durability` is `'in-memory-session-only'`
 * (`agentRunPlan.ts`) — a plan itself is structurally barred from durable
 * storage, and this module does not change that. What it persists is
 * strictly narrower than the plan: three bounded counts and one boolean,
 * mirroring the ceiling `agentOutcomeRecord.ts`'s module docs already state
 * for its own sibling field — "the durable artefact is a bounded tally,
 * never a transcript". There is no per-step field here, no metric id, no
 * predicted direction, and no delta: the live `AgentPlanScorecardV1` those
 * live in is a run-scoped in-memory instrument, and it is thrown away when
 * the run ends. Only the totals — and whether a miss revoked the standing
 * grant — survive to history.
 *
 * Modelled directly on `agentOutcomeRecord.ts`, which is the shipped
 * precedent for adding an optional, codec-owned sibling field to a history
 * row with no `AGENT_RUN_HISTORY_DB_VERSION` bump:
 *
 * 1. **Zero authority.** A record can never approve, keep, undo, revert, or
 *    grant anything; it is frozen, numeric, boolean data.
 * 2. **No copy, no per-step transcript.** Only enum-free integers and one
 *    boolean are stored; no metric id, no direction, no delta, no text.
 * 3. **Fail closed on read.** {@link parseAgentPlanBoardRecordV1} treats its
 *    input as untrusted persisted data that may have been edited out of
 *    band. Every deviation returns `null`; a malformed record is NEVER
 *    repaired — not clamped, not truncated, not zero-filled.
 * 4. **Nothing derivable is trusted out of range.** Every count must be a
 *    safe, non-negative integer, and the three counts together must not
 *    exceed {@link MAX_AGENT_PLAN_SCORECARD_ROWS} — the same cap the live
 *    scorecard itself enforces, so a stored record can never claim more rows
 *    than the instrument that produced it could ever hold.
 */
import { freezeDto, readExactDataRecord } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import { MAX_AGENT_PLAN_SCORECARD_ROWS, type AgentPlanScorecardV1 } from './agentPlanScorecard';

export const AGENT_PLAN_BOARD_RECORD_V1 = 'agent-plan-board-record-v1' as const;

export interface AgentPlanBoardRecordV1 {
  readonly version: typeof AGENT_PLAN_BOARD_RECORD_V1;
  readonly heldCount: number;
  readonly missedCount: number;
  readonly unmeasuredCount: number;
  /** Whether a measured miss on this run revoked a standing session grant. */
  readonly revoked: boolean;
}

function nonNegativeCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Projects a live scorecard into the flat, persistable tally. Nothing is
 * recomputed from anything other than the scorecard's own already-summed
 * counts, and no row is carried through.
 */
export function agentPlanBoardRecordV1(
  scorecard: AgentPlanScorecardV1,
  revoked: boolean,
): AgentPlanBoardRecordV1 {
  return freezeDto({
    version: AGENT_PLAN_BOARD_RECORD_V1,
    heldCount: scorecard.heldCount,
    missedCount: scorecard.missedCount,
    unmeasuredCount: scorecard.unmeasuredCount,
    revoked,
  });
}

/**
 * Strict decode of a persisted tally. Returns `null` — never a repaired
 * record — for every one of:
 *
 * - a non-object, an array, a prototype-polluted or symbol-keyed object, or
 *   one whose own names are not exactly the documented set;
 * - a missing or unrecognized `version`;
 * - a `heldCount`, `missedCount`, or `unmeasuredCount` that is not a safe,
 *   non-negative integer;
 * - three counts whose sum exceeds {@link MAX_AGENT_PLAN_SCORECARD_ROWS} —
 *   more rows than the live instrument that produced this record could ever
 *   hold;
 * - a non-boolean `revoked`.
 */
export function parseAgentPlanBoardRecordV1(value: unknown): AgentPlanBoardRecordV1 | null {
  try {
    const record = readExactDataRecord(value, [
      'version',
      'heldCount',
      'missedCount',
      'unmeasuredCount',
      'revoked',
    ]);
    if (!record || record.version !== AGENT_PLAN_BOARD_RECORD_V1) return null;
    const { heldCount, missedCount, unmeasuredCount, revoked } = record;
    if (!nonNegativeCount(heldCount) || !nonNegativeCount(missedCount) || !nonNegativeCount(unmeasuredCount)) {
      return null;
    }
    if (heldCount + missedCount + unmeasuredCount > MAX_AGENT_PLAN_SCORECARD_ROWS) return null;
    if (typeof revoked !== 'boolean') return null;
    return freezeDto({
      version: AGENT_PLAN_BOARD_RECORD_V1,
      heldCount,
      missedCount,
      unmeasuredCount,
      revoked,
    });
  } catch {
    return null;
  }
}
