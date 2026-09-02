/**
 * Agent Run replay film — a pure, fail-closed step-through projection of one
 * finished run's receipt.
 *
 * A stored run is otherwise a single history row plus a downloadable JSON
 * receipt. This module turns that receipt into an ordered list of **frames**,
 * one per journal entry, each already carrying the local enum-driven copy, the
 * derived revision delta, and the phase markers a scrubber needs. The UI is a
 * thin renderer over the frozen film: it never recomputes turn boundaries,
 * mutation frames, or captions.
 *
 * ## Honest limitation: this is a metric-and-event replay, not an image replay
 * `AgentRunReceiptV1` carries **no pixels** — by design (ADR 0004 redaction).
 * A film therefore replays what the run *did* and what it *measured*: journal
 * kind/tool/outcome/side-effect, the document revision before and after each
 * step, and the bounded numeric inspection metrics the run recorded. It cannot
 * show what the image looked like at any step, and nothing here may be
 * extended to smuggle images, goal text, identifiers, paths, provider output,
 * `intent`, or `expectation` into a receipt to make that possible.
 *
 * ## Data boundary
 * Everything this module reads is already-stored local data supplied by the
 * caller (a receipt from the local-only IndexedDB history DB, or the live
 * workspace's own receipt). Nothing derived here is placed in a provider
 * request, a companion POST, or any network call, and nothing here approves,
 * re-executes, or re-authorizes any part of a run. All copy is local and
 * enum-driven; the copy tables are `Readonly<Record<Union, string>>`, so a new
 * journal code cannot be added to a union without also adding its caption.
 *
 * ## Fail-closed
 * The stored receipt is opaque data (`agentRunHistoryStore.ts` validates only
 * that it is a versioned plain object). This module therefore revalidates the
 * whole receipt structurally — exact own-data keys, closed enums, explicit
 * caps — and returns a single coded `{ status: 'unreadable', reason }` from a
 * closed set on any doubt. It never returns a partial film, never repairs a
 * value, and never truncates an over-cap list.
 *
 * The projection is deterministic and clock-free: identical inputs always
 * produce an identical film.
 */
import {
  MAX_AGENT_JOURNAL_ENTRIES,
  MAX_AGENT_TURNS,
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  AGENT_RUN_PROFILE,
} from '@/lib/automation/agent/agentRunProtocol';
import { AGENT_IMAGE_INSPECTION_MAX_SAMPLES } from '@/lib/automation/agent/agentImageInspection';
import { AGENT_RUN_RECEIPT_VERSION } from './agentRunReceipt';
import {
  AGENT_RUN_TELEMETRY_SUMMARY_VERSION,
  MAX_AGENT_RUN_TELEMETRY_MS,
} from './agentRunTelemetry';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/index';

export const AGENT_RUN_REPLAY_VERSION = 'agent-run-replay-v1' as const;

/** Receipts cap their inspection list at four entries; mirror it exactly. */
export const MAX_AGENT_RUN_REPLAY_INSPECTIONS = 4;

/**
 * Metric keys permitted at each level, mirroring the receipt's own metric
 * grammar. With a maximum nesting depth of one this bounds a frame at
 * 7 × 7 = 49 flattened leaves.
 */
export const MAX_AGENT_RUN_REPLAY_METRIC_KEYS = 7;

/** Deepest metric nesting the receipt grammar allows (a leaf under one group). */
export const MAX_AGENT_RUN_REPLAY_METRIC_DEPTH = 1;

/** Largest metric value the receipt grammar admits. */
export const MAX_AGENT_RUN_REPLAY_METRIC_VALUE = 10_000;

const MAX_REVISION = 2 ** 31 - 1;
const STATUS_CODE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const METRIC_KEY = /^[A-Za-z][A-Za-z0-9]*$/;

export type AgentRunReplayKindV1 =
  | 'observation'
  | 'tool-call'
  | 'proposal'
  | 'execution'
  | 'validation';

export type AgentRunReplayOutcomeV1 = 'ok' | 'rejected' | 'failed' | 'skipped';

export type AgentRunReplaySideEffectV1 =
  | 'none'
  | 'visual-observation'
  | 'mutation'
  | 'local-region-review';

