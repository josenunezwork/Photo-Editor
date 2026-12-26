import {
  AGENT_RUN_PROFILE,
  MAX_AGENT_JOURNAL_ENTRIES,
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  AGENT_TOOL_NAMES,
  canonicalStableJson,
  parseAgentImageInspectionResultV1,
  parseAgentRectInspectionResultV2,
  type AgentJournalEntryV1,
  type AgentRunBudgetV1,
} from '@/lib/automation/agent/agentRunProtocol';
import { APP_NAME, APP_SLUG } from '@/lib/brand';
import { deriveAgentRunMutationAccountingV1 } from './agentRunLimits';
import { countNoun } from '@/lib/shell/copyFormat';

export const AGENT_RUN_RECEIPT_VERSION = 'agent-run-receipt-v1' as const;
export const AGENT_RUN_RECEIPT_FILENAME = `${APP_SLUG}-agent-run-receipt.json`;

type ReceiptStage = 'idle' | 'active' | 'paused' | 'finished' | 'stopped';

export interface AgentRunReceiptV1 {
  readonly version: typeof AGENT_RUN_RECEIPT_VERSION;
  readonly model: string;
  readonly profile: typeof AGENT_RUN_PROFILE;
  readonly budget: AgentRunBudgetV1;
  readonly counts: Readonly<{
    turns: number;
    provenMutations: number;
    mutationAuthorityConsumed: number;
    visualObservations: number;
    /**
     * ADR 0026. Attempts that failed their outcome assertions and were proven
     * undone. Derived from the journal, never carried on the wire, so a
     * refunded budget can never quietly shrink the record it was refunded
     * against. The two counts differ once the eight-attempt refund cap binds:
     * an exact system-proven revert remains exempt, but its failed attempt is
     * no longer refunded.
     */
    attemptsReverted: number;
    mutationAuthorityRefunded: number;
  }>;
  readonly terminal: Readonly<{ stage: ReceiptStage; status: string }>;
  readonly journal: readonly Readonly<
    Pick<
      AgentJournalEntryV1,
      | 'turn'
      | 'kind'
      | 'tool'
      | 'outcome'
      | 'sideEffect'
      | 'revisionBefore'
      | 'revisionAfter'
      | 'summaryCode'
      | 'errorCode'
    >
  >[];
  readonly inspections: readonly Readonly<{
    documentRevision: number;
    scope: string;
    sampleCount: number;
    metrics: Readonly<Record<string, unknown>>;
  }>[];
  /**
   * ADR 0024 amendment (partition, not veto). The operator-authored clauses a
   * partitioned goal's plan did NOT serve, each with its closed reason code —
   * carried so "partially done" can never read as "done" in the run's durable
   * record. OPTIONAL in the exact-record sense: receipts from unpartitioned
   * runs (and every receipt written before this field) carry no such own key.
   * Display-only operator text: never steps, never authority, never model text.
   */
  readonly unservedClauses?: readonly Readonly<{
    text: string;
    reason: string;
  }>[];
}

