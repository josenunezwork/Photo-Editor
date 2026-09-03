/**
 * Agent Run comparison — a pure A/B projection over two stored history entries.
 *
 * People retry goals. This module answers "how did attempt 2 differ from
 * attempt 1?" without anyone having to open two JSON receipts side by side. It
 * reads **only** the stored, privacy-redacted receipt plus the bounded
 * telemetry summary of each {@link AgentRunHistoryEntryV1}, and returns one
 * frozen {@link AgentRunComparisonV1} view-model. There is no DOM, no React,
 * no I/O, and no clock: identical inputs always produce an identical result.
 *
 * ## Privacy
 * The stored `goalText` is **never read here**. The entry shape is validated
 * exactly (so an entry missing the field fails closed), but the field's value
 * is never inspected, copied into the view-model, or returned. A caller that
 * wants to *display* the user's own goal alongside a comparison must pass that
 * text to the UI itself; this module works on receipt + telemetry only.
 *
 * Nothing produced here is persisted, and nothing here is added to
 * `AgentRunReceiptV1` — the receipt's redaction is untouched. The comparison
 * lives in memory for as long as the dialog that rendered it.
 *
 * ## What a verdict does and does not mean
 * Direction is **not universal**, so it is encoded per axis and never inferred:
 *
 * - a terminal status is categorical; two runs either ended the same way or
 *   they did not, and "better" is not a thing a status code can be;
 * - fewer turns is cheaper only between two runs that both *completed* —
 *   finishing early because the run gave up is not an improvement;
 * - mutation, visual-observation, elapsed, and provider-request counts are
 *   cheaper-is-cheaper only when both runs reached the **same** terminal
 *   status; across different outcomes they are not comparable at all, because
 *   more edits is not inherently better *or* worse;
 * - provider latency describes how fast the provider answered on this device.
 *   It needs at least one settled request on both sides, and it says nothing
 *   about the quality of either run.
 *
 * Inspection metrics carry a signed basis-point delta and **no verdict**: this
 * module will not claim that more contrast or less noise is an improvement.
 *
 * ## What this comparison cannot establish
 * Receipts carry no document identity. Two entries may well come from two
 * different images, and nothing stored can prove otherwise. Every comparison
 * therefore carries the `no-document-identity` caveat: it compares the *shape
 * of two runs*, not two versions of the same picture.
 */
import {
  AGENT_TOOL_NAMES,
  AGENT_RUN_ID_PATTERN,
  AGENT_RUN_STATUS_CODE_PATTERN,
  MAX_AGENT_JOURNAL_ENTRIES,
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  type AgentJournalKindV1,
  type AgentJournalOutcomeV1,
  type AgentSideEffectV1,
} from '@/lib/automation/agent/agentRunProtocol';
import { AGENT_RUN_RECEIPT_VERSION } from './agentRunReceipt';
import { parseAgentRunTelemetrySummaryV1 } from './agentRunTelemetry';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/index';
import type { AgentRunHistoryEntryV1 } from './agentRunHistoryStore';
import { AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES } from './agentRunHistoryEntryNames';

export const AGENT_RUN_COMPARISON_VERSION = 'agent-run-comparison-v1' as const;

/**
 * Cell bound for the journal alignment table (`(left + 1) × (right + 1)`).
 * The receipt grammar caps a journal at {@link MAX_AGENT_JOURNAL_ENTRIES} (24)
 * entries, so a protocol-valid pair needs at most 625 cells and always aligns;
 * the bound is defence in depth, and callers may lower it explicitly. Exceeding
 * it degrades the alignment to `not-comparable` — it never truncates.
 */
export const MAX_AGENT_RUN_COMPARISON_ALIGNMENT_CELLS = 1_024;

/** Flattened basis-point metric keys admitted from one inspection. */
export const MAX_AGENT_RUN_COMPARISON_METRIC_KEYS = 32;

/** Inspections retained per receipt (mirrors the receipt grammar's own bound). */
const MAX_RECEIPT_INSPECTIONS = 4;

/** Keys admitted from one metric record (the receipt grammar allows at most 7). */
const MAX_METRIC_RECORD_KEYS = 8;

/** Inspection metric values are basis-point integers, exactly as emitted. */
const MAX_METRIC_BASIS_POINTS = 10_000;

/** The one inspection scope that describes the whole image. */
const WHOLE_IMAGE_INSPECTION_SCOPE = 'document';

/** The single terminal status that means the run reached its goal. */
const COMPLETED_TERMINAL_STATUS = 'agent-completed';

const METRIC_KEY = /^[A-Za-z][A-Za-z0-9]*$/;

// The closed journal grammars below mirror `agentRunReceipt.ts`, which remains
// their authority; they are repeated here because that module keeps them
// private and this module must refuse an unknown enum value rather than guess.
const JOURNAL_KINDS: ReadonlySet<string> = new Set<AgentJournalKindV1>([
  'observation',
  'tool-call',
  'proposal',
  'execution',
  'validation',
]);
const JOURNAL_TOOLS: ReadonlySet<string> = new Set<string>(['none', ...AGENT_TOOL_NAMES]);
const JOURNAL_OUTCOMES: ReadonlySet<string> = new Set<AgentJournalOutcomeV1>([
  'ok',
  'rejected',
  'failed',
  'skipped',
]);
const JOURNAL_SIDE_EFFECTS: ReadonlySet<string> = new Set<AgentSideEffectV1>([
  'none',
  'visual-observation',
  'mutation',
  'local-region-review',
]);
const JOURNAL_SUMMARY_CODES: ReadonlySet<string> = new Set([
  'observed',
  'proposed',
  'executed',
  'validated',
  'review-required',
  'no-safe-action',
  // ADR 0026. Omitting this made every repaired run compare as
  // `not-comparable`, silently excluding the runs with the most to compare.
  'repair-attempt-reverted',
]);
const JOURNAL_ERROR_CODES: ReadonlySet<string> = new Set([
  'invalid-observation',
  'budget-exhausted',
  'validation-failed',
  'execution-failed',
  'capability-gap',
]);

