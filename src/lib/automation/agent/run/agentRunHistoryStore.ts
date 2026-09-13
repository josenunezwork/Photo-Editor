/**
 * Agent Run history — a bounded, local-only IndexedDB ledger of finished runs.
 *
 * Each entry pairs the run's existing privacy-redacted receipt (stored as-is,
 * treated as opaque data by this module) with a bounded telemetry summary and
 * the terminal status, so a finished run stays browsable instead of
 * evaporating when the workspace unmounts.
 *
 * ## `goalText` retention (LOCAL-ONLY, user-authored)
 * The goal text the user typed is retained here purely so the user can
 * recognize their own past runs. It is:
 * - **never uploaded** — this database (`gimpshop-agent-run-history`) is
 *   client-only IndexedDB, exactly like the library databases; no code path
 *   sends it to the control plane or any provider;
 * - **never added to receipts or handoffs** — the receipt object is stored
 *   as-is and is never rewritten to include the goal text; exports of the
 *   receipt remain goal-free;
 * - **deletable** — `deleteEntry` and `clearAll` remove it permanently, and
 *   LRU eviction removes it automatically once the cap is reached.
 *
 * ## Optional checkpoint rewind ledger (IMP18 lane D)
 * A row may additionally carry a bounded `rewind` ledger so a finished run's
 * step-level rewind offer survives the Automation panel being collapsed and the
 * workspace unmounted. It is **optional** in the exact-record sense: rows
 * written before that lane carry seven own names and decode unchanged, and
 * `AGENT_RUN_HISTORY_DB_VERSION` stays at 1. The ledger holds no goal text,
 * pixels, paths, command labels, or provider output — see
 * `agentRunRewindLedger.ts`. A row whose `rewind` field cannot be proven reads
 * as corrupt rather than being repaired by dropping the field.
 *
 * ## Optional outcome record (IMP30 lane R0-P2)
 * A row may additionally carry the run's `outcome` — the durable form of the
 * local outcome evaluation (`agentOutcomeRecord.ts`): a verdict plus, per
 * assertion, the closed-vocabulary metric, comparator, expected range, the
 * before/after basis-point observations, the signed delta, and whether it held.
 * Until it was persisted here, history could report that a run FINISHED but
 * never whether it ACHIEVED what it said it would.
 *
 * It is a **sibling of the receipt, deliberately not part of it**. ADR 0026
 * keeps `AgentRunReceiptV1` at v1 because its counts are journal-derived — "a
 * count that is computed from the record cannot drift from the record". An
 * outcome verdict is an evaluation over inspection metrics and is not
 * journal-derivable, so putting it on the receipt would both force a version
 * bump and reintroduce exactly the drift ADR 0026 avoids. Because the field is
 * optional in the exact-record sense, `AGENT_RUN_HISTORY_DB_VERSION` stays at 1
 * and every already-stored row decodes unchanged. It carries no goal text,
 * pixels, paths, command labels, or provider output — only enum ids and
 * basis-point integers. A row whose `outcome` field cannot be proven reads as
 * corrupt rather than being repaired by dropping the field.
 *
 * ## Optional plan-board tally (AX26)
 * A row may additionally carry `planBoard` — the durable form of the run's
 * plan prediction scorecard (`agentPlanBoardRecord.ts`): three bounded
 * counts (held / missed / unmeasured) and one revocation flag, never a
 * per-step transcript. It is optional in the exact-record sense exactly like
 * `outcome` above, so `AGENT_RUN_HISTORY_DB_VERSION` stays at 1 and every
 * already-stored row decodes unchanged. A row whose `planBoard` field cannot
 * be proven reads as corrupt rather than being repaired by dropping it.
 *
 * ## Optional Autopilot settlement (ADR 0087)
 * An Autopilot row may carry the counts-only terminal settlement defined by
 * `agentAutopilotSettlement.ts`. It is an optional sibling, so the database
 * version stays at 1 and rows written before ADR 0087 retain their exact byte
 * shape. Autopilot rows carry no retained prompt, rewind, outcome, restore
 * point, or plan-board artifact. Their ordinary receipt slot is an exact,
 * journal-free display shell for existing history readers; it cannot hide a
 * provider response, grant, pixels, or other task material.
 *
 * ## Fail-closed behavior
 * History being unavailable is never a run failure: open/upgrade errors,
 * blocked upgrades, and timeouts surface as `{ status: 'unavailable' }`
 * results instead of exceptions, and undecodable rows are counted by `list()`
 * rather than silently trusted (they are deleted, undecoded, once they age
 * past the LRU cap). Oversized entries are rejected outright — never
 * truncated.
 */
