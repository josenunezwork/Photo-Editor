/**
 * Agent Run insights — a pure, deterministic aggregation over the local run
 * history ledger.
 *
 * ## What this reads, and where it stays
 * The only input is the bounded, **local-only** IndexedDB history maintained by
 * `agentRunHistoryStore.ts`: each entry's redacted receipt plus its stored
 * telemetry summary. Nothing computed here is persisted, exported, or placed in
 * any provider request, companion POST, fetch, or other network call — this
 * data never leaves the browser. `AgentRunReceiptV1` is not extended, rewritten,
 * or enriched; it is read and discarded.
 *
 * The user-authored `goalText` retained on each entry is deliberately **never
 * read** by this module, so no aggregate can carry goal wording.
 *
 * ## Fail-closed reading
 * The history store treats a stored receipt as opaque data — it only proves the
 * row is bounded plain JSON carrying a version string. Every field this module
 * relies on is therefore re-validated here against the receipt's own closed
 * grammars. An entry that fails any check is **counted and excluded**
 * ({@link AgentRunInsightsV1.excludedEntries}); it is never repaired, guessed
 * at, or silently dropped. Entries beyond the store's retention cap are counted
 * separately ({@link AgentRunInsightsV1.ignoredBeyondCap}).
 *
 * ## Determinism and bounds
 * Analyzed runs are ordered oldest→newest by `endedAt` with an `id` tiebreak,
 * so identical entries in any order produce an identical frozen result. Every
 * ranked list has an explicit tie-break on its code. All arithmetic is integer:
 * means and medians are fixed-point (× {@link AGENT_RUN_INSIGHTS_FIXED_POINT_SCALE})
 * and shares are basis points, so no float ever reaches the output.
 *
 * ## Observations
 * {@link AgentRunInsightsV1.observations} is a closed, enum-driven set of
 * factual statements gated on explicit thresholds and minimum sample sizes.
 * They describe what the stored ledger already shows. They never prescribe,
 * never predict, and never suggest changing a safety setting — this module has
 * no authority of any kind.
 */
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/index';
import { AGENT_OUTCOME_VERDICTS } from '@/lib/automation/agent/review/agentOutcomeRecord';
import type { AgentOutcomeVerdictV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import {
  AGENT_RUN_ID_PATTERN,
  AGENT_RUN_STATUS_CODE_PATTERN,
  AGENT_TOOL_NAMES,
  MAX_AGENT_JOURNAL_ENTRIES,
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  type AgentJournalKindV1,
  type AgentJournalOutcomeV1,
  type AgentSideEffectV1,
} from '@/lib/automation/agent/agentRunProtocol';
import { AGENT_RUN_RECEIPT_VERSION } from './agentRunReceipt';
import {
  MAX_AGENT_RUN_HISTORY_ENTRIES,
  type AgentRunHistoryEntryV1,
} from './agentRunHistoryStore';
import { AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES } from './agentRunHistoryEntryNames';
import { parseAgentRunTelemetrySummaryV1 } from './agentRunTelemetry';

export const AGENT_RUN_INSIGHTS_VERSION = 'agent-run-insights-v1' as const;

/** Newest analyzed runs; mirrors the history store's own retention cap. */
export const MAX_AGENT_RUN_INSIGHTS_ENTRIES = MAX_AGENT_RUN_HISTORY_ENTRIES;

/** Mean/median fields are the true value × this scale, kept as integers. */
export const AGENT_RUN_INSIGHTS_FIXED_POINT_SCALE = 100;

/** Share fields are basis points: 10_000 bp is 100%. */
export const AGENT_RUN_INSIGHTS_BASIS_POINTS = 10_000;

/** Minimum analyzed runs before any aggregate observation is emitted. */
export const MIN_AGENT_RUN_INSIGHTS_RUN_SAMPLE = 3;

/** Minimum recorded calls before any tool-scoped observation is emitted. */
export const MIN_AGENT_RUN_INSIGHTS_TOOL_SAMPLE = 3;

/** Minimum recorded stop reasons before a dominant one is called out. */
export const MIN_AGENT_RUN_INSIGHTS_STOP_SAMPLE = 3;

/** A tool is "often refused"/"often failed" at or above this share of its calls. */
export const AGENT_RUN_INSIGHTS_TOOL_CONCERN_SHARE_BP = 3_000;

/** A stop reason is "dominant" at or above this share of all recorded stops. */
export const AGENT_RUN_INSIGHTS_DOMINANT_STOP_SHARE_BP = 5_000;

/** Turn-budget pressure is reported at or above this share of analyzed runs. */
export const AGENT_RUN_INSIGHTS_TURN_PRESSURE_SHARE_BP = 5_000;

/** Hard bound on the emitted observation list; priority order decides survivors. */
export const MAX_AGENT_RUN_INSIGHTS_OBSERVATIONS = 6;

/* -------------------------------------------------------------------------
 * Terminal-status tone
 *
 * The single classification of a terminal status code into a presentation
 * tone. It lives here rather than in the history panel so the panel and these
 * aggregates cannot drift apart; the panel imports it. The codes are validated
 * lowercase local status codes — never model text.
 * ---------------------------------------------------------------------- */

export type AgentRunTerminalToneV1 =
  | 'completed'
  | 'stopped'
  | 'attention'
  | 'update';

/** Fixed presentation order; also the order of the tone distribution. */
export const AGENT_RUN_TERMINAL_TONES: readonly AgentRunTerminalToneV1[] =
  Object.freeze(['completed', 'stopped', 'attention', 'update']);

export const AGENT_RUN_TERMINAL_TONE_LABELS: Readonly<
  Record<AgentRunTerminalToneV1, string>
> = Object.freeze({
  completed: 'Completed',
  stopped: 'Stopped Safely',
  attention: 'Needs Attention',
  update: 'Run Update',
});

const COMPLETED_TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  'agent-completed',
]);