/* ------------------------------------------------------------------ axes -- */

export type AgentRunComparisonAxisId =
  | 'terminal-status'
  | 'turns-used'
  | 'proven-mutations'
  | 'mutation-authority-consumed'
  | 'visual-observations'
  | 'elapsed-ms'
  | 'provider-request-count'
  | 'mean-provider-latency-ms'
  | 'max-provider-latency-ms';

export type AgentRunComparisonVerdict =
  | 'left-better'
  | 'right-better'
  | 'equal'
  | 'not-comparable';

/** How an axis' numbers should be rendered. Never a unit-free bare integer. */
export type AgentRunComparisonAxisUnit = 'status-code' | 'count' | 'milliseconds';

/** The explicit, per-axis direction rule. There is no default. */
export type AgentRunComparisonDirectionRule =
  /** Categorical: same code → `equal`, otherwise `not-comparable`. */
  | 'categorical'
  /** Lower is cheaper, but only between two runs that both completed. */
  | 'lower-when-both-completed'
  /** Lower is cheaper, but only between two runs with the same terminal status. */
  | 'lower-when-same-terminal-status'
  /** Lower is faster, but only when both runs settled a provider request. */
  | 'lower-when-provider-sampled';

/** Why an axis' verdict is what it is. Closed set; one copy string each. */
export type AgentRunComparisonVerdictReason =
  | 'same-terminal-status'
  | 'different-terminal-status'
  | 'identical-value'
  | 'lower-is-cheaper'
  | 'lower-is-faster'
  | 'needs-two-completed-runs'
  | 'needs-same-terminal-status'
  | 'needs-a-settled-provider-request';

export interface AgentRunComparisonAxisRowV1 {
  readonly axis: AgentRunComparisonAxisId;
  readonly label: string;
  readonly unit: AgentRunComparisonAxisUnit;
  readonly directionRule: AgentRunComparisonDirectionRule;
  /** Numeric value, or `null` on a categorical axis / an unsampled measure. */
  readonly left: number | null;
  readonly right: number | null;
  /** Status code on a categorical axis; `null` on every numeric axis. */
  readonly leftCode: string | null;
  readonly rightCode: string | null;
  /** `right - left`, or `null` when either side has no number. */
  readonly delta: number | null;
  readonly verdict: AgentRunComparisonVerdict;
  readonly verdictReason: AgentRunComparisonVerdictReason;
  /** Local, enum-driven copy explaining what this axis measures. */
  readonly meaning: string;
}

/** Local display copy per axis. Enum-driven; never model text. */
export const AGENT_RUN_COMPARISON_AXIS_COPY: Readonly<
  Record<AgentRunComparisonAxisId, Readonly<{ label: string; meaning: string }>>
> = Object.freeze({
  'terminal-status': Object.freeze({
    label: 'Terminal status',
    meaning:
      'How each run ended. A status code is not a score, so two runs are either the same here or simply not comparable.',
  }),
  'turns-used': Object.freeze({
    label: 'Turns used',
    meaning:
      'Provider turns the run consumed. Fewer turns is cheaper only when both runs actually completed; a run that stopped early did not win.',
  }),
  'proven-mutations': Object.freeze({
    label: 'Proven edits',
    meaning:
      'Edits that committed with revision evidence. Comparable only between runs that ended the same way, and even then it measures change, not quality.',
  }),
  'mutation-authority-consumed': Object.freeze({
    label: 'Mutation authority consumed',
    meaning:
      'Mutation-authority units spent, including attempts that did not commit. Comparable only between runs that ended the same way.',
  }),
  'visual-observations': Object.freeze({
    label: 'Visual observations',
    meaning:
      'Visual checks the run required. Comparable only between runs that ended the same way; fewer checks is less interruption, not more correctness.',
  }),
  'elapsed-ms': Object.freeze({
    label: 'Elapsed time',
    meaning:
      'Wall-clock duration measured on this device. Comparable only between runs that ended the same way. It is a duration, never a cost or a price.',
  }),
  'provider-request-count': Object.freeze({
    label: 'Provider requests',
    meaning:
      'Settled provider requests. Comparable only between runs that ended the same way. It is a request count, never a cost or a price.',
  }),
  'mean-provider-latency-ms': Object.freeze({
    label: 'Mean provider latency',
    meaning:
      'Average time a settled provider request took on this device. It describes responsiveness here and now, not the quality of either run.',
  }),
  'max-provider-latency-ms': Object.freeze({
    label: 'Slowest provider request',
    meaning:
      'The slowest settled provider request on this device. It describes responsiveness here and now, not the quality of either run.',
  }),
});

/** Local display copy per verdict reason. */
export const AGENT_RUN_COMPARISON_REASON_COPY: Readonly<
  Record<AgentRunComparisonVerdictReason, string>