const OWN = Object.prototype.hasOwnProperty;
const CODE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const ACTION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const METRIC_KEY = /^[A-Za-z][A-Za-z0-9]*$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const STAGES = new Set<ReceiptStage>([
  'idle',
  'active',
  'paused',
  'finished',
  'stopped',
]);
const FINISHED_AGENT_STATUSES = new Set([
  'agent-completed',
  'agent-needs-user-input',
  'agent-budget-exhausted',
  'agent-no-safe-action',
]);
const JOURNAL_KINDS = new Set<AgentJournalEntryV1['kind']>([
  'observation',
  'tool-call',
  'proposal',
  'execution',
  'validation',
]);
const JOURNAL_TOOLS = new Set<string>(['none', ...AGENT_TOOL_NAMES]);
const JOURNAL_OUTCOMES = new Set<AgentJournalEntryV1['outcome']>([
  'ok',
  'rejected',
  'failed',
  'skipped',
]);
const JOURNAL_SIDE_EFFECTS = new Set<AgentJournalEntryV1['sideEffect']>([
  'none',
  'visual-observation',
  'mutation',
  'local-region-review',
]);
// Deliberately a local copy rather than an import: the receipt parser treats
// its input as untrusted persisted data and validates against its own closed
// vocabulary. Keep in step with JOURNAL_SUMMARY_CODES in agentRunProtocol.ts.
const JOURNAL_SUMMARY_CODES = new Set([
  'observed',
  'proposed',
  'executed',
  'validated',
  'review-required',
  'no-safe-action',
  // ADR 0026. Only the revert tool may carry it — enforced in
  // hasValidSuccessfulSemantics, because the refund count derives from it.
  'repair-attempt-reverted',
]);
const JOURNAL_ERROR_CODES = new Set([
  'invalid-observation',
  'budget-exhausted',
  'validation-failed',
  'execution-failed',
  'capability-gap',
]);
/**
 * ADR 0024 amendment: the partition remainder's closed reason grammar —
 * `unmatched`, `ambiguous`, or `unsafe-term:<term>` where the suffix is a
 * lowercase whole word from the planner's closed unsafe-terms table. A local
 * copy rather than an import, same rule as JOURNAL_SUMMARY_CODES above: the
 * receipt parser validates untrusted persisted data against its own closed
 * vocabulary. Keep in step with `AgentLocalPlannerUnservedClauseReasonV1`
 * (agentLocalPlannerLexicon.ts).
 */
const UNSERVED_CLAUSE_REASON = /^(?:unmatched|ambiguous|unsafe-term:[a-z][a-z-]{0,31})$/;
/**
 * Every unserved clause is a trimmed substring of the operator's own goal, so
 * each clause — and the clauses cumulatively — fit inside the goal's 2 000
 * character cap. Local literal for the same reason as the pattern above; keep
 * in step with `AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP` (agentGoalPreflight.ts).
 */
const MAX_UNSERVED_CLAUSE_TEXT_CHARS = 2_000;
/** Control and bidi-override characters never survive in operator goal text. */
const UNSERVED_CLAUSE_TEXT_FORBIDDEN =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069]/;

/** The only tool that can cancel an earlier same-run mutation. */
const REVERT_TOOL = 'gimpshop.revert_last_agent_change';
const READ_TOOLS = new Set([
  'gimpshop.get_status',
  'gimpshop.inspect_image',
  'gimpshop.inspect_rect',
  'gimpshop.validate_recipe',
]);
const NON_MUTATION_TOOLS = new Set<string>([
  ...READ_TOOLS,
  'gimpshop.request_export',
]);
const MUTATION_TOOLS = new Set<string>(
  AGENT_TOOL_NAMES.filter((tool) => !NON_MUTATION_TOOLS.has(tool)),
);

function ownDataRecord(value: unknown): Record<string, unknown> | null {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
      return null;
    const prototype = Object.getPrototypeOf(value);
    if (
      (prototype !== Object.prototype && prototype !== null) ||
      Object.getOwnPropertySymbols(value).length !== 0
    )
      return null;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    for (const descriptor of Object.values(descriptors))
      if (!OWN.call(descriptor, 'value') || !descriptor.enumerable) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

function exact(
  value: unknown,
  keys: readonly string[],
  optionalKeys: readonly string[] = [],
): Record<string, unknown> | null {
  const record = ownDataRecord(value);
  if (!record) return null;
  const actual = Object.keys(record);
  return actual.length >= keys.length &&
    actual.length <= keys.length + optionalKeys.length &&
    keys.every((key) => actual.includes(key)) &&
    actual.every((key) => keys.includes(key) || optionalKeys.includes(key))
    ? record
    : null;
}

function integer(
  value: unknown,
  minimum: number,
  maximum: number,
): number | null {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
    ? value
    : null;
}

function immutable<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value);
}
function immutableArray<T>(items: readonly T[]): readonly T[] {
  return Object.freeze(items.slice());
}

function budget(value: unknown): AgentRunBudgetV1 | null {
  const record = exact(value, [
    'maxTurns',
    'maxMutations',
    'maxVisualObservations',
  ]);
  if (!record) return null;
  const maxTurns = integer(record.maxTurns, 1, MAX_AGENT_TURNS);
  const maxMutations = integer(record.maxMutations, 0, MAX_AGENT_MUTATIONS);
  const maxVisualObservations = integer(
    record.maxVisualObservations,
    0,
    MAX_AGENT_VISUAL_OBSERVATIONS,
  );
  return maxTurns === null ||
    maxMutations === null ||
    maxVisualObservations === null
    ? null
    : immutable({ maxTurns, maxMutations, maxVisualObservations });
}

