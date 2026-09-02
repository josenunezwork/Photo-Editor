import {
  AUTOMATION_CORE_BUDGETS,
  canonicalStableJson,
  digestCanonicalJson,
  readDenseDataArray,
  readExactDataRecord,
} from '@/lib/automation/core';
// Deliberately NOT from '../../agent/agentRunProtocol', which re-exports all of
// these: that hub statically imports every per-tool parser and the capability
// catalog, and this module is reachable from the precached automation-jobs
// graph, so the hub edge pinned ~60 kB of Agent-Run-only code into the install
// precache. The leaf and the tool table below are the same single sources of
// truth the hub itself reads.
import {
  deriveAgentRunMutationAccountingV1,
  MAX_AGENT_JOURNAL_ENTRIES,
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  type AgentRunMutationAccountingRowV1,
} from '@/lib/automation/agent/run/agentRunLimits';
import { AGENT_TOOL_NAMES } from '@/lib/automation/agent/capability/agentToolNames';
import { assertDurableAutomationMetadataSafe } from './types';

export const INTERACTIVE_RUN_CHECKPOINT_VERSION = 'interactive-agent-run-checkpoint-v1' as const;
export const INTERACTIVE_RUN_CHECKPOINT_KIND = 'interactive-agent-run' as const;
export const MAX_INTERACTIVE_RUN_PLAN_STEPS = 64;
export const MAX_INTERACTIVE_RUN_EXTERNAL_EFFECTS = 8;
export const MAX_INTERACTIVE_RUN_CHECKPOINT_BYTES = 48 * 1_024;

export type InteractiveRunReloadPhase =
  | 'needs-source-reopen'
  | 'needs-role-rebind'
  | 'needs-exact-preview-review'
  | 'recovery-required';

export type InteractiveRunMutationSettlementClass =
  | 'not-applicable'
  | 'proven-settled'
  | 'outcome-uncertain';

export interface InteractiveRunJournalProjectionV1 {
  readonly sequence: number;
  readonly turn: number;
  readonly kind: 'observation' | 'proposal' | 'execution' | 'validation' | 'checkpoint';
  /** Catalog-bound operation label, never an action, provider, role, layer, or document ID. */
  readonly operationCode: string;
  readonly outcome: 'ok' | 'rejected' | 'failed' | 'skipped' | 'uncertain';
  readonly sideEffect: 'none' | 'visual-observation' | 'mutation' | 'local-region-review' | 'external';
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly summaryCode: string;
  readonly errorCode: string | null;
  readonly settlement: InteractiveRunMutationSettlementClass;
  /** Integrity evidence only. It is never an execution or review capability. */
  readonly receiptDigest: string;
}

export interface InteractiveRunCheckpointV1 {
  readonly version: typeof INTERACTIVE_RUN_CHECKPOINT_VERSION;
  readonly kind: typeof INTERACTIVE_RUN_CHECKPOINT_KIND;
  readonly digests: Readonly<{
    readonly plan: string;
    readonly source: string;
    readonly catalog: string;
    readonly engine: string;
  }>;
  readonly cursor: Readonly<{
    readonly nextTurn: number;
    readonly nextPlanStep: number;
    readonly nextJournalSequence: number;
  }>;
  readonly counters: Readonly<{
    readonly turns: number;
    readonly mutationAuthorityConsumed: number;
    readonly provenMutations: number;
    readonly visualObservations: number;
    readonly externalEffectsInitiated: number;
  }>;
  readonly mutationSettlement: Readonly<{
    readonly proofClass: 'no-mutation-recorded' | 'revision-chain-proven' | 'mutation-outcome-uncertain';
    readonly settledMutations: number;
    readonly lastKnownRevision: number | null;
    /** Digest of the redacted mutation receipt chain, not reusable authority. */
    readonly proofDigest: string | null;
  }>;
  readonly reload: Readonly<{
    readonly phase: InteractiveRunReloadPhase;
    /** A parsed checkpoint is metadata only and can never grant execution. */
    readonly executionAuthority: 'none';
    readonly uncertainQuarantine: boolean;
  }>;
  readonly journal: readonly Readonly<InteractiveRunJournalProjectionV1>[];
  readonly checkpointDigest: string;
}

