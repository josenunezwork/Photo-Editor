/**
 * Compatibility reader for redacted receipts retained by run history.
 *
 * This deliberately produces a projection rather than rebuilding a receipt:
 * history owns the opaque bytes and consumers decide their own eligibility.
 */
import {
  AGENT_RUN_PROFILE,
  AGENT_TOOL_NAMES,
  type AgentJournalEntryV1,
  type AgentRunBudgetV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_IMAGE_INSPECTION_MAX_SAMPLES,
  type AgentImageInspectionScope,
} from '@/lib/automation/agent/agentImageInspection';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/index';
import {
  MAX_AGENT_JOURNAL_ENTRIES,
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  deriveAgentRunMutationAccountingV1,
} from './agentRunLimits';
import { AGENT_RUN_RECEIPT_VERSION } from './agentRunReceipt';

const OWN = Object.prototype.hasOwnProperty;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const CODE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const METRIC_KEY = /^[A-Za-z][A-Za-z0-9]*$/;
const UNSERVED_REASON = /^(?:unmatched|ambiguous|unsafe-term:[a-z][a-z-]{0,31})$/;
const UNSERVED_TEXT_FORBIDDEN =
  // eslint-disable-next-line no-control-regex -- persisted goal fragments reject controls and bidi overrides
  /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069]/;
const STAGES = new Set(['idle', 'active', 'paused', 'finished', 'stopped']);
const KINDS = new Set(['observation', 'tool-call', 'proposal', 'execution', 'validation']);
const OUTCOMES = new Set(['ok', 'rejected', 'failed', 'skipped']);
const SIDE_EFFECTS = new Set(['none', 'visual-observation', 'mutation', 'local-region-review']);
const SUMMARY_CODES = new Set(['observed', 'proposed', 'executed', 'validated', 'review-required', 'no-safe-action', 'repair-attempt-reverted']);
const LEGACY_SUMMARY_CODES = new Set([...SUMMARY_CODES].filter((code) => code !== 'repair-attempt-reverted'));
const ERROR_CODES = new Set(['invalid-observation', 'budget-exhausted', 'validation-failed', 'execution-failed', 'capability-gap']);
const INSPECTION_SCOPES = new Set<AgentImageInspectionScope>([
  'document',
  'active-layer',
  'selection',
  'rect',
]);
const REVERT_TOOL = 'gimpshop.revert_last_agent_change';
const READ_TOOLS = new Set(['gimpshop.get_status', 'gimpshop.inspect_image', 'gimpshop.inspect_rect', 'gimpshop.validate_recipe']);
const LEGACY_MUTATION_TOOLS = new Set<string>(AGENT_TOOL_NAMES.filter((tool) => !READ_TOOLS.has(tool)));
const CURRENT_MUTATION_TOOLS = new Set<string>(
  [...LEGACY_MUTATION_TOOLS].filter((tool) => tool !== 'gimpshop.request_export'),
);

export type PersistedReceiptEraV1 = 'legacy-four' | 'current-six';
export type PersistedReceiptMalformedReasonV1 =
  | 'not-plain-data' | 'shape-invalid' | 'profile-unsupported'
  | 'budget-invalid' | 'counts-invalid' | 'terminal-invalid'
  | 'journal-over-cap' | 'journal-invalid'
  | 'inspections-over-cap' | 'inspections-invalid';
export type PersistedReceiptJournalEntryV1 = Readonly<Pick<AgentJournalEntryV1,
  'turn' | 'kind' | 'tool' | 'outcome' | 'sideEffect' | 'revisionBefore' | 'revisionAfter' | 'summaryCode' | 'errorCode'>>;