function numericMetricValue(value: unknown, depth = 0): unknown | null {
  if (typeof value === 'number')
    return Number.isSafeInteger(value) && value >= 0 && value <= 10_000
      ? value
      : null;
  if (depth > 1 || Array.isArray(value)) return null;
  const record = ownDataRecord(value);
  // ADR 0031 deliberate change: the inspection vocabulary grew to 12 metric
  // groups and the widest value record (the 16-bin luminance histogram) has
  // 16 scalar keys, so the per-record key cap rises 7 → 16.
  if (
    !record ||
    Object.keys(record).length === 0 ||
    Object.keys(record).length > 16
  )
    return null;
  const output: Record<string, unknown> = Object.create(null);
  for (const key of Object.keys(record).sort()) {
    // Inspection result validation above already fixes the metric grammar.
    // Metric property names intentionally include camel-case fields such as
    // p01ToP99 and adjacentRgbDelta; they are labels, never user text.
    if (!METRIC_KEY.test(key)) return null;
    const child = numericMetricValue(record[key], depth + 1);
    if (child === null) return null;
    output[key] = child;
  }
  return immutable(output);
}

type ParsedJournalEntry = Readonly<{
  actionId: string;
  receipt: AgentRunReceiptV1['journal'][number];
}>;

type ParsedInspection = Readonly<{
  actionId: string;
  observationDigest: string;
  resultDigest: string;
  receipt: AgentRunReceiptV1['inspections'][number];
}>;

function journal(value: unknown): readonly ParsedJournalEntry[] | null {
  if (
    !Array.isArray(value) ||
    value.length > MAX_AGENT_JOURNAL_ENTRIES ||
    Object.keys(value).length !== value.length
  )
    return null;
  const output: ParsedJournalEntry[] = [];
  const actionIds = new Set<string>();
  let priorTurn = 0;
  for (let index = 0; index < value.length; index += 1) {
    const entry = exact(value[index], [
      'turn',
      'actionId',
      'kind',
      'tool',
      'outcome',
      'sideEffect',
      'revisionBefore',
      'revisionAfter',
      'summaryCode',
      'errorCode',
    ]);
    if (!entry) return null;
    const turn = integer(entry.turn, 0, MAX_AGENT_TURNS);
    const revisionBefore = integer(entry.revisionBefore, 0, 2 ** 31 - 1);
    const revisionAfter = integer(entry.revisionAfter, 0, 2 ** 31 - 1);
    if (
      turn === null ||
      revisionBefore === null ||
      revisionAfter === null ||
      typeof entry.actionId !== 'string' ||
      !ACTION_ID.test(entry.actionId) ||
      actionIds.has(entry.actionId) ||
      typeof entry.kind !== 'string' ||
      !JOURNAL_KINDS.has(entry.kind as AgentJournalEntryV1['kind']) ||
      typeof entry.tool !== 'string' ||
      !JOURNAL_TOOLS.has(entry.tool) ||
      typeof entry.outcome !== 'string' ||
      !JOURNAL_OUTCOMES.has(entry.outcome as AgentJournalEntryV1['outcome']) ||
      typeof entry.sideEffect !== 'string' ||
      !JOURNAL_SIDE_EFFECTS.has(
        entry.sideEffect as AgentJournalEntryV1['sideEffect'],
      ) ||
      typeof entry.summaryCode !== 'string' ||
      !JOURNAL_SUMMARY_CODES.has(entry.summaryCode) ||
      (entry.errorCode !== null &&
        (typeof entry.errorCode !== 'string' ||
          !JOURNAL_ERROR_CODES.has(entry.errorCode)))
    )
      return null;
    const approvedPlanMarker =
      turn === 0 &&
      entry.kind === 'proposal' &&
      entry.tool === 'none' &&
      entry.outcome === 'ok' &&
      entry.sideEffect === 'none' &&
      entry.summaryCode === 'proposed' &&
      entry.errorCode === null &&
      revisionBefore === revisionAfter;
    // Turn zero has exactly one meaning: the zero-cost decision receipt that
    // starts an approved ADR 0022 plan segment. Persisted data cannot use the
    // sentinel for an edit, read, failure, or arbitrary proposal.
    if (turn === 0 && !approvedPlanMarker) return null;
    if (turn < priorTurn) return null;
    actionIds.add(entry.actionId);
    priorTurn = turn;
    output.push(
      immutable({
        actionId: entry.actionId,
        receipt: immutable({
          turn,
          kind: entry.kind as AgentJournalEntryV1['kind'],
          tool: entry.tool,
          outcome: entry.outcome as AgentJournalEntryV1['outcome'],
          sideEffect: entry.sideEffect as AgentJournalEntryV1['sideEffect'],
          revisionBefore,
          revisionAfter,
          summaryCode: entry.summaryCode as AgentJournalEntryV1['summaryCode'],
          errorCode: entry.errorCode as AgentJournalEntryV1['errorCode'],
        }),
      }),
    );
  }
  return immutableArray(output);
}