import {
  AutomationCoreValidationError,
  canonicalStableJson,
  createAutomationIdbEnvelope,
  idbRequestResult,
  readExactDataRecord,
  type AutomationIdbEnvelope,
  type CanonicalJsonBudget,
} from '@/lib/automation/core/index';
import {
  AGENT_RUN_ID_PATTERN,
  AGENT_RUN_STATUS_CODE_PATTERN,
  safeAgentRunGoalTextV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  parseAgentOutcomeRecordV1,
  type AgentOutcomeRecordV1,
} from '@/lib/automation/agent/review/agentOutcomeRecord';
import {
  parseAgentPlanBoardRecordV1,
  type AgentPlanBoardRecordV1,
} from '@/lib/automation/agent/plan/agentPlanBoardRecord';
import {
  AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1,
  projectAgentAutopilotSettlementV1,
  type AgentAutopilotSettlementV1,
} from './agentAutopilotSettlement';
import type { AgentRunReceiptV1 } from './agentRunReceipt';
import {
  parseAgentRunRestorePointV1,
  type AgentRunRestorePointV1,
} from './agentRunRestorePoint';
import {
  parseAgentRunRewindLedgerV1,
  type AgentRunRewindLedgerV1,
} from './agentRunRewindLedger';
import {
  parseAgentRunTelemetrySummaryV1,
  type AgentRunTelemetrySummaryV1,
} from './agentRunTelemetry';
import { AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES } from './agentRunHistoryEntryNames';

export const AGENT_RUN_HISTORY_DB_NAME = 'gimpshop-agent-run-history';
export const AGENT_RUN_HISTORY_DB_VERSION = 1;
export const AGENT_RUN_HISTORY_STORE = 'runs';

/** Newest-by-`endedAt` entries retained; older entries are evicted. */
export const MAX_AGENT_RUN_HISTORY_ENTRIES = 50;
/** Canonical-JSON byte bound per entry. Oversized entries are rejected, never truncated. */
export const MAX_AGENT_RUN_HISTORY_ENTRY_BYTES = 64 * 1024;
export const MAX_AGENT_RUN_HISTORY_GOAL_CHARS = 2_000;

const MAX_ENDED_AT_MS = 8.64e15; // ECMAScript maximum Date time value.
// Entry ids, status codes, and retained goal text reuse the protocol's own
// closed grammars (control, bidi, zero-width, and other invisible characters
// stay forbidden in goal text).
const ENTRY_ID = AGENT_RUN_ID_PATTERN;
const TERMINAL_STATUS = AGENT_RUN_STATUS_CODE_PATTERN;

/**
 * Structural bound applied to a whole entry before it is persisted and again
 * when it is read back. The byte cap is the contract; the node/string caps
 * keep canonicalization itself bounded on hostile stored data. Exported so
 * history UI can canonicalize a stored entry's receipt under the same bound.
 */
export const AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 16,
  maxNodes: 4_096,
  maxStringCodeUnits: 65_536,
  maxUtf8Bytes: MAX_AGENT_RUN_HISTORY_ENTRY_BYTES,
});

export interface AgentRunHistoryEntryV1 {
  readonly schemaVersion: 1;
  readonly id: string;
  /** Milliseconds since the epoch when the run reached its terminal state. */
  readonly endedAt: number;
  /** Enum-driven local status code (mirrors the receipt's terminal status). */
  readonly terminalStatus: string;
  /** The existing privacy-redacted receipt, stored as-is and treated as opaque. */
  readonly receipt: AgentRunReceiptV1;
  /** LOCAL-ONLY user-authored goal text; see the module docs. May be empty. */
  readonly goalText: string;
  readonly telemetry: AgentRunTelemetrySummaryV1;
  /**
   * OPTIONAL (IMP18 lane D) — the run's persisted checkpoint rewind ledger.
   * Absent on every row written before that lane, and absent whenever the run
   * had no provable checkpoints; such rows decode unchanged and simply offer no
   * rewind. It holds only bounded local identity (a page-session nonce, a
   * document id, an integer generation, and per checkpoint an action id, a
   * closed-vocabulary tool name, two revision integers, and a minted command
   * id) — `agentRunRewindLedger.ts` owns the codec and its privacy argument.
   */
  readonly rewind?: AgentRunRewindLedgerV1;
  /**
   * OPTIONAL (IMP30 lane R0-P2) — the run's durable outcome verdict, stored as
   * a SIBLING of the receipt rather than inside it (see the module docs and
   * ADR 0026). Absent on every row written before that lane and on every run
   * that declared no outcome expectation; such rows decode unchanged and simply
   * report no verdict. `agentOutcomeRecord.ts` owns the codec.
   */
  readonly outcome?: AgentOutcomeRecordV1;
  /**
   * OPTIONAL (AX21) — the durable Library restore point minted at the run's
   * own start for a Library-tracked document. Absent on every row written
   * before that lane and on every run whose mint refused (untracked document,
   * full version slots, capacity, capture failure); such rows decode
   * unchanged and simply offer no pre-run version. It holds three `createId`
   * ids and two integers — never a title, path, or pixel
   * (`agentRunRestorePoint.ts` owns the codec and its privacy argument). A
   * row whose `restorePoint` field cannot be proven reads as corrupt rather
   * than being repaired by dropping the field.
   */
  readonly restorePoint?: AgentRunRestorePointV1;
  /**
   * OPTIONAL (AX26) — the run's durable plan-board tally: three bounded
   * counts and one revocation flag, never a per-step transcript (see
   * `agentPlanBoardRecord.ts`). Absent on every row written before that lane
   * and on every run whose plan never scored a prediction (every
   * hosted-provider run, and every local-planner run with no live plan);
   * such rows decode unchanged and simply report no tally.
   * `agentPlanBoardRecord.ts` owns the codec. A row whose `planBoard` field
   * cannot be proven reads as corrupt rather than being repaired by dropping
   * the field.
   */
  readonly planBoard?: AgentPlanBoardRecordV1;
  /**
   * OPTIONAL (ADR 0087) — counts-only terminal facts for an Autopilot task.
   * It is never a grant, continuation seed, recovery record, or provider
   * payload. See the module-level persistence contract.
   */
  readonly autopilot?: AgentAutopilotSettlementV1;
}