const STOPPED_TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  'agent-needs-user-input',
  'agent-budget-exhausted',
  'agent-no-safe-action',
  'turn-budget-exhausted',
  'visual-budget-exhausted',
  'mutation-budget-exhausted',
  'repeated-rejected-proposal',
  'run-stopped',
  'run-cleared',
  'stop-requested',
  'result-undone',
  'cancelled',
  'local-inspection-unavailable',
]);

const ATTENTION_TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  'partial-mutation-needs-attention',
  'commit-state-uncertain',
  'rollback-integrity-failed',
  'reentrant-mutation-needs-attention',
  'pixel-action-unverified',
  'renderer-unavailable-after-commit',
  'document-changed-during-action',
  'local-action-failed',
  'layer-edit-session-failed',
  'proposal-execution-failed',
  'provider-turn-failed',
  'provider-request-failed',
  'provider-unavailable',
  'observation-fence-check-failed',
  'execution-policy-check-failed',
  'agent-observation-failed',
  'request-preflight-failed',
  'invalid-request',
  'invalid-response',
  'invalid-plan',
  'stale-response',
  'timeout',
  'rate-limited',
]);

export function agentRunTerminalTone(status: string): AgentRunTerminalToneV1 {
  if (COMPLETED_TERMINAL_STATUSES.has(status)) return 'completed';
  if (
    STOPPED_TERMINAL_STATUSES.has(status) ||
    status.startsWith('capability-gap-') ||
    // A keyless refusal ends the run safely with the planner's own reason code as its status
    // (IMP35, slate 2.3) — `local-planner-goal-unmatched`, `local-planner-goal-ambiguous`, and
    // their siblings. They are stops, not updates: the run declined to act, on purpose.
    status.startsWith('local-planner-')
  )
    return 'stopped';
  if (ATTENTION_TERMINAL_STATUSES.has(status)) return 'attention';
  return 'update';
}

/* -------------------------------------------------------------------------
 * Closed journal grammars
 * ---------------------------------------------------------------------- */

const JOURNAL_KINDS = new Set<string>([
  'observation',
  'tool-call',
  'proposal',
  'execution',
  'validation',
] satisfies readonly AgentJournalKindV1[]);

const JOURNAL_OUTCOMES = [
  'ok',
  'rejected',
  'failed',
  'skipped',
] as const satisfies readonly AgentJournalOutcomeV1[];

const JOURNAL_OUTCOME_SET = new Set<string>(JOURNAL_OUTCOMES);

const JOURNAL_SIDE_EFFECTS = new Set<string>([
  'none',
  'visual-observation',
  'mutation',
  'local-region-review',
] satisfies readonly AgentSideEffectV1[]);

const JOURNAL_SUMMARY_CODES = new Set<string>([
  'observed',
  'proposed',
  'executed',
  'validated',
  'review-required',
  'no-safe-action',
  // ADR 0026. Omitting this pushed every repaired run into `excludedEntries`,
  // which the panel reports as "could not be read" — a false statement about a
  // run that reads fine and is merely newer than this parser was.
  'repair-attempt-reverted',
]);

/**
 * The journal's closed stop-reason grammar, with the local copy each code
 * renders as. Exhaustive by construction: a new protocol error code fails to
 * type-check here before it can reach a chart.
 */
export type AgentRunStopReasonCodeV1 =
  | 'invalid-observation'
  | 'budget-exhausted'
  | 'validation-failed'
  | 'execution-failed'
  | 'capability-gap';

export const AGENT_RUN_STOP_REASON_LABELS: Readonly<
  Record<AgentRunStopReasonCodeV1, string>
> = Object.freeze({
  'invalid-observation': 'Observation was not usable',
  'budget-exhausted': 'Run budget ran out',
  'validation-failed': 'Local validation refused the step',
  'execution-failed': 'Local execution did not complete',
  'capability-gap': 'No supported capability for the step',
});

const STOP_REASON_CODES = Object.keys(
  AGENT_RUN_STOP_REASON_LABELS,
) as readonly AgentRunStopReasonCodeV1[];

const STOP_REASON_SET = new Set<string>(STOP_REASON_CODES);

/** Real capabilities only; `none` marks a toolless journal row, not a tool. */
const TOOL_NAME_SET = new Set<string>(AGENT_TOOL_NAMES);