function inspections(value: unknown): readonly ParsedInspection[] | null {
  if (
    !Array.isArray(value) ||
    value.length > 4 ||
    Object.keys(value).length !== value.length
  )
    return null;
  const output: ParsedInspection[] = [];
  const actionIds = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const item = exact(value[index], [
      'actionId',
      'observationDigest',
      'documentRevision',
      'result',
    ]);
    if (!item) return null;
    const documentRevision = integer(item.documentRevision, 0, 2 ** 31 - 1);
    const result = (ownDataRecord(item.result)?.scope === 'rect' ? parseAgentRectInspectionResultV2(item.result) : parseAgentImageInspectionResultV1(item.result));
    if (
      documentRevision === null ||
      !result ||
      typeof item.actionId !== 'string' ||
      !ACTION_ID.test(item.actionId) ||
      actionIds.has(item.actionId) ||
      typeof item.observationDigest !== 'string' ||
      !DIGEST.test(item.observationDigest) ||
      !DIGEST.test(result.digest)
    )
      return null;
    const metrics = numericMetricValue(result.metrics);
    if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics))
      return null;
    actionIds.add(item.actionId);
    output.push(
      immutable({
        actionId: item.actionId,
        observationDigest: item.observationDigest,
        resultDigest: result.digest,
        receipt: immutable({
          documentRevision,
          scope: result.scope,
          sampleCount: result.sampleCount,
          metrics: metrics as Readonly<Record<string, unknown>>,
        }),
      }),
    );
  }
  return immutableArray(output);
}

/**
 * ADR 0024 amendment: the partition remainder, validated as untrusted data.
 * `undefined` input means the optional field is absent (unpartitioned run or a
 * pre-amendment receipt) and is passed through; anything present must be a
 * dense, non-empty array of `{ text, reason }` records whose reasons match the
 * closed pattern and whose operator-authored text is trimmed, control-free,
 * and bounded — per clause and cumulatively — by the goal character cap the
 * clauses were cut from. A cumulative bound with non-empty texts also bounds
 * the entry count, so no separate count constant is needed. Returns `null`
 * for a present-but-invalid remainder, refusing the whole receipt.
 */
function unservedClauses(
  value: unknown,
): AgentRunReceiptV1['unservedClauses'] | null | undefined {
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    Object.keys(value).length !== value.length
  )
    return null;
  let cumulativeChars = 0;
  const output: Readonly<{ text: string; reason: string }>[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const entry = exact(value[index], ['text', 'reason']);
    if (
      !entry ||
      typeof entry.text !== 'string' ||
      typeof entry.reason !== 'string' ||
      entry.text.length === 0 ||
      entry.text !== entry.text.trim() ||
      entry.text.length > MAX_UNSERVED_CLAUSE_TEXT_CHARS ||
      UNSERVED_CLAUSE_TEXT_FORBIDDEN.test(entry.text) ||
      !UNSERVED_CLAUSE_REASON.test(entry.reason)
    )
      return null;
    cumulativeChars += entry.text.length;
    if (cumulativeChars > MAX_UNSERVED_CLAUSE_TEXT_CHARS) return null;
    output.push(immutable({ text: entry.text, reason: entry.reason }));
  }
  return immutableArray(output);
}