export type AgentRunReplaySummaryCodeV1 =
  | 'observed'
  | 'proposed'
  | 'executed'
  | 'validated'
  | 'review-required'
  | 'no-safe-action'
  // ADR 0026. Omitting this made `parseJournal` return null for any repaired
  // run, so Replay refused the whole film as unreadable — dropping exactly the
  // runs whose extra attempts most deserve an audit.
  | 'repair-attempt-reverted';

export type AgentRunReplayErrorCodeV1 =
  | 'invalid-observation'
  | 'budget-exhausted'
  | 'validation-failed'
  | 'execution-failed'
  | 'capability-gap';

export type AgentRunReplayStageV1 =
  | 'idle'
  | 'active'
  | 'paused'
  | 'finished'
  | 'stopped';

export type AgentRunReplayScopeV1 =
  | 'document'
  | 'active-layer'
  | 'selection'
  | 'rect';

export type AgentRunReplayToolV1 =
  | 'none'
  | 'gimpshop.get_status'
  | 'gimpshop.inspect_image'
  | 'gimpshop.inspect_rect'
  | 'gimpshop.validate_recipe'
  | 'gimpshop.apply_recipe'
  | 'gimpshop.set_layer_properties'
  | 'gimpshop.add_adjustment'
  | 'gimpshop.transform_layer'
  | 'gimpshop.revert_last_agent_change'
  | 'gimpshop.resize_canvas'
  | 'gimpshop.apply_portable_look'
  | 'gimpshop.add_text_layer'
  | 'gimpshop.manage_effect'
  | 'gimpshop.manage_selection'
  | 'gimpshop.manage_layer_stack'
  | 'gimpshop.transform_raster';

/**
 * Every coded refusal this module can produce. Closed on purpose: the dialog
 * renders one explanatory line per reason and nothing else.
 */
export type AgentRunReplayRefusalReasonV1 =
  | 'receipt-not-plain-data'
  | 'receipt-version-unsupported'
  | 'receipt-profile-unsupported'
  | 'budget-invalid'
  | 'counts-invalid'
  | 'terminal-invalid'
  | 'journal-over-cap'
  | 'journal-invalid'
  | 'inspections-over-cap'
  | 'inspections-invalid'
  | 'telemetry-invalid';

/** One flattened numeric metric leaf; `label` is a validated metric name path. */
export interface AgentRunReplayMetricV1 {
  readonly label: string;
  readonly value: number;
}

/** A numeric inspection this run recorded, attached to the frame that made it. */
export interface AgentRunReplayInspectionV1 {
  readonly documentRevision: number;
  readonly scope: AgentRunReplayScopeV1;
  readonly scopeLabel: string;
  readonly sampleCount: number;
  readonly metrics: readonly AgentRunReplayMetricV1[];
}

export interface AgentRunReplayFrameV1 {
  /** Zero-based position in {@link AgentRunReplayFilmV1.frames}. */
  readonly index: number;
  readonly turn: number;
  readonly kind: AgentRunReplayKindV1;
  readonly tool: AgentRunReplayToolV1;
  readonly outcome: AgentRunReplayOutcomeV1;
  readonly sideEffect: AgentRunReplaySideEffectV1;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  /** `revisionAfter - revisionBefore`; negative for a proven revert. */
  readonly revisionDelta: number;
  readonly summaryCode: AgentRunReplaySummaryCodeV1;
  readonly errorCode: AgentRunReplayErrorCodeV1 | null;
  /** Local enum-driven copy. Never model text. */
  readonly headline: string;
  readonly detail: string;
  readonly toolLabel: string;
  readonly outcomeLabel: string;
  readonly kindLabel: string;
  /** Phase marker: this frame opens a new turn (always true at index 0). */
  readonly startsTurn: boolean;
  /** Phase marker: this frame consumed mutation authority. */
  readonly consumesMutationAuthority: boolean;
  /** Phase marker: this frame is a mutation with revision evidence. */
  readonly isProvenMutation: boolean;
  /** Phase marker: this frame is the last one in the film. */
  readonly isTerminal: boolean;
  /** Attached only when exactly one inspection unambiguously belongs here. */
  readonly inspection: AgentRunReplayInspectionV1 | null;
}