export interface AgentRunHistoryAppendInputV1 {
  readonly id: string;
  readonly endedAt: number;
  readonly terminalStatus: string;
  readonly receipt: AgentRunReceiptV1;
  readonly goalText: string;
  readonly telemetry: AgentRunTelemetrySummaryV1;
  /** Optional; an unparseable ledger is dropped rather than stored. */
  readonly rewind?: AgentRunRewindLedgerV1;
  /** Optional; an unparseable outcome record is dropped rather than stored. */
  readonly outcome?: AgentOutcomeRecordV1;
  /** Optional; an unparseable restore point is dropped rather than stored. */
  readonly restorePoint?: AgentRunRestorePointV1;
  /** Optional; an unparseable plan-board tally is dropped rather than stored. */
  readonly planBoard?: AgentPlanBoardRecordV1;
  /** Optional; a present but invalid Autopilot settlement rejects the append. */
  readonly autopilot?: AgentAutopilotSettlementV1;
}

export type AgentRunHistoryAppendResult =
  | {
      status: 'stored';
      entry: AgentRunHistoryEntryV1;
      /** Ids evicted by the LRU cap, oldest first. */
      evictedIds: readonly string[];
    }
  | { status: 'duplicate'; id: string }
  | { status: 'rejected-oversized'; maxBytes: number }
  | { status: 'invalid'; reason: string }
  | { status: 'unavailable'; reason: string };

export type AgentRunHistoryListResult =
  | {
      status: 'listed';
      /** Newest first by `endedAt` (id tiebreak). */
      entries: readonly AgentRunHistoryEntryV1[];
      corruptCount: number;
    }
  | { status: 'unavailable'; reason: string };

export type AgentRunHistoryRewindUpdateResult =
  | { status: 'updated' }
  | { status: 'missing' }
  | { status: 'invalid'; reason: string }
  | { status: 'unavailable'; reason: string };

export type AgentRunHistoryDeleteResult =
  | { status: 'deleted' }
  | { status: 'missing' }
  | { status: 'unavailable'; reason: string };

export type AgentRunHistoryClearResult =
  | { status: 'cleared'; deleted: number }
  | { status: 'unavailable'; reason: string };

export interface AgentRunHistoryStoreOptions {
  databaseName?: string;
  indexedDb?: IDBFactory;
  openTimeoutMs?: number;
  /** Test seam for deterministic blocked/timeout behavior. */
  openDatabase?: (name: string, version: number) => IDBOpenDBRequest;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return idbRequestResult(request, 'Agent run history request failed.');
}

function unavailableReason(error: unknown): string {
  return error instanceof Error && error.message.length > 0
    ? error.message
    : 'Agent run history is unavailable.';
}

function plainObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function countField(record: Record<string, unknown>, key: string): boolean {
  const value = record[key];
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Receipt guard. Deep validation — the journal grammar, the revision chain,
 * the inspection digests — is still owned by `agentRunReceipt.ts`, and this
 * store still stores the object as-is rather than rebuilding it.
 *
 * What this proves is narrower and different: the shape every *reader* of a
 * stored row dereferences without checking. It used to prove only that
 * `version` was a non-empty string, while `AgentRunHistoryPanel` reads
 * `receipt.counts.attemptsReverted` for every row in the list and
 * `receipt.budget.max*` plus `receipt.journal.length` for the selected one. A
 * row whose `counts` was missing therefore threw a TypeError during render and
 * took the whole history list down, rather than being counted as corrupt —
 * which is the outcome this module's fail-closed contract already promises for
 * every other field.
 *
 * `attemptsReverted` and `mutationAuthorityRefunded` are checked only when
 * present, on purpose: ADR 0026 added them without a receipt version bump, so
 * rows written before it carry four counts and must keep decoding. Reading a
 * missing `attemptsReverted` yields `undefined`, which the panel's `> 0` test
 * already handles.
 */
function looksLikeOpaqueReceipt(value: unknown): value is AgentRunReceiptV1 {
  const receipt = plainObject(value);
  if (!receipt) return false;
  if (typeof receipt.version !== 'string' || receipt.version.length === 0) return false;
  const budget = plainObject(receipt.budget);
  const counts = plainObject(receipt.counts);
  if (!budget || !counts) return false;
  for (const key of ['maxTurns', 'maxMutations', 'maxVisualObservations'])
    if (!countField(budget, key)) return false;
  for (const key of ['turns', 'provenMutations', 'mutationAuthorityConsumed', 'visualObservations'])
    if (!countField(counts, key)) return false;
  for (const key of ['attemptsReverted', 'mutationAuthorityRefunded'])
    if (counts[key] !== undefined && !countField(counts, key)) return false;
  // Both are mapped over and indexed by every reader; a non-array or a
  // primitive element throws at the first property read.
  if (!Array.isArray(receipt.journal) || !Array.isArray(receipt.inspections)) return false;
  // ADR 0024 amendment: the OPTIONAL partition remainder gets the same
  // plainness rule when present — the history detail maps over it. Absent on
  // every unpartitioned and pre-amendment receipt, which decode unchanged.
  if (
    receipt.unservedClauses !== undefined &&
    (!Array.isArray(receipt.unservedClauses) ||
      !receipt.unservedClauses.every((entry) => plainObject(entry) !== null))
  )
    return false;
  return (
    receipt.journal.every((entry) => plainObject(entry) !== null) &&
    receipt.inspections.every((entry) => plainObject(entry) !== null)
  );
}

const AUTOPILOT_RECEIPT_REQUIRED_NAMES = [
  'version',
  'model',
  'profile',
  'budget',
  'counts',
  'terminal',
  'journal',
  'inspections',
] as const;

/**
 * Autopilot reuses the established receipt slot only as a small display shell
 * for existing history readers. It must be exact and transcript-free: the
 * strict settlement sibling owns the task's factual counters.
 */
function looksLikeSanitizedAutopilotReceipt(
  value: unknown,
  settlement: AgentAutopilotSettlementV1,
): value is AgentRunReceiptV1 {
  const receipt = readExactDataRecord(value, {
    required: AUTOPILOT_RECEIPT_REQUIRED_NAMES,
  });
  if (!receipt || !looksLikeOpaqueReceipt(receipt)) return false;
  const budget = readExactDataRecord(receipt.budget, {
    required: ['maxTurns', 'maxMutations', 'maxVisualObservations'],
  });
  const counts = readExactDataRecord(receipt.counts, {
    required: [
      'turns',
      'provenMutations',
      'mutationAuthorityConsumed',
      'visualObservations',
      'attemptsReverted',
      'mutationAuthorityRefunded',
    ],
  });
  const terminal = readExactDataRecord(receipt.terminal, {
    required: ['stage', 'status'],
  });
  return Boolean(
    budget &&
      counts &&
      terminal &&
      Array.isArray(receipt.journal) &&
      receipt.journal.length === 0 &&
      Array.isArray(receipt.inspections) &&
      receipt.inspections.length === 0 &&
      budget.maxTurns === AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1.maxTurns &&
      budget.maxMutations ===
        AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1.maxMutationAttempts &&
      budget.maxVisualObservations ===
        AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1.maxVisualObservations &&
      counts.turns === settlement.counts.turns &&
      counts.provenMutations === 0 &&
      counts.mutationAuthorityConsumed ===
        settlement.counts.mutationAttempts &&
      counts.visualObservations === settlement.counts.visualObservations &&
      counts.attemptsReverted === 0 &&
      counts.mutationAuthorityRefunded === 0
  );
}

function autopilotFieldsAreCoherent(
  settlement: AgentAutopilotSettlementV1,
  input: Readonly<{
    goalText: string;
    receipt: AgentRunReceiptV1;
    telemetry: AgentRunTelemetrySummaryV1;
    terminalStatus: string;
    rewind?: AgentRunRewindLedgerV1;
    outcome?: AgentOutcomeRecordV1;
    restorePoint?: AgentRunRestorePointV1;
    planBoard?: AgentPlanBoardRecordV1;
  }>,
): boolean {
  if (
    input.goalText !== '' ||
    input.rewind !== undefined ||
    input.outcome !== undefined ||
    input.restorePoint !== undefined ||
    input.planBoard !== undefined ||
    !looksLikeSanitizedAutopilotReceipt(input.receipt, settlement) ||
    input.receipt.terminal.status !== input.terminalStatus
  )
    return false;
  const telemetry = input.telemetry;
  const counts = settlement.counts;
  const providerCeiling =
    counts.providerRequestsObserved ?? counts.providerRequestsUpperBound;
  return (
    telemetry.turns.cap === AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1.maxTurns &&
    telemetry.turns.used === counts.turns &&
    telemetry.mutationAuthority.cap ===
      AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1.maxMutationAttempts &&
    telemetry.mutationAuthority.used === counts.mutationAttempts &&
    telemetry.provenMutations === counts.provenMutationSuccesses &&
    telemetry.visualObservations.cap ===
      AGENT_AUTOPILOT_SETTLEMENT_LIMITS_V1.maxVisualObservations &&
    telemetry.visualObservations.used === counts.visualObservations &&
    telemetry.elapsedMs >= counts.elapsedMs &&
    (providerCeiling === null || telemetry.provider.requestCount <= providerCeiling)
  );
}

function validateScalarFields(
  input: Readonly<{
    id: unknown;
    endedAt: unknown;
    terminalStatus: unknown;
    goalText: unknown;
  }>,
): string | null {
  if (typeof input.id !== 'string' || !ENTRY_ID.test(input.id)) {
    return 'entry id is invalid';
  }
  if (
    typeof input.endedAt !== 'number' ||
    !Number.isSafeInteger(input.endedAt) ||
    input.endedAt < 0 ||
    input.endedAt > MAX_ENDED_AT_MS
  ) {
    return 'endedAt must be a non-negative epoch-millisecond integer';
  }
  if (
    typeof input.terminalStatus !== 'string' ||
    !TERMINAL_STATUS.test(input.terminalStatus)
  ) {
    return 'terminalStatus must be a lowercase status code';
  }
  if (safeAgentRunGoalTextV1(input.goalText, 0, MAX_AGENT_RUN_HISTORY_GOAL_CHARS) === null) {
    return 'goalText must be bounded, NFKC-normalized text without control or invisible characters';
  }
  return null;
}

type EntryBuildResult =
  | { ok: true; entry: AgentRunHistoryEntryV1 }
  | { ok: false; result: AgentRunHistoryAppendResult };

function buildEntry(input: AgentRunHistoryAppendInputV1): EntryBuildResult {
  const scalarProblem = validateScalarFields(input);
  if (scalarProblem) return { ok: false, result: { status: 'invalid', reason: scalarProblem } };
  if (!looksLikeOpaqueReceipt(input.receipt)) {
    return { ok: false, result: { status: 'invalid', reason: 'receipt is not a versioned data object' } };
  }
  const telemetry = parseAgentRunTelemetrySummaryV1(input.telemetry);
  if (!telemetry) {
    return { ok: false, result: { status: 'invalid', reason: 'telemetry summary is invalid' } };
  }
  // Conditionally spread: `{ ..., rewind: undefined }` would create an eighth
  // own name whose value is `undefined`, which canonicalization and the
  // exact-record reader must never have to reason about. `outcome` obeys the
  // same rule for the same reason.
  const rewind = input.rewind === undefined ? null : parseAgentRunRewindLedgerV1(input.rewind);
  const outcome = input.outcome === undefined ? null : parseAgentOutcomeRecordV1(input.outcome);
  const restorePoint =
    input.restorePoint === undefined ? null : parseAgentRunRestorePointV1(input.restorePoint);
  const planBoard =
    input.planBoard === undefined ? null : parseAgentPlanBoardRecordV1(input.planBoard);
  const hasAutopilot = input.autopilot !== undefined;
  const autopilot = hasAutopilot
    ? projectAgentAutopilotSettlementV1(input.autopilot)
    : null;
  if (hasAutopilot && !autopilot) {
    return {
      ok: false,
      result: { status: 'invalid', reason: 'Autopilot settlement is invalid' },
    };
  }
  if (autopilot && !autopilotFieldsAreCoherent(autopilot, input)) {
    return {
      ok: false,
      result: {
        status: 'invalid',
        reason: 'Autopilot history fields are not a counts-only settlement',
      },
    };
  }
  const entry: AgentRunHistoryEntryV1 = {
    schemaVersion: 1,
    id: input.id,
    endedAt: input.endedAt,
    terminalStatus: input.terminalStatus,
    receipt: input.receipt,
    goalText: input.goalText,
    telemetry,
    ...(rewind ? { rewind } : {}),
    ...(outcome ? { outcome } : {}),
    ...(restorePoint ? { restorePoint } : {}),
    ...(planBoard ? { planBoard } : {}),
    ...(autopilot ? { autopilot } : {}),
  };
  try {
    canonicalStableJson(entry, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET);
  } catch (error) {
    if (
      error instanceof AutomationCoreValidationError &&
      error.message.includes('exceeds')
    ) {
      return {
        ok: false,
        result: { status: 'rejected-oversized', maxBytes: MAX_AGENT_RUN_HISTORY_ENTRY_BYTES },
      };
    }
    return { ok: false, result: { status: 'invalid', reason: 'entry is not bounded plain data' } };
  }
  return { ok: true, entry };
}

function decodeStoredEntry(value: unknown): AgentRunHistoryEntryV1 | null {
  try {
    const record = readExactDataRecord(value, {
      required: [
        'schemaVersion',
        'id',
        'endedAt',
        'terminalStatus',
        'receipt',
        'goalText',
        'telemetry',
      ],
      // Backward compatible by construction: rows written before IMP18 lane D
      // carry seven own names and decode unchanged, as do rows written before
      // IMP30 lane R0-P2 that carry no `outcome` and rows written before AX21
      // that carry no `restorePoint`, and rows written before AX26 that carry
      // no `planBoard`.
      optional: AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES,
    });
    if (!record || record.schemaVersion !== 1) return null;
    if (
      validateScalarFields({
        id: record.id,
        endedAt: record.endedAt,
        terminalStatus: record.terminalStatus,
        goalText: record.goalText,
      }) !== null
    )
      return null;
    if (!looksLikeOpaqueReceipt(record.receipt)) return null;
    const telemetry = parseAgentRunTelemetrySummaryV1(record.telemetry);
    if (!telemetry) return null;
    // A row that carries a `rewind` field it cannot prove was edited
    // out-of-band; the whole row reads as corrupt rather than being repaired
    // by dropping the field.
    const hasRewind = Object.prototype.hasOwnProperty.call(record, 'rewind');
    const rewind = hasRewind ? parseAgentRunRewindLedgerV1(record.rewind) : null;
    if (hasRewind && !rewind) return null;
    // Same rule for the outcome record: an unprovable verdict makes the whole
    // row corrupt rather than being quietly downgraded to "no verdict", which
    // would be indistinguishable from a run that never asserted one.
    const hasOutcome = Object.prototype.hasOwnProperty.call(record, 'outcome');
    const outcome = hasOutcome ? parseAgentOutcomeRecordV1(record.outcome) : null;
    if (hasOutcome && !outcome) return null;
    // Same rule again for the restore point: a pointer this store cannot
    // prove is not quietly dropped into "no offer" — the whole row reads as
    // corrupt, which is distinguishable from a run that never minted one.
    const hasRestorePoint = Object.prototype.hasOwnProperty.call(record, 'restorePoint');
    const restorePoint = hasRestorePoint
      ? parseAgentRunRestorePointV1(record.restorePoint)
      : null;
    if (hasRestorePoint && !restorePoint) return null;
    // Same rule again for the plan-board tally: an unprovable count set is
    // not quietly dropped into "no tally" — the whole row reads as corrupt,
    // which is distinguishable from a run whose plan never scored anything.
    const hasPlanBoard = Object.prototype.hasOwnProperty.call(record, 'planBoard');
    const planBoard = hasPlanBoard ? parseAgentPlanBoardRecordV1(record.planBoard) : null;
    if (hasPlanBoard && !planBoard) return null;
    // ADR 0087: a present-but-invalid Autopilot settlement corrupts the whole
    // row. A valid settlement additionally proves the row stayed prompt-free
    // and did not acquire any ordinary rewind, outcome, restore, or plan
    // artifacts after it was first written.
    const hasAutopilot = Object.prototype.hasOwnProperty.call(record, 'autopilot');
    const autopilot = hasAutopilot
      ? projectAgentAutopilotSettlementV1(record.autopilot)
      : null;
    if (hasAutopilot && !autopilot) return null;
    if (
      autopilot &&
      !autopilotFieldsAreCoherent(autopilot, {
        goalText: record.goalText as string,
        receipt: record.receipt,
        telemetry,
        terminalStatus: record.terminalStatus as string,
        ...(rewind ? { rewind } : {}),
        ...(outcome ? { outcome } : {}),
        ...(restorePoint ? { restorePoint } : {}),
        ...(planBoard ? { planBoard } : {}),
      })
    )
      return null;
    const entry: AgentRunHistoryEntryV1 = {
      schemaVersion: 1,
      id: record.id as string,
      endedAt: record.endedAt as number,
      terminalStatus: record.terminalStatus as string,
      receipt: record.receipt,
      goalText: record.goalText as string,
      telemetry,
      ...(rewind ? { rewind } : {}),
      ...(outcome ? { outcome } : {}),
      ...(restorePoint ? { restorePoint } : {}),
      ...(planBoard ? { planBoard } : {}),
      ...(autopilot ? { autopilot } : {}),
    };
    // Re-apply the byte bound on read so a row edited out-of-band cannot
    // smuggle unbounded data back into the UI.
    canonicalStableJson(entry, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET);
    return entry;
  } catch {
    return null;
  }
}

function newestFirst(left: AgentRunHistoryEntryV1, right: AgentRunHistoryEntryV1): number {
  return right.endedAt - left.endedAt || left.id.localeCompare(right.id);
}

/**
 * Enforces the LRU cap without decoding rows: only when the store holds more
 * than {@link MAX_AGENT_RUN_HISTORY_ENTRIES} rows, the `byEndedAt` index is
 * walked newest-first and everything past the cap is deleted in the same
 * transaction. Returns the evicted ids, oldest first.
 */
async function evictBeyondCap(store: IDBObjectStore): Promise<string[]> {
  const count = await requestResult(store.count());
  if (count <= MAX_AGENT_RUN_HISTORY_ENTRIES) return [];
  const evictedIds: string[] = [];
  await new Promise<void>((resolve, reject) => {
    const cursorRequest = store.index('byEndedAt').openCursor(null, 'prev');
    let retainedNewest = false;
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) {
        resolve();
        return;
      }
      if (!retainedNewest) {
        retainedNewest = true;
        cursor.advance(MAX_AGENT_RUN_HISTORY_ENTRIES);
        return;
      }
      if (typeof cursor.primaryKey === 'string') evictedIds.push(cursor.primaryKey);
      cursor.delete();
      cursor.continue();
    };
    cursorRequest.onerror = () =>
      reject(cursorRequest.error ?? new Error('Agent run history eviction failed.'));
  });
  return evictedIds.reverse();
}