function hasValidSuccessfulSemantics(
  entry: AgentRunReceiptV1['journal'][number],
): boolean {
  // ADR 0026. A refunded authority unit rests entirely on this code, so it
  // belongs only to a proven revert: a successful mutation performed by the
  // revert tool. The `outcome !== "ok"` shortcut immediately below skips every
  // remaining check in this function, so without this guard a rejected,
  // failed, or skipped entry could carry the code for free and mint itself a
  // refund it never proved. Checked ahead of that shortcut on purpose.
  if (
    entry.summaryCode === 'repair-attempt-reverted' &&
    !(
      entry.outcome === 'ok' &&
      entry.sideEffect === 'mutation' &&
      entry.tool === REVERT_TOOL
    )
  )
    return false;
  if (entry.outcome !== 'ok') return true;
  if (entry.errorCode !== null) return false;

  if (entry.turn === 0)
    return (
      entry.kind === 'proposal' &&
      entry.tool === 'none' &&
      entry.sideEffect === 'none' &&
      entry.summaryCode === 'proposed' &&
      entry.revisionBefore === entry.revisionAfter
    );

  if (entry.sideEffect === 'mutation')
    return (
      entry.kind === 'execution' &&
      MUTATION_TOOLS.has(entry.tool) &&
      // ADR 0026: `repair-attempt-reverted` is the evidence a refunded
      // authority unit rests on, so only the revert tool may carry it. Any
      // other mutation claiming the code would be minting itself a refund.
      (entry.summaryCode === 'executed' ||
        (entry.summaryCode === 'repair-attempt-reverted' &&
          entry.tool === REVERT_TOOL))
    );
  if (entry.sideEffect === 'visual-observation')
    return (
      entry.kind === 'validation' && entry.summaryCode === 'review-required'
    );
  if (entry.sideEffect === 'local-region-review')
    return (
      entry.kind === 'validation' && entry.summaryCode === 'review-required'
    );
  if (entry.kind === 'observation')
    return entry.tool === 'none' && entry.summaryCode === 'observed';
  if (entry.kind !== 'execution' || !READ_TOOLS.has(entry.tool)) return false;
  return entry.tool === 'gimpshop.validate_recipe'
    ? entry.summaryCode === 'validated'
    : entry.summaryCode === 'executed';
}

function hasCoherentTerminal(
  stage: ReceiptStage,
  status: string,
): boolean {
  if (status === 'provider-turn-requested') return stage === 'active';
  if (
    status === 'pause-requested' ||
    status === 'paused-after-bounded-action' ||
    status === 'visual-check-required' ||
    status === 'local-region-review-required'
  )
    return stage === 'paused';
  if (
    status === 'run-cleared' ||
    status === 'run-stopped' ||
    status === 'stop-requested' ||
    status === 'result-undone'
  )
    return stage === 'stopped';
  if (
    status === 'turn-budget-exhausted' ||
    status === 'visual-budget-exhausted' ||
    FINISHED_AGENT_STATUSES.has(status) ||
    status.startsWith('capability-gap-')
  )
    return stage === 'finished';
  return true;
}