/** Bounded local timing facts, when the caller supplies a telemetry summary. */
export interface AgentRunReplayTelemetryV1 {
  readonly elapsedMs: number;
  readonly providerRequestCount: number;
  readonly maxLatencyMs: number;
}

export interface AgentRunReplayFilmSummaryV1 {
  readonly frameCount: number;
  /** Distinct turn numbers present in the journal. */
  readonly turnsCovered: number;
  readonly provenMutations: number;
  readonly mutationAuthorityFrames: number;
  readonly terminalStage: AgentRunReplayStageV1;
  readonly terminalStageLabel: string;
  /**
   * Validated lowercase status code. Terminal statuses are an open code space
   * (`capability-gap-*`), so this stays a code — the UI humanizes it with the
   * same rule the history panel already uses.
   */
  readonly terminalStatus: string;
  /**
   * Frames the film could not caption. Structurally always `0`: an unknown
   * journal code refuses the whole receipt rather than producing a mute frame.
   * It is reported so a caller can assert the invariant rather than assume it.
   */
  readonly uncaptionedFrameCount: number;
  /** Indices of frames that open a turn, ascending. */
  readonly turnBoundaryIndices: readonly number[];
  /** Indices of frames that consumed mutation authority, ascending. */
  readonly mutationIndices: readonly number[];
  readonly attachedInspectionCount: number;
  /** Inspections no single frame could claim without guessing. */
  readonly unattachedInspectionCount: number;
  readonly telemetry: AgentRunReplayTelemetryV1 | null;
}

export interface AgentRunReplayFilmV1 {
  readonly status: 'film';
  readonly version: typeof AGENT_RUN_REPLAY_VERSION;
  readonly frames: readonly AgentRunReplayFrameV1[];
  readonly summary: AgentRunReplayFilmSummaryV1;
}

export interface AgentRunReplayUnreadableV1 {
  readonly status: 'unreadable';
  readonly reason: AgentRunReplayRefusalReasonV1;
}

export type AgentRunReplayResultV1 =
  | AgentRunReplayFilmV1
  | AgentRunReplayUnreadableV1;

/**
 * Local copy tables. Each is a `Readonly<Record<Union, string>>`, so widening a
 * union without adding copy is a compile error, and the runtime membership
 * checks below read their vocabulary straight off these tables — one source of
 * truth for "known code" and "has caption".
 */
const KIND_LABEL: Readonly<Record<AgentRunReplayKindV1, string>> = Object.freeze({
  observation: 'Observation',
  'tool-call': 'Tool call',
  proposal: 'Proposal',
  execution: 'Execution',
  validation: 'Validation',
});

const OUTCOME_LABEL: Readonly<Record<AgentRunReplayOutcomeV1, string>> =
  Object.freeze({
    ok: 'Succeeded',
    rejected: 'Rejected',
    failed: 'Failed',
    skipped: 'Skipped',
  });

const SIDE_EFFECT_DETAIL: Readonly<Record<AgentRunReplaySideEffectV1, string>> =
  Object.freeze({
    none: 'No document change.',
    'visual-observation': 'Paused for an exact visual review.',
    mutation: 'Consumed one unit of mutation authority.',
    'local-region-review': 'Handed a region back for a human choice.',
  });

const SUMMARY_HEADLINE: Readonly<Record<AgentRunReplaySummaryCodeV1, string>> =
  Object.freeze({
    observed: 'Read the document state',
    proposed: 'Proposed a bounded next step',
    executed: 'Executed a reviewed step',
    validated: 'Validated a recipe without applying it',
    'review-required': 'Stopped for human review',
    'no-safe-action': 'Found no safe action to take',
    'repair-attempt-reverted': 'Undid an attempt that missed its expectation',
  });

const ERROR_CODE_DETAIL: Readonly<Record<AgentRunReplayErrorCodeV1, string>> =
  Object.freeze({
    'invalid-observation': 'The local observation did not validate.',
    'budget-exhausted': 'The run budget was already spent.',
    'validation-failed': 'Local validation rejected the step.',
    'execution-failed': 'Local execution did not complete.',
    'capability-gap': 'No local capability covers this step.',
  });