export interface BuildInteractiveRunJournalProjectionV1Input {
  readonly sequence: number;
  readonly turn: number;
  readonly kind: InteractiveRunJournalProjectionV1['kind'];
  readonly operationCode: string;
  readonly outcome: InteractiveRunJournalProjectionV1['outcome'];
  readonly sideEffect: InteractiveRunJournalProjectionV1['sideEffect'];
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly summaryCode: string;
  readonly errorCode: string | null;
  readonly settlement: InteractiveRunMutationSettlementClass;
}

export interface BuildInteractiveRunCheckpointV1Input {
  readonly digests: InteractiveRunCheckpointV1['digests'];
  readonly cursor: Readonly<{ readonly nextTurn: number; readonly nextPlanStep: number }>;
  readonly counters: Readonly<{
    readonly turns: number;
    readonly mutationAuthorityConsumed: number;
    readonly visualObservations: number;
    readonly externalEffectsInitiated: number;
  }>;
  readonly reloadPhase: InteractiveRunReloadPhase;
  readonly journal: readonly InteractiveRunJournalProjectionV1[];
}

const HASH = /^[a-f0-9]{64}$/;
const CODE = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const RELOAD_PHASES: readonly InteractiveRunReloadPhase[] = Object.freeze([
  'needs-source-reopen',
  'needs-role-rebind',
  'needs-exact-preview-review',
  'recovery-required',
]);
const KINDS: readonly InteractiveRunJournalProjectionV1['kind'][] = Object.freeze([
  'observation', 'proposal', 'execution', 'validation', 'checkpoint',
]);
const OUTCOMES: readonly InteractiveRunJournalProjectionV1['outcome'][] = Object.freeze([
  'ok', 'rejected', 'failed', 'skipped', 'uncertain',
]);
const SIDE_EFFECTS: readonly InteractiveRunJournalProjectionV1['sideEffect'][] = Object.freeze([
  'none', 'visual-observation', 'mutation', 'local-region-review', 'external',
]);
const SETTLEMENTS: readonly InteractiveRunMutationSettlementClass[] = Object.freeze([
  'not-applicable', 'proven-settled', 'outcome-uncertain',
]);
const OPERATION_CODES: readonly string[] = Object.freeze([
  'none',
  ...AGENT_TOOL_NAMES,
  'gimpshop.export',
  'gimpshop.place_linked_document',
  'visual-review',
  'local-region-review',
  'checkpoint',
]);
const NON_MUTATING_AGENT_OPERATION_CODES = Object.freeze([
  'gimpshop.get_status',
  'gimpshop.inspect_image',
  'gimpshop.inspect_rect',
  'gimpshop.validate_recipe',
  'gimpshop.request_export',
]);
const REVERT_OPERATION_CODE = 'gimpshop.revert_last_agent_change';
const REPAIR_MARKER = 'repair-attempt-reverted';

const RECEIPT_KEYS = Object.freeze([
  'sequence', 'turn', 'kind', 'operationCode', 'outcome', 'sideEffect',
  'revisionBefore', 'revisionAfter', 'summaryCode', 'errorCode', 'settlement', 'receiptDigest',
]);
const RECEIPT_INPUT_KEYS = Object.freeze(RECEIPT_KEYS.slice(0, -1));
const CHECKPOINT_KEYS = Object.freeze([
  'version', 'kind', 'digests', 'cursor', 'counters', 'mutationSettlement',
  'reload', 'journal', 'checkpointDigest',
]);
const CHECKPOINT_WITHOUT_DIGEST_KEYS = Object.freeze(CHECKPOINT_KEYS.slice(0, -1));
const DIGEST_KEYS = Object.freeze(['plan', 'source', 'catalog', 'engine']);
const CURSOR_KEYS = Object.freeze(['nextTurn', 'nextPlanStep', 'nextJournalSequence']);
const BUILD_CURSOR_KEYS = Object.freeze(['nextTurn', 'nextPlanStep']);
const COUNTER_KEYS = Object.freeze([
  'turns', 'mutationAuthorityConsumed', 'provenMutations', 'visualObservations', 'externalEffectsInitiated',
]);
const BUILD_COUNTER_KEYS = Object.freeze([
  'turns', 'mutationAuthorityConsumed', 'visualObservations', 'externalEffectsInitiated',
]);
const SETTLEMENT_KEYS = Object.freeze(['proofClass', 'settledMutations', 'lastKnownRevision', 'proofDigest']);
const RELOAD_KEYS = Object.freeze(['phase', 'executionAuthority', 'uncertainQuarantine']);