> = Object.freeze({
  'same-terminal-status': 'Both runs ended with the same status.',
  'different-terminal-status':
    'The runs ended differently, so there is nothing to rank here.',
  'identical-value': 'Both runs recorded the same value.',
  'lower-is-cheaper': 'Both runs ended the same way, so the lower figure is the cheaper one.',
  'lower-is-faster': 'The lower figure is the faster provider response on this device.',
  'needs-two-completed-runs':
    'Only compared between two completed runs; ending early is not an improvement.',
  'needs-same-terminal-status':
    'Only compared between runs that ended the same way; more or fewer edits is not inherently better.',
  'needs-a-settled-provider-request':
    'At least one settled provider request is needed on both sides.',
});

/** Local display copy per verdict. Colour is never the only signal. */
export const AGENT_RUN_COMPARISON_VERDICT_COPY: Readonly<
  Record<AgentRunComparisonVerdict, string>
> = Object.freeze({
  'left-better': 'Left is cheaper',
  'right-better': 'Right is cheaper',
  equal: 'Same',
  'not-comparable': 'Not comparable',
});

interface AxisRule {
  readonly axis: AgentRunComparisonAxisId;
  readonly unit: AgentRunComparisonAxisUnit;
  readonly directionRule: AgentRunComparisonDirectionRule;
}

/** Axis order is part of the contract: the view-model renders it as given. */
const AXIS_RULES: readonly AxisRule[] = Object.freeze([
  Object.freeze({ axis: 'terminal-status', unit: 'status-code', directionRule: 'categorical' } as const),
  Object.freeze({ axis: 'turns-used', unit: 'count', directionRule: 'lower-when-both-completed' } as const),
  Object.freeze({ axis: 'proven-mutations', unit: 'count', directionRule: 'lower-when-same-terminal-status' } as const),
  Object.freeze({ axis: 'mutation-authority-consumed', unit: 'count', directionRule: 'lower-when-same-terminal-status' } as const),
  Object.freeze({ axis: 'visual-observations', unit: 'count', directionRule: 'lower-when-same-terminal-status' } as const),
  Object.freeze({ axis: 'elapsed-ms', unit: 'milliseconds', directionRule: 'lower-when-same-terminal-status' } as const),
  Object.freeze({ axis: 'provider-request-count', unit: 'count', directionRule: 'lower-when-same-terminal-status' } as const),
  Object.freeze({ axis: 'mean-provider-latency-ms', unit: 'milliseconds', directionRule: 'lower-when-provider-sampled' } as const),
  Object.freeze({ axis: 'max-provider-latency-ms', unit: 'milliseconds', directionRule: 'lower-when-provider-sampled' } as const),
]);

/* -------------------------------------------------------------- journal -- */

export type AgentRunComparisonJournalRowKind = 'same' | 'changed' | 'only-left' | 'only-right';

/** The difference an aligned pair reports. Closed set. */
export type AgentRunComparisonJournalDifference = 'outcome' | 'error-code';

export interface AgentRunComparisonJournalKeyV1 {
  readonly turn: number;
  readonly tool: string;
  readonly sideEffect: AgentSideEffectV1;
}

export interface AgentRunComparisonJournalSideV1 {
  readonly kind: AgentJournalKindV1;
  readonly outcome: AgentJournalOutcomeV1;
  readonly summaryCode: string;
  readonly errorCode: string | null;
}

export interface AgentRunComparisonJournalRowV1 {
  readonly kind: AgentRunComparisonJournalRowKind;
  readonly key: AgentRunComparisonJournalKeyV1;
  readonly left: AgentRunComparisonJournalSideV1 | null;
  readonly right: AgentRunComparisonJournalSideV1 | null;
  /** Non-empty only when `kind` is `changed`; sorted, deduplicated. */
  readonly differences: readonly AgentRunComparisonJournalDifference[];
}

export interface AgentRunComparisonJournalCountsV1 {
  readonly same: number;
  readonly changed: number;
  readonly onlyLeft: number;
  readonly onlyRight: number;
}

export type AgentRunComparisonJournalV1 =
  | {
      readonly status: 'aligned';
      readonly rows: readonly AgentRunComparisonJournalRowV1[];
      readonly counts: AgentRunComparisonJournalCountsV1;
    }
  | {
      readonly status: 'not-comparable';
      readonly reason: 'alignment-cell-cap-exceeded';
      readonly cells: number;
      readonly maxCells: number;
    };

/* ----------------------------------------------------------- inspection -- */

export interface AgentRunComparisonMetricRowV1 {
  /** Flattened metric path, e.g. `luminance.p50`. Always a local label. */
  readonly key: string;
  readonly leftBps: number;
  readonly rightBps: number;
  /** `rightBps - leftBps`. Signed basis points; no direction is implied. */
  readonly deltaBps: number;
}

export type AgentRunComparisonInspectionV1 =
  | {
      readonly status: 'compared';
      readonly leftSampleCount: number;
      readonly rightSampleCount: number;
      readonly metrics: readonly AgentRunComparisonMetricRowV1[];
      /** Metric keys present on exactly one side. Skipped, never interpolated. */
      readonly skippedKeys: readonly string[];
    }
  | {
      readonly status: 'unavailable';
      readonly reason:
        | 'no-whole-image-inspection'
        | 'metric-key-cap-exceeded'
        | 'no-shared-metrics';
    };

/* -------------------------------------------------------------- caveats -- */