const STAGE_LABEL: Readonly<Record<AgentRunReplayStageV1, string>> =
  Object.freeze({
    idle: 'Idle',
    active: 'Active',
    paused: 'Paused',
    finished: 'Finished',
    stopped: 'Stopped',
  });

const SCOPE_LABEL: Readonly<Record<AgentRunReplayScopeV1, string>> =
  Object.freeze({
    document: 'Whole document',
    'active-layer': 'Active layer',
    selection: 'Selection',
    rect: 'Rectangle',
  });

const TOOL_LABEL: Readonly<Record<AgentRunReplayToolV1, string>> = Object.freeze({
  none: 'No tool',
  'gimpshop.get_status': 'Get status',
  'gimpshop.inspect_image': 'Inspect image',
  'gimpshop.inspect_rect': 'Inspect rectangle',
  'gimpshop.validate_recipe': 'Validate recipe',
  'gimpshop.apply_recipe': 'Apply recipe',
  'gimpshop.set_layer_properties': 'Set layer properties',
  'gimpshop.add_adjustment': 'Add adjustment',
  'gimpshop.transform_layer': 'Transform layer',
  'gimpshop.revert_last_agent_change': 'Revert last agent change',
  'gimpshop.resize_canvas': 'Resize canvas',
  'gimpshop.apply_portable_look': 'Apply portable look',
  'gimpshop.add_text_layer': 'Add text layer',
  'gimpshop.manage_effect': 'Manage effect',
  'gimpshop.manage_selection': 'Manage selection',
  'gimpshop.manage_layer_stack': 'Manage layer stack',
  'gimpshop.transform_raster': 'Transform raster',
});

/**
 * Scopes an inspection tool may legitimately produce. Association uses this
 * table rather than a guess: `inspect_rect` only ever yields a `rect` scope.
 */
const TOOL_SCOPES: Readonly<
  Record<'gimpshop.inspect_image' | 'gimpshop.inspect_rect', readonly AgentRunReplayScopeV1[]>
> = Object.freeze({
  'gimpshop.inspect_image': Object.freeze([
    'document',
    'active-layer',
    'selection',
  ] as const),
  'gimpshop.inspect_rect': Object.freeze(['rect'] as const),
});

const OWN = Object.prototype.hasOwnProperty;

function known<T extends string>(
  table: Readonly<Record<T, string>>,
  value: unknown,
): value is T {
  return typeof value === 'string' && OWN.call(table, value);
}

function integer(value: unknown, minimum: number, maximum: number): number | null {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
    ? value
    : null;
}

function unreadable(
  reason: AgentRunReplayRefusalReasonV1,
): AgentRunReplayUnreadableV1 {
  return Object.freeze({ status: 'unreadable', reason });
}

/**
 * Flattens the receipt's bounded nested numeric metric record into ordered,
 * label/value leaves. Key order is sorted so identical metrics always render
 * identically; the grammar mirrors the receipt's own metric validation, so an
 * unexpected shape refuses instead of rendering something approximate.
 */
function flattenMetrics(
  value: unknown,
  prefix: string,
  depth: number,
  output: AgentRunReplayMetricV1[],
): boolean {
  const record = readExactDataRecordAny(value);
  if (!record) return false;
  const keys = Object.keys(record).sort();
  if (keys.length === 0 || keys.length > MAX_AGENT_RUN_REPLAY_METRIC_KEYS) return false;
  for (const key of keys) {
    if (!METRIC_KEY.test(key)) return false;
    const label = prefix.length === 0 ? key : `${prefix} · ${key}`;
    const child = record[key];
    if (typeof child === 'number') {
      if (integer(child, 0, MAX_AGENT_RUN_REPLAY_METRIC_VALUE) === null) return false;
      output.push(Object.freeze({ label, value: child }));
      continue;
    }
    if (depth >= MAX_AGENT_RUN_REPLAY_METRIC_DEPTH) return false;
    if (!flattenMetrics(child, label, depth + 1, output)) return false;
  }
  return true;
}

/** Own-data record of arbitrary (but plain) keys — metric names are open. */
function readExactDataRecordAny(
  value: unknown,
): Readonly<Record<string, unknown>> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const names = Object.getOwnPropertyNames(value);
  return readExactDataRecord(value, { required: names });
}