function buildAgentRunReceiptUnsafe(value: unknown): AgentRunReceiptV1 | null {
  const input = exact(
    value,
    ['model', 'profile', 'budget', 'counts', 'terminal', 'journal', 'readResults'],
    // ADR 0024 amendment: the partition remainder is the closed grammar's one
    // OPTIONAL input field; every input without it builds byte-identically.
    ['unservedClauses'],
  );
  if (
    !input ||
    typeof input.model !== 'string' ||
    !MODEL.test(input.model) ||
    input.profile !== AGENT_RUN_PROFILE
  )
    return null;
  const parsedBudget = budget(input.budget);
  const counts = exact(input.counts, [
    'turns',
    'mutations',
    'visualObservations',
  ]);
  const terminal = exact(input.terminal, ['stage', 'status']);
  const parsedJournal = journal(input.journal);
  const parsedInspections = inspections(input.readResults);
  const parsedUnservedClauses = unservedClauses(input.unservedClauses);
  if (
    !parsedBudget ||
    !counts ||
    !terminal ||
    !parsedJournal ||
    !parsedInspections ||
    parsedUnservedClauses === null ||
    typeof terminal.stage !== 'string' ||
    !STAGES.has(terminal.stage as ReceiptStage) ||
    typeof terminal.status !== 'string' ||
    !CODE.test(terminal.status)
  )
    return null;
  const turns = integer(counts.turns, 0, parsedBudget.maxTurns);
  const mutations = integer(counts.mutations, 0, parsedBudget.maxMutations);
  const visualObservations = integer(
    counts.visualObservations,
    0,
    parsedBudget.maxVisualObservations,
  );
  if (turns === null || mutations === null || visualObservations === null)
    return null;
  const highestJournalTurn = parsedJournal.reduce(
    (highest, entry) => Math.max(highest, entry.receipt.turn),
    0,
  );
  // ADR 0026 relief is derived from exact attempt/revert PAIRS. A marker by
  // itself — including a leading marker in a truncated/continuation journal —
  // proves no attempt in this record and therefore refunds nothing.
  const mutationAccounting = deriveAgentRunMutationAccountingV1(
    parsedJournal.map(({ receipt: entry }) => {
      const mutation = entry.sideEffect === 'mutation';
      const revert = entry.tool === REVERT_TOOL;
      const repairMarker = entry.summaryCode === 'repair-attempt-reverted';
      const validRevision = revert
        ? entry.revisionAfter === entry.revisionBefore - 1 ||
          entry.revisionAfter === entry.revisionBefore + 1
        : entry.revisionAfter === entry.revisionBefore + 1;
      return {
        mutation,
        skipped: entry.outcome === 'skipped',
        provenSuccessfulMutation:
          mutation &&
          MUTATION_TOOLS.has(entry.tool) &&
          entry.kind === 'execution' &&
          entry.outcome === 'ok' &&
          entry.errorCode === null &&
          validRevision &&
          (repairMarker ? revert : entry.summaryCode === 'executed'),
        revert,
        repairMarker,
        uncertain: false,
        turn: entry.turn,
        revisionBefore: entry.revisionBefore,
        revisionAfter: entry.revisionAfter,
      };
    }),
  );
  if (!mutationAccounting) return null;
  const visualReceipts = parsedJournal.filter(
    (entry) =>
      entry.receipt.outcome === 'ok' &&
      entry.receipt.sideEffect === 'visual-observation',
  ).length;
  if (
    highestJournalTurn > turns ||
    mutationAccounting.mutationAuthorityCurrent > mutations ||
    mutationAccounting.mutationAuthorityPeak > parsedBudget.maxMutations ||
    visualReceipts > visualObservations ||
    !hasCoherentTerminal(terminal.stage as ReceiptStage, terminal.status)
  )
    return null;
  let priorSuccessfulMutation: AgentRunReceiptV1['journal'][number] | null = null;
  for (const parsedEntry of parsedJournal) {
    const entry = parsedEntry.receipt;
    if (!hasValidSuccessfulSemantics(entry)) return null;
    if (entry.outcome === 'ok' && entry.sideEffect === 'mutation') {
      if (entry.tool === REVERT_TOOL) {
        const isImmutableUndo = entry.revisionAfter === entry.revisionBefore - 1;
        const isResourceRestore =
          entry.revisionAfter === entry.revisionBefore + 1;
        if (!isImmutableUndo && !isResourceRestore) return null;
      } else if (entry.revisionAfter !== entry.revisionBefore + 1) return null;
    }
    if (
      entry.outcome === 'ok' &&
      entry.sideEffect !== 'mutation' &&
      entry.revisionAfter !== entry.revisionBefore
    )
      return null;
    if (entry.outcome === 'ok' && entry.sideEffect === 'mutation') {
      if (
        priorSuccessfulMutation &&
        entry.revisionBefore !== priorSuccessfulMutation.revisionAfter
      )
        return null;
      priorSuccessfulMutation = entry;
    }
  }
  const journalByActionId = new Map(
    parsedJournal.map((entry) => [entry.actionId, entry.receipt]),
  );
  for (const inspection of parsedInspections) {
    const match = journalByActionId.get(inspection.actionId);
    if (
      !match ||
      match.kind !== 'execution' ||
      (match.tool !== 'gimpshop.inspect_image' && match.tool !== 'gimpshop.inspect_rect') ||
      match.outcome !== 'ok' ||
      match.sideEffect !== 'none' ||
      match.summaryCode !== 'executed' ||
      match.errorCode !== null ||
      match.revisionBefore !== inspection.receipt.documentRevision ||
      match.revisionAfter !== inspection.receipt.documentRevision
    )
      return null;
  }
  return immutable({
    version: AGENT_RUN_RECEIPT_VERSION,
    model: input.model,
    profile: AGENT_RUN_PROFILE,
    budget: parsedBudget,
    counts: immutable({
      turns,
      provenMutations: mutationAccounting.provenMutationReceipts,
      mutationAuthorityConsumed: mutations,
      visualObservations,
      attemptsReverted: mutationAccounting.provenRepairReverts,
      mutationAuthorityRefunded: mutationAccounting.repairRefunds,
    }),
    terminal: immutable({
      stage: terminal.stage as ReceiptStage,
      status: terminal.status,
    }),
    journal: immutableArray(parsedJournal.map((entry) => entry.receipt)),
    inspections: immutableArray(parsedInspections.map((entry) => entry.receipt)),
    // Conditionally spread: an `undefined`-valued own name would break the
    // canonicalization and exact-record round trips every reader depends on.
    ...(parsedUnservedClauses !== undefined
      ? { unservedClauses: parsedUnservedClauses }
      : {}),
  });
}