export interface PersistedReceiptViewV1 {
  readonly era: PersistedReceiptEraV1;
  readonly version: typeof AGENT_RUN_RECEIPT_VERSION;
  readonly model: string;
  readonly profile: typeof AGENT_RUN_PROFILE;
  readonly budget: AgentRunBudgetV1;
  readonly counts: Readonly<{ turns: number; provenMutations: number; mutationAuthorityConsumed: number; visualObservations: number; attemptsReverted?: number; mutationAuthorityRefunded?: number }>;
  readonly terminal: Readonly<{ stage: 'idle' | 'active' | 'paused' | 'finished' | 'stopped'; status: string }>;
  readonly journal: readonly PersistedReceiptJournalEntryV1[];
  readonly inspections: readonly Readonly<{ documentRevision: number; scope: AgentImageInspectionScope; sampleCount: number; metrics: Readonly<Record<string, unknown>> }>[];
  readonly unservedClauses?: readonly Readonly<{ text: string; reason: string }>[];
}
export type PersistedReceiptDecodeV1 =
  | Readonly<{ kind: 'decoded'; receipt: PersistedReceiptViewV1 }>
  | Readonly<{ kind: 'unsupported-version'; version: string | null }>
  | Readonly<{ kind: 'malformed-v1'; reason: PersistedReceiptMalformedReasonV1 }>;

function fail(reason: PersistedReceiptMalformedReasonV1): PersistedReceiptDecodeV1 { return Object.freeze({ kind: 'malformed-v1', reason }); }
function int(value: unknown, min: number, max: number): number | null { return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max ? value : null; }
function record(value: unknown): Record<string, unknown> | null {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    const names = Object.getOwnPropertyNames(value);
    return readExactDataRecord(value, { required: names }) as Record<string, unknown> | null;
  } catch { return null; }
}
function exact(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> | null {
  const result = record(value); if (!result) return null;
  const keys = Object.keys(result);
  return keys.length >= required.length && keys.length <= required.length + optional.length && required.every((key) => keys.includes(key)) && keys.every((key) => required.includes(key) || optional.includes(key)) ? result : null;
}
function dense(value: unknown, maximum: number): readonly unknown[] | null { return readDenseDataArray(value, maximum); }
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(value); }

function metric(value: unknown, maximumKeys: number, depth = 0): unknown | null {
  if (typeof value === 'number') return int(value, 0, 10_000);
  if (depth > 1 || Array.isArray(value)) return null;
  const input = record(value); if (!input) return null;
  const keys = Object.keys(input); if (keys.length === 0 || keys.length > maximumKeys) return null;
  const output: Record<string, unknown> = Object.create(null);
  for (const key of keys.sort()) { if (!METRIC_KEY.test(key)) return null; const child = metric(input[key], maximumKeys, depth + 1); if (child === null) return null; output[key] = child; }
  return frozen(output);
}

function validSemantics(
  entry: PersistedReceiptJournalEntryV1,
  era: PersistedReceiptEraV1,
): boolean {
  if (entry.summaryCode === 'repair-attempt-reverted' && !(entry.outcome === 'ok' && entry.sideEffect === 'mutation' && entry.tool === REVERT_TOOL)) return false;
  if (entry.outcome !== 'ok') return true;
  if (entry.errorCode !== null) return false;
  if (entry.turn === 0) return entry.kind === 'proposal' && entry.tool === 'none' && entry.sideEffect === 'none' && entry.summaryCode === 'proposed' && entry.revisionBefore === entry.revisionAfter;
  if (entry.sideEffect === 'mutation') {
    const mutationTools = era === 'legacy-four' ? LEGACY_MUTATION_TOOLS : CURRENT_MUTATION_TOOLS;
    return entry.kind === 'execution' && mutationTools.has(entry.tool) && (entry.summaryCode === 'executed' || (entry.summaryCode === 'repair-attempt-reverted' && entry.tool === REVERT_TOOL));
  }
  if (entry.sideEffect === 'visual-observation' || entry.sideEffect === 'local-region-review') return entry.kind === 'validation' && entry.summaryCode === 'review-required';
  if (entry.kind === 'observation') return entry.tool === 'none' && entry.summaryCode === 'observed';
  return entry.kind === 'execution' && READ_TOOLS.has(entry.tool) && (entry.tool === 'gimpshop.validate_recipe' ? entry.summaryCode === 'validated' : entry.summaryCode === 'executed');
}