const RECEIPT_BUDGET = Object.freeze({ maxDepth: 3, maxNodes: 32, maxStringCodeUnits: 512, maxUtf8Bytes: 2_048 });
const CHECKPOINT_BUDGET = Object.freeze({
  maxDepth: 6,
  maxNodes: 512,
  maxStringCodeUnits: 16_384,
  maxUtf8Bytes: MAX_INTERACTIVE_RUN_CHECKPOINT_BYTES,
});

function integer(value: unknown, minimum: number, maximum: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum
    ? value
    : null;
}

function member<T extends string>(value: unknown, choices: readonly T[]): T | null {
  if (typeof value !== 'string') return null;
  for (let index = 0; index < choices.length; index += 1) if (choices[index] === value) return value as T;
  return null;
}

function hash(value: unknown): string | null {
  return typeof value === 'string' && HASH.test(value) ? value : null;
}

function code(value: unknown): string | null {
  return typeof value === 'string' && CODE.test(value) ? value : null;
}

function freeze<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value);
}

function freezeArray<T>(value: readonly T[]): readonly T[] {
  return Object.freeze(value.slice());
}

function safeMetadata(value: unknown): boolean {
  try {
    assertDurableAutomationMetadataSafe(value, 'interactiveRunCheckpoint');
    return true;
  } catch {
    return false;
  }
}

function validateReceiptSemantics(
  receipt: Omit<InteractiveRunJournalProjectionV1, 'receiptDigest'>,
): boolean {
  const effectRequiresSettlement = receipt.sideEffect === 'mutation' || receipt.sideEffect === 'external';
  if (!effectRequiresSettlement) {
    return receipt.settlement === 'not-applicable'
      && receipt.outcome !== 'uncertain'
      && receipt.revisionAfter === receipt.revisionBefore;
  }
  if (receipt.outcome === 'uncertain') return receipt.settlement === 'outcome-uncertain';
  if (receipt.settlement !== 'proven-settled') return false;
  if (receipt.sideEffect === 'external') return receipt.revisionAfter === receipt.revisionBefore;
  if (receipt.outcome === 'ok') {
    return receipt.revisionAfter === receipt.revisionBefore + 1
      || receipt.revisionAfter === receipt.revisionBefore - 1;
  }
  return receipt.revisionAfter === receipt.revisionBefore;
}

function readReceiptWithoutDigest(value: unknown): Omit<InteractiveRunJournalProjectionV1, 'receiptDigest'> | null {
  const input = readExactDataRecord(value, { required: RECEIPT_INPUT_KEYS });
  if (!input) return null;
  const sequence = integer(input.sequence, 0, MAX_AGENT_JOURNAL_ENTRIES - 1);
  const turn = integer(input.turn, 1, MAX_AGENT_TURNS);
  const kind = member(input.kind, KINDS);
  const operationCode = member(input.operationCode, OPERATION_CODES);
  const outcome = member(input.outcome, OUTCOMES);
  const sideEffect = member(input.sideEffect, SIDE_EFFECTS);
  const revisionBefore = integer(input.revisionBefore, 0, 2 ** 31 - 1);
  const revisionAfter = integer(input.revisionAfter, 0, 2 ** 31 - 1);
  const summaryCode = code(input.summaryCode);
  const errorCode = input.errorCode === null ? null : code(input.errorCode);
  const settlement = member(input.settlement, SETTLEMENTS);
  if (sequence === null || turn === null || !kind || !operationCode || !outcome || !sideEffect
    || revisionBefore === null || revisionAfter === null || !summaryCode
    || (input.errorCode !== null && !errorCode) || !settlement) return null;
  if ((outcome === 'ok' && errorCode !== null) || (outcome !== 'ok' && errorCode === null)) return null;
  const result = freeze({
    sequence, turn, kind, operationCode, outcome, sideEffect,
    revisionBefore, revisionAfter, summaryCode, errorCode, settlement,
  });
  if (!validateReceiptSemantics(result) || !safeMetadata(result)) return null;
  try { canonicalStableJson(result, RECEIPT_BUDGET); } catch { return null; }
  return result;
}

async function receiptDigest(value: Omit<InteractiveRunJournalProjectionV1, 'receiptDigest'>): Promise<string> {
  return digestCanonicalJson(value, RECEIPT_BUDGET, { domain: 'gimpshop/interactive-run-journal/v1' });
}