/**
 * Produces a local, identity-free handoff. It accepts only exact own data so
 * getters, prototypes, promises, and provider-shaped extras cannot influence
 * the exported receipt.
 */
export function buildAgentRunReceiptV1(value: unknown): AgentRunReceiptV1 | null {
  // Receipts may be assembled from cross-window or revoked-proxy values. Every
  // reflective read above is therefore contained by this final fail-closed fence.
  try {
    return buildAgentRunReceiptUnsafe(value);
  } catch {
    return null;
  }
}

export function agentRunReceiptJsonV1(receipt: AgentRunReceiptV1): string {
  return canonicalStableJson(receipt);
}

/**
 * The three numbers ADR 0026 says a receipt should read: "3 attempts,
 * 2 reverted, 1 committed". `counts.provenMutations` is none of them — it
 * counts every proven mutation *including the reverts themselves*, so that
 * same run reports 5 there. `counts.attemptsReverted` counts exact repair
 * pairs, while `mutationAuthorityRefunded` is separately capped. Neither is a
 * complete survival count because an ordinary operator revert also removes an
 * edit. Nothing derived the committed number at all.
 *
 * `attempts === reverted + committed` by construction here.
 */
export interface AgentRunEditAccountingV1 {
  /** Successful mutations that were not themselves reverts. */
  readonly attempts: number;
  /** Attempts a later proven revert cancelled. */
  readonly reverted: number;
  /** Attempts still standing when the run ended. */
  readonly committed: number;
}

/**
 * Derived by walking the journal, deliberately not by arithmetic on the
 * counts, because both of the obvious formulas are wrong:
 *
 * - `provenMutations − 2 × attemptsReverted` assumes every revert cancels an
 *   attempt recorded in *this* journal. A journal may open on a revert — the
 *   parser admits one, and a continuation segment undoing the previous
 *   segment's edit produces exactly that — and the formula then goes negative.
 * - `lastRevision − firstRevision` assumes a revert moves the revision
 *   backwards. Only the immutable-undo shape does
 *   (`revisionAfter === revisionBefore − 1`). A resource-restore revert moves
 *   it *forwards* (`revisionAfter === revisionBefore + 1`) while leaving the
 *   document at its pre-attempt content, so revision arithmetic reports two
 *   surviving edits for a pair where none survives. The parser admits both
 *   shapes, so any derivation has to be shape-independent.
 *
 * The walk is: a successful revert cancels the most recent mutation still
 * standing and is never counted as standing itself. A revert with nothing left
 * to cancel cancels nothing, so the result can never go negative. Every
 * successful revert counts, not only the `repair-attempt-reverted` ones ADR
 * 0026 refunds: a plain operator-requested revert removes a surviving edit just
 * as completely, and this triple measures what survives, not what was refunded.
 */