function coherentTerminal(stage: PersistedReceiptViewV1['terminal']['stage'], status: string): boolean {
  if (status === 'provider-turn-requested') return stage === 'active';
  if (status === 'pause-requested' || status === 'paused-after-bounded-action' || status === 'visual-check-required' || status === 'local-region-review-required') return stage === 'paused';
  if (status === 'run-cleared' || status === 'run-stopped' || status === 'stop-requested' || status === 'result-undone') return stage === 'stopped';
  if (status === 'turn-budget-exhausted' || status === 'visual-budget-exhausted' || status === 'agent-completed' || status === 'agent-needs-user-input' || status === 'agent-budget-exhausted' || status === 'agent-no-safe-action' || status.startsWith('capability-gap-')) return stage === 'finished';
  return true;
}

/** Safely decodes both historically emitted V1 receipt grammars. */
export function decodePersistedAgentRunReceiptV1(value: unknown): PersistedReceiptDecodeV1 {
  try {
    const outer = record(value);
    if (!outer) return fail('not-plain-data');
    const version = outer.version;
    if (version !== AGENT_RUN_RECEIPT_VERSION) return frozen({ kind: 'unsupported-version', version: typeof version === 'string' ? version : null });
    const top = exact(value, ['version', 'model', 'profile', 'budget', 'counts', 'terminal', 'journal', 'inspections'], ['unservedClauses']);
    if (!top || typeof top.model !== 'string' || !MODEL.test(top.model)) return fail('shape-invalid');
    if (top.profile !== AGENT_RUN_PROFILE) return fail('profile-unsupported');
    const budget = exact(top.budget, ['maxTurns', 'maxMutations', 'maxVisualObservations']);
    if (!budget) return fail('budget-invalid');
    const parsedBudget = { maxTurns: int(budget.maxTurns, 1, MAX_AGENT_TURNS), maxMutations: int(budget.maxMutations, 0, MAX_AGENT_MUTATIONS), maxVisualObservations: int(budget.maxVisualObservations, 0, MAX_AGENT_VISUAL_OBSERVATIONS) };
    if (Object.values(parsedBudget).some((part) => part === null)) return fail('budget-invalid');
    const budgetView: AgentRunBudgetV1 = frozen({
      maxTurns: parsedBudget.maxTurns!,
      maxMutations: parsedBudget.maxMutations!,
      maxVisualObservations: parsedBudget.maxVisualObservations!,
    });
    const countsRecord = record(top.counts); if (!countsRecord) return fail('counts-invalid');
    const countKeys = Object.keys(countsRecord).sort();
    const legacy = ['mutationAuthorityConsumed', 'provenMutations', 'turns', 'visualObservations'];
    const current = [...legacy, 'attemptsReverted', 'mutationAuthorityRefunded'].sort();
    const era: PersistedReceiptEraV1 | null = countKeys.join(',') === legacy.join(',') ? 'legacy-four' : countKeys.join(',') === current.join(',') ? 'current-six' : null;
    if (!era) return fail('counts-invalid');
    const turns = int(countsRecord.turns, 0, budgetView.maxTurns); const consumed = int(countsRecord.mutationAuthorityConsumed, 0, budgetView.maxMutations); const visual = int(countsRecord.visualObservations, 0, budgetView.maxVisualObservations); const proven = int(countsRecord.provenMutations, 0, MAX_AGENT_JOURNAL_ENTRIES);
    const reverted = era === 'current-six' ? int(countsRecord.attemptsReverted, 0, MAX_AGENT_JOURNAL_ENTRIES) : undefined;
    const refunded = era === 'current-six' ? int(countsRecord.mutationAuthorityRefunded, 0, MAX_AGENT_MUTATIONS) : undefined;
    if (turns === null || consumed === null || visual === null || proven === null || (era === 'current-six' && (reverted === null || refunded === null))) return fail('counts-invalid');
    const terminal = exact(top.terminal, ['stage', 'status']); if (!terminal || typeof terminal.stage !== 'string' || !STAGES.has(terminal.stage) || typeof terminal.status !== 'string' || !CODE.test(terminal.status) || !coherentTerminal(terminal.stage as PersistedReceiptViewV1['terminal']['stage'], terminal.status)) return fail('terminal-invalid');
    if (Array.isArray(top.journal) && top.journal.length > MAX_AGENT_JOURNAL_ENTRIES) return fail('journal-over-cap');
    const journalInput = dense(top.journal, MAX_AGENT_JOURNAL_ENTRIES); if (!journalInput) return fail('journal-invalid');
    const journal: PersistedReceiptJournalEntryV1[] = []; let priorTurn = era === 'legacy-four' ? 1 : 0; let priorMutation: PersistedReceiptJournalEntryV1 | null = null;
    for (const raw of journalInput) {
      const row = exact(raw, ['turn', 'kind', 'tool', 'outcome', 'sideEffect', 'revisionBefore', 'revisionAfter', 'summaryCode', 'errorCode']); if (!row) return fail('journal-invalid');
      const turn = int(row.turn, era === 'legacy-four' ? 1 : 0, MAX_AGENT_TURNS); const before = int(row.revisionBefore, 0, 2 ** 31 - 1); const after = int(row.revisionAfter, 0, 2 ** 31 - 1);
      if (turn === null || before === null || after === null || turn < priorTurn || typeof row.kind !== 'string' || !KINDS.has(row.kind) || typeof row.tool !== 'string' || (row.tool !== 'none' && !AGENT_TOOL_NAMES.includes(row.tool as typeof AGENT_TOOL_NAMES[number])) || typeof row.outcome !== 'string' || !OUTCOMES.has(row.outcome) || typeof row.sideEffect !== 'string' || !SIDE_EFFECTS.has(row.sideEffect) || typeof row.summaryCode !== 'string' || !(era === 'legacy-four' ? LEGACY_SUMMARY_CODES : SUMMARY_CODES).has(row.summaryCode) || (row.errorCode !== null && (typeof row.errorCode !== 'string' || !ERROR_CODES.has(row.errorCode)))) return fail('journal-invalid');
      const entry = frozen({ turn, kind: row.kind as AgentJournalEntryV1['kind'], tool: row.tool, outcome: row.outcome as AgentJournalEntryV1['outcome'], sideEffect: row.sideEffect as AgentJournalEntryV1['sideEffect'], revisionBefore: before, revisionAfter: after, summaryCode: row.summaryCode as AgentJournalEntryV1['summaryCode'], errorCode: row.errorCode as AgentJournalEntryV1['errorCode'] });
      if (!validSemantics(entry, era) || (entry.outcome === 'ok' && entry.sideEffect === 'mutation' && (entry.tool === REVERT_TOOL ? !(after === before - 1 || after === before + 1) : after !== before + 1)) || (entry.outcome === 'ok' && entry.sideEffect !== 'mutation' && before !== after) || (priorMutation !== null && entry.outcome === 'ok' && entry.sideEffect === 'mutation' && before !== priorMutation.revisionAfter)) return fail('journal-invalid');
      if (entry.outcome === 'ok' && entry.sideEffect === 'mutation') priorMutation = entry;
      priorTurn = turn; journal.push(entry);
    }
    if (Array.isArray(top.inspections) && top.inspections.length > 4) return fail('inspections-over-cap');
    const inspectionsInput = dense(top.inspections, 4); if (!inspectionsInput) return fail('inspections-invalid');
    const inspections: PersistedReceiptViewV1['inspections'][number][] = [];
    for (const raw of inspectionsInput) { const item = exact(raw, ['documentRevision', 'scope', 'sampleCount', 'metrics']); const revision = item ? int(item.documentRevision, 0, 2 ** 31 - 1) : null; const sampleCount = item ? int(item.sampleCount, 1, AGENT_IMAGE_INSPECTION_MAX_SAMPLES) : null; const metrics = item ? metric(item.metrics, era === 'legacy-four' ? 7 : 16) : null; if (!item || revision === null || sampleCount === null || typeof item.scope !== 'string' || !INSPECTION_SCOPES.has(item.scope as AgentImageInspectionScope) || metrics === null || typeof metrics !== 'object' || Array.isArray(metrics)) return fail('inspections-invalid'); inspections.push(frozen({ documentRevision: revision, scope: item.scope as AgentImageInspectionScope, sampleCount, metrics: metrics as Readonly<Record<string, unknown>> })); }
    if (Math.max(0, ...journal.map((entry) => entry.turn)) > turns || journal.filter((entry) => entry.outcome === 'ok' && entry.sideEffect === 'visual-observation').length > visual) return fail('counts-invalid');
    const successfulMutations = journal.filter((entry) => entry.outcome === 'ok' && entry.sideEffect === 'mutation').length;
    let unservedClauses: PersistedReceiptViewV1['unservedClauses'];
    if (OWN.call(top, 'unservedClauses')) { if (era === 'legacy-four') return fail('shape-invalid'); const clauses = dense(top.unservedClauses, 2_000); if (!clauses || clauses.length === 0) return fail('shape-invalid'); let chars = 0; const output: { text: string; reason: string }[] = []; for (const raw of clauses) { const clause = exact(raw, ['text', 'reason']); if (!clause || typeof clause.text !== 'string' || clause.text.length === 0 || clause.text !== clause.text.trim() || clause.text.length > 2_000 || UNSERVED_TEXT_FORBIDDEN.test(clause.text) || typeof clause.reason !== 'string' || !UNSERVED_REASON.test(clause.reason)) return fail('shape-invalid'); chars += clause.text.length; if (chars > 2_000) return fail('shape-invalid'); output.push(frozen({ text: clause.text, reason: clause.reason })); } unservedClauses = frozen(output); }
    if (era === 'legacy-four') { if (successfulMutations !== proven || journal.filter((entry) => entry.sideEffect === 'mutation').length > consumed) return fail('counts-invalid'); }
    else { const accounting = deriveAgentRunMutationAccountingV1(journal.map((entry) => ({ mutation: entry.sideEffect === 'mutation', skipped: entry.outcome === 'skipped', provenSuccessfulMutation: entry.outcome === 'ok' && entry.sideEffect === 'mutation' && entry.errorCode === null && (entry.tool === REVERT_TOOL ? entry.revisionAfter === entry.revisionBefore - 1 || entry.revisionAfter === entry.revisionBefore + 1 : entry.revisionAfter === entry.revisionBefore + 1) && (entry.summaryCode === 'executed' || (entry.summaryCode === 'repair-attempt-reverted' && entry.tool === REVERT_TOOL)), revert: entry.tool === REVERT_TOOL, repairMarker: entry.summaryCode === 'repair-attempt-reverted', uncertain: false, turn: entry.turn, revisionBefore: entry.revisionBefore, revisionAfter: entry.revisionAfter }))); if (!accounting || accounting.provenMutationReceipts !== proven || accounting.provenRepairReverts !== reverted || accounting.repairRefunds !== refunded || accounting.mutationAuthorityCurrent > consumed || accounting.mutationAuthorityPeak > budgetView.maxMutations) return fail('counts-invalid'); }
    return frozen({ kind: 'decoded', receipt: frozen({ era, version: AGENT_RUN_RECEIPT_VERSION, model: top.model, profile: AGENT_RUN_PROFILE, budget: budgetView, counts: frozen({ turns, provenMutations: proven, mutationAuthorityConsumed: consumed, visualObservations: visual, ...(era === 'current-six' ? { attemptsReverted: reverted!, mutationAuthorityRefunded: refunded! } : {}) }), terminal: frozen({ stage: terminal.stage as PersistedReceiptViewV1['terminal']['stage'], status: terminal.status }), journal: frozen(journal), inspections: frozen(inspections), ...(unservedClauses ? { unservedClauses } : {}) }) });
  } catch { return fail('not-plain-data'); }
}