async function parseReceipt(value: unknown): Promise<Readonly<InteractiveRunJournalProjectionV1> | null> {
  const input = readExactDataRecord(value, { required: RECEIPT_KEYS });
  if (!input) return null;
  const parsed = readReceiptWithoutDigest({
    sequence: input.sequence,
    turn: input.turn,
    kind: input.kind,
    operationCode: input.operationCode,
    outcome: input.outcome,
    sideEffect: input.sideEffect,
    revisionBefore: input.revisionBefore,
    revisionAfter: input.revisionAfter,
    summaryCode: input.summaryCode,
    errorCode: input.errorCode,
    settlement: input.settlement,
  });
  const claimedDigest = hash(input.receiptDigest);
  if (!parsed || !claimedDigest || await receiptDigest(parsed) !== claimedDigest) return null;
  return freeze({ ...parsed, receiptDigest: claimedDigest });
}

/** Builds one identity-free, integrity-bound journal projection. */
export async function buildInteractiveRunJournalProjectionV1(
  value: unknown,
): Promise<Readonly<InteractiveRunJournalProjectionV1> | null> {
  try {
    const parsed = readReceiptWithoutDigest(value);
    if (!parsed) return null;
    return freeze({ ...parsed, receiptDigest: await receiptDigest(parsed) });
  } catch {
    return null;
  }
}

interface ParsedCheckpointBody {
  readonly version: typeof INTERACTIVE_RUN_CHECKPOINT_VERSION;
  readonly kind: typeof INTERACTIVE_RUN_CHECKPOINT_KIND;
  readonly digests: InteractiveRunCheckpointV1['digests'];
  readonly cursor: InteractiveRunCheckpointV1['cursor'];
  readonly counters: InteractiveRunCheckpointV1['counters'];
  readonly mutationSettlement: InteractiveRunCheckpointV1['mutationSettlement'];
  readonly reload: InteractiveRunCheckpointV1['reload'];
  readonly journal: readonly Readonly<InteractiveRunJournalProjectionV1>[];
}

async function checkpointProofDigest(
  journal: readonly InteractiveRunJournalProjectionV1[],
): Promise<string | null> {
  const mutationDigests: string[] = [];
  for (let index = 0; index < journal.length; index += 1) {
    const entry = journal[index]!;
    if (entry.sideEffect === 'mutation') mutationDigests.push(entry.receiptDigest);
  }
  if (mutationDigests.length === 0) return null;
  return digestCanonicalJson(mutationDigests, AUTOMATION_CORE_BUDGETS.parser, {
    domain: 'gimpshop/interactive-run-mutation-settlement/v1',
  });
}

/**
 * Derives both the current net and the durable prefix peak from the redacted
 * append-only journal. The persisted counter intentionally stores the peak so
 * database updates remain monotonic; live authority must use `Current`.
 */
export function deriveInteractiveRunMutationAccountingV1(
  journal: readonly InteractiveRunJournalProjectionV1[],
) {
  const normalized: AgentRunMutationAccountingRowV1[] = [];
  for (let index = 0; index < journal.length; index += 1) {
    const entry = journal[index]!;
    const mutation = entry.sideEffect === 'mutation';
    const revert = entry.operationCode === REVERT_OPERATION_CODE;
    const repairMarker = entry.summaryCode === REPAIR_MARKER;
    const operationMutates =
      member(entry.operationCode, AGENT_TOOL_NAMES) !== null &&
      member(entry.operationCode, NON_MUTATING_AGENT_OPERATION_CODES) === null;
    const validRevision = revert
      ? entry.revisionAfter === entry.revisionBefore - 1 ||
        entry.revisionAfter === entry.revisionBefore + 1
      : entry.revisionAfter === entry.revisionBefore + 1;
    Object.defineProperty(normalized, normalized.length, {
      configurable: true,
      enumerable: true,
      value: {
        mutation,
        skipped: entry.outcome === 'skipped',
        provenSuccessfulMutation:
          mutation &&
          operationMutates &&
          entry.kind === 'execution' &&
          entry.outcome === 'ok' &&
          entry.errorCode === null &&
          entry.settlement === 'proven-settled' &&
          validRevision &&
          (repairMarker ? revert : entry.summaryCode === 'executed'),
        revert,
        repairMarker,
        uncertain:
          mutation && entry.settlement === 'outcome-uncertain',
        turn: entry.turn,
        revisionBefore: entry.revisionBefore,
        revisionAfter: entry.revisionAfter,
      },
      writable: true,
    });
  }
  return deriveAgentRunMutationAccountingV1(normalized);
}