export function agentRunEditAccountingV1(
  receipt: AgentRunReceiptV1,
): AgentRunEditAccountingV1 {
  let attempts = 0;
  let standing = 0;
  for (const entry of receipt.journal) {
    if (entry.outcome !== 'ok' || entry.sideEffect !== 'mutation') continue;
    if (entry.tool === REVERT_TOOL) {
      if (standing > 0) standing -= 1;
      continue;
    }
    attempts += 1;
    standing += 1;
  }
  return immutable({ attempts, reverted: attempts - standing, committed: standing });
}

export function agentRunReceiptMarkdownV1(receipt: AgentRunReceiptV1): string {
  const edits = agentRunEditAccountingV1(receipt);
  const lines = [
    `# ${APP_NAME} Agent Run Receipt`,
    '',
    `- Format: \`${receipt.version}\``,
    `- Model: \`${receipt.model}\``,
    `- Profile: \`${receipt.profile}\``,
    `- Run state: \`${receipt.terminal.stage}\` / \`${receipt.terminal.status}\``,
    `- Counts: ${receipt.counts.turns}/${countNoun(receipt.budget.maxTurns, 'turn')}, ${countNoun(receipt.counts.provenMutations, 'proven edit')}, ${receipt.counts.mutationAuthorityConsumed}/${countNoun(receipt.budget.maxMutations, 'mutation-authority unit')} consumed, ${receipt.counts.visualObservations}/${countNoun(receipt.budget.maxVisualObservations, 'visual observation')}`,
    // ADR 0026: reverted attempts are stated even though they cost no net
    // authority. A refund that left no trace in the summary would make a
    // three-attempt run read exactly like a first-try success.
    `- Repair: ${receipt.counts.attemptsReverted} reverted attempt${receipt.counts.attemptsReverted === 1 ? '' : 's'}, ${receipt.counts.mutationAuthorityRefunded} mutation-authority unit${receipt.counts.mutationAuthorityRefunded === 1 ? '' : 's'} refunded`,
    // ADR 0026's sentence, in full. The "proven edits" figure on the Counts
    // line above counts reverts as edits, so a three-attempt repair reads 5
    // there and 3/2/1 here. This line, not that one, answers "what is still in
    // the document". The two can differ from the Repair line above when a
    // revert was requested outright rather than as a refunded repair: that
    // removes an edit without refunding authority.
    `- Edits: ${edits.attempts} attempt${edits.attempts === 1 ? '' : 's'}, ${edits.reverted} reverted, ${edits.committed} committed`,
    '',
    '## Journal',
    ...(receipt.journal.length === 0
      ? ['No journal entries.']
      : receipt.journal.map(
          (entry) =>
            `- Turn ${entry.turn}: ${entry.kind} · ${entry.tool} · ${entry.outcome} · ${entry.sideEffect} · revision ${entry.revisionBefore} → ${entry.revisionAfter} · ${entry.summaryCode}${entry.errorCode ? ` · ${entry.errorCode}` : ''}`,
        )),
    '',
    '## Numeric Inspections',
    ...(receipt.inspections.length === 0
      ? ['No numeric inspections.']
      : receipt.inspections.map(
          (inspection) =>
            `- Revision ${inspection.documentRevision}: ${inspection.scope}, ${inspection.sampleCount} samples — ${canonicalStableJson(inspection.metrics)}`,
        )),
    // ADR 0024 amendment: a partitioned run's durable record states what was
    // NOT done, so "partially done" can never read as "done".
    ...(receipt.unservedClauses !== undefined && receipt.unservedClauses.length > 0
      ? [
          '',
          '## Not Included (Unserved Clauses)',
          ...receipt.unservedClauses.map(
            (clause) => `- “${clause.text}” · ${clause.reason}`,
          ),
        ]
      : []),
  ];
  return lines.join('\n');
}