export type AgentRunComparisonCaveatCode =
  | 'no-document-identity'
  | 'different-terminal-status'
  | 'journal-alignment-capped'
  | 'no-shared-inspection-metrics';

export const AGENT_RUN_COMPARISON_CAVEAT_COPY: Readonly<
  Record<AgentRunComparisonCaveatCode, string>
> = Object.freeze({
  'no-document-identity':
    'Run receipts carry no document identity. This compares the shape of two runs — it cannot show that they worked on the same image.',
  'different-terminal-status':
    'These runs ended differently, so most cost figures below are reported without a verdict.',
  'journal-alignment-capped':
    'These journals are too long to align within this comparison’s bound, so their steps are not paired.',
  'no-shared-inspection-metrics':
    'The two runs share no whole-image inspection metric, so no metric delta is shown.',
});

/* --------------------------------------------------------------- result -- */

export interface AgentRunComparisonV1 {
  readonly version: typeof AGENT_RUN_COMPARISON_VERSION;
  /** Local run ids, used only to label the two columns. */
  readonly leftId: string;
  readonly rightId: string;
  readonly axes: readonly AgentRunComparisonAxisRowV1[];
  readonly journal: AgentRunComparisonJournalV1;
  readonly inspection: AgentRunComparisonInspectionV1;
  readonly caveats: readonly AgentRunComparisonCaveatCode[];
}

/** Why two entries cannot be compared at all. Closed set; one copy string each. */
export type AgentRunComparisonRefusalCode =
  | 'entry-schema-version-mismatch'
  | 'receipt-version-mismatch'
  | 'undecodable-left-entry'
  | 'undecodable-right-entry'
  | 'same-entry';

export const AGENT_RUN_COMPARISON_REFUSAL_COPY: Readonly<
  Record<AgentRunComparisonRefusalCode, string>
> = Object.freeze({
  'entry-schema-version-mismatch':
    'One of these stored runs uses a history format this comparison does not read.',
  'receipt-version-mismatch':
    'One of these stored runs carries a receipt format this comparison does not read.',
  'undecodable-left-entry': 'The first stored run could not be read as bounded local data.',
  'undecodable-right-entry': 'The second stored run could not be read as bounded local data.',
  'same-entry': 'These are the same stored run. Choose two different runs to compare.',
});

export type AgentRunComparisonResultV1 =
  | { readonly status: 'compared'; readonly comparison: AgentRunComparisonV1 }
  | { readonly status: 'not-comparable'; readonly reason: AgentRunComparisonRefusalCode };

export interface AgentRunComparisonOptions {
  /**
   * Cell bound for the journal alignment table. Defaults to
   * {@link MAX_AGENT_RUN_COMPARISON_ALIGNMENT_CELLS}. Lowering it only ever
   * degrades the alignment row to `not-comparable`; it never truncates a
   * journal or changes any other part of the comparison.
   */
  readonly maxAlignmentCells?: number;
}

/* --------------------------------------------------------------- decode -- */

interface DecodedJournalEntry {
  readonly turn: number;
  readonly kind: AgentJournalKindV1;
  readonly tool: string;
  readonly outcome: AgentJournalOutcomeV1;
  readonly sideEffect: AgentSideEffectV1;
  readonly summaryCode: string;
  readonly errorCode: string | null;
}

interface DecodedMetric {
  readonly key: string;
  readonly bps: number;
}

interface DecodedInspection {
  readonly sampleCount: number;
  /** Flattened, key-sorted metrics, or `null` when the key cap was exceeded. */
  readonly metrics: readonly DecodedMetric[] | null;
}

interface DecodedRun {
  readonly id: string;
  readonly terminalStatus: string;
  readonly turns: number;
  readonly provenMutations: number;
  readonly mutationAuthorityConsumed: number;
  readonly visualObservations: number;
  readonly elapsedMs: number;
  readonly providerRequestCount: number;
  readonly providerTotalLatencyMs: number;
  readonly providerMaxLatencyMs: number;
  readonly journal: readonly DecodedJournalEntry[];
  /** The run's last whole-image inspection, or `null` when it made none. */
  readonly inspection: DecodedInspection | null;
}

type DecodeFailureCode =
  | 'entry-schema-version-mismatch'
  | 'receipt-version-mismatch'
  | 'undecodable-entry';

type DecodeOutcome =
  | { readonly ok: true; readonly run: DecodedRun }
  | { readonly ok: false; readonly code: DecodeFailureCode };

function failure(code: DecodeFailureCode): DecodeOutcome {
  return { ok: false, code };
}

function integer(value: unknown, minimum: number, maximum: number): number | null {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
    ? value
    : null;
}

/**
 * Descriptor-validated open record for a metric bag, whose key set is not
 * known ahead of time. It mirrors `readExactDataRecord`'s discipline — no
 * accessors, no symbols, no foreign prototypes — and bounds the key count.
 */
function readMetricRecord(value: unknown): readonly (readonly [string, unknown])[] | null {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    const prototype = Object.getPrototypeOf(value);
    if (
      (prototype !== Object.prototype && prototype !== null) ||
      Object.getOwnPropertySymbols(value).length !== 0
    )
      return null;
    const names = Object.getOwnPropertyNames(value);
    if (names.length === 0 || names.length > MAX_METRIC_RECORD_KEYS) return null;
    const entries: (readonly [string, unknown])[] = [];
    for (const name of names.slice().sort()) {
      if (!METRIC_KEY.test(name)) return null;
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      if (
        !descriptor ||
        !descriptor.enumerable ||
        !Object.prototype.hasOwnProperty.call(descriptor, 'value')
      )
        return null;
      entries.push(Object.freeze([name, descriptor.value] as const));
    }
    return Object.freeze(entries);
  } catch {
    return null;
  }
}