function validateJournalAndCounts(body: ParsedCheckpointBody): boolean {
  let priorTurn = 0;
  let priorMutationRevision: number | null = null;
  let mutationRows = 0;
  let successfulVisuals = 0;
  let externalReceipts = 0;
  let uncertainIndex = -1;
  for (let index = 0; index < body.journal.length; index += 1) {
    const entry = body.journal[index]!;
    if (entry.sequence !== index || entry.turn < priorTurn || entry.turn > body.counters.turns) return false;
    priorTurn = entry.turn;
    if (entry.sideEffect === 'mutation') {
      mutationRows += 1;
      if (entry.settlement === 'proven-settled' && entry.outcome === 'ok') {
        if (priorMutationRevision !== null && entry.revisionBefore !== priorMutationRevision) return false;
        priorMutationRevision = entry.revisionAfter;
      }
    }
    if (entry.sideEffect === 'visual-observation' && entry.outcome === 'ok') successfulVisuals += 1;
    if (entry.sideEffect === 'external') externalReceipts += 1;
    if (entry.settlement === 'outcome-uncertain') {
      if (uncertainIndex !== -1) return false;
      uncertainIndex = index;
    }
  }
  const mutationAccounting = deriveInteractiveRunMutationAccountingV1(
    body.journal,
  );
  if (!mutationAccounting) return false;
  if (uncertainIndex !== -1 && uncertainIndex !== body.journal.length - 1) return false;
  if (body.cursor.nextJournalSequence !== body.journal.length
    || body.cursor.nextTurn < body.counters.turns
    || body.counters.provenMutations !== mutationAccounting.provenMutationReceipts
    || (uncertainIndex === -1
      ? body.counters.mutationAuthorityConsumed !== mutationAccounting.mutationAuthorityPeak
      : body.counters.mutationAuthorityConsumed < mutationAccounting.mutationAuthorityPeak)
    || body.counters.visualObservations < successfulVisuals
    || body.counters.externalEffectsInitiated < externalReceipts) return false;
  const uncertain = uncertainIndex !== -1;
  if (body.reload.uncertainQuarantine !== uncertain) return false;
  if (uncertain && body.reload.phase !== 'recovery-required') return false;
  if (uncertain !== (body.mutationSettlement.proofClass === 'mutation-outcome-uncertain')) return false;
  if (!uncertain && mutationRows === 0 && body.mutationSettlement.proofClass !== 'no-mutation-recorded') return false;
  if (!uncertain && mutationRows > 0 && body.mutationSettlement.proofClass !== 'revision-chain-proven') return false;
  return body.mutationSettlement.settledMutations === mutationAccounting.provenMutationReceipts;
}