const MAX_ENDED_AT_MS = 8.64e15;
const MAX_REVISION = 2 ** 31 - 1;

/* -------------------------------------------------------------------------
 * View model
 * ---------------------------------------------------------------------- */

export interface AgentRunInsightsToneCountV1 {
  readonly tone: AgentRunTerminalToneV1;
  readonly label: string;
  readonly runs: number;
  readonly shareBp: number;
}

export interface AgentRunInsightsStatusCountV1 {
  readonly status: string;
  readonly tone: AgentRunTerminalToneV1;
  readonly runs: number;
  readonly shareBp: number;
}

export interface AgentRunInsightsToolRowV1 {
  readonly tool: string;
  readonly ok: number;
  readonly rejected: number;
  readonly failed: number;
  readonly skipped: number;
  /** Recorded journal rows naming this tool; the sum of the four outcomes. */
  readonly calls: number;
  /** Mutations this tool proved with revision evidence (`ok` + mutation). */
  readonly provenMutations: number;
  /** Analyzed runs in which this tool appeared at least once. */
  readonly runs: number;
  readonly okShareBp: number;
}

export interface AgentRunInsightsStopReasonV1 {
  readonly errorCode: AgentRunStopReasonCodeV1;
  readonly label: string;
  readonly occurrences: number;
  readonly runs: number;
  /** Share of all recorded stop reasons, in basis points. */
  readonly shareBp: number;
}

export interface AgentRunInsightsTurnBucketV1 {
  readonly turns: number;
  readonly runs: number;
}

export interface AgentRunInsightsEffortV1 {
  readonly meanTurnsScaled: number;
  readonly medianTurnsScaled: number;
  readonly meanProvenMutationsScaled: number;
  readonly meanVisualObservationsScaled: number;
  readonly totalProvenMutations: number;
  /** One bucket per turn count in `1..MAX_AGENT_TURNS`, in ascending order. */
  readonly turnHistogram: readonly AgentRunInsightsTurnBucketV1[];
  /** Analyzed runs that recorded no turn at all; outside the histogram range. */
  readonly runsWithoutTurns: number;
  /** Analyzed runs whose turn count reached their own budget. */
  readonly runsAtTurnBudget: number;
}

export interface AgentRunInsightsLatencyV1 {
  readonly runsWithProviderRequests: number;
  /** Local runs that never dispatched a provider request; excluded from means. */
  readonly runsWithoutProviderRequests: number;
  /** Mean of each qualifying run's own mean latency, or null with no sample. */
  readonly meanOfRunMeanLatencyMs: number | null;
  /** Worst per-run maximum observed, or null with no sample. */
  readonly worstMaxLatencyMs: number | null;
}

export interface AgentRunInsightsTrendV1 {
  /** Turns to terminal, oldest→newest, one value per analyzed run. */
  readonly turnsPerRun: readonly number[];
  /** Per-run mean provider latency, oldest→newest, qualifying runs only. */
  readonly providerMeanLatencyMs: readonly number[];
}

export type AgentRunInsightsObservationCodeV1 =
  | 'no-finished-runs'
  | 'sample-too-small'
  | 'all-runs-completed'
  | 'attention-runs-present'
  | 'no-proven-mutations'
  | 'turn-budget-pressure'
  | 'dominant-stop-reason'
  | 'tool-always-succeeded'
  | 'tool-often-refused'
  | 'tool-often-failed'
  | 'provider-free-runs-present';

export interface AgentRunInsightsObservationV1 {
  readonly code: AgentRunInsightsObservationCodeV1;
  /** Local, enum-derived copy. Never model text. */
  readonly text: string;
  /** The tool a tool-scoped observation describes; null otherwise. */
  readonly tool: string | null;
  /** Supporting share in basis points, or null when the code is not a share. */
  readonly shareBp: number | null;
  /** Sample the observation was computed over (runs, or calls when tool-scoped). */
  readonly sampleSize: number;
}

/**
 * The expectation base rate, as COUNTS and never a percentage.
 *
 * This is the number that calibrates trust in the advisory verdict badge: a person weighing
 * "Matched expectation" on a live proposal has, until now, never been shown how often that badge
 * has been right across their own stored runs. The data was always in the store; this surfaces it.
 *
 * Counts, deliberately. A percentage invites anchoring — "92%" reads as a quality score and speeds
 * approvals, which is the opposite of calibration. "3 of 41 missed" invites reading the 3. For the
 * same reason, any UI rendering this MUST keep it away from the Approve button; it is history, not
 * advice about the proposal on screen. Runs are heterogeneous (different images, different goals),
 * so this is weak evidence about any single proposal, and the rendering should say so.
 */
export interface AgentRunInsightsExpectationsV1 {
  /** Runs whose declared expectation was met. */
  readonly matched: number;
  /** Runs whose declared expectation was missed. */
  readonly missed: number;
  /** Runs whose expectation could not be evaluated. */
  readonly unverifiable: number;
  /** Runs that declared no expectation at all — the honest denominator context. */
  readonly undeclared: number;
}