/**
 * Flattens one inspection's metric bag into key-sorted basis-point pairs,
 * joining a nested group with a dot (`luminance.p50`). Returns `'overflow'`
 * when the flattened key count exceeds
 * {@link MAX_AGENT_RUN_COMPARISON_METRIC_KEYS}, and `null` when any value is
 * not a basis-point integer at depth 0 or 1.
 */
function flattenMetrics(value: unknown): readonly DecodedMetric[] | 'overflow' | null {
  const top = readMetricRecord(value);
  if (!top) return null;
  const flattened: DecodedMetric[] = [];
  for (const [key, child] of top) {
    const scalar = integer(child, 0, MAX_METRIC_BASIS_POINTS);
    if (scalar !== null) {
      flattened.push(Object.freeze({ key, bps: scalar }));
      continue;
    }
    const nested = readMetricRecord(child);
    if (!nested) return null;
    for (const [childKey, leaf] of nested) {
      const leafValue = integer(leaf, 0, MAX_METRIC_BASIS_POINTS);
      if (leafValue === null) return null;
      flattened.push(Object.freeze({ key: `${key}.${childKey}`, bps: leafValue }));
    }
  }
  if (flattened.length > MAX_AGENT_RUN_COMPARISON_METRIC_KEYS) return 'overflow';
  flattened.sort((left, right) => left.key.localeCompare(right.key));
  return Object.freeze(flattened);
}