type ParsedInspection = Readonly<{
  documentRevision: number;
  scope: AgentRunReplayScopeV1;
  sampleCount: number;
  metrics: readonly AgentRunReplayMetricV1[];
}>;

type ParsedJournalEntry = Readonly<{
  turn: number;
  kind: AgentRunReplayKindV1;
  tool: AgentRunReplayToolV1;
  outcome: AgentRunReplayOutcomeV1;
  sideEffect: AgentRunReplaySideEffectV1;
  revisionBefore: number;
  revisionAfter: number;
  summaryCode: AgentRunReplaySummaryCodeV1;
  errorCode: AgentRunReplayErrorCodeV1 | null;
}>;

function parseJournal(value: unknown): readonly ParsedJournalEntry[] | null {
  const items = readDenseDataArray(value, MAX_AGENT_JOURNAL_ENTRIES);
  if (!items) return null;
  const parsed: ParsedJournalEntry[] = [];
  for (const item of items) {
    const entry = readExactDataRecord(item, {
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
    const revisionBefore = integer(entry.revisionBefore, 0, MAX_REVISION);
    const revisionAfter = integer(entry.revisionAfter, 0, MAX_REVISION);
    // `undefined` marks "present but not a known error code"; `null` is the
    // legitimate no-error value, so the two must not collapse.
    const errorCode: AgentRunReplayErrorCodeV1 | null | undefined =
      entry.errorCode === null
        ? null
        : known(ERROR_CODE_DETAIL, entry.errorCode)
          ? entry.errorCode
          : undefined;
    if (
      turn === null ||
      revisionBefore === null ||
      revisionAfter === null ||
      errorCode === undefined ||
      !known(KIND_LABEL, entry.kind) ||
      !known(TOOL_LABEL, entry.tool) ||
      !known(OUTCOME_LABEL, entry.outcome) ||
      !known(SIDE_EFFECT_DETAIL, entry.sideEffect) ||
      !known(SUMMARY_HEADLINE, entry.summaryCode)
    )
      return null;
    // The protocol emits journals in non-decreasing turn order; a receipt that
    // does not is not a run this film can honestly walk.
    const prior = parsed[parsed.length - 1];
    if (prior && prior.turn > turn) return null;
    parsed.push(
      Object.freeze({
        turn,
        kind: entry.kind,
        tool: entry.tool,
        outcome: entry.outcome,
        sideEffect: entry.sideEffect,
        revisionBefore,
        revisionAfter,
        summaryCode: entry.summaryCode,
        errorCode,
      }),
    );
  }
  return Object.freeze(parsed);
}

function parseInspections(value: unknown): readonly ParsedInspection[] | null {
  const items = readDenseDataArray(value, MAX_AGENT_RUN_REPLAY_INSPECTIONS);
  if (!items) return null;
  const parsed: ParsedInspection[] = [];
  for (const item of items) {
    const record = readExactDataRecord(item, {
      required: ['documentRevision', 'scope', 'sampleCount', 'metrics'],
    });
    if (!record) return null;
    const documentRevision = integer(record.documentRevision, 0, MAX_REVISION);
    const sampleCount = integer(
      record.sampleCount,
      0,
      AGENT_IMAGE_INSPECTION_MAX_SAMPLES,
    );
    if (
      documentRevision === null ||
      sampleCount === null ||
      !known(SCOPE_LABEL, record.scope)
    )
      return null;
    const metrics: AgentRunReplayMetricV1[] = [];
    if (!flattenMetrics(record.metrics, '', 0, metrics)) return null;
    parsed.push(
      Object.freeze({
        documentRevision,
        scope: record.scope,
        sampleCount,
        metrics: Object.freeze(metrics),
      }),
    );
  }
  return Object.freeze(parsed);
}

function parseTelemetry(value: unknown): AgentRunReplayTelemetryV1 | null {
  const record = readExactDataRecord(value, {
    required: [
      'version',
      'elapsedMs',
      'provider',
      'turns',
      'mutationAuthority',
      'provenMutations',
      'visualObservations',
    ],
  });
  if (!record || record.version !== AGENT_RUN_TELEMETRY_SUMMARY_VERSION) return null;
  const elapsedMs = integer(record.elapsedMs, 0, MAX_AGENT_RUN_TELEMETRY_MS);
  const provider = readExactDataRecord(record.provider, {
    required: [
      'requestCount',
      'totalLatencyMs',
      'maxLatencyMs',
      'lastLatencyMs',
      'recentLatenciesMs',
    ],
  });
  if (!provider || elapsedMs === null) return null;
  const providerRequestCount = integer(provider.requestCount, 0, 10_000);
  const maxLatencyMs = integer(provider.maxLatencyMs, 0, MAX_AGENT_RUN_TELEMETRY_MS);
  if (providerRequestCount === null || maxLatencyMs === null) return null;
  return Object.freeze({ elapsedMs, providerRequestCount, maxLatencyMs });
}

/**
 * Attaches inspections to frames only where the association is unambiguous:
 * one candidate frame for exactly one inspection at the same revision and
 * compatible scope. Anything else stays unattached and is counted — a guessed
 * association would be a fabricated claim about what the run measured.
 */
function associateInspections(
  journal: readonly ParsedJournalEntry[],
  inspections: readonly ParsedInspection[],
): readonly (ParsedInspection | null)[] {
  const claims: ParsedInspection[][] = journal.map(() => []);
  for (const inspection of inspections) {
    let onlyIndex = -1;
    let candidates = 0;
    for (let index = 0; index < journal.length; index += 1) {
      const entry = journal[index];
      if (!entry) continue;
      if (
        entry.kind !== 'execution' ||
        entry.outcome !== 'ok' ||
        entry.sideEffect !== 'none' ||
        entry.summaryCode !== 'executed' ||
        entry.errorCode !== null ||
        entry.revisionBefore !== inspection.documentRevision ||
        entry.revisionAfter !== inspection.documentRevision
      )
        continue;
      if (entry.tool !== 'gimpshop.inspect_image' && entry.tool !== 'gimpshop.inspect_rect')
        continue;
      if (!TOOL_SCOPES[entry.tool].includes(inspection.scope)) continue;
      candidates += 1;
      onlyIndex = index;
    }
    // More than one frame could have produced it: no honest attachment exists.
    if (candidates !== 1 || onlyIndex < 0) continue;
    claims[onlyIndex]?.push(inspection);
  }
  // A frame two inspections both point at is equally ambiguous from the frame's
  // side, so it keeps neither.
  return Object.freeze(
    claims.map((list) => (list.length === 1 ? (list[0] ?? null) : null)),
  );
}

function frameHeadline(entry: ParsedJournalEntry): string {
  const headline = SUMMARY_HEADLINE[entry.summaryCode];
  return entry.outcome === 'ok'
    ? headline
    : `${OUTCOME_LABEL[entry.outcome]} — ${headline.charAt(0).toLowerCase()}${headline.slice(1)}`;
}

function frameDetail(entry: ParsedJournalEntry): string {
  const sideEffect = SIDE_EFFECT_DETAIL[entry.sideEffect];
  return entry.errorCode === null
    ? sideEffect
    : `${sideEffect} ${ERROR_CODE_DETAIL[entry.errorCode]}`;
}

/**
 * Builds the frozen replay film for one finished run.
 *
 * Both inputs are treated as untrusted opaque data: the history store keeps a
 * receipt as-is, so this revalidates the whole structure. `telemetry` is
 * optional; passing `undefined` yields a film with `summary.telemetry === null`,
 * while passing a value that does not validate refuses the whole film.
 */
export function buildAgentRunReplayFilmV1(
  receipt: unknown,
  telemetry?: unknown,
): AgentRunReplayResultV1 {
  try {
    const record = readExactDataRecord(receipt, {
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
      // ADR 0024 amendment: the partition remainder is display-only operator
      // text this reader deliberately does not replay, but the exact-shape
      // read MUST admit it — an unadmitted optional receipt field makes every
      // partitioned run `receipt-not-plain-data` here, the same landmine the
      // ADR 0026 counts (below) and the store's `rewind`/`outcome` fields
      // already shipped once each. Pinned by unservedClausesReceiptParity.
      optional: ['unservedClauses'],
    });
    if (!record) return unreadable('receipt-not-plain-data');
    if (record.version !== AGENT_RUN_RECEIPT_VERSION)
      return unreadable('receipt-version-unsupported');
    if (record.profile !== AGENT_RUN_PROFILE)
      return unreadable('receipt-profile-unsupported');

    const budget = readExactDataRecord(record.budget, {
      required: ['maxTurns', 'maxMutations', 'maxVisualObservations'],
    });
    if (
      !budget ||
      integer(budget.maxTurns, 1, MAX_AGENT_TURNS) === null ||
      integer(budget.maxMutations, 0, MAX_AGENT_MUTATIONS) === null ||
      integer(budget.maxVisualObservations, 0, MAX_AGENT_VISUAL_OBSERVATIONS) === null
    )
      return unreadable('budget-invalid');

    const counts = readExactDataRecord(record.counts, {
      required: [
        'turns',
        'provenMutations',
        'mutationAuthorityConsumed',
        'visualObservations',
      ],
      // ADR 0026 added these two derived counts. They are OPTIONAL here, not
      // required: receipts written before that ADR carry four keys and must
      // keep replaying. Omitting them entirely made this exact-shaped read
      // reject every repaired run as `counts-invalid`.
      optional: ['attemptsReverted', 'mutationAuthorityRefunded'],
    });
    if (
      !counts ||
      integer(counts.turns, 0, MAX_AGENT_TURNS) === null ||
      integer(counts.provenMutations, 0, MAX_AGENT_MUTATIONS) === null ||
      integer(counts.mutationAuthorityConsumed, 0, MAX_AGENT_MUTATIONS) === null ||
      integer(counts.visualObservations, 0, MAX_AGENT_VISUAL_OBSERVATIONS) === null
    )
      return unreadable('counts-invalid');

    const terminal = readExactDataRecord(record.terminal, {
      required: ['stage', 'status'],
    });
    if (
      !terminal ||
      !known(STAGE_LABEL, terminal.stage) ||
      typeof terminal.status !== 'string' ||
      !STATUS_CODE.test(terminal.status)
    )
      return unreadable('terminal-invalid');
    const terminalStage = terminal.stage;
    const terminalStatus = terminal.status;

    if (
      Array.isArray(record.journal) &&
      record.journal.length > MAX_AGENT_JOURNAL_ENTRIES
    )
      return unreadable('journal-over-cap');
    const journal = parseJournal(record.journal);
    if (!journal) return unreadable('journal-invalid');

    if (
      Array.isArray(record.inspections) &&
      record.inspections.length > MAX_AGENT_RUN_REPLAY_INSPECTIONS
    )
      return unreadable('inspections-over-cap');
    const inspections = parseInspections(record.inspections);
    if (!inspections) return unreadable('inspections-invalid');

    let parsedTelemetry: AgentRunReplayTelemetryV1 | null = null;
    if (telemetry !== undefined) {
      parsedTelemetry = parseTelemetry(telemetry);
      if (!parsedTelemetry) return unreadable('telemetry-invalid');
    }

    const attached = associateInspections(journal, inspections);
    const turnBoundaryIndices: number[] = [];
    const mutationIndices: number[] = [];
    const turns = new Set<number>();
    let provenMutations = 0;
    let attachedInspectionCount = 0;
    let uncaptionedFrameCount = 0;

    const frames: AgentRunReplayFrameV1[] = journal.map((entry, index) => {
      const priorTurn = index === 0 ? null : (journal[index - 1]?.turn ?? null);
      const startsTurn = priorTurn === null || priorTurn !== entry.turn;
      const consumesMutationAuthority = entry.sideEffect === 'mutation';
      const isProvenMutation = consumesMutationAuthority && entry.outcome === 'ok';
      const headline = frameHeadline(entry);
      const detail = frameDetail(entry);
      const inspection = attached[index] ?? null;

      if (startsTurn) turnBoundaryIndices.push(index);
      if (consumesMutationAuthority) mutationIndices.push(index);
      if (isProvenMutation) provenMutations += 1;
      if (inspection) attachedInspectionCount += 1;
      if (headline.length === 0 || detail.length === 0) uncaptionedFrameCount += 1;
      turns.add(entry.turn);

      return Object.freeze({
        index,
        turn: entry.turn,
        kind: entry.kind,
        tool: entry.tool,
        outcome: entry.outcome,
        sideEffect: entry.sideEffect,
        revisionBefore: entry.revisionBefore,
        revisionAfter: entry.revisionAfter,
        revisionDelta: entry.revisionAfter - entry.revisionBefore,
        summaryCode: entry.summaryCode,
        errorCode: entry.errorCode,
        headline,
        detail,
        toolLabel: TOOL_LABEL[entry.tool],
        outcomeLabel: OUTCOME_LABEL[entry.outcome],
        kindLabel: KIND_LABEL[entry.kind],
        startsTurn,
        consumesMutationAuthority,
        isProvenMutation,
        isTerminal: index === journal.length - 1,
        inspection: inspection
          ? Object.freeze({
              documentRevision: inspection.documentRevision,
              scope: inspection.scope,
              scopeLabel: SCOPE_LABEL[inspection.scope],
              sampleCount: inspection.sampleCount,
              metrics: inspection.metrics,
            })
          : null,
      });
    });

    return Object.freeze({
      status: 'film',
      version: AGENT_RUN_REPLAY_VERSION,
      frames: Object.freeze(frames),
      summary: Object.freeze({
        frameCount: frames.length,
        turnsCovered: turns.size,
        provenMutations,
        mutationAuthorityFrames: mutationIndices.length,
        terminalStage,
        terminalStageLabel: STAGE_LABEL[terminalStage],
        terminalStatus,
        uncaptionedFrameCount,
        turnBoundaryIndices: Object.freeze(turnBoundaryIndices),
        mutationIndices: Object.freeze(mutationIndices),
        attachedInspectionCount,
        unattachedInspectionCount: inspections.length - attachedInspectionCount,
        telemetry: parsedTelemetry,
      }),
    });
  } catch {
    // Stored receipts can be revoked proxies or cross-realm values; every
    // reflective read above sits behind this final fail-closed fence.
    return unreadable('receipt-not-plain-data');
  }
}

/** Local explanatory copy for each coded refusal. Closed and exhaustive. */
export const AGENT_RUN_REPLAY_REFUSAL_COPY: Readonly<
  Record<AgentRunReplayRefusalReasonV1, string>
> = Object.freeze({
  'receipt-not-plain-data':
    'This stored run is not plain receipt data, so it cannot be stepped through.',
  'receipt-version-unsupported':
    'This stored run uses a receipt format this replay does not read.',
  'receipt-profile-unsupported':
    'This stored run was not produced by the bounded Agent Run profile.',
  'budget-invalid': 'This stored run has a budget outside the protocol bounds.',
  'counts-invalid': 'This stored run has counts outside the protocol bounds.',
  'terminal-invalid': 'This stored run has no readable terminal state.',
  'journal-over-cap': 'This stored run has more journal entries than a run may record.',
  'journal-invalid': 'This stored run has a journal entry this replay cannot read.',
  'inspections-over-cap':
    'This stored run has more numeric inspections than a run may record.',
  'inspections-invalid':
    'This stored run has a numeric inspection this replay cannot read.',
  'telemetry-invalid': 'This stored run has a timing summary this replay cannot read.',
});

/**
 * The frame index a turn-boundary jump lands on. `direction` is `-1` for the
 * previous boundary and `1` for the next; the ends clamp rather than wrap, and
 * an out-of-range or empty input resolves to the nearest valid index.
 *
 * Pure and total so the dialog never re-derives navigation arithmetic.
 */
export function agentRunReplayTurnBoundaryIndex(
  film: AgentRunReplayFilmV1,
  currentIndex: number,
  direction: -1 | 1,
): number {
  const lastIndex = film.frames.length - 1;
  if (lastIndex < 0) return 0;
  const clamped = Math.min(Math.max(currentIndex, 0), lastIndex);
  const boundaries = film.summary.turnBoundaryIndices;
  if (direction === 1) {
    for (const boundary of boundaries) if (boundary > clamped) return boundary;
    return lastIndex;
  }
  for (let index = boundaries.length - 1; index >= 0; index -= 1) {
    const boundary = boundaries[index];
    if (boundary !== undefined && boundary < clamped) return boundary;
  }
  return 0;
}