async function parseCheckpointBody(value: unknown): Promise<ParsedCheckpointBody | null> {
  const input = readExactDataRecord(value, { required: CHECKPOINT_WITHOUT_DIGEST_KEYS });
  if (!input || input.version !== INTERACTIVE_RUN_CHECKPOINT_VERSION || input.kind !== INTERACTIVE_RUN_CHECKPOINT_KIND) return null;
  const rawDigests = readExactDataRecord(input.digests, { required: DIGEST_KEYS });
  const rawCursor = readExactDataRecord(input.cursor, { required: CURSOR_KEYS });
  const rawCounters = readExactDataRecord(input.counters, { required: COUNTER_KEYS });
  const rawSettlement = readExactDataRecord(input.mutationSettlement, { required: SETTLEMENT_KEYS });
  const rawReload = readExactDataRecord(input.reload, { required: RELOAD_KEYS });
  const rawJournal = readDenseDataArray(input.journal, MAX_AGENT_JOURNAL_ENTRIES);
  if (!rawDigests || !rawCursor || !rawCounters || !rawSettlement || !rawReload || !rawJournal) return null;
  const plan = hash(rawDigests.plan), source = hash(rawDigests.source), catalog = hash(rawDigests.catalog), engine = hash(rawDigests.engine);
  const nextTurn = integer(rawCursor.nextTurn, 1, MAX_AGENT_TURNS + 1);
  const nextPlanStep = integer(rawCursor.nextPlanStep, 0, MAX_INTERACTIVE_RUN_PLAN_STEPS);
  const nextJournalSequence = integer(rawCursor.nextJournalSequence, 0, MAX_AGENT_JOURNAL_ENTRIES);
  const turns = integer(rawCounters.turns, 0, MAX_AGENT_TURNS);
  const mutationAuthorityConsumed = integer(rawCounters.mutationAuthorityConsumed, 0, MAX_AGENT_MUTATIONS);
  const provenMutations = integer(rawCounters.provenMutations, 0, MAX_AGENT_JOURNAL_ENTRIES);
  const visualObservations = integer(rawCounters.visualObservations, 0, MAX_AGENT_VISUAL_OBSERVATIONS);
  const externalEffectsInitiated = integer(rawCounters.externalEffectsInitiated, 0, MAX_INTERACTIVE_RUN_EXTERNAL_EFFECTS);
  const proofClass = member(rawSettlement.proofClass, ['no-mutation-recorded', 'revision-chain-proven', 'mutation-outcome-uncertain'] as const);
  const settledMutations = integer(rawSettlement.settledMutations, 0, MAX_AGENT_JOURNAL_ENTRIES);
  const lastKnownRevision = rawSettlement.lastKnownRevision === null ? null : integer(rawSettlement.lastKnownRevision, 0, 2 ** 31 - 1);
  const proofDigest = rawSettlement.proofDigest === null ? null : hash(rawSettlement.proofDigest);
  const phase = member(rawReload.phase, RELOAD_PHASES);
  if (!plan || !source || !catalog || !engine || nextTurn === null || nextPlanStep === null || nextJournalSequence === null
    || turns === null || mutationAuthorityConsumed === null || provenMutations === null || visualObservations === null
    || externalEffectsInitiated === null || !proofClass || settledMutations === null
    || (rawSettlement.lastKnownRevision !== null && lastKnownRevision === null)
    || (rawSettlement.proofDigest !== null && !proofDigest) || !phase
    || rawReload.executionAuthority !== 'none' || typeof rawReload.uncertainQuarantine !== 'boolean') return null;
  const journal: Readonly<InteractiveRunJournalProjectionV1>[] = [];
  for (let index = 0; index < rawJournal.length; index += 1) {
    const entry = await parseReceipt(rawJournal[index]);
    if (!entry) return null;
    journal.push(entry);
  }
  const body = freeze({
    version: INTERACTIVE_RUN_CHECKPOINT_VERSION,
    kind: INTERACTIVE_RUN_CHECKPOINT_KIND,
    digests: freeze({ plan, source, catalog, engine }),
    cursor: freeze({ nextTurn, nextPlanStep, nextJournalSequence }),
    counters: freeze({ turns, mutationAuthorityConsumed, provenMutations, visualObservations, externalEffectsInitiated }),
    mutationSettlement: freeze({ proofClass, settledMutations, lastKnownRevision, proofDigest }),
    reload: freeze({ phase, executionAuthority: 'none' as const, uncertainQuarantine: rawReload.uncertainQuarantine }),
    journal: freezeArray(journal),
  });
  if (!validateJournalAndCounts(body)) return null;
  const expectedProof = await checkpointProofDigest(body.journal);
  if (body.mutationSettlement.proofDigest !== expectedProof) return null;
  const lastEntry = body.journal[body.journal.length - 1];
  if (body.mutationSettlement.lastKnownRevision !== (lastEntry?.revisionAfter ?? null)) return null;
  if (!safeMetadata(body)) return null;
  try { canonicalStableJson(body, CHECKPOINT_BUDGET); } catch { return null; }
  return body;
}

async function checkpointDigest(body: ParsedCheckpointBody): Promise<string> {
  return digestCanonicalJson(body, CHECKPOINT_BUDGET, { domain: 'gimpshop/interactive-run-checkpoint/v1' });
}

/**
 * Builds a durable metadata checkpoint. Counts and proof class are derived or
 * cross-checked; the result explicitly carries no reload execution authority.
 */