function decodeJournal(value: unknown): readonly DecodedJournalEntry[] | null {
  const rows = readDenseDataArray(value, MAX_AGENT_JOURNAL_ENTRIES);
  if (!rows) return null;
  const decoded: DecodedJournalEntry[] = [];
  for (const row of rows) {
    const entry = readExactDataRecord(row, {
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
    if (!entry) return null;
    const turn = integer(entry.turn, 1, MAX_AGENT_TURNS);
    if (
      turn === null ||
      integer(entry.revisionBefore, 0, 2 ** 31 - 1) === null ||
      integer(entry.revisionAfter, 0, 2 ** 31 - 1) === null ||
      typeof entry.kind !== 'string' ||
      !JOURNAL_KINDS.has(entry.kind) ||
      typeof entry.tool !== 'string' ||
      !JOURNAL_TOOLS.has(entry.tool) ||
      typeof entry.outcome !== 'string' ||
      !JOURNAL_OUTCOMES.has(entry.outcome) ||
      typeof entry.sideEffect !== 'string' ||
      !JOURNAL_SIDE_EFFECTS.has(entry.sideEffect) ||
      typeof entry.summaryCode !== 'string' ||
      !JOURNAL_SUMMARY_CODES.has(entry.summaryCode) ||
      (entry.errorCode !== null &&
        (typeof entry.errorCode !== 'string' || !JOURNAL_ERROR_CODES.has(entry.errorCode)))
    )
      return null;
    decoded.push(
      Object.freeze({
        turn,
        kind: entry.kind as AgentJournalKindV1,
        tool: entry.tool,
        outcome: entry.outcome as AgentJournalOutcomeV1,
        sideEffect: entry.sideEffect as AgentSideEffectV1,
        summaryCode: entry.summaryCode,
        errorCode: entry.errorCode as string | null,
      }),
    );
  }
  return Object.freeze(decoded);
}

/**
 * Returns the run's **last** whole-image inspection. A run may inspect several
 * times; the last whole-image reading is the one that describes the document
 * the run left behind. Layer, selection, and rect scopes are excluded because
 * they are not whole-image and carry no comparable framing.
 */
function decodeWholeImageInspection(value: unknown): DecodedInspection | null | 'invalid' {
  const rows = readDenseDataArray(value, MAX_RECEIPT_INSPECTIONS);
  if (!rows) return 'invalid';
  let last: DecodedInspection | null = null;
  for (const row of rows) {
    const record = readExactDataRecord(row, {
      required: ['documentRevision', 'scope', 'sampleCount', 'metrics'],
    });
    if (
      !record ||
      integer(record.documentRevision, 0, 2 ** 31 - 1) === null ||
      typeof record.scope !== 'string'
    )
      return 'invalid';
    const sampleCount = integer(record.sampleCount, 0, 2 ** 31 - 1);
    if (sampleCount === null) return 'invalid';
    const metrics = flattenMetrics(record.metrics);
    if (metrics === null) return 'invalid';
    if (record.scope !== WHOLE_IMAGE_INSPECTION_SCOPE) continue;
    last = Object.freeze({
      sampleCount,
      metrics: metrics === 'overflow' ? null : metrics,
    });
  }
  return last;
}

/**
 * Fail-closed decode of the receipt + telemetry facts this comparison reads.
 * The entry's exact shape is required so a rewritten row cannot smuggle extra
 * fields in, but `goalText` is deliberately never read (see the module docs).
 */
function decodeRun(entry: AgentRunHistoryEntryV1): DecodeOutcome {
  try {
    const record = readExactDataRecord(entry, {
      required: [
        'schemaVersion',
        'id',
        'endedAt',
        'terminalStatus',
        'receipt',
        'goalText',
        'telemetry',
      ],
      // The store owns the optional-key grammar. Even fields this projection
      // does not inspect must be admitted or an exact-shape read rejects the
      // whole stored run before comparison begins.
      optional: AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES,
    });
    if (!record) return failure('undecodable-entry');
    if (record.schemaVersion !== 1) return failure('entry-schema-version-mismatch');
    const receipt = readExactDataRecord(record.receipt, {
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
      // ADR 0024 amendment: the partition remainder is operator text this
      // comparison deliberately never reads (the `goalText` rule), but the
      // exact-shape read MUST admit it or every partitioned run reports
      // `not-comparable` — the same landmine as the ADR 0026 counts below.
      // Pinned by unservedClausesReceiptParity.test.ts.
      optional: ['unservedClauses'],
    });
    if (!receipt) return failure('undecodable-entry');
    if (receipt.version !== AGENT_RUN_RECEIPT_VERSION) return failure('receipt-version-mismatch');
    const terminal = readExactDataRecord(receipt.terminal, { required: ['stage', 'status'] });
    const counts = readExactDataRecord(receipt.counts, {
      required: [
        'turns',
        'provenMutations',
        'mutationAuthorityConsumed',
        'visualObservations',
      ],
      // ADR 0026 derived counts. Optional so pre-ADR receipts still decode;
      // omitting them made every repaired run report `not-comparable`.
      optional: ['attemptsReverted', 'mutationAuthorityRefunded'],
    });
    if (!terminal || !counts) return failure('undecodable-entry');
    const turns = integer(counts.turns, 0, MAX_AGENT_TURNS);
    const provenMutations = integer(counts.provenMutations, 0, MAX_AGENT_MUTATIONS);
    const mutationAuthorityConsumed = integer(
      counts.mutationAuthorityConsumed,
      0,
      MAX_AGENT_MUTATIONS,
    );
    const visualObservations = integer(
      counts.visualObservations,
      0,
      MAX_AGENT_VISUAL_OBSERVATIONS,
    );
    const telemetry = parseAgentRunTelemetrySummaryV1(record.telemetry);
    const journal = decodeJournal(receipt.journal);
    const inspection = decodeWholeImageInspection(receipt.inspections);
    if (
      turns === null ||
      provenMutations === null ||
      mutationAuthorityConsumed === null ||
      visualObservations === null ||
      !telemetry ||
      !journal ||
      inspection === 'invalid' ||
      typeof record.id !== 'string' ||
      !AGENT_RUN_ID_PATTERN.test(record.id) ||
      typeof terminal.status !== 'string' ||
      !AGENT_RUN_STATUS_CODE_PATTERN.test(terminal.status) ||
      // The row's mirrored status must agree with the receipt it mirrors.
      record.terminalStatus !== terminal.status
    )
      return failure('undecodable-entry');
    return {
      ok: true,
      run: Object.freeze({
        id: record.id,
        terminalStatus: terminal.status,
        turns,
        provenMutations,
        mutationAuthorityConsumed,
        visualObservations,
        elapsedMs: telemetry.elapsedMs,
        providerRequestCount: telemetry.provider.requestCount,
        providerTotalLatencyMs: telemetry.provider.totalLatencyMs,
        providerMaxLatencyMs: telemetry.provider.maxLatencyMs,
        journal,
        inspection,
      }),
    };
  } catch {
    return failure('undecodable-entry');
  }
}

/* ---------------------------------------------------------------- build -- */

/** Integer mean; `null` when nothing settled, so no zero is ever implied. */
function meanLatencyMs(run: DecodedRun): number | null {
  return run.providerRequestCount === 0
    ? null
    : Math.round(run.providerTotalLatencyMs / run.providerRequestCount);
}

function maxLatencyMs(run: DecodedRun): number | null {
  return run.providerRequestCount === 0 ? null : run.providerMaxLatencyMs;
}

function axisValue(axis: AgentRunComparisonAxisId, run: DecodedRun): number | null {
  switch (axis) {
    case 'terminal-status':
      return null;
    case 'turns-used':
      return run.turns;
    case 'proven-mutations':
      return run.provenMutations;
    case 'mutation-authority-consumed':
      return run.mutationAuthorityConsumed;
    case 'visual-observations':
      return run.visualObservations;
    case 'elapsed-ms':
      return run.elapsedMs;
    case 'provider-request-count':
      return run.providerRequestCount;
    case 'mean-provider-latency-ms':
      return meanLatencyMs(run);
    case 'max-provider-latency-ms':
      return maxLatencyMs(run);
  }
}

interface AxisJudgement {
  readonly verdict: AgentRunComparisonVerdict;
  readonly verdictReason: AgentRunComparisonVerdictReason;
}

/**
 * Applies one axis' explicit direction rule. Ordering matters: an identical
 * pair reads as `equal` even when the rule's gate would otherwise refuse,
 * because "both runs recorded the same value" is a true and useful statement
 * regardless of direction.
 */
function judgeAxis(
  rule: AxisRule,
  left: DecodedRun,
  right: DecodedRun,
  leftValue: number | null,
  rightValue: number | null,
): AxisJudgement {
  const sameTerminalStatus = left.terminalStatus === right.terminalStatus;
  if (rule.directionRule === 'categorical') {
    return sameTerminalStatus
      ? { verdict: 'equal', verdictReason: 'same-terminal-status' }
      : { verdict: 'not-comparable', verdictReason: 'different-terminal-status' };
  }
  if (leftValue === null || rightValue === null) {
    return {
      verdict: 'not-comparable',
      verdictReason: 'needs-a-settled-provider-request',
    };
  }
  if (leftValue === rightValue) {
    return { verdict: 'equal', verdictReason: 'identical-value' };
  }
  if (rule.directionRule === 'lower-when-both-completed') {
    if (
      !sameTerminalStatus ||
      left.terminalStatus !== COMPLETED_TERMINAL_STATUS
    )
      return { verdict: 'not-comparable', verdictReason: 'needs-two-completed-runs' };
  } else if (rule.directionRule === 'lower-when-same-terminal-status') {
    if (!sameTerminalStatus)
      return { verdict: 'not-comparable', verdictReason: 'needs-same-terminal-status' };
  }
  return {
    verdict: leftValue < rightValue ? 'left-better' : 'right-better',
    verdictReason:
      rule.directionRule === 'lower-when-provider-sampled'
        ? 'lower-is-faster'
        : 'lower-is-cheaper',
  };
}

function buildAxisRow(
  rule: AxisRule,
  left: DecodedRun,
  right: DecodedRun,
): AgentRunComparisonAxisRowV1 {
  const leftValue = axisValue(rule.axis, left);
  const rightValue = axisValue(rule.axis, right);
  const categorical = rule.directionRule === 'categorical';
  const judgement = judgeAxis(rule, left, right, leftValue, rightValue);
  const copy = AGENT_RUN_COMPARISON_AXIS_COPY[rule.axis];
  return Object.freeze({
    axis: rule.axis,
    label: copy.label,
    unit: rule.unit,
    directionRule: rule.directionRule,
    left: leftValue,
    right: rightValue,
    leftCode: categorical ? left.terminalStatus : null,
    rightCode: categorical ? right.terminalStatus : null,
    delta: leftValue === null || rightValue === null ? null : rightValue - leftValue,
    verdict: judgement.verdict,
    verdictReason: judgement.verdictReason,
    meaning: copy.meaning,
  });
}

function journalSide(entry: DecodedJournalEntry): AgentRunComparisonJournalSideV1 {
  return Object.freeze({
    kind: entry.kind,
    outcome: entry.outcome,
    summaryCode: entry.summaryCode,
    errorCode: entry.errorCode,
  });
}

function journalKey(entry: DecodedJournalEntry): AgentRunComparisonJournalKeyV1 {
  return Object.freeze({ turn: entry.turn, tool: entry.tool, sideEffect: entry.sideEffect });
}

function sameJournalKey(left: DecodedJournalEntry, right: DecodedJournalEntry): boolean {
  return (
    left.turn === right.turn &&
    left.tool === right.tool &&
    left.sideEffect === right.sideEffect
  );
}

/**
 * Deterministic LCS alignment on the `(turn, tool, sideEffect)` key.
 *
 * The suffix table is filled bottom-up, then walked forward with a fixed
 * tie-break (prefer consuming the left journal) so the emitted row order is a
 * pure function of the two journals. The table is allocated only after the
 * cell bound is checked, so an over-long pair costs nothing.
 */
function alignJournals(
  left: readonly DecodedJournalEntry[],
  right: readonly DecodedJournalEntry[],
  maxCells: number,
): AgentRunComparisonJournalV1 {
  const cells = (left.length + 1) * (right.length + 1);
  if (cells > maxCells) {
    return Object.freeze({
      status: 'not-comparable',
      reason: 'alignment-cell-cap-exceeded',
      cells,
      maxCells,
    });
  }
  const width = right.length + 1;
  const lengths = new Int32Array(cells);
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      const leftEntry = left[i] as DecodedJournalEntry;
      const rightEntry = right[j] as DecodedJournalEntry;
      lengths[i * width + j] = sameJournalKey(leftEntry, rightEntry)
        ? (lengths[(i + 1) * width + (j + 1)] as number) + 1
        : Math.max(
            lengths[(i + 1) * width + j] as number,
            lengths[i * width + (j + 1)] as number,
          );
    }
  }
  const rows: AgentRunComparisonJournalRowV1[] = [];
  let same = 0;
  let changed = 0;
  let onlyLeft = 0;
  let onlyRight = 0;
  let i = 0;
  let j = 0;
  while (i < left.length || j < right.length) {
    const leftEntry = i < left.length ? (left[i] as DecodedJournalEntry) : null;
    const rightEntry = j < right.length ? (right[j] as DecodedJournalEntry) : null;
    if (leftEntry && rightEntry && sameJournalKey(leftEntry, rightEntry)) {
      const differences: AgentRunComparisonJournalDifference[] = [];
      if (leftEntry.outcome !== rightEntry.outcome) differences.push('outcome');
      if (leftEntry.errorCode !== rightEntry.errorCode) differences.push('error-code');
      const kind: AgentRunComparisonJournalRowKind =
        differences.length === 0 ? 'same' : 'changed';
      if (kind === 'same') same += 1;
      else changed += 1;
      rows.push(
        Object.freeze({
          kind,
          key: journalKey(leftEntry),
          left: journalSide(leftEntry),
          right: journalSide(rightEntry),
          differences: Object.freeze(differences),
        }),
      );
      i += 1;
      j += 1;
      continue;
    }
    const takeLeft =
      leftEntry !== null &&
      (rightEntry === null ||
        (lengths[(i + 1) * width + j] as number) >=
          (lengths[i * width + (j + 1)] as number));
    if (takeLeft && leftEntry) {
      onlyLeft += 1;
      rows.push(
        Object.freeze({
          kind: 'only-left',
          key: journalKey(leftEntry),
          left: journalSide(leftEntry),
          right: null,
          differences: Object.freeze([]) as readonly AgentRunComparisonJournalDifference[],
        }),
      );
      i += 1;
      continue;
    }
    if (rightEntry) {
      onlyRight += 1;
      rows.push(
        Object.freeze({
          kind: 'only-right',
          key: journalKey(rightEntry),
          left: null,
          right: journalSide(rightEntry),
          differences: Object.freeze([]) as readonly AgentRunComparisonJournalDifference[],
        }),
      );
      j += 1;
    }
  }
  return Object.freeze({
    status: 'aligned',
    rows: Object.freeze(rows),
    counts: Object.freeze({ same, changed, onlyLeft, onlyRight }),
  });
}

