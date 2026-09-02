/**
 * AX7 delegation track record — a pure, deterministic per-operation-class
 * aggregation over the local run-history ledger.
 *
 * ## What this reads, and where it stays
 * The only input is the bounded, local-only IndexedDB history maintained by
 * `agentRunHistoryStore.ts`. Nothing computed here is persisted, exported, or
 * placed in any provider request — this data never leaves the browser. The
 * user-authored `goalText` retained on each entry is deliberately **never
 * read**, so no aggregate can carry goal wording (the `agentRunInsights.ts`
 * rule, inherited verbatim).
 *
 * ## What this module deliberately is NOT
 * It reports counts and integer basis-point shares. It returns no
 * recommendation, no threshold verdict, no minimum-sample gate, no
 * "eligible" boolean, no observation strings, and nothing shaped like
 * permission — those would be the first half of a graduation rule, which is
 * ADR 0065's to decide (AX24). `allowlistable` on a class row is a **fact**
 * about the ADR 0010/0021 vocabulary, not a verdict about this class's
 * numbers. Rows are emitted for every operation class in the fixed
 * `AGENT_OPERATION_CLASS_IDS_V1` order, so the output carries no implied
 * ranking.
 *
 * ## Honesty boundary — what the ledger cannot say
 * - The human **Keep/Undo decision is not journalled per mutation**, and a
 *   proven rewind truncates its own stored checkpoint list down to the
 *   surviving prefix, so **no per-class kept/undone rate exists** and none is
 *   invented here. `humanUndoneRuns` is a run-level LOWER BOUND:
 *   it counts stored rows whose recorded `terminalStatus` is
 *   `result-undone`, which lands only when the human Undo was the run's
 *   first terminal transition (`AgentRunWorkspace.tsx` persists one row per
 *   run key at its first terminal stage); an undo after a repair loop
 *   already closed the run is not durably recorded.
 * - The stored `outcome` verdict record is validated when present (a row
 *   carrying an unprovable one reads as corrupt, the history store's own
 *   rule) but **never aggregated**: no production call site writes one
 *   today, so an axis keyed on it would be a constant zero that reads like
 *   evidence.
 * - `repairReverted` is derived from exact attempt/revert PAIRS using the
 *   same discipline as `deriveAgentRunMutationAccountingV1`
 *   (`agentRunLimits.ts`): the `repair-attempt-reverted` marker may legally
 *   ride only the revert tool's own journal row (`agentRunReceipt.ts`),
 *   whose operation class is null, so the pair's **attempt** row is what
 *   names the class. A marker row that pairs with no standing attempt proves
 *   no repair of any class and is counted in `unpairedRepairReverts`.
 *
 * ## Fail-closed reading
 * The history store treats a stored receipt as opaque data, so every field
 * this module relies on is re-validated here against the receipt's own
 * closed grammars. An entry that fails any check is **counted and excluded**
 * ({@link AgentDelegationTrackRecordV1.excludedEntries}); it is never
 * repaired. Entries beyond the store's retention cap are counted separately.
 *
 * ## Determinism and bounds
 * Analyzed runs are ordered oldest→newest by `endedAt` with an `id`
 * tiebreak, so identical entries in any order produce a deeply equal frozen
 * result. All arithmetic is integer: shares are basis points
 * (the `agentRunInsights.ts` convention), and no float ever reaches the
 * output.
 */
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/index';
import {
  AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1,
  AGENT_OPERATION_CLASS_IDS_V1,
  type AgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import { parseAgentOutcomeRecordV1 } from '@/lib/automation/agent/review/agentOutcomeRecord';
import {
  MAX_AGENT_RUN_HISTORY_ENTRIES,
  type AgentRunHistoryEntryV1,
} from '@/lib/automation/agent/run/agentRunHistoryStore';
import { AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES } from '@/lib/automation/agent/run/agentRunHistoryEntryNames';
import { agentPlanStepOperationClassV1 } from '@/lib/automation/agent/run/agentRunPlan';
// Deliberately NOT imported: the rewind-ledger codec and every other module of
// the rollback/rewind human-gesture surface. A fail-closed isolation suite
// pins that surface's reference set to its own lane files, and this module has
// no business near an execution port anyway — it validates the ONE durable
// fact it reads (below) structurally, through the shared exact-data readers.
import {
  AGENT_RUN_ID_PATTERN,
  AGENT_RUN_STATUS_CODE_PATTERN,
  MAX_AGENT_JOURNAL_ENTRIES,
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  type AgentJournalKindV1,
  type AgentJournalOutcomeV1,
  type AgentJournalSummaryCodeV1,
} from '@/lib/automation/agent/agentRunProtocol';
import { AGENT_RUN_RECEIPT_VERSION } from '@/lib/automation/agent/run/agentRunReceipt';
import { AGENT_TOOL_NAMES, AGENT_TOOL_SURFACE_V1 } from '@/lib/automation/agent/agentToolSurface';

export const AGENT_DELEGATION_TRACK_RECORD_VERSION =
  'agent-delegation-track-record-v1' as const;

/** Newest analyzed runs; mirrors the history store's own retention cap. */
export const MAX_AGENT_DELEGATION_TRACK_RECORD_ENTRIES = MAX_AGENT_RUN_HISTORY_ENTRIES;

/** Share fields are basis points: 10_000 bp is 100% (`agentRunInsights.ts` convention). */
export const AGENT_DELEGATION_TRACK_RECORD_BASIS_POINTS = 10_000;

/** One operation class's recorded outcomes. Counts and shares; never a verdict. */
export interface AgentDelegationTrackRecordClassRowV1 {
  readonly operationClass: AgentOperationClassV1;
  /**
   * Whether ADR 0010/0021 name this class session-allowlistable — a fact
   * about the closed vocabulary (five classes since ADR 0021), not a verdict
   * about this row's numbers.
   */
  readonly allowlistable: boolean;
  /** Journal rows with `kind === 'execution' && sideEffect === 'mutation'`. */
  readonly mutationAttempts: number;
  /** Of those, `outcome === 'ok'`. */
  readonly applied: number;
  readonly rejected: number;
  readonly failed: number;
  readonly skipped: number;
  /** Exact attempt/revert pairs whose ATTEMPT row belongs to this class. */
  readonly repairReverted: number;
  /** Distinct analyzed runs contributing at least one attempt to this class. */
  readonly runs: number;
  readonly appliedShareBp: number;
  readonly repairRevertedShareBp: number;
}

export interface AgentDelegationTrackRecordV1 {
  readonly version: typeof AGENT_DELEGATION_TRACK_RECORD_VERSION;
  /** Entries that passed every check and back every count below. */
  readonly runsAnalyzed: number;
  /** Entries refused by the fail-closed reader. Counted, never repaired. */
  readonly excludedEntries: number;
  /** Decodable entries past the retention cap; the newest are kept. */
  readonly ignoredBeyondCap: number;
  /**
   * Mutation rows whose tool maps to no operation class (`null`, e.g. the
   * revert tool) — counted here, never folded into a neighbouring class.
   */
  readonly unclassifiedMutationRows: number;
  /** Marker reverts with no standing paired attempt; they prove no repair. */
  readonly unpairedRepairReverts: number;
  /** Analyzed runs whose stored rewind ledger records a proven rewind. */
  readonly rewoundRuns: number;
  /**
   * Analyzed runs whose recorded terminal status is `result-undone` — a
   * run-level LOWER BOUND on human undos; see the module honesty boundary.
   */
  readonly humanUndoneRuns: number;
  /** One row per operation class, in the fixed vocabulary order. */
  readonly classes: readonly AgentDelegationTrackRecordClassRowV1[];
}

/* -------------------------------------------------------------------------
 * Closed journal grammars (the receipt's own)
 * ---------------------------------------------------------------------- */

const JOURNAL_KINDS = new Set<string>([
  'observation',
  'tool-call',
  'proposal',
  'execution',
  'validation',
] satisfies readonly AgentJournalKindV1[]);

const JOURNAL_OUTCOMES = new Set<string>([
  'ok',
  'rejected',
  'failed',
  'skipped',
] satisfies readonly AgentJournalOutcomeV1[]);

const JOURNAL_SIDE_EFFECTS = new Set<string>([
  'none',
  'visual-observation',
  'mutation',
  'local-region-review',
]);

const JOURNAL_SUMMARY_CODES = new Set<string>([
  'observed',
  'proposed',
  'executed',
  'validated',
  'review-required',
  'no-safe-action',
  'repair-attempt-reverted',
] satisfies readonly AgentJournalSummaryCodeV1[]);

const JOURNAL_ERROR_CODES = new Set<string>([
  'invalid-observation',
  'budget-exhausted',
  'validation-failed',
  'execution-failed',
  'capability-gap',
]);

const TOOL_NAME_SET = new Set<string>(AGENT_TOOL_NAMES);

/** Tools whose declared surface side effect is `mutation`. */
const MUTATION_TOOLS = new Set<string>(
  AGENT_TOOL_NAMES.filter((tool) => AGENT_TOOL_SURFACE_V1[tool].sideEffect === 'mutation'),
);

/** The only tool that may carry the ADR 0026 repair marker (`agentRunReceipt.ts`). */
const REVERT_TOOL = 'gimpshop.revert_last_agent_change';
const REPAIR_MARKER: AgentJournalSummaryCodeV1 = 'repair-attempt-reverted';

const MAX_ENDED_AT_MS = 8.64e15;
const MAX_REVISION = 2 ** 31 - 1;

/** The terminal status the human-Undo path records (`result-undone`). */
const HUMAN_UNDONE_TERMINAL_STATUS = 'result-undone';

/** The stored rewind proof's version string, pinned by value. */
const REWIND_PROOF_VERSION = 'agent-run-rewind-ledger-v1';

/**
 * Structural read of the ONE fact this module takes from a stored rewind
 * proof: whether it records a settled rewind. The exact-key shape, the
 * version pin, the bounded index, and the documented index-equals-remaining-
 * checkpoints equality are all re-checked; the deep per-checkpoint grammar is
 * the history store's decode contract (it refuses rows carrying an unprovable
 * proof) and belongs to the execution surface this module deliberately never
 * references. Returns `null` when the field is not exactly the documented
 * shape — the caller then reads the whole row as corrupt.
 */
function readRewindProof(value: unknown): { readonly rewound: boolean } | null {
  const record = readExactDataRecord(value, {
    required: [
      'version',
      'pageSessionId',
      'documentId',
      'generation',
      'checkpoints',
      'undoDepthAfterFirstMutation',
      'rewoundToIndex',
    ],
  });
  if (!record || record.version !== REWIND_PROOF_VERSION) return null;
  const checkpoints = readDenseDataArray(record.checkpoints, MAX_AGENT_MUTATIONS);
  if (!checkpoints || checkpoints.length === 0) return null;
  const rewoundToIndex = record.rewoundToIndex;
  if (rewoundToIndex === null) return { rewound: false };
  if (integer(rewoundToIndex, 0, MAX_AGENT_MUTATIONS) === null) return null;
  // A rewound proof holds exactly the checkpoints that remain, so the settled
  // index IS their count; any other pair was edited out of band.
  if (rewoundToIndex !== checkpoints.length) return null;
  return { rewound: true };
}

/* -------------------------------------------------------------------------
 * Fail-closed entry reader
 * ---------------------------------------------------------------------- */

interface DecodedJournalRowV1 {
  readonly tool: string;
  readonly kind: string;
  readonly outcome: AgentJournalOutcomeV1;
  readonly sideEffect: string;
  readonly summaryCode: string;
  readonly turn: number;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
}

interface DecodedRunV1 {
  readonly id: string;
  readonly endedAt: number;
  readonly terminalStatus: string;
  readonly journal: readonly DecodedJournalRowV1[];
  readonly rewound: boolean;
}

function integer(value: unknown, minimum: number, maximum: number): number | null {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
    ? value
    : null;
}

function readJournal(value: unknown): readonly DecodedJournalRowV1[] | null {
  const rows = readDenseDataArray(value, MAX_AGENT_JOURNAL_ENTRIES);
  if (!rows) return null;
  const decoded: DecodedJournalRowV1[] = [];
  for (const row of rows) {
    const record = readExactDataRecord(row, {
      required: [
        'turn',
        'kind',
        'tool',
        'outcome',
        'sideEffect',
        'revisionBefore',
        'revisionAfter',
        'summaryCode',
        'errorCode',
      ],
    });
    if (!record) return null;
    const turn = integer(record.turn, 0, MAX_AGENT_TURNS);
    const revisionBefore = integer(record.revisionBefore, 0, MAX_REVISION);
    const revisionAfter = integer(record.revisionAfter, 0, MAX_REVISION);
    if (
      turn === null ||
      revisionBefore === null ||
      revisionAfter === null ||
      typeof record.kind !== 'string' ||
      !JOURNAL_KINDS.has(record.kind) ||
      typeof record.tool !== 'string' ||
      (record.tool !== 'none' && !TOOL_NAME_SET.has(record.tool)) ||
      typeof record.outcome !== 'string' ||
      !JOURNAL_OUTCOMES.has(record.outcome) ||
      typeof record.sideEffect !== 'string' ||
      !JOURNAL_SIDE_EFFECTS.has(record.sideEffect) ||
      typeof record.summaryCode !== 'string' ||
      !JOURNAL_SUMMARY_CODES.has(record.summaryCode) ||
      (record.errorCode !== null &&
        (typeof record.errorCode !== 'string' || !JOURNAL_ERROR_CODES.has(record.errorCode)))
    )
      return null;
    // ADR 0026 (`agentRunReceipt.ts`): the repair marker belongs only to a
    // proven revert — a successful mutation performed by the revert tool. Any
    // other row carrying it would be minting repair evidence for free.
    if (
      record.summaryCode === REPAIR_MARKER &&
      !(
        record.kind === 'execution' &&
        record.outcome === 'ok' &&
        record.sideEffect === 'mutation' &&
        record.tool === REVERT_TOOL
      )
    )
      return null;
    // A successful mutation row must carry coherent mutation semantics: the
    // receipt's `hasValidSuccessfulSemantics`, mirrored for the rows this
    // module counts as applied evidence.
    if (
      record.outcome === 'ok' &&
      record.sideEffect === 'mutation' &&
      !(
        record.kind === 'execution' &&
        MUTATION_TOOLS.has(record.tool) &&
        record.errorCode === null &&
        (record.summaryCode === 'executed' ||
          (record.summaryCode === REPAIR_MARKER && record.tool === REVERT_TOOL))
      )
    )
      return null;
    decoded.push(
      Object.freeze({
        tool: record.tool,
        kind: record.kind,
        outcome: record.outcome as AgentJournalOutcomeV1,
        sideEffect: record.sideEffect,
        summaryCode: record.summaryCode,
        turn,
        revisionBefore,
        revisionAfter,
      }),
    );
  }
  return Object.freeze(decoded);
}

/**
 * Re-validates one stored entry against the closed grammars this module
 * relies on. The history store proves only that a row is bounded plain data,
 * so id, time, status, journal, and both optional proofs are re-checked here
 * or the entry is excluded. `goalText` and `telemetry` must be present but
 * are deliberately never read.
 */
function readEntry(value: unknown): DecodedRunV1 | null {
  try {
    const entry = readExactDataRecord(value, {
      required: [
        'schemaVersion',
        'id',
        'endedAt',
        'terminalStatus',
        'receipt',
        'goalText',
        'telemetry',
      ],
      // Fields this rollup does not inspect still belong to the store's exact
      // row grammar; refusing one would silently exclude otherwise valid runs.
      optional: AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES,
    });
    if (!entry || entry.schemaVersion !== 1) return null;
    if (
      typeof entry.id !== 'string' ||
      !AGENT_RUN_ID_PATTERN.test(entry.id) ||
      integer(entry.endedAt, 0, MAX_ENDED_AT_MS) === null ||
      typeof entry.terminalStatus !== 'string' ||
      !AGENT_RUN_STATUS_CODE_PATTERN.test(entry.terminalStatus)
    )
      return null;

    const receipt = readExactDataRecord(entry.receipt, {
      required: [
        'version',
        'model',
        'profile',
        'budget',
        'counts',
        'terminal',
        'journal',
        'inspections',
      ],
      optional: ['unservedClauses'],
    });
    if (!receipt || receipt.version !== AGENT_RUN_RECEIPT_VERSION) return null;
    const budget = readExactDataRecord(receipt.budget, {
      required: ['maxTurns', 'maxMutations', 'maxVisualObservations'],
    });
    const counts = readExactDataRecord(receipt.counts, {
      required: [
        'turns',
        'provenMutations',
        'mutationAuthorityConsumed',
        'visualObservations',
      ],
      optional: ['attemptsReverted', 'mutationAuthorityRefunded'],
    });
    if (!budget || !counts) return null;
    if (
      integer(budget.maxTurns, 1, MAX_AGENT_TURNS) === null ||
      integer(budget.maxMutations, 0, MAX_AGENT_MUTATIONS) === null ||
      integer(budget.maxVisualObservations, 0, MAX_AGENT_VISUAL_OBSERVATIONS) === null
    )
      return null;

    const journal = readJournal(receipt.journal);
    if (!journal) return null;

    // Both optional proofs obey the history store's own rule: a row carrying
    // a field it cannot prove was edited out-of-band and reads as corrupt,
    // never as a weaker row.
    let rewound = false;
    if (Object.prototype.hasOwnProperty.call(entry, 'rewind')) {
      const proof = readRewindProof(entry.rewind);
      if (!proof) return null;
      rewound = proof.rewound;
    }
    if (Object.prototype.hasOwnProperty.call(entry, 'outcome')) {
      // Validated for provenance only; the verdict is deliberately never
      // aggregated (see the module honesty boundary).
      if (!parseAgentOutcomeRecordV1(entry.outcome)) return null;
    }

    return Object.freeze({
      id: entry.id,
      endedAt: entry.endedAt as number,
      terminalStatus: entry.terminalStatus,
      journal,
      rewound,
    });
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------
 * Aggregation
 * ---------------------------------------------------------------------- */

/** Half-up integer division; no floating-point rounding. */
function roundedDiv(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

function shareBp(part: number, whole: number): number {
  return whole === 0
    ? 0
    : roundedDiv(part * AGENT_DELEGATION_TRACK_RECORD_BASIS_POINTS, whole);
}

/** Ascending comparison over the closed ASCII code grammars; locale-free. */
function compareCodes(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

interface ClassTallyV1 {
  mutationAttempts: number;
  applied: number;
  rejected: number;
  failed: number;
  skipped: number;
  repairReverted: number;
  runs: number;
}

function emptyTally(): ClassTallyV1 {
  return {
    mutationAttempts: 0,
    applied: 0,
    rejected: 0,
    failed: 0,
    skipped: 0,
    repairReverted: 0,
    runs: 0,
  };
}

/**
 * Aggregates stored run-history entries into a frozen per-class track record.
 *
 * Entries may be supplied in any order; the result is ordered internally and
 * is therefore order-independent and repeatable. Nothing is read from
 * `goalText`, nothing is persisted, and nothing leaves the browser.
 */
export function buildAgentDelegationTrackRecordV1(
  entries: readonly AgentRunHistoryEntryV1[],
): AgentDelegationTrackRecordV1 {
  const decoded: DecodedRunV1[] = [];
  let excludedEntries = 0;
  const source = Array.isArray(entries) ? entries : [];
  for (const entry of source) {
    const run = readEntry(entry);
    if (run) decoded.push(run);
    else excludedEntries += 1;
  }

  decoded.sort(
    (left, right) => left.endedAt - right.endedAt || compareCodes(left.id, right.id),
  );
  const ignoredBeyondCap = Math.max(
    0,
    decoded.length - MAX_AGENT_DELEGATION_TRACK_RECORD_ENTRIES,
  );
  // Retain the newest window, matching the store's own eviction order.
  const runs: readonly DecodedRunV1[] = Object.freeze(decoded.slice(ignoredBeyondCap));

  const tallies = new Map<AgentOperationClassV1, ClassTallyV1>();
  for (const id of AGENT_OPERATION_CLASS_IDS_V1) tallies.set(id, emptyTally());
  let unclassifiedMutationRows = 0;
  let unpairedRepairReverts = 0;
  let rewoundRuns = 0;
  let humanUndoneRuns = 0;

  for (const run of runs) {
    if (run.rewound) rewoundRuns += 1;
    if (run.terminalStatus === HUMAN_UNDONE_TERMINAL_STATUS) humanUndoneRuns += 1;

    const seenInRun = new Set<AgentOperationClassV1>();
    // The exact attempt/revert pairing state, mirroring
    // `deriveAgentRunMutationAccountingV1` (`agentRunLimits.ts`): the
    // candidate is the immediately prior standing successful non-revert
    // attempt; non-mutating rows may intervene; another non-skipped mutation
    // clears it; pairing requires the same turn and an adjacent revision.
    let candidate: Readonly<{
      readonly revisionAfter: number;
      readonly turn: number;
      readonly operationClass: AgentOperationClassV1;
    }> | null = null;

    for (const row of run.journal) {
      if (row.kind !== 'execution' || row.sideEffect !== 'mutation') continue;
      const operationClass = agentPlanStepOperationClassV1(row.tool);
      if (operationClass === null) {
        unclassifiedMutationRows += 1;
      } else {
        const tally = tallies.get(operationClass)!;
        tally.mutationAttempts += 1;
        tally[
          row.outcome === 'ok'
            ? 'applied'
            : row.outcome
        ] += 1;
        if (!seenInRun.has(operationClass)) {
          seenInRun.add(operationClass);
          tally.runs += 1;
        }
      }

      if (row.outcome === 'skipped') continue;
      const isRevert = row.tool === REVERT_TOOL;
      const proven =
        row.outcome === 'ok' &&
        (isRevert
          ? row.revisionAfter === row.revisionBefore - 1 ||
            row.revisionAfter === row.revisionBefore + 1
          : row.revisionAfter === row.revisionBefore + 1);
      if (proven && !isRevert && operationClass !== null) {
        candidate = Object.freeze({
          revisionAfter: row.revisionAfter,
          turn: row.turn,
          operationClass,
        });
      } else if (proven && isRevert) {
        const paired =
          row.summaryCode === REPAIR_MARKER &&
          candidate !== null &&
          candidate.revisionAfter === row.revisionBefore &&
          candidate.turn === row.turn;
        if (paired) {
          tallies.get(candidate!.operationClass)!.repairReverted += 1;
        } else if (row.summaryCode === REPAIR_MARKER) {
          unpairedRepairReverts += 1;
        }
        candidate = null;
      } else {
        candidate = null;
      }
    }
  }

  const classes = Object.freeze(
    AGENT_OPERATION_CLASS_IDS_V1.map((operationClass) => {
      const tally = tallies.get(operationClass)!;
      return Object.freeze({
        operationClass,
        allowlistable: AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1.includes(operationClass),
        mutationAttempts: tally.mutationAttempts,
        applied: tally.applied,
        rejected: tally.rejected,
        failed: tally.failed,
        skipped: tally.skipped,
        repairReverted: tally.repairReverted,
        runs: tally.runs,
        appliedShareBp: shareBp(tally.applied, tally.mutationAttempts),
        repairRevertedShareBp: shareBp(tally.repairReverted, tally.mutationAttempts),
      });
    }),
  );

  return Object.freeze({
    version: AGENT_DELEGATION_TRACK_RECORD_VERSION,
    runsAnalyzed: runs.length,
    excludedEntries,
    ignoredBeyondCap,
    unclassifiedMutationRows,
    unpairedRepairReverts,
    rewoundRuns,
    humanUndoneRuns,
    classes,
  });
}