export class AgentRunHistoryStore {
  private readonly envelope: AutomationIdbEnvelope;

  constructor(options: AgentRunHistoryStoreOptions = {}) {
    this.envelope = createAutomationIdbEnvelope({
      databaseName: options.databaseName ?? AGENT_RUN_HISTORY_DB_NAME,
      version: AGENT_RUN_HISTORY_DB_VERSION,
      indexedDb: options.indexedDb,
      openDatabase: options.openDatabase,
      openTimeoutMs: options.openTimeoutMs,
      syncOpenFailureFallback: 'Failed to open agent run history database.',
      upgrade: (db) => {
        if (!db.objectStoreNames.contains(AGENT_RUN_HISTORY_STORE)) {
          const runs = db.createObjectStore(AGENT_RUN_HISTORY_STORE, { keyPath: 'id' });
          runs.createIndex('byEndedAt', 'endedAt');
        }
      },
      messages: {
        unavailable: 'IndexedDB is unavailable; agent run history cannot be persisted.',
        openFailed: 'Failed to open agent run history database.',
        blocked: 'Agent run history database upgrade blocked by another open connection.',
        timeout: 'Timed out opening agent run history database.',
        transactionAborted: 'Agent run history transaction aborted.',
        transactionFailed: 'Agent run history transaction failed.',
      },
    });
  }