function compareInspections(
  left: DecodedRun,
  right: DecodedRun,
): AgentRunComparisonInspectionV1 {
  if (!left.inspection || !right.inspection) {
    return Object.freeze({ status: 'unavailable', reason: 'no-whole-image-inspection' });
  }
  const leftMetrics = left.inspection.metrics;
  const rightMetrics = right.inspection.metrics;
  if (!leftMetrics || !rightMetrics) {
    return Object.freeze({ status: 'unavailable', reason: 'metric-key-cap-exceeded' });
  }
  const rightByKey = new Map(rightMetrics.map((metric) => [metric.key, metric.bps]));
  const leftKeys = new Set(leftMetrics.map((metric) => metric.key));
  const metrics: AgentRunComparisonMetricRowV1[] = [];
  const skippedKeys: string[] = [];
  for (const metric of leftMetrics) {
    const counterpart = rightByKey.get(metric.key);
    // Metrics present on only one side are skipped, never interpolated.
    if (counterpart === undefined) {
      skippedKeys.push(metric.key);
      continue;
    }
    metrics.push(
      Object.freeze({
        key: metric.key,
        leftBps: metric.bps,
        rightBps: counterpart,
        deltaBps: counterpart - metric.bps,
      }),
    );
  }
  for (const metric of rightMetrics) {
    if (!leftKeys.has(metric.key)) skippedKeys.push(metric.key);
  }
  if (metrics.length === 0) {
    return Object.freeze({ status: 'unavailable', reason: 'no-shared-metrics' });
  }
  skippedKeys.sort((a, b) => a.localeCompare(b));
  return Object.freeze({
    status: 'compared',
    leftSampleCount: left.inspection.sampleCount,
    rightSampleCount: right.inspection.sampleCount,
    metrics: Object.freeze(metrics),
    skippedKeys: Object.freeze(skippedKeys),
  });
}