export interface AgentRunInsightsV1 {
  readonly version: typeof AGENT_RUN_INSIGHTS_VERSION;
  /** Entries that passed every check and back every aggregate below. */
  readonly runsAnalyzed: number;
  /** Entries refused by the fail-closed reader. Counted, never repaired. */
  readonly excludedEntries: number;
  /** Decodable entries past the retention cap; the newest are kept. */
  readonly ignoredBeyondCap: number;
  /** Every tone, in fixed order, including tones with no runs. */
  readonly toneDistribution: readonly AgentRunInsightsToneCountV1[];
  /** Distinct terminal statuses, most frequent first, status-code tiebreak. */
  readonly statusDistribution: readonly AgentRunInsightsStatusCountV1[];
  /** Per-tool outcomes, busiest first, tool-name tiebreak. */
  readonly tools: readonly AgentRunInsightsToolRowV1[];
  /** Recorded stop reasons, most frequent first, code tiebreak. */
  readonly stopReasons: readonly AgentRunInsightsStopReasonV1[];
  readonly effort: AgentRunInsightsEffortV1;
  readonly latency: AgentRunInsightsLatencyV1;
  readonly trend: AgentRunInsightsTrendV1;
  /** Expectation verdicts across analyzed runs; see the interface note on counts-not-percentages. */
  readonly expectations: AgentRunInsightsExpectationsV1;
  readonly observations: readonly AgentRunInsightsObservationV1[];
}

/* -------------------------------------------------------------------------
 * Integer arithmetic
 * ---------------------------------------------------------------------- */