  private transact<T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => Promise<T>,
  ): Promise<T> {
    return this.envelope.transact(AGENT_RUN_HISTORY_STORE, mode, (tx) =>
      work(tx.objectStore(AGENT_RUN_HISTORY_STORE)),
    );
  }

  /**
   * Persists one finished run and enforces the LRU cap in the same
   * transaction: the oldest rows (by `endedAt`, key tiebreak) beyond
   * {@link MAX_AGENT_RUN_HISTORY_ENTRIES} are evicted via the `byEndedAt`
   * index without decoding any stored row.
   */
  async append(input: AgentRunHistoryAppendInputV1): Promise<AgentRunHistoryAppendResult> {
    const built = buildEntry(input);
    if (!built.ok) return built.result;
    const entry = built.entry;
    try {
      return await this.transact('readwrite', async (store) => {
        const existing = await requestResult(store.get(entry.id));
        if (existing !== undefined) {
          return { status: 'duplicate', id: entry.id } satisfies AgentRunHistoryAppendResult;
        }
        await requestResult(store.add(entry));
        const evictedIds = await evictBeyondCap(store);
        return { status: 'stored', entry, evictedIds } satisfies AgentRunHistoryAppendResult;
      });
    } catch (error) {
      return { status: 'unavailable', reason: unavailableReason(error) };
    }
  }

  /** Lists retained runs newest-first. Undecodable rows are counted, not returned. */
  async list(): Promise<AgentRunHistoryListResult> {
    try {
      return await this.transact('readonly', async (store) => {
        const raw = await requestResult(store.getAll());
        const entries: AgentRunHistoryEntryV1[] = [];
        let corruptCount = 0;
        for (const row of raw) {
          const decoded = decodeStoredEntry(row);
          if (decoded) entries.push(decoded);
          else corruptCount += 1;
        }
        entries.sort(newestFirst);
        return { status: 'listed', entries, corruptCount } satisfies AgentRunHistoryListResult;
      });
    } catch (error) {
      return { status: 'unavailable', reason: unavailableReason(error) };
    }
  }

  /**
   * Replaces (or removes, with `null`) one row's optional rewind ledger and
   * nothing else — the narrow write a proven rewind needs so the remaining
   * checkpoint prefix is what a later remount can offer.
   *
   * It grants nothing and presses nothing: the stored row is decoded first, so
   * a row this store could not already read is never rewritten, and the
   * replacement is re-decoded under the same byte bound before it is put back.
   */
  async setRewindLedger(
    id: string,
    rewind: AgentRunRewindLedgerV1 | null,
  ): Promise<AgentRunHistoryRewindUpdateResult> {
    if (typeof id !== 'string' || !ENTRY_ID.test(id)) return { status: 'missing' };
    const parsed = rewind === null ? null : parseAgentRunRewindLedgerV1(rewind);
    if (rewind !== null && !parsed) return { status: 'invalid', reason: 'rewind ledger is invalid' };
    try {
      return await this.transact('readwrite', async (store) => {
        const existing = await requestResult(store.get(id));
        if (existing === undefined) return { status: 'missing' } satisfies AgentRunHistoryRewindUpdateResult;
        const decoded = decodeStoredEntry(existing);
        if (!decoded) return { status: 'invalid', reason: 'stored entry is undecodable' } satisfies AgentRunHistoryRewindUpdateResult;
        const { rewind: _dropped, ...rest } = decoded;
        const next = decodeStoredEntry({ ...rest, ...(parsed ? { rewind: parsed } : {}) });
        if (!next) return { status: 'invalid', reason: 'updated entry is not bounded plain data' } satisfies AgentRunHistoryRewindUpdateResult;
        await requestResult(store.put(next));
        return { status: 'updated' } satisfies AgentRunHistoryRewindUpdateResult;
      });
    } catch (error) {
      return { status: 'unavailable', reason: unavailableReason(error) };
    }
  }

  /**
   * Replaces (or removes, with `null`) one row's optional Library restore
   * point and nothing else — the narrow write AX21's mint needs because the
   * point is minted at run START while the row is appended at run END, so a
   * row that already exists (a resumed or re-appended key) must be repairable
   * without rewriting anything else.
   *
   * Same discipline as `setRewindLedger`: the stored row is decoded first, so
   * a row this store could not already read is never rewritten, and the
   * replacement is re-decoded under the same byte bound before it is put back.
   * It grants nothing and opens nothing.
   */
  async setRestorePoint(
    id: string,
    restorePoint: AgentRunRestorePointV1 | null,
  ): Promise<AgentRunHistoryRewindUpdateResult> {
    if (typeof id !== 'string' || !ENTRY_ID.test(id)) return { status: 'missing' };
    const parsed = restorePoint === null ? null : parseAgentRunRestorePointV1(restorePoint);
    if (restorePoint !== null && !parsed)
      return { status: 'invalid', reason: 'restore point is invalid' };
    try {
      return await this.transact('readwrite', async (store) => {
        const existing = await requestResult(store.get(id));
        if (existing === undefined) return { status: 'missing' } satisfies AgentRunHistoryRewindUpdateResult;
        const decoded = decodeStoredEntry(existing);
        if (!decoded) return { status: 'invalid', reason: 'stored entry is undecodable' } satisfies AgentRunHistoryRewindUpdateResult;
        const { restorePoint: _dropped, ...rest } = decoded;
        const next = decodeStoredEntry({ ...rest, ...(parsed ? { restorePoint: parsed } : {}) });
        if (!next) return { status: 'invalid', reason: 'updated entry is not bounded plain data' } satisfies AgentRunHistoryRewindUpdateResult;
        await requestResult(store.put(next));
        return { status: 'updated' } satisfies AgentRunHistoryRewindUpdateResult;
      });
    } catch (error) {
      return { status: 'unavailable', reason: unavailableReason(error) };
    }
  }

  /** Deletes one entry (including its retained `goalText`) permanently. */
  async deleteEntry(id: string): Promise<AgentRunHistoryDeleteResult> {
    if (typeof id !== 'string' || !ENTRY_ID.test(id)) return { status: 'missing' };
    try {
      return await this.transact('readwrite', async (store) => {
        const existing = await requestResult(store.get(id));
        if (existing === undefined) return { status: 'missing' } satisfies AgentRunHistoryDeleteResult;
        await requestResult(store.delete(id));
        return { status: 'deleted' } satisfies AgentRunHistoryDeleteResult;
      });
    } catch (error) {
      return { status: 'unavailable', reason: unavailableReason(error) };
    }
  }

  /** Deletes every retained run (including all `goalText`) permanently. */
  async clearAll(): Promise<AgentRunHistoryClearResult> {
    try {
      return await this.transact('readwrite', async (store) => {
        const count = await requestResult(store.count());
        await requestResult(store.clear());
        return { status: 'cleared', deleted: count } satisfies AgentRunHistoryClearResult;
      });
    } catch (error) {
      return { status: 'unavailable', reason: unavailableReason(error) };
    }
  }
}

let sharedDefaultStore: AgentRunHistoryStore | null = null;

/**
 * Lazy shared default-configuration store, so UI call sites reuse one
 * instance instead of each constructing their own.
 */
export function defaultAgentRunHistoryStore(): AgentRunHistoryStore {
  sharedDefaultStore ??= new AgentRunHistoryStore();
  return sharedDefaultStore;
}