/**
 * Compares two stored Agent Runs. Returns a frozen view-model, or a coded
 * `not-comparable` refusal — never a guess, a repair, or a partial reading.
 */
export function compareAgentRuns(
  left: AgentRunHistoryEntryV1,
  right: AgentRunHistoryEntryV1,
  options: AgentRunComparisonOptions = {},
): AgentRunComparisonResultV1 {
  const decodedLeft = decodeRun(left);
  if (!decodedLeft.ok) {
    return Object.freeze({
      status: 'not-comparable',
      reason:
        decodedLeft.code === 'undecodable-entry' ? 'undecodable-left-entry' : decodedLeft.code,
    });
  }
  const decodedRight = decodeRun(right);
  if (!decodedRight.ok) {
    return Object.freeze({
      status: 'not-comparable',
      reason:
        decodedRight.code === 'undecodable-entry'
          ? 'undecodable-right-entry'
          : decodedRight.code,
    });
  }
  if (decodedLeft.run.id === decodedRight.run.id) {
    return Object.freeze({ status: 'not-comparable', reason: 'same-entry' });
  }
  const requestedCells = options.maxAlignmentCells;
  const maxAlignmentCells =
    typeof requestedCells === 'number' &&
    Number.isSafeInteger(requestedCells) &&
    requestedCells >= 0
      ? requestedCells
      : MAX_AGENT_RUN_COMPARISON_ALIGNMENT_CELLS;
  const axes = AXIS_RULES.map((rule) => buildAxisRow(rule, decodedLeft.run, decodedRight.run));
  const journal = alignJournals(
    decodedLeft.run.journal,
    decodedRight.run.journal,
    maxAlignmentCells,
  );
  const inspection = compareInspections(decodedLeft.run, decodedRight.run);
  const caveats: AgentRunComparisonCaveatCode[] = ['no-document-identity'];
  if (decodedLeft.run.terminalStatus !== decodedRight.run.terminalStatus) {
    caveats.push('different-terminal-status');
  }
  if (journal.status === 'not-comparable') caveats.push('journal-alignment-capped');
  if (inspection.status === 'unavailable' && inspection.reason === 'no-shared-metrics') {
    caveats.push('no-shared-inspection-metrics');
  }
  return Object.freeze({
    status: 'compared',
    comparison: Object.freeze({
      version: AGENT_RUN_COMPARISON_VERSION,
      leftId: decodedLeft.run.id,
      rightId: decodedRight.run.id,
      axes: Object.freeze(axes),
      journal,
      inspection,
      caveats: Object.freeze(caveats),
    }),
  });
}