/** Half-up division for non-negative integers. No floating-point rounding. */
function roundedDiv(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

function scaledMean(total: number, count: number): number {
  return count === 0
    ? 0
    : roundedDiv(total * AGENT_RUN_INSIGHTS_FIXED_POINT_SCALE, count);
}

function shareBp(part: number, whole: number): number {
  return whole === 0
    ? 0
    : roundedDiv(part * AGENT_RUN_INSIGHTS_BASIS_POINTS, whole);
}

/** Ascending comparison over the closed ASCII code grammars; locale-free. */
function compareCodes(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/* -------------------------------------------------------------------------
 * Fail-closed entry reader
 * ---------------------------------------------------------------------- */

interface DecodedJournalRowV1 {
  readonly tool: string;
  readonly outcome: AgentJournalOutcomeV1;
  readonly sideEffect: string;
  readonly errorCode: AgentRunStopReasonCodeV1 | null;
}

interface DecodedRunV1 {
  readonly id: string;
  readonly endedAt: number;
  readonly terminalStatus: string;
  readonly tone: AgentRunTerminalToneV1;
  readonly turns: number;
  readonly maxTurns: number;
  readonly provenMutations: number;
  readonly visualObservations: number;
  readonly journal: readonly DecodedJournalRowV1[];
  readonly providerRequestCount: number;
  readonly providerTotalLatencyMs: number;
  readonly providerMaxLatencyMs: number;
  /** The run's durable outcome verdict; null when the run declared no expectation. */
  readonly outcomeVerdict: AgentOutcomeVerdictV1 | null;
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
    if (
      integer(record.turn, 1, MAX_AGENT_TURNS) === null ||
      integer(record.revisionBefore, 0, MAX_REVISION) === null ||
      integer(record.revisionAfter, 0, MAX_REVISION) === null ||
      typeof record.kind !== 'string' ||
      !JOURNAL_KINDS.has(record.kind) ||
      typeof record.tool !== 'string' ||
      (record.tool !== 'none' && !TOOL_NAME_SET.has(record.tool)) ||
      typeof record.outcome !== 'string' ||
      !JOURNAL_OUTCOME_SET.has(record.outcome) ||
      typeof record.sideEffect !== 'string' ||
      !JOURNAL_SIDE_EFFECTS.has(record.sideEffect) ||
      typeof record.summaryCode !== 'string' ||
      !JOURNAL_SUMMARY_CODES.has(record.summaryCode) ||
      (record.errorCode !== null &&
        (typeof record.errorCode !== 'string' ||
          !STOP_REASON_SET.has(record.errorCode)))
    )
      return null;
    decoded.push(
      Object.freeze({
        tool: record.tool,
        outcome: record.outcome as AgentJournalOutcomeV1,
        sideEffect: record.sideEffect,
        errorCode: record.errorCode as AgentRunStopReasonCodeV1 | null,
      }),
    );
  }
  return Object.freeze(decoded);
}

/**
 * Re-validates one stored entry against the receipt's own closed grammars.
 * The history store proves only that a row is bounded plain data carrying a
 * version string, so every field used below is checked here or the entry is
 * excluded. `goalText` is intentionally never read.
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
      // Every optional field the history store writes MUST be admitted here,
      // even when Insights does not inspect it, or the exact-shape reader
      // rejects every row that carries one. This was a live defect: rewind,
      // outcome, and then restore-point/plan-board additions drifted apart.
      // Same landmine family as the repaired-receipt readers fixed in 03a5c51: an exact-shape
      // reader plus a store that grows optional fields equals silent exclusion.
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
      // ADR 0024 amendment: the partition remainder is operator text Insights
      // deliberately never reads (the `goalText` rule), but the exact-shape
      // read MUST admit it or every partitioned run lands in the
      // excluded-entries bucket and renders as "could not be read" — the same
      // landmine family as the ADR 0026 counts below and this entry's own
      // `rewind`/`outcome` fields. Pinned by unservedClausesReceiptParity.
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
      // ADR 0026 derived counts. Optional so pre-ADR receipts still decode;
      // omitting them pushed every repaired run into `excludedEntries`, which
      // the panel reports to the operator as "could not be read".
      optional: ['attemptsReverted', 'mutationAuthorityRefunded'],
    });
    if (!budget || !counts) return null;
    const maxTurns = integer(budget.maxTurns, 1, MAX_AGENT_TURNS);
    const maxMutations = integer(budget.maxMutations, 0, MAX_AGENT_MUTATIONS);
    const maxVisualObservations = integer(
      budget.maxVisualObservations,
      0,
      MAX_AGENT_VISUAL_OBSERVATIONS,
    );
    if (maxTurns === null || maxMutations === null || maxVisualObservations === null)
      return null;
    const turns = integer(counts.turns, 0, maxTurns);
    const provenMutations = integer(counts.provenMutations, 0, maxMutations);
    const visualObservations = integer(
      counts.visualObservations,
      0,
      maxVisualObservations,
    );
    if (
      turns === null ||
      provenMutations === null ||
      visualObservations === null ||
      integer(counts.mutationAuthorityConsumed, 0, maxMutations) === null
    )
      return null;

    const journal = readJournal(receipt.journal);
    if (!journal) return null;

    const telemetry = parseAgentRunTelemetrySummaryV1(entry.telemetry);
    if (!telemetry) return null;

    // The outcome record is optional (a run that declared no expectation stores none), but when
    // present its verdict must be one of the closed three. A malformed record rejects the row —
    // the store's own rule ("an unprovable verdict makes the whole row corrupt") applied here,
    // rather than quietly downgrading to "no verdict", which would understate the miss count.
    let outcomeVerdict: AgentOutcomeVerdictV1 | null = null;
    if (entry.outcome !== undefined) {
      const outcome = readExactDataRecord(entry.outcome, {
        required: ['version', 'verdict', 'assertions'],
      });
      if (!outcome) return null;
      const verdict = outcome.verdict;
      if (typeof verdict !== 'string' || !(AGENT_OUTCOME_VERDICTS as readonly string[]).includes(verdict)) return null;
      outcomeVerdict = verdict as AgentOutcomeVerdictV1;
    }

    return Object.freeze({
      id: entry.id,
      endedAt: entry.endedAt as number,
      terminalStatus: entry.terminalStatus,
      tone: agentRunTerminalTone(entry.terminalStatus),
      turns,
      maxTurns,
      provenMutations,
      visualObservations,
      journal,
      providerRequestCount: telemetry.provider.requestCount,
      providerTotalLatencyMs: telemetry.provider.totalLatencyMs,
      providerMaxLatencyMs: telemetry.provider.maxLatencyMs,
      outcomeVerdict,
    });
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------
 * Aggregation
 * ---------------------------------------------------------------------- */

function buildExpectations(runs: readonly DecodedRunV1[]): AgentRunInsightsExpectationsV1 {
  let matched = 0;
  let missed = 0;
  let unverifiable = 0;
  let undeclared = 0;
  for (const run of runs) {
    if (run.outcomeVerdict === 'pass') matched += 1;
    else if (run.outcomeVerdict === 'fail') missed += 1;
    else if (run.outcomeVerdict === 'unverifiable') unverifiable += 1;
    else undeclared += 1;
  }
  return Object.freeze({ matched, missed, unverifiable, undeclared });
}

interface ToolTallyV1 {
  ok: number;
  rejected: number;
  failed: number;
  skipped: number;
  provenMutations: number;
  runs: number;
}

function emptyToolTally(): ToolTallyV1 {
  return {
    ok: 0,
    rejected: 0,
    failed: 0,
    skipped: 0,
    provenMutations: 0,
    runs: 0,
  };
}

function buildToneDistribution(
  runs: readonly DecodedRunV1[],
): readonly AgentRunInsightsToneCountV1[] {
  return Object.freeze(
    AGENT_RUN_TERMINAL_TONES.map((tone) => {
      const count = runs.filter((run) => run.tone === tone).length;
      return Object.freeze({
        tone,
        label: AGENT_RUN_TERMINAL_TONE_LABELS[tone],
        runs: count,
        shareBp: shareBp(count, runs.length),
      });
    }),
  );
}

function buildStatusDistribution(
  runs: readonly DecodedRunV1[],
): readonly AgentRunInsightsStatusCountV1[] {
  const counts = new Map<string, number>();
  for (const run of runs) {
    counts.set(run.terminalStatus, (counts.get(run.terminalStatus) ?? 0) + 1);
  }
  const rows = [...counts.entries()].map(([status, count]) =>
    Object.freeze({
      status,
      tone: agentRunTerminalTone(status),
      runs: count,
      shareBp: shareBp(count, runs.length),
    }),
  );
  rows.sort(
    (left, right) =>
      right.runs - left.runs || compareCodes(left.status, right.status),
  );
  return Object.freeze(rows);
}

function buildToolRows(
  runs: readonly DecodedRunV1[],
): readonly AgentRunInsightsToolRowV1[] {
  const tallies = new Map<string, ToolTallyV1>();
  for (const run of runs) {
    const seenInRun = new Set<string>();
    for (const row of run.journal) {
      if (row.tool === 'none') continue;
      let tally = tallies.get(row.tool);
      if (!tally) {
        tally = emptyToolTally();
        tallies.set(row.tool, tally);
      }
      tally[row.outcome] += 1;
      if (row.outcome === 'ok' && row.sideEffect === 'mutation') {
        tally.provenMutations += 1;
      }
      if (!seenInRun.has(row.tool)) {
        seenInRun.add(row.tool);
        tally.runs += 1;
      }
    }
  }
  const rows = [...tallies.entries()].map(([tool, tally]) => {
    const calls = tally.ok + tally.rejected + tally.failed + tally.skipped;
    return Object.freeze({
      tool,
      ok: tally.ok,
      rejected: tally.rejected,
      failed: tally.failed,
      skipped: tally.skipped,
      calls,
      provenMutations: tally.provenMutations,
      runs: tally.runs,
      okShareBp: shareBp(tally.ok, calls),
    });
  });
  rows.sort(
    (left, right) =>
      right.calls - left.calls || compareCodes(left.tool, right.tool),
  );
  return Object.freeze(rows);
}

function buildStopReasons(
  runs: readonly DecodedRunV1[],
): readonly AgentRunInsightsStopReasonV1[] {
  const occurrences = new Map<AgentRunStopReasonCodeV1, number>();
  const runCounts = new Map<AgentRunStopReasonCodeV1, number>();
  let total = 0;
  for (const run of runs) {
    const seenInRun = new Set<AgentRunStopReasonCodeV1>();
    for (const row of run.journal) {
      if (row.errorCode === null) continue;
      occurrences.set(row.errorCode, (occurrences.get(row.errorCode) ?? 0) + 1);
      total += 1;
      if (!seenInRun.has(row.errorCode)) {
        seenInRun.add(row.errorCode);
        runCounts.set(row.errorCode, (runCounts.get(row.errorCode) ?? 0) + 1);
      }
    }
  }
  const rows = [...occurrences.entries()].map(([errorCode, count]) =>
    Object.freeze({
      errorCode,
      label: AGENT_RUN_STOP_REASON_LABELS[errorCode],
      occurrences: count,
      runs: runCounts.get(errorCode) ?? 0,
      shareBp: shareBp(count, total),
    }),
  );
  rows.sort(
    (left, right) =>
      right.occurrences - left.occurrences ||
      compareCodes(left.errorCode, right.errorCode),
  );
  return Object.freeze(rows);
}

function buildEffort(runs: readonly DecodedRunV1[]): AgentRunInsightsEffortV1 {
  const turnValues = runs.map((run) => run.turns).sort((left, right) => left - right);
  const totalTurns = turnValues.reduce((sum, value) => sum + value, 0);
  const totalProven = runs.reduce((sum, run) => sum + run.provenMutations, 0);
  const totalVisual = runs.reduce((sum, run) => sum + run.visualObservations, 0);

  let medianTurnsScaled = 0;
  if (turnValues.length > 0) {
    const middle = turnValues.length >> 1;
    medianTurnsScaled =
      turnValues.length % 2 === 1
        ? turnValues[middle]! * AGENT_RUN_INSIGHTS_FIXED_POINT_SCALE
        : roundedDiv(
            (turnValues[middle - 1]! + turnValues[middle]!) *
              AGENT_RUN_INSIGHTS_FIXED_POINT_SCALE,
            2,
          );
  }

  const histogram: AgentRunInsightsTurnBucketV1[] = [];
  for (let turns = 1; turns <= MAX_AGENT_TURNS; turns += 1) {
    histogram.push(
      Object.freeze({
        turns,
        runs: runs.filter((run) => run.turns === turns).length,
      }),
    );
  }

  return Object.freeze({
    meanTurnsScaled: scaledMean(totalTurns, runs.length),
    medianTurnsScaled,
    meanProvenMutationsScaled: scaledMean(totalProven, runs.length),
    meanVisualObservationsScaled: scaledMean(totalVisual, runs.length),
    totalProvenMutations: totalProven,
    turnHistogram: Object.freeze(histogram),
    runsWithoutTurns: runs.filter((run) => run.turns === 0).length,
    runsAtTurnBudget: runs.filter(
      (run) => run.turns > 0 && run.turns === run.maxTurns,
    ).length,
  });
}

/** Per-run mean latency for runs that actually dispatched provider requests. */
function providerMeanLatencies(runs: readonly DecodedRunV1[]): readonly number[] {
  const means: number[] = [];
  for (const run of runs) {
    if (run.providerRequestCount === 0) continue;
    means.push(roundedDiv(run.providerTotalLatencyMs, run.providerRequestCount));
  }
  return means;
}

function buildLatency(
  runs: readonly DecodedRunV1[],
  means: readonly number[],
): AgentRunInsightsLatencyV1 {
  const withRequests = runs.filter((run) => run.providerRequestCount > 0);
  const worst = withRequests.reduce(
    (highest, run) => Math.max(highest, run.providerMaxLatencyMs),
    0,
  );
  return Object.freeze({
    runsWithProviderRequests: withRequests.length,
    runsWithoutProviderRequests: runs.length - withRequests.length,
    meanOfRunMeanLatencyMs:
      means.length === 0
        ? null
        : roundedDiv(
            means.reduce((sum, value) => sum + value, 0),
            means.length,
          ),
    worstMaxLatencyMs: withRequests.length === 0 ? null : worst,
  });
}

/* -------------------------------------------------------------------------
 * Observations
 * ---------------------------------------------------------------------- */

function observation(
  code: AgentRunInsightsObservationCodeV1,
  text: string,
  sampleSize: number,
  options: { tool?: string; shareBp?: number } = {},
): AgentRunInsightsObservationV1 {
  return Object.freeze({
    code,
    text,
    tool: options.tool ?? null,
    shareBp: options.shareBp ?? null,
    sampleSize,
  });
}

function plural(count: number, singular: string, pluralWord: string): string {
  return count === 1 ? singular : pluralWord;
}

/** Renders a basis-point share as a whole-percent string without float math. */
function percentText(value: number): string {
  return `${roundedDiv(value, 100).toString()}%`;
}

/**
 * The closed observation set, emitted in a fixed priority order and truncated
 * to {@link MAX_AGENT_RUN_INSIGHTS_OBSERVATIONS}. Every branch is gated on an
 * explicit threshold and a minimum sample. Nothing here recommends an action,
 * predicts a future run, or touches a safety setting.
 */
function buildObservations(
  runs: readonly DecodedRunV1[],
  toneDistribution: readonly AgentRunInsightsToneCountV1[],
  tools: readonly AgentRunInsightsToolRowV1[],
  stopReasons: readonly AgentRunInsightsStopReasonV1[],
  effort: AgentRunInsightsEffortV1,
  latency: AgentRunInsightsLatencyV1,
): readonly AgentRunInsightsObservationV1[] {
  if (runs.length === 0) {
    return Object.freeze([
      observation(
        'no-finished-runs',
        'No finished runs are stored on this device yet.',
        0,
      ),
    ]);
  }
  if (runs.length < MIN_AGENT_RUN_INSIGHTS_RUN_SAMPLE) {
    return Object.freeze([
      observation(
        'sample-too-small',
        `Only ${runs.length.toString()} finished ${plural(runs.length, 'run is', 'runs are')} stored; summary observations start at ${MIN_AGENT_RUN_INSIGHTS_RUN_SAMPLE.toString()}.`,
        runs.length,
      ),
    ]);
  }

  const found: AgentRunInsightsObservationV1[] = [];
  const completed =
    toneDistribution.find((row) => row.tone === 'completed')?.runs ?? 0;
  const attention =
    toneDistribution.find((row) => row.tone === 'attention')?.runs ?? 0;

  if (completed === runs.length) {
    found.push(
      observation(
        'all-runs-completed',
        `All ${runs.length.toString()} stored runs ended as completed.`,
        runs.length,
        { shareBp: AGENT_RUN_INSIGHTS_BASIS_POINTS },
      ),
    );
  }
  if (attention > 0) {
    const share = shareBp(attention, runs.length);
    found.push(
      observation(
        'attention-runs-present',
        `${attention.toString()} of ${runs.length.toString()} stored runs (${percentText(share)}) ended in a state that needs attention.`,
        runs.length,
        { shareBp: share },
      ),
    );
  }
  if (effort.totalProvenMutations === 0) {
    found.push(
      observation(
        'no-proven-mutations',
        `None of the ${runs.length.toString()} stored runs proved an edit with revision evidence.`,
        runs.length,
        { shareBp: 0 },
      ),
    );
  }
  const pressureShare = shareBp(effort.runsAtTurnBudget, runs.length);
  if (pressureShare >= AGENT_RUN_INSIGHTS_TURN_PRESSURE_SHARE_BP) {
    found.push(
      observation(
        'turn-budget-pressure',
        `${effort.runsAtTurnBudget.toString()} of ${runs.length.toString()} stored runs (${percentText(pressureShare)}) used every turn their budget allowed.`,
        runs.length,
        { shareBp: pressureShare },
      ),
    );
  }
  const totalStops = stopReasons.reduce((sum, row) => sum + row.occurrences, 0);
  const topStop = stopReasons[0];
  if (
    topStop &&
    totalStops >= MIN_AGENT_RUN_INSIGHTS_STOP_SAMPLE &&
    topStop.shareBp >= AGENT_RUN_INSIGHTS_DOMINANT_STOP_SHARE_BP
  ) {
    found.push(
      observation(
        'dominant-stop-reason',
        `"${topStop.label}" accounts for ${topStop.occurrences.toString()} of ${totalStops.toString()} recorded stop reasons (${percentText(topStop.shareBp)}).`,
        totalStops,
        { shareBp: topStop.shareBp },
      ),
    );
  }

  const sampledTools = tools.filter(
    (row) => row.calls >= MIN_AGENT_RUN_INSIGHTS_TOOL_SAMPLE,
  );
  for (const row of sampledTools) {
    if (row.ok === row.calls) {
      found.push(
        observation(
          'tool-always-succeeded',
          `${row.tool} succeeded in all ${row.calls.toString()} of its recorded calls.`,
          row.calls,
          { tool: row.tool, shareBp: AGENT_RUN_INSIGHTS_BASIS_POINTS },
        ),
      );
    }
  }
  for (const row of sampledTools) {
    const share = shareBp(row.rejected, row.calls);
    if (share >= AGENT_RUN_INSIGHTS_TOOL_CONCERN_SHARE_BP) {
      found.push(
        observation(
          'tool-often-refused',
          `${row.tool} was refused locally in ${row.rejected.toString()} of ${row.calls.toString()} recorded calls (${percentText(share)}).`,
          row.calls,
          { tool: row.tool, shareBp: share },
        ),
      );
    }
  }
  for (const row of sampledTools) {
    const share = shareBp(row.failed, row.calls);
    if (share >= AGENT_RUN_INSIGHTS_TOOL_CONCERN_SHARE_BP) {
      found.push(
        observation(
          'tool-often-failed',
          `${row.tool} failed in ${row.failed.toString()} of ${row.calls.toString()} recorded calls (${percentText(share)}).`,
          row.calls,
          { tool: row.tool, shareBp: share },
        ),
      );
    }
  }
  if (latency.runsWithoutProviderRequests > 0) {
    const count = latency.runsWithoutProviderRequests;
    found.push(
      observation(
        'provider-free-runs-present',
        `${count.toString()} stored ${plural(count, 'run', 'runs')} recorded no provider request; ${plural(count, 'it is', 'they are')} excluded from the latency figures.`,
        runs.length,
        { shareBp: shareBp(count, runs.length) },
      ),
    );
  }

  return Object.freeze(found.slice(0, MAX_AGENT_RUN_INSIGHTS_OBSERVATIONS));
}

/* -------------------------------------------------------------------------
 * Entry point
 * ---------------------------------------------------------------------- */

/**
 * Aggregates stored run-history entries into a frozen insights view-model.
 *
 * Entries may be supplied in any order; the result is ordered oldest→newest
 * internally and is therefore order-independent and repeatable. Nothing is
 * read from `goalText`, nothing is persisted, and nothing leaves the browser.
 */
export function buildAgentRunInsightsV1(
  entries: readonly AgentRunHistoryEntryV1[],
): AgentRunInsightsV1 {
  const decoded: DecodedRunV1[] = [];
  let excludedEntries = 0;
  const source = Array.isArray(entries) ? entries : [];
  for (const entry of source) {
    const run = readEntry(entry);
    if (run) decoded.push(run);
    else excludedEntries += 1;
  }

  decoded.sort(
    (left, right) =>
      left.endedAt - right.endedAt || compareCodes(left.id, right.id),
  );
  const ignoredBeyondCap = Math.max(
    0,
    decoded.length - MAX_AGENT_RUN_INSIGHTS_ENTRIES,
  );
  // Retain the newest window, matching the store's own eviction order.
  const runs: readonly DecodedRunV1[] = Object.freeze(
    decoded.slice(ignoredBeyondCap),
  );

  const toneDistribution = buildToneDistribution(runs);
  const statusDistribution = buildStatusDistribution(runs);
  const tools = buildToolRows(runs);
  const stopReasons = buildStopReasons(runs);
  const effort = buildEffort(runs);
  const means = providerMeanLatencies(runs);
  const latency = buildLatency(runs, means);

  return Object.freeze({
    version: AGENT_RUN_INSIGHTS_VERSION,
    runsAnalyzed: runs.length,
    excludedEntries,
    ignoredBeyondCap,
    toneDistribution,
    statusDistribution,
    tools,
    stopReasons,
    effort,
    latency,
    expectations: buildExpectations(runs),
    trend: Object.freeze({
      turnsPerRun: Object.freeze(runs.map((run) => run.turns)),
      providerMeanLatencyMs: Object.freeze(means.slice()),
    }),
    observations: buildObservations(
      runs,
      toneDistribution,
      tools,
      stopReasons,
      effort,
      latency,
    ),
  });
}

/** Formats a fixed-point mean/median for display without float arithmetic. */
export function formatAgentRunInsightsScaled(value: number): string {
  const whole = Math.floor(value / AGENT_RUN_INSIGHTS_FIXED_POINT_SCALE);
  const fraction = value - whole * AGENT_RUN_INSIGHTS_FIXED_POINT_SCALE;
  return `${whole.toString()}.${fraction.toString().padStart(2, '0')}`;
}