export async function buildInteractiveRunCheckpointV1(
  value: unknown,
): Promise<Readonly<InteractiveRunCheckpointV1> | null> {
  try {
    const input = readExactDataRecord(value, { required: ['digests', 'cursor', 'counters', 'reloadPhase', 'journal'] });
    if (!input) return null;
    const digests = readExactDataRecord(input.digests, { required: DIGEST_KEYS });
    const cursor = readExactDataRecord(input.cursor, { required: BUILD_CURSOR_KEYS });
    const counters = readExactDataRecord(input.counters, { required: BUILD_COUNTER_KEYS });
    const journal = readDenseDataArray(input.journal, MAX_AGENT_JOURNAL_ENTRIES);
    const phase = member(input.reloadPhase, RELOAD_PHASES);
    if (!digests || !cursor || !counters || !journal || !phase) return null;
    const parsedJournal: Readonly<InteractiveRunJournalProjectionV1>[] = [];
    for (let index = 0; index < journal.length; index += 1) {
      const parsed = await parseReceipt(journal[index]);
      if (!parsed) return null;
      parsedJournal.push(parsed);
    }
    const mutationAccounting = deriveInteractiveRunMutationAccountingV1(
      parsedJournal,
    );
    if (!mutationAccounting) return null;
    let uncertain = false;
    for (let index = 0; index < parsedJournal.length; index += 1) {
      const entry = parsedJournal[index]!;
      if (entry.settlement === 'outcome-uncertain') uncertain = true;
    }
    const proofDigest = await checkpointProofDigest(parsedJournal);
    const lastEntry = parsedJournal[parsedJournal.length - 1];
    const mutationReceiptCount = parsedJournal.filter((entry) => entry.sideEffect === 'mutation').length;
    const bodyCandidate = {
      version: INTERACTIVE_RUN_CHECKPOINT_VERSION,
      kind: INTERACTIVE_RUN_CHECKPOINT_KIND,
      digests,
      cursor: { nextTurn: cursor.nextTurn, nextPlanStep: cursor.nextPlanStep, nextJournalSequence: parsedJournal.length },
      counters: {
        turns: counters.turns,
        mutationAuthorityConsumed: counters.mutationAuthorityConsumed,
        provenMutations: mutationAccounting.provenMutationReceipts,
        visualObservations: counters.visualObservations,
        externalEffectsInitiated: counters.externalEffectsInitiated,
      },
      mutationSettlement: {
        proofClass: uncertain ? 'mutation-outcome-uncertain' : mutationReceiptCount > 0 ? 'revision-chain-proven' : 'no-mutation-recorded',
        settledMutations: mutationAccounting.provenMutationReceipts,
        lastKnownRevision: lastEntry?.revisionAfter ?? null,
        proofDigest,
      },
      reload: { phase, executionAuthority: 'none', uncertainQuarantine: uncertain },
      journal: parsedJournal,
    };
    return await finishCheckpoint(bodyCandidate);
  } catch {
    return null;
  }
}

async function finishCheckpoint(value: unknown): Promise<Readonly<InteractiveRunCheckpointV1> | null> {
  const body = await parseCheckpointBody(value);
  if (!body) return null;
  const digest = await checkpointDigest(body);
  const checkpoint = freeze({ ...body, checkpointDigest: digest });
  if (!safeMetadata(checkpoint)) return null;
  try { canonicalStableJson(checkpoint, CHECKPOINT_BUDGET); } catch { return null; }
  return checkpoint;
}

/** Parses and integrity-checks an untrusted persisted checkpoint. */
export async function parseInteractiveRunCheckpointV1(
  value: unknown,
): Promise<Readonly<InteractiveRunCheckpointV1> | null> {
  try {
    const input = readExactDataRecord(value, { required: CHECKPOINT_KEYS });
    if (!input) return null;
    const bodyInput: Record<string, unknown> = {};
    for (let index = 0; index < CHECKPOINT_WITHOUT_DIGEST_KEYS.length; index += 1) {
      const key = CHECKPOINT_WITHOUT_DIGEST_KEYS[index]!;
      bodyInput[key] = input[key];
    }
    const body = await parseCheckpointBody(bodyInput);
    const claimedDigest = hash(input.checkpointDigest);
    if (!body || !claimedDigest || await checkpointDigest(body) !== claimedDigest) return null;
    return freeze({ ...body, checkpointDigest: claimedDigest });
  } catch {
    return null;
  }
}

/** Canonical storage bytes; callers must still persist through the Jobs database. */
export function serializeInteractiveRunCheckpointV1(checkpoint: InteractiveRunCheckpointV1): string {
  return canonicalStableJson(checkpoint, CHECKPOINT_BUDGET);
}
