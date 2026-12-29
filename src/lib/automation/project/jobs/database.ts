import type { StoredCandidateGlance } from './projectMethodCandidateCodec';
import { isNewerVersionJobRow } from './newerVersionJobRow';
import type { ProjectMethodPublicationData } from './projectMethodLibrary';
import { PROJECT_METHOD_APPLY_CHUNK_SIZE, PROJECT_METHOD_JOB_KIND, decodeProjectMethodKeep, type ProjectMethodCandidateRecord, type ProjectMethodHeldDraft, type ProjectMethodKeepJournal, type ProjectMethodMarkLearningOutcome, type ProjectMethodReviewOverride } from './projectMethodTypes';
import type { CapturedMethodJournalWrite, MethodJournalWrite, PrefetchedMethodUndoTarget, ProjectMethodStageResult, ProjectMethodStoppedRunRelease } from './projectMethodStorage';
import type { LibraryProject } from '@/lib/library/types';
import type { AutomationProjectResultReceipt } from '@/lib/automation/recipe/runtime';
import {
  DEFAULT_AUTOMATION_JOBS_POLICY,
  assertDurableAutomationMetadataSafe,
  automationJobAllowsSeriesReviewV1,
  decodeAutomationJobArtifact,
  decodeAutomationJobEvent,
  decodeAutomationJobItem,
  decodeAutomationJobLibraryReviewJournalV1,
  decodeAutomationJobPlan,
  decodeAutomationJobRecord,
  decodeAutomationJobRecordWithDecodedPlan,
  createInteractiveAgentRunJobPlan,
  hasAutomationJobAttentionCondition,
  INTERACTIVE_AGENT_RUN_JOB_KIND,
  CREATIVE_SERIES_JOB_KIND,
  PROJECT_LOOK_ROLLOUT_JOB_KIND,
  isTerminalAutomationJob,
  utf8AutomationBytes,
  type AutomationJobEventPayload,
  type AutomationJobEventRecord,
  type AutomationJobArtifact,
  type AutomationJobFence,
  type AutomationJobOutcome,
  type AutomationJobPlan,
  type AutomationJobRecord,
  type AutomationJobItem,
  type AutomationJobMethodHold,
  type AutomationJobResolvedDecision,
  type AutomationJobAdaptiveVerificationReceipt,
  type AutomationJobCriticReceipt,
  type AutomationJobLibraryVersionReceiptV1,
  type AutomationJobReviewDecisionV1,
  type AutomationJobLibraryReviewJournalV1,
  type AutomationJobsPolicy,
  type AutomationJobStatus,
  type AutomationJobSubmission,
  type AutomationJobWorkerEventPayload,
} from './types';
import { isExactDataRecord } from '@/lib/automation/guards';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import type { SeriesDraftCleanupV1, SeriesDraftPayloadV1, SeriesDraftRecordV1 } from '@/lib/automation/agent/creativePartner/series/seriesPersistence';
import type { InteractiveRunCheckpointV1 } from './interactiveRunCheckpoint';
import type { AutomationJobTargetResultsReadResult } from './targetResultsSnapshot';
import {
  buildProjectBatchCancellationReport,
  buildProjectBatchUnavailableCancellationReport,
  upsertProjectBatchCancellationReport as upsertCancellationReportArtifact,
} from './projectBatchReport';
import { adaptiveDecisionMatchesEnvelope, adaptiveVerificationMatchesEnvelope } from './adaptiveResolver';
import {
  createAutomationIdbEnvelope,
  idbRequestResult,
  type AutomationIdbEnvelope,
} from '@/lib/automation/core/index';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Schema and Public Contracts      — Store names, lazy checkpoint types, and result unions define the durable jobs boundary.
//   2. Record and Checkpoint Helpers    — Validation, state repair, checkpoint envelopes, and batch guards share record invariants.
//   3. Lease and Corruption Recovery    — Expiry, deadline reanchoring, and quarantine preserve fail-closed running-job recovery.
//   4. Automation Jobs Database         — CRUD, fenced execution, item ledgers, controls, events, pins, and GC share transactions.
//   5. Shared Database Singleton        — The process-wide repository instance remains beside the class and schema it opens.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Schema and Public Contracts ────────────────────────────────────────────

export const AUTOMATION_JOBS_DB_NAME = 'gimpshop-automation-jobs';
// Older clients reject the added batch summary field and do not update detached candidate counters.
// v8 adds the seven empty project record stores. An older client is refused by the version, as for every earlier bump.
export const AUTOMATION_JOBS_DB_VERSION = 8;
export const AUTOMATION_METHOD_CANDIDATES_STORE = 'methodCandidates';
export const AUTOMATION_METHOD_PUBLICATIONS_STORE = 'methodPublications';
export const AUTOMATION_JOBS_STORE = 'jobs';
export const AUTOMATION_JOB_EVENTS_STORE = 'events';
export const AUTOMATION_JOB_ITEMS_STORE = 'jobItems';
export const AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE = 'interactiveRunCheckpoints';
/** ADR 0084 compatibility store. No draft writer or payload reader is enabled. */
export const AUTOMATION_SERIES_DRAFTS_STORE = 'seriesDrafts';
/** Project record stores (ADR 0294). The v8 upgrade creates them empty; rows are read and written only by `project/record/projectRecordDb.ts`. */
export const AUTOMATION_PROJECT_RECORD_STORE = 'projectRecord';
export const AUTOMATION_REMEMBERED_FIXES_STORE = 'rememberedFixes';
export const AUTOMATION_PHOTO_FEATURES_STORE = 'photoFeatures';
export const AUTOMATION_PHOTO_LATEST_STORE = 'photoLatest';
export const AUTOMATION_RESULT_EVIDENCE_STORE = 'resultEvidence';
export const AUTOMATION_RUN_BINDINGS_STORE = 'runBindings';
export const AUTOMATION_RECORD_META_STORE = 'recordMeta';
export type AutomationProjectRecordStoreName =
  | typeof AUTOMATION_PROJECT_RECORD_STORE | typeof AUTOMATION_REMEMBERED_FIXES_STORE | typeof AUTOMATION_PHOTO_FEATURES_STORE
  | typeof AUTOMATION_PHOTO_LATEST_STORE | typeof AUTOMATION_RESULT_EVIDENCE_STORE | typeof AUTOMATION_RUN_BINDINGS_STORE
  | typeof AUTOMATION_RECORD_META_STORE;
const PROJECT_RECORD_STORES: ReadonlySet<string> = new Set<AutomationProjectRecordStoreName>([
  AUTOMATION_PROJECT_RECORD_STORE, AUTOMATION_REMEMBERED_FIXES_STORE, AUTOMATION_PHOTO_FEATURES_STORE, AUTOMATION_PHOTO_LATEST_STORE,
  AUTOMATION_RESULT_EVIDENCE_STORE, AUTOMATION_RUN_BINDINGS_STORE, AUTOMATION_RECORD_META_STORE,
]);
export const AGENT_SHIFT_NOT_BEFORE_HORIZON_MS = 7 * 24 * 60 * 60 * 1_000;

/**
 * Identity-only stand-in for a cleanup capture that could not be taken because
 * the cleanup parsers live in an on-demand chunk install precache excludes. It
 * carries no targets and no fence: a deferred cleanup has touched nothing, so
 * it is never a receipt for deletion — only a durable instruction to capture
 * later, bound to the exact project incarnation the Library deleted.
 */
export interface DeferredSeriesDraftCleanupV1 {
  readonly version: 'series-draft-cleanup-deferred-v1';
  readonly projectId: string;
  readonly projectIncarnation: string;
  readonly operationId: string;
}

const boundedCleanupIdentity = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 128;

/**
 * Deliberately pure and dependency-free: the Library reads deferred journal
 * rows on the same offline path that could not fetch the capture parsers, so
 * this recognizer must never reach the on-demand chunk itself.
 */
export function parseDeferredSeriesDraftCleanupV1(value: unknown): DeferredSeriesDraftCleanupV1 | null {
  if (!isExactDataRecord(value)
    || Object.keys(value).sort().join(',') !== 'operationId,projectId,projectIncarnation,version'
    || value.version !== 'series-draft-cleanup-deferred-v1'
    || !boundedCleanupIdentity(value.projectId) || !boundedCleanupIdentity(value.projectIncarnation)
    || !boundedCleanupIdentity(value.operationId)) return null;
  return Object.freeze({ version: 'series-draft-cleanup-deferred-v1', projectId: value.projectId,
    projectIncarnation: value.projectIncarnation, operationId: value.operationId });
}

type InteractiveRunCheckpointModule = typeof import('./interactiveRunCheckpoint');
let interactiveRunCheckpointModule: Promise<InteractiveRunCheckpointModule> | null = null;

/**
 * Interactive Agent Run checkpoints are a first-use feature, while this
 * database module is boot-reachable so queued ordinary Jobs can resume. Keep
 * the checkpoint parser behind its real use boundary: loading the app or
 * listing ordinary jobs must not fetch Agent Run's lazy graph.
 */
async function parseInteractiveRunCheckpointV1(
  value: unknown,
): Promise<InteractiveRunCheckpointV1 | null> {
  interactiveRunCheckpointModule ??= import('./interactiveRunCheckpoint');
  const module = await interactiveRunCheckpointModule;
  return module.parseInteractiveRunCheckpointV1(value);
}

function libraryReviewReceiptMatches(a: AutomationJobLibraryVersionReceiptV1, b: AutomationJobLibraryVersionReceiptV1): boolean {
  return a.version === b.version && a.state === b.state && a.versionId === b.versionId
    && a.priorTileId === b.priorTileId && a.currentTileId === b.currentTileId
    && a.alternateVersionId === b.alternateVersionId && a.projectUpdatedAt === b.projectUpdatedAt && a.at === b.at;
}

const RUNNING_LEASE_CLOCK_AHEAD_TOLERANCE_MS = 1_000;
// A durable wall-clock deadline can appear arbitrarily far in the future when
// the system clock moves backward. Do not immediately fence the recorded
// owner: re-anchor an implausible deadline to one full grace window so a live
// owner can renew with the same fence. A dead owner can then block origin-wide
// claims for at most this additional interval.
const MAX_RUNNING_LEASE_FUTURE_HORIZON_MS = 60_000;

/**
 * The envelope proves that each receipt is structurally canonical, but it
 * cannot prove that an after-state receipt belongs to this item's approved
 * mutation. Keep that correlation local to the ledger: for every current
 * closed adaptive operation, its resolved target, predicted postcondition,
 * after-state measurement, and after-state postcondition must agree exactly
 * before the receipt can authorize a successful settlement.
 */
function adaptiveVerificationMatchesDecision(
  decision: AutomationJobResolvedDecision,
  verification: AutomationJobAdaptiveVerificationReceipt,
): boolean {
  const operationTargets = decision.operations.map((operation) => {
    if (operation.operation !== 'set-layer-opacity') return null;
    return { metric: 'opacity-basis-points', value: operation.params.opacityBps };
  });
  if (operationTargets.some((target) => target === null)
    || operationTargets.length !== decision.postconditions.length
    || operationTargets.length !== verification.postconditions.length
    || operationTargets.length !== Object.keys(verification.measurements).length) return false;
  return operationTargets.every((target) => {
    if (!target || !Number.isInteger(target.value)) return false;
    const decisionConditions = decision.postconditions.filter((condition) => condition.metric === target.metric);
    const verificationConditions = verification.postconditions.filter((condition) => condition.metric === target.metric);
    const measurement = verification.measurements[target.metric];
    return decisionConditions.length === 1
      && verificationConditions.length === 1
      && decisionConditions[0]!.passed
      && verificationConditions[0]!.passed
      && target.value === decisionConditions[0]!.observed
      && target.value === measurement
      && target.value === verificationConditions[0]!.observed;
  });
}

interface AdaptiveSettlementPreflight {
  envelopeJson: string;
  decisionJson: string;
  verificationJson: string;
}

export interface AutomationJobsDatabaseOptions {
  databaseName?: string;
  indexedDb?: IDBFactory;
  openTimeoutMs?: number;
  now?: () => number;
  policy?: Partial<AutomationJobsPolicy>;
  /** Test seam for deterministic blocked/timeout behavior. */
  openDatabase?: (name: string, version: number) => IDBOpenDBRequest;
  /** Optional project head reader (defaults to Library storage in method review writes). */
  readProject?: (projectId: string) => Promise<LibraryProject | null>;
}

export interface AutomationJobListResult {
  jobs: AutomationJobRecord[];
  corruptCount: number;
  /** The rows within `corruptCount` that a newer version wrote; absent when there are none. */
  newerVersionJobIds?: string[];
}

export interface AutomationJobLoadResult {
  job: AutomationJobRecord | null;
  corrupt: boolean;
}

export interface AutomationJobEventsResult {
  events: AutomationJobEventRecord[];
  corruptCount: number;
}

export type AutomationJobSubmitResult =
  | { status: 'created'; job: AutomationJobRecord }
  | { status: 'deduped'; job: AutomationJobRecord }
  | { status: 'conflict'; job: AutomationJobRecord };

export type AutomationJobClaimResult =
  | { status: 'claimed'; job: AutomationJobRecord; fence: AutomationJobFence }
  | { status: 'busy'; job: AutomationJobRecord }
  | { status: 'blocked'; job: AutomationJobRecord; blockingJobId: string }
  | { status: 'ineligible'; job: AutomationJobRecord }
  | { status: 'missing' | 'corrupt' };

export type AutomationJobMutationResult =
  | { status: 'updated'; job: AutomationJobRecord }
  | { status: 'missing' | 'corrupt' | 'fenced' | 'invalid-transition' };

export type AutomationJobControlAction = 'pause' | 'cancel' | 'resume';

export type AutomationJobCompletion =
  | { status: 'succeeded' }
  | { status: 'failed'; error: string }
  | { status: 'cancelled'; reason?: string | null }
  | { status: 'paused' }
  | { status: 'interrupted'; error?: string | null };

export type AutomationJobStepUpdate =
  | { status: 'running' }
  | { status: 'succeeded' }
  | { status: 'failed'; error: string }
  | { status: 'uncertain'; error: string }
  | { status: 'skipped'; reason?: string | null };

/** One running job a recovery pass interrupted or cancelled, as it stood just before and just after. */
export interface AutomationJobRecoveredRun {
  jobId: string;
  kind: string;
  ownerId: string;
  /** Read inside the recovery transaction: a pause or cancel recovery cleared. */
  controlBeforeRecovery: AutomationJobRecord['control']['kind'];
  status: AutomationJobRecord['status'];
  updatedAt: number;
}

export interface AutomationJobRecoveryResult {
  recovered: number;
  corruptCount: number;
}

export interface AutomationJobGcResult {
  deletedJobs: number;
  deletedEvents: number;
  deletedItems: number;
  corruptCount: number;
}

export interface AutomationJobItemsResult { items: AutomationJobItem[]; corruptCount: number; }

export interface InteractiveRunCheckpointRecord {
  schemaVersion: 1;
  jobId: string;
  createdAt: number;
  updatedAt: number;
  checkpointDigest: string;
  checkpoint: Readonly<InteractiveRunCheckpointV1>;
}

export interface InteractiveRunJobSnapshot {
  job: AutomationJobRecord;
  checkpoint: Readonly<InteractiveRunCheckpointV1>;
}

export type InteractiveRunJobCreateResult =
  | { status: 'created' | 'deduped'; run: InteractiveRunJobSnapshot }
  | { status: 'conflict'; jobId: string };

export type InteractiveRunJobLoadResult =
  | { status: 'loaded'; run: InteractiveRunJobSnapshot }
  | { status: 'missing' | 'corrupt' };

export type InteractiveRunJobUpdateResult =
  | { status: 'updated'; run: InteractiveRunJobSnapshot }
  | { status: 'missing' | 'corrupt' | 'conflict' | 'invalid-transition' };

export type InteractiveRunJobDeleteResult =
  | { status: 'deleted'; deletedEvents: number; deletedItems: number }
  | { status: 'missing' | 'corrupt' | 'conflict' };

interface TransactionContext {
  tx: IDBTransaction;
  store: (name: string) => IDBObjectStore;
}

// ── 2. Record and Checkpoint Helpers ──────────────────────────────────────────

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return idbRequestResult(request, 'Automation jobs database request failed.');
}

function createJobId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `automation-job-${crypto.randomUUID()}`;
  }
  return `automation-job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function bumpedTime(record: AutomationJobRecord, now: number): number {
  return Math.max(now, record.updatedAt + 1);
}

function closeRunningAttempt(
  record: AutomationJobRecord,
  status: 'succeeded' | 'failed' | 'cancelled' | 'interrupted',
  endedAt: number,
  error: string | null,
): AutomationJobRecord['attempts'] {
  return record.attempts.map((attempt, index) => {
    if (index !== record.attempts.length - 1 || attempt.status !== 'running') return attempt;
    return { ...attempt, status, endedAt, error };
  });
}

function resetInterruptedSteps(record: AutomationJobRecord): AutomationJobRecord['steps'] {
  return record.steps.map((step) => {
    if (step.status !== 'uncertain' && step.status !== 'failed') return step;
    return { status: 'pending', id: step.id, label: step.label, sideEffect: step.sideEffect, startedAt: null, endedAt: null, error: null };
  });
}

function resetRunningSteps(record: AutomationJobRecord): AutomationJobRecord['steps'] {
  return record.steps.map((step) => step.status === 'running'
    ? { status: 'pending', id: step.id, label: step.label, sideEffect: step.sideEffect, startedAt: null, endedAt: null, error: null }
    : step);
}

function markRunningStepsUncertain(
  record: AutomationJobRecord,
  endedAt: number,
  error: string,
): AutomationJobRecord['steps'] {
  return record.steps.map((step) => step.status === 'running'
    ? { ...step, status: 'uncertain', endedAt, error }
    : step);
}

function closeRunningSteps(
  record: AutomationJobRecord,
  status: 'failed' | 'skipped',
  endedAt: number,
  error: string | null,
): AutomationJobRecord['steps'] {
  return record.steps.map((step) => step.status === 'running'
    ? { ...step, status, endedAt, error }
    : step);
}

function cancelRunningRecord(
  record: Extract<AutomationJobRecord, { status: 'running' }>,
  now: number,
  reason: string | null,
): AutomationJobRecord {
  const uncertainty = reason ?? 'Running step completion is uncertain.';
  const safeBatchCancellation = hasSafeProjectBatchBoundary(record);
  return {
    ...record,
    status: 'cancelled',
    updatedAt: bumpedTime(record, now),
    lease: null,
    outcome: { kind: 'cancelled', completedAt: now, reason },
    control: { kind: 'none' },
    steps: safeBatchCancellation
      ? closeRunningSteps(record, 'skipped', now, reason ?? 'Canceled at a completed target boundary.')
      : markRunningStepsUncertain(record, now, uncertainty),
    attempts: closeRunningAttempt(record, 'cancelled', now, reason),
  };
}

function assertTextSafe(value: string, field: string, maxBytes = 16 * 1024): void {
  assertDurableAutomationMetadataSafe(value, field);
  if (utf8AutomationBytes(value) > maxBytes) {
    throw new Error(`${field} exceeds its ${maxBytes}-byte limit.`);
  }
}

function planByteLimit(plan: AutomationJobPlan, policy: AutomationJobsPolicy): number {
  const scope = plan.projectMethod;
  // Each Apply window adds source witnesses to the same plan, with one shared proof.
  return policy.maxPlanBytes * (scope?.reviewDrafts ? Math.ceil(scope.targets.length / PROJECT_METHOD_APPLY_CHUNK_SIZE) : 1);
}

function assertSubmissionValid(submission: AutomationJobSubmission, policy: AutomationJobsPolicy): AutomationJobSubmission {
  if (typeof submission.dedupeKey !== 'string' || submission.dedupeKey.length === 0 || submission.dedupeKey.length > 512) {
    throw new Error('Automation job dedupeKey must contain 1–512 characters.');
  }
  assertTextSafe(submission.dedupeKey, 'dedupeKey', 2 * 1024);
  const plan = decodeAutomationJobPlan(submission.plan);
  if (!plan) throw new Error('Automation job plan is invalid or contains forbidden content.');
  if (plan.kind === INTERACTIVE_AGENT_RUN_JOB_KIND) {
    throw new Error('Interactive Agent Run checkpoints must use the dedicated non-runnable Jobs API.');
  }
  const maxPlanBytes = planByteLimit(plan, policy);
  if (utf8AutomationBytes(plan) > maxPlanBytes) {
    throw new Error(`Automation job plan exceeds ${maxPlanBytes} bytes.`);
  }
  if (submission.id !== undefined && (typeof submission.id !== 'string' || submission.id.length === 0 || submission.id.length > 512)) {
    throw new Error('Automation job id must contain 1–512 characters.');
  }
  if (submission.id !== undefined) assertTextSafe(submission.id, 'job id', 2 * 1024);
  if (submission.pinned !== undefined && typeof submission.pinned !== 'boolean') {
    throw new Error('Automation job pinned must be a boolean.');
  }
  return { ...submission, plan };
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function assertRecordStorable(record: AutomationJobRecord, policy: AutomationJobsPolicy): AutomationJobRecord {
  const decoded = decodeAutomationJobRecord(record);
  if (!decoded) throw new Error('Refusing to persist an invalid automation job record.');
  return assertDecodedRecordWithinPolicy(decoded, policy);
}

function assertDecodedRecordWithinPolicy(decoded: AutomationJobRecord, policy: AutomationJobsPolicy, planBytes = utf8AutomationBytes(decoded.plan)): AutomationJobRecord {
  if (planBytes > planByteLimit(decoded.plan, policy)) throw new Error('Refusing to persist an oversized automation job plan.');
  if (decoded.attempts.length > policy.maxAttemptsPerJob || decoded.artifacts.length > policy.maxArtifactsPerJob) {
    throw new Error('Refusing to persist an automation job over its record limits.');
  }
  for (const artifact of decoded.artifacts) {
    if (utf8AutomationBytes(artifact) > 32 * 1024) throw new Error('Automation job artifact metadata exceeds 32 KiB.');
  }
  return decoded;
}

// A Saved-Look plan carries every target, and each per-photo settle reads the job record, decodes it, and validates
// the record it writes back: decoding the plan twice per photo made a run O(photos²). A settle therefore reuses a plan
// it already proved: the stored plan must be strictly equal (below) to a private snapshot of a stored plan that the
// full decoder accepted and returned unchanged. The settle then uses the plan object IndexedDB just returned (owned by
// this transaction; the snapshot is never handed out), and only the plan decoder and its byte count are skipped. Any
// other plan, including a tampered or corrupt one, takes the full decoder. Small plans (under the decoder memo's
// 16 KiB floor) always take the full decoder, which is cheap for them and returns its usual frozen objects.
const MAX_PROVEN_SETTLE_PLANS = 4;
const MIN_PROVEN_SETTLE_PLAN_BYTES = 16 * 1024;
interface ProvenSettlePlan { readonly snapshot: unknown; readonly bytes: number }

/** Structured-clone values equal in prototype, key order, array density and every leaf (`Object.is`). */
export function sameStoredPlanValue(left: unknown, right: unknown): boolean {
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) return Object.is(left, right);
  const prototype = Object.getPrototypeOf(left) as unknown;
  if (prototype !== Object.getPrototypeOf(right) || (prototype !== Object.prototype && prototype !== Array.prototype && prototype !== null)) return false;
  const leftKeys = Object.keys(left), rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  if (Array.isArray(left) && (left.length !== leftKeys.length || (right as unknown[]).length !== rightKeys.length)) return false;
  for (let index = 0; index < leftKeys.length; index += 1) {
    const key = leftKeys[index]!;
    if (key !== rightKeys[index] || !sameStoredPlanValue((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key])) return false;
  }
  return true;
}

/** A storage hold describes one pause; a record that leaves paused or interrupted no longer carries it. */
function withoutMethodHold<T extends AutomationJobRecord>(record: T): T {
  if (record.methodHold === undefined) return record;
  const { methodHold: _methodHold, ...rest } = record;
  return rest as T;
}

/** The keys `beginItem` leaves on a claimed target; any other key means work has been recorded on it. */
const UNTOUCHED_ITEM_KEYS: ReadonlySet<string> = new Set(['jobId', 'ordinal', 'attachmentId', 'documentRefId', 'status', 'startedAt', 'endedAt', 'exportCount', 'skipReason']);

function isInteractiveRunJob(record: AutomationJobRecord): boolean {
  return record.plan.kind === INTERACTIVE_AGENT_RUN_JOB_KIND;
}

function checkpointStep(
  checkpoint: InteractiveRunCheckpointV1,
  now: number,
): AutomationJobRecord['steps'][number] {
  if (checkpoint.reload.phase === 'recovery-required' || checkpoint.reload.uncertainQuarantine) {
    return {
      status: 'uncertain',
      id: 'resume-interactively',
      label: 'Resume Interactively',
      sideEffect: 'none',
      startedAt: now,
      endedAt: now,
      error: 'Recovery review is required before starting a new interactive run.',
    };
  }
  return {
    status: 'pending',
    id: 'resume-interactively',
    label: 'Resume Interactively',
    sideEffect: 'none',
    startedAt: null,
    endedAt: null,
    error: null,
  };
}

function buildInteractiveRunJobRecord(
  id: string,
  dedupeKey: string,
  checkpoint: InteractiveRunCheckpointV1,
  now: number,
  pinned: boolean,
): AutomationJobRecord {
  return {
    schemaVersion: 1,
    id,
    dedupeKey,
    createdAt: now,
    updatedAt: now,
    pinned,
    plan: createInteractiveAgentRunJobPlan(),
    attempts: [],
    steps: [checkpointStep(checkpoint, now)],
    artifacts: [],
    control: { kind: 'none' },
    nextEventSequence: 0,
    fencingEpoch: 0,
    status: checkpoint.reload.phase === 'recovery-required' || checkpoint.reload.uncertainQuarantine
      ? 'interrupted'
      : 'paused',
    lease: null,
    outcome: null,
  };
}

function readInteractiveRunCheckpointEnvelope(value: unknown): InteractiveRunCheckpointRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.join(',') !== ['checkpoint', 'checkpointDigest', 'createdAt', 'jobId', 'schemaVersion', 'updatedAt'].sort().join(',')) return null;
  if (record.schemaVersion !== 1 || typeof record.jobId !== 'string' || record.jobId.length === 0
    || typeof record.createdAt !== 'number' || !Number.isFinite(record.createdAt)
    || typeof record.updatedAt !== 'number' || !Number.isFinite(record.updatedAt)
    || record.updatedAt < record.createdAt || typeof record.checkpointDigest !== 'string'
    || !/^[a-f0-9]{64}$/.test(record.checkpointDigest)
    || !record.checkpoint || typeof record.checkpoint !== 'object'
    || (record.checkpoint as { checkpointDigest?: unknown }).checkpointDigest !== record.checkpointDigest) return null;
  return record as unknown as InteractiveRunCheckpointRecord;
}

async function decodeInteractiveRunCheckpointRecord(
  value: unknown,
): Promise<InteractiveRunCheckpointRecord | null> {
  const envelope = readInteractiveRunCheckpointEnvelope(value);
  if (!envelope) return null;
  const checkpoint = await parseInteractiveRunCheckpointV1(envelope.checkpoint);
  if (!checkpoint || checkpoint.checkpointDigest !== envelope.checkpointDigest) return null;
  return { ...envelope, checkpoint };
}

function sameCheckpointBindings(
  left: InteractiveRunCheckpointV1,
  right: InteractiveRunCheckpointV1,
): boolean {
  return left.digests.plan === right.digests.plan
    && left.digests.source === right.digests.source
    && left.digests.catalog === right.digests.catalog
    && left.digests.engine === right.digests.engine;
}

function checkpointAdvancesMonotonically(
  previous: InteractiveRunCheckpointV1,
  next: InteractiveRunCheckpointV1,
): boolean {
  if (!sameCheckpointBindings(previous, next)
    || previous.reload.uncertainQuarantine
    || next.cursor.nextTurn < previous.cursor.nextTurn
    || next.cursor.nextPlanStep < previous.cursor.nextPlanStep
    || next.cursor.nextJournalSequence < previous.cursor.nextJournalSequence
    || next.counters.turns < previous.counters.turns
    || next.counters.mutationAuthorityConsumed < previous.counters.mutationAuthorityConsumed
    || next.counters.provenMutations < previous.counters.provenMutations
    || next.counters.visualObservations < previous.counters.visualObservations
    || next.counters.externalEffectsInitiated < previous.counters.externalEffectsInitiated) return false;
  for (let index = 0; index < previous.journal.length; index += 1) {
    if (next.journal[index]?.receiptDigest !== previous.journal[index]?.receiptDigest) return false;
  }
  return true;
}

/**
 * CR9 — the two job kinds that walk a per-target item ledger.
 *
 * Everything below that says "project batch" — the checkpoint summary, the
 * cancellation report, the resume-safety rule, the pause boundary — is really
 * about that ledger, not about the batch recipe. A rollout has the same ledger
 * and the same crash surface, so it gets the same discipline rather than a
 * second, subtly different copy of it.
 */
const CHECKPOINTED_PROJECT_JOB_KINDS: ReadonlySet<string> = new Set([
  'project-batch-v1',
  PROJECT_METHOD_JOB_KIND,
  CREATIVE_SERIES_JOB_KIND,
  PROJECT_LOOK_ROLLOUT_JOB_KIND,
]);

function isCheckpointedProjectJobKind(kind: string): boolean {
  return CHECKPOINTED_PROJECT_JOB_KINDS.has(kind);
}

function hasSafeProjectBatchBoundary(record: AutomationJobRecord): boolean {
  return isCheckpointedProjectJobKind(record.plan.kind)
    && record.batchSummary?.activeOrdinal === null
    && record.batchSummary.resumeSafety === 'safe';
}

// ── 3. Lease and Corruption Recovery ──────────────────────────────────────────

function interruptExpiredJob(record: Extract<AutomationJobRecord, { status: 'running' }>, now: number): AutomationJobRecord {
  const message = 'Lease expired; running work may have produced an external side effect.';
  // A persisted cancellation request is monotonic.  Lease recovery must not
  // erase it and turn a user-requested cancellation into a generic interrupt.
  if (record.control.kind === 'cancel') {
    return {
      ...record,
      status: 'cancelled',
      updatedAt: bumpedTime(record, now),
      lease: null,
      outcome: { kind: 'cancelled', completedAt: now, reason: 'Canceled while the worker lease expired; any running effects are not confirmed.' },
      control: { kind: 'none' },
      steps: hasSafeProjectBatchBoundary(record)
        ? closeRunningSteps(record, 'skipped', now, 'Canceled at a completed target boundary while the worker lease expired.')
        : markRunningStepsUncertain(record, now, message),
      attempts: closeRunningAttempt(record, 'cancelled', now, message),
    };
  }
  return {
    ...record,
    status: 'interrupted',
    updatedAt: bumpedTime(record, now),
    lease: null,
    outcome: null,
    control: { kind: 'none' },
    // A checkpointed project batch only claims an item while that item is
    // executing. With no active item and a safe ledger, the lease ended at a
    // confirmed target boundary, so the coarse phase can safely be resumed.
    steps: hasSafeProjectBatchBoundary(record)
      ? resetRunningSteps(record)
      : markRunningStepsUncertain(record, now, message),
    attempts: closeRunningAttempt(record, 'interrupted', now, message),
  };
}

function interruptActiveBatchSummary(record: AutomationJobRecord): AutomationJobRecord {
  if (!record.batchSummary || record.batchSummary.activeOrdinal === null) return record;
  return { ...record, batchSummary: { ...record.batchSummary, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'uncertain' } } as AutomationJobRecord;
}

/** Apply settles only the exact pending row at the contiguous boundary. */
export function isNextPendingMethodItem(record: AutomationJobRecord, item: AutomationJobItem, ordinal: number, allowStopped = false): boolean {
  const summary = record.batchSummary;
  const target = record.plan.projectMethod?.targets[ordinal];
  return record.plan.kind === PROJECT_METHOD_JOB_KIND && !!target && !!summary
    && summary.resumeSafety === 'safe' && summary.activeOrdinal === null
    && summary.nextOrdinal === ordinal && summary.completed === ordinal
    && (allowStopped || record.control.kind === 'none')
    && item.jobId === record.id && item.ordinal === ordinal && item.status === 'pending'
    && item.documentRefId === target.documentRefId && item.attachmentId === record.plan.attachments[ordinal]?.id;
}

function isLeaseCurrent(
  record: AutomationJobRecord,
  fence: AutomationJobFence,
  now: number,
): record is Extract<AutomationJobRecord, { status: 'running' }> {
  return record.status === 'running'
    && record.lease.ownerId === fence.ownerId
    && record.lease.fencingEpoch === fence.fencingEpoch
    && record.lease.expiresAt > now;
}

function needsLeaseDeadlineReanchor(
  record: Extract<AutomationJobRecord, { status: 'running' }>,
  now: number,
): boolean {
  // A materially future `updatedAt` is persisted evidence that this clock is
  // behind a timestamp already observed for the record. The tolerance avoids
  // mistaking `bumpedTime`'s same-tick monotonic increment for clock rollback.
  // Without rollback evidence, a deliberately long ordinary lease remains
  // valid and is never shortened.
  return record.updatedAt - now > RUNNING_LEASE_CLOCK_AHEAD_TOLERANCE_MS
    && record.lease.expiresAt - now > MAX_RUNNING_LEASE_FUTURE_HORIZON_MS;
}

function reanchorLeaseDeadline(
  record: Extract<AutomationJobRecord, { status: 'running' }>,
  now: number,
): Extract<AutomationJobRecord, { status: 'running' }> {
  return {
    ...record,
    updatedAt: bumpedTime(record, now),
    lease: {
      ...record.lease,
      expiresAt: now + MAX_RUNNING_LEASE_FUTURE_HORIZON_MS,
    },
  };
}

function rawCorruptRunningLeaseExpiresAt(value: unknown): number | null {
  if (!value || typeof value !== 'object') return null;
  const lease = (value as { lease?: unknown }).lease;
  if (!lease || typeof lease !== 'object') return null;
  const expiresAt = (lease as { expiresAt?: unknown }).expiresAt;
  return typeof expiresAt === 'number' && Number.isFinite(expiresAt) ? expiresAt : null;
}

function quarantineCorruptRunning(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  // The version that wrote it settles its own expired lease; a changed status would spoil the job for that version.
  if (isNewerVersionJobRow(value)) return null;
  return { ...(value as Record<string, unknown>), status: 'corrupt-quarantined' };
}

// ── 4. Automation Jobs Database ───────────────────────────────────────────────

function captureMethodJournalWrite({ ordinal, expected, journal, undoTarget, expectedCandidateDigest }: MethodJournalWrite): CapturedMethodJournalWrite | null {
  const parsed = decodeProjectMethodKeep(journal);
  if (!parsed) return null;
  assertDurableAutomationMetadataSafe(parsed);
  return { ordinal, expectedJson: canonicalJson(expected), journal: JSON.parse(canonicalJson(parsed)) as ProjectMethodKeepJournal,
    undoTarget, expectedCandidateDigest };
}

function hasPendingMethodJournal(item: AutomationJobItem): boolean {
  const state = item.methodKeep?.state;
  return state === 'intent' || state === 'undo-intent' || state === 'uncertain';
}

export class AutomationJobsDatabase {
  readonly policy: AutomationJobsPolicy;
  private readonly options: AutomationJobsDatabaseOptions;
  private readonly envelope: AutomationIdbEnvelope;
  private methodStorage?: ReturnType<typeof import('./projectMethodStorage').createProjectMethodStorage>;
  private readonly provenSettlePlans = new Map<string, ProvenSettlePlan>();

  constructor(options: AutomationJobsDatabaseOptions = {}) {
    this.options = options;
    this.envelope = createAutomationIdbEnvelope({
      databaseName: options.databaseName ?? AUTOMATION_JOBS_DB_NAME,
      version: AUTOMATION_JOBS_DB_VERSION,
      indexedDb: options.indexedDb,
      openDatabase: options.openDatabase,
      openTimeoutMs: options.openTimeoutMs,
      upgrade: (db) => {
        if (!db.objectStoreNames.contains(AUTOMATION_JOBS_STORE)) {
          const jobs = db.createObjectStore(AUTOMATION_JOBS_STORE, { keyPath: 'id' });
          jobs.createIndex('byDedupeKey', 'dedupeKey', { unique: true });
          jobs.createIndex('byUpdatedAt', 'updatedAt');
          jobs.createIndex('byStatus', 'status');
        }
        if (!db.objectStoreNames.contains(AUTOMATION_JOB_EVENTS_STORE)) {
          const events = db.createObjectStore(AUTOMATION_JOB_EVENTS_STORE, { keyPath: ['jobId', 'sequence'] });
          events.createIndex('byJobId', 'jobId');
        }
        if (!db.objectStoreNames.contains(AUTOMATION_JOB_ITEMS_STORE)) {
          const items = db.createObjectStore(AUTOMATION_JOB_ITEMS_STORE, { keyPath: ['jobId', 'ordinal'] });
          items.createIndex('byJobId', 'jobId');
          items.createIndex('byStatus', ['jobId', 'status']);
        }
        if (!db.objectStoreNames.contains(AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE)) {
          const checkpoints = db.createObjectStore(AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE, { keyPath: 'jobId' });
          checkpoints.createIndex('byCheckpointDigest', 'checkpointDigest', { unique: true });
          checkpoints.createIndex('byUpdatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains(AUTOMATION_METHOD_PUBLICATIONS_STORE)) {
          const publications = db.createObjectStore(AUTOMATION_METHOD_PUBLICATIONS_STORE, { keyPath: 'id' });
          publications.createIndex('byOperationId', 'operationId', { unique: true });
        }
        if (!db.objectStoreNames.contains(AUTOMATION_METHOD_CANDIDATES_STORE)) {
          const candidates = db.createObjectStore(AUTOMATION_METHOD_CANDIDATES_STORE, { keyPath: 'id' });
          candidates.createIndex('byJobId', 'jobId');
        }
        if (!db.objectStoreNames.contains(AUTOMATION_SERIES_DRAFTS_STORE)) {
          const drafts = db.createObjectStore(AUTOMATION_SERIES_DRAFTS_STORE, { keyPath: 'id' });
          drafts.createIndex('byProjectId', 'projectId');
          drafts.createIndex('byUpdatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains(AUTOMATION_PROJECT_RECORD_STORE)) {
          const record = db.createObjectStore(AUTOMATION_PROJECT_RECORD_STORE, { keyPath: ['projectId', 'projectCreatedAt', 'seq'] });
          record.createIndex('byType', ['projectId', 'projectCreatedAt', 'type', 'seq']);
          record.createIndex('byPhoto', ['projectId', 'projectCreatedAt', 'refId', 'seq']);
        }
        if (!db.objectStoreNames.contains(AUTOMATION_REMEMBERED_FIXES_STORE)) {
          db.createObjectStore(AUTOMATION_REMEMBERED_FIXES_STORE, { keyPath: ['projectId', 'projectCreatedAt', 'id'] });
        }
        if (!db.objectStoreNames.contains(AUTOMATION_PHOTO_FEATURES_STORE)) {
          db.createObjectStore(AUTOMATION_PHOTO_FEATURES_STORE, { keyPath: ['projectId', 'projectCreatedAt', 'refId'] });
        }
        if (!db.objectStoreNames.contains(AUTOMATION_PHOTO_LATEST_STORE)) {
          db.createObjectStore(AUTOMATION_PHOTO_LATEST_STORE, { keyPath: ['projectId', 'projectCreatedAt', 'refId', 'lookMethodId'] });
        }
        if (!db.objectStoreNames.contains(AUTOMATION_RESULT_EVIDENCE_STORE)) {
          const evidence = db.createObjectStore(AUTOMATION_RESULT_EVIDENCE_STORE, { keyPath: ['projectId', 'projectCreatedAt', 'refId', 'resultId', 'stage'] });
          evidence.createIndex('byJob', ['jobId', 'ordinal', 'stage']);
        }
        if (!db.objectStoreNames.contains(AUTOMATION_RUN_BINDINGS_STORE)) {
          const bindings = db.createObjectStore(AUTOMATION_RUN_BINDINGS_STORE, { keyPath: 'jobId' });
          bindings.createIndex('byProject', ['projectId', 'projectCreatedAt']);
        }
        if (!db.objectStoreNames.contains(AUTOMATION_RECORD_META_STORE)) {
          db.createObjectStore(AUTOMATION_RECORD_META_STORE, { keyPath: 'key' });
        }
      },
      messages: {
        unavailable: 'IndexedDB is unavailable; automation jobs cannot be persisted.',
        openFailed: 'Failed to open automation jobs database.',
        blocked: 'Automation jobs database upgrade blocked by another open connection.',
        timeout: 'Timed out opening automation jobs database.',
        transactionAborted: 'Automation jobs transaction aborted.',
        transactionFailed: 'Automation jobs transaction failed.',
      },
    });
    this.policy = { ...DEFAULT_AUTOMATION_JOBS_POLICY, ...options.policy };
    if (!Number.isSafeInteger(this.policy.maxInteractiveRunJobs)
      || this.policy.maxInteractiveRunJobs < 1
      || this.policy.maxInteractiveRunJobs > 1_000) {
      throw new Error('Interactive Agent Run Job limit must be an integer from 1 to 1,000.');
    }
  }

  private get now(): number {
    return (this.options.now ?? Date.now)();
  }

  private transact<T>(
    stores: string | string[],
    mode: IDBTransactionMode,
    work: (context: TransactionContext) => Promise<T>,
  ): Promise<T> {
    return this.envelope.transact(stores, mode, (tx) =>
      work({ tx, store: (name) => tx.objectStore(name) }),
    );
  }

  /**
   * One transaction over the project record stores only (ADR 0294). Their readers and writers live in
   * `project/record/projectRecordDb.ts`; this class adds no behaviour for them and names no other store here.
   */
  transactProjectRecord<T>(stores: readonly AutomationProjectRecordStoreName[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
    if (stores.length === 0 || stores.some((name) => !PROJECT_RECORD_STORES.has(name))) {
      throw new TypeError('transactProjectRecord names a store outside the project record.');
    }
    return this.envelope.transact(stores, mode, work);
  }

  async submit(submission: AutomationJobSubmission): Promise<AutomationJobSubmitResult> {
    const valid = assertSubmissionValid(submission, this.policy);
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE);
      const existingRaw = await requestResult(jobs.index('byDedupeKey').get(valid.dedupeKey));
      if (existingRaw !== undefined) {
        const existing = decodeAutomationJobRecord(existingRaw);
        if (!existing) throw new Error('The matching automation job record is corrupt.');
        return canonicalJson(existing.plan) === canonicalJson(valid.plan)
          ? { status: 'deduped', job: existing }
          : { status: 'conflict', job: existing };
      }
      const now = this.now;
      const record: AutomationJobRecord = {
        schemaVersion: 1,
        id: valid.id ?? createJobId(),
        dedupeKey: valid.dedupeKey,
        createdAt: now,
        updatedAt: now,
        pinned: valid.pinned ?? false,
        plan: valid.plan,
        attempts: [],
        steps: valid.plan.steps.map((step) => ({ status: 'pending', ...step, startedAt: null, endedAt: null, error: null })),
        artifacts: [],
        control: { kind: 'none' },
        nextEventSequence: 0,
        fencingEpoch: 0,
        ...(isCheckpointedProjectJobKind(valid.plan.kind) ? { batchSummary: {
          total: valid.plan.attachments.length, completed: 0, processed: 0, skipped: 0, exported: 0,
          nextOrdinal: 0, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' as const,
          ...(valid.plan.kind === PROJECT_METHOD_JOB_KIND ? { candidateStorageBytes: 0 } : {}),
        } } : {}),
        status: 'queued',
        lease: null,
        outcome: null,
      };
      const storable = assertRecordStorable(record, this.policy);
      await requestResult(jobs.add(storable));
      if (storable.batchSummary) {
        const itemStore = store(AUTOMATION_JOB_ITEMS_STORE);
        for (const [ordinal, attachment] of valid.plan.attachments.entries()) {
          if (attachment.kind !== 'project-document') continue;
          await requestResult(itemStore.add({ jobId: storable.id, ordinal, attachmentId: attachment.id, documentRefId: attachment.documentRefId, status: 'pending', startedAt: null, endedAt: null, exportCount: 0, skipReason: null } satisfies AutomationJobItem));
        }
      }
      return { status: 'created', job: storable };
    });
  }

  async list(): Promise<AutomationJobListResult> {
    return this.transact(AUTOMATION_JOBS_STORE, 'readonly', async ({ store }) => {
      const raw = await requestResult(store(AUTOMATION_JOBS_STORE).getAll());
      const jobs: AutomationJobRecord[] = [];
      const newerVersionJobIds: string[] = [];
      let corruptCount = 0;
      for (const value of raw) {
        const job = decodeAutomationJobRecord(value);
        if (job) { jobs.push(job); continue; }
        corruptCount += 1;
        if (isNewerVersionJobRow(value)) newerVersionJobIds.push(String((value as { id: unknown }).id));
      }
      jobs.sort((left, right) => right.updatedAt - left.updatedAt || left.id.localeCompare(right.id));
      return { jobs, corruptCount, ...(newerVersionJobIds.length ? { newerVersionJobIds } : {}) };
    });
  }

  async load(jobId: string): Promise<AutomationJobLoadResult> {
    return this.transact(AUTOMATION_JOBS_STORE, 'readonly', async ({ store }) => {
      const raw = await requestResult(store(AUTOMATION_JOBS_STORE).get(jobId));
      if (raw === undefined) return { job: null, corrupt: false };
      const job = decodeAutomationJobRecord(raw);
      return job ? { job, corrupt: false } : { job: null, corrupt: true };
    });
  }

  /**
   * Atomically creates the visible Job row and its integrity-bound checkpoint.
   * The returned record is paused/interrupted and carries no worker authority.
   */
  async createInteractiveRunJob(
    checkpointValue: unknown,
    options: { pinned?: boolean } = {},
  ): Promise<InteractiveRunJobCreateResult> {
    if (options.pinned !== undefined && typeof options.pinned !== 'boolean') {
      throw new Error('Interactive Agent Run pinned must be a boolean.');
    }
    const checkpoint = await parseInteractiveRunCheckpointV1(checkpointValue);
    if (!checkpoint) throw new Error('Interactive Agent Run checkpoint is invalid or contains forbidden content.');
    const dedupeKey = `interactive-agent-run:${checkpoint.checkpointDigest}`;
    return this.transact(
      [AUTOMATION_JOBS_STORE, AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE],
      'readwrite',
      async ({ store }) => {
        const jobs = store(AUTOMATION_JOBS_STORE);
        const checkpoints = store(AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE);
        const existingJobRaw = await requestResult(jobs.index('byDedupeKey').get(dedupeKey));
        if (existingJobRaw !== undefined) {
          const job = decodeAutomationJobRecord(existingJobRaw);
          if (!job || !isInteractiveRunJob(job)) return { status: 'conflict', jobId: 'corrupt-interactive-run' };
          const existingCheckpointRaw = await requestResult(checkpoints.get(job.id));
          const persisted = await decodeInteractiveRunCheckpointRecord(existingCheckpointRaw);
          if (!persisted) return { status: 'conflict', jobId: job.id };
          return { status: 'deduped', run: { job, checkpoint: persisted.checkpoint } };
        }
        const digestCollisionRaw = await requestResult(checkpoints.index('byCheckpointDigest').get(checkpoint.checkpointDigest));
        if (digestCollisionRaw !== undefined) {
          const collision = readInteractiveRunCheckpointEnvelope(digestCollisionRaw);
          if (!collision) return { status: 'conflict', jobId: 'corrupt-interactive-run' };
          return { status: 'conflict', jobId: collision.jobId };
        }
        const count = await requestResult(checkpoints.count());
        if (count >= this.policy.maxInteractiveRunJobs) {
          throw new Error(`Interactive Agent Run Jobs already reached the ${this.policy.maxInteractiveRunJobs}-record limit.`);
        }
        const now = this.now;
        const id = createJobId();
        const job = assertRecordStorable(
          buildInteractiveRunJobRecord(id, dedupeKey, checkpoint, now, options.pinned ?? false),
          this.policy,
        );
        const checkpointRecord: InteractiveRunCheckpointRecord = {
          schemaVersion: 1,
          jobId: id,
          createdAt: now,
          updatedAt: now,
          checkpointDigest: checkpoint.checkpointDigest,
          checkpoint,
        };
        await requestResult(jobs.add(job));
        await requestResult(checkpoints.add(checkpointRecord));
        return { status: 'created', run: { job, checkpoint } };
      },
    );
  }

  /** Reads a Job/checkpoint pair from one IndexedDB snapshot. */
  async loadInteractiveRunJob(jobId: string): Promise<InteractiveRunJobLoadResult> {
    const raw = await this.transact(
      [AUTOMATION_JOBS_STORE, AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE],
      'readonly',
      async ({ store }) => Promise.all([
        requestResult(store(AUTOMATION_JOBS_STORE).get(jobId)),
        requestResult(store(AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE).get(jobId)),
      ]),
    );
    if (raw[0] === undefined && raw[1] === undefined) return { status: 'missing' };
    const job = decodeAutomationJobRecord(raw[0]);
    const checkpointRecord = await decodeInteractiveRunCheckpointRecord(raw[1]);
    if (!job || !isInteractiveRunJob(job) || !checkpointRecord || checkpointRecord.jobId !== job.id) {
      return { status: 'corrupt' };
    }
    return { status: 'loaded', run: { job, checkpoint: checkpointRecord.checkpoint } };
  }

  /**
   * Foreground-only resume read.  It checks the exact reviewed checkpoint but
   * intentionally grants no execution authority; source/role/review rebinding
   * remains the interactive workspace's responsibility.
   */
  async loadInteractiveRunForExplicitResume(
    jobId: string,
    expectedCheckpointDigest: string,
    userInitiated: true,
  ): Promise<InteractiveRunJobLoadResult | { status: 'conflict' }> {
    if (userInitiated !== true) throw new Error('Interactive Agent Run resume requires an explicit user action.');
    if (!/^[a-f0-9]{64}$/.test(expectedCheckpointDigest)) throw new Error('Expected checkpoint digest is invalid.');
    const loaded = await this.loadInteractiveRunJob(jobId);
    if (loaded.status !== 'loaded') return loaded;
    return loaded.run.checkpoint.checkpointDigest === expectedCheckpointDigest ? loaded : { status: 'conflict' };
  }

  /**
   * Atomically advances a checkpoint and its visible Job row.  Optimistic
   * digest matching prevents two tabs from overwriting one another.
   */
  async updateInteractiveRunCheckpoint(
    jobId: string,
    expectedCheckpointDigest: string,
    checkpointValue: unknown,
  ): Promise<InteractiveRunJobUpdateResult> {
    if (!/^[a-f0-9]{64}$/.test(expectedCheckpointDigest)) throw new Error('Expected checkpoint digest is invalid.');
    const checkpoint = await parseInteractiveRunCheckpointV1(checkpointValue);
    if (!checkpoint) throw new Error('Interactive Agent Run checkpoint is invalid or contains forbidden content.');
    const loaded = await this.loadInteractiveRunJob(jobId);
    if (loaded.status !== 'loaded') return loaded;
    if (loaded.run.checkpoint.checkpointDigest !== expectedCheckpointDigest) return { status: 'conflict' };
    if (checkpoint.checkpointDigest !== expectedCheckpointDigest &&
      !checkpointAdvancesMonotonically(loaded.run.checkpoint, checkpoint)) return { status: 'invalid-transition' };
    const { serializeInteractiveRunCheckpointV1 } = await import('./interactiveRunCheckpoint');
    const validatedCheckpointJson = serializeInteractiveRunCheckpointV1(loaded.run.checkpoint);
    return this.transact(
      [AUTOMATION_JOBS_STORE, AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE],
      'readwrite',
      async ({ store }) => {
        const jobs = store(AUTOMATION_JOBS_STORE);
        const checkpoints = store(AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE);
        const rawJob = await requestResult(jobs.get(jobId));
        const rawCheckpoint = await requestResult(checkpoints.get(jobId));
        if (rawJob === undefined && rawCheckpoint === undefined) return { status: 'missing' };
        const job = decodeAutomationJobRecord(rawJob);
        const current = readInteractiveRunCheckpointEnvelope(rawCheckpoint);
        if (!job || !isInteractiveRunJob(job) || job.id !== jobId || !current ||
          current.jobId !== job.id) return { status: 'corrupt' };
        if (current.checkpointDigest !== expectedCheckpointDigest) {
          // This branch never writes or succeeds, so async validation may outlive
          // the transaction without admitting an unchecked persisted payload.
          return await decodeInteractiveRunCheckpointRecord(rawCheckpoint)
            ? { status: 'conflict' } : { status: 'corrupt' };
        }
        // Compare exact validated content synchronously; hashing here could let
        // IndexedDB close the transaction before the paired writes.
        try {
          if (serializeInteractiveRunCheckpointV1(current.checkpoint) !== validatedCheckpointJson) {
            return { status: 'corrupt' };
          }
        } catch {
          return { status: 'corrupt' };
        }
        if (checkpoint.checkpointDigest === expectedCheckpointDigest) {
          return { status: 'updated', run: { job, checkpoint: loaded.run.checkpoint } };
        }
        const now = bumpedTime(job, this.now);
        const { attentionReviewedAt: _attentionReviewedAt, ...unreviewed } = job;
        const nextJob = assertRecordStorable({
          ...unreviewed,
          updatedAt: now,
          status: checkpoint.reload.phase === 'recovery-required' || checkpoint.reload.uncertainQuarantine
            ? 'interrupted' as const
            : 'paused' as const,
          lease: null,
          outcome: null,
          control: { kind: 'none' as const },
          steps: [checkpointStep(checkpoint, now)],
        }, this.policy);
        const nextCheckpoint: InteractiveRunCheckpointRecord = {
          schemaVersion: 1,
          jobId,
          createdAt: current.createdAt,
          updatedAt: now,
          checkpointDigest: checkpoint.checkpointDigest,
          checkpoint,
        };
        await requestResult(jobs.put(nextJob));
        await requestResult(checkpoints.put(nextCheckpoint));
        return { status: 'updated', run: { job: nextJob, checkpoint } };
      },
    );
  }

  /** Deletes the Job and all owned ledgers in one transaction. */
  async deleteInteractiveRunJob(
    jobId: string,
    expectedCheckpointDigest: string,
  ): Promise<InteractiveRunJobDeleteResult> {
    if (!/^[a-f0-9]{64}$/.test(expectedCheckpointDigest)) throw new Error('Expected checkpoint digest is invalid.');
    return this.transact(
      [AUTOMATION_JOBS_STORE, AUTOMATION_JOB_EVENTS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE],
      'readwrite',
      async ({ store }) => {
        const jobs = store(AUTOMATION_JOBS_STORE);
        const checkpoints = store(AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE);
        const rawJob = await requestResult(jobs.get(jobId));
        const rawCheckpoint = await requestResult(checkpoints.get(jobId));
        if (rawJob === undefined && rawCheckpoint === undefined) return { status: 'missing' };
        const job = decodeAutomationJobRecord(rawJob);
        const checkpoint = readInteractiveRunCheckpointEnvelope(rawCheckpoint);
        if (!job || !isInteractiveRunJob(job) || !checkpoint) return { status: 'corrupt' };
        if (checkpoint.checkpointDigest !== expectedCheckpointDigest) return { status: 'conflict' };
        const events = store(AUTOMATION_JOB_EVENTS_STORE);
        const eventKeys = await requestResult(events.index('byJobId').getAllKeys(jobId));
        for (const key of eventKeys) await requestResult(events.delete(key));
        const items = store(AUTOMATION_JOB_ITEMS_STORE);
        const itemKeys = await requestResult(items.index('byJobId').getAllKeys(jobId));
        for (const key of itemKeys) await requestResult(items.delete(key));
        await requestResult(checkpoints.delete(jobId));
        await requestResult(jobs.delete(jobId));
        return { status: 'deleted', deletedEvents: eventKeys.length, deletedItems: itemKeys.length };
      },
    );
  }

  async claim(jobId: string, ownerId: string, leaseMs: number): Promise<AutomationJobClaimResult> {
    if (!ownerId || !Number.isFinite(leaseMs) || leaseMs <= 0) throw new Error('A claim requires an owner and positive lease duration.');
    assertTextSafe(ownerId, 'lease owner', 2 * 1024);
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE);
      const raw = await requestResult(jobs.get(jobId));
      if (raw === undefined) return { status: 'missing' };
      const record = decodeAutomationJobRecord(raw);
      if (!record) return { status: 'corrupt' };
      const now = this.now;
      if (isInteractiveRunJob(record)) return { status: 'ineligible', job: record };
      if (record.status === 'running') {
        if (needsLeaseDeadlineReanchor(record, now)) {
          const reanchored = assertRecordStorable(reanchorLeaseDeadline(record, now), this.policy);
          await requestResult(jobs.put(reanchored));
          return { status: 'busy', job: reanchored };
        }
        if (record.lease.expiresAt > now) return { status: 'busy', job: record };
        const items = store(AUTOMATION_JOB_ITEMS_STORE);
        await this.markExpiredActiveItem(items, record, now);
        let interrupted = interruptActiveBatchSummary(interruptExpiredJob(record, now));
        if (interrupted.status === 'cancelled') {
          try {
            interrupted = await this.withProjectBatchCancellationReport(interrupted, items, now);
          } catch {
            interrupted = this.withCorruptLedgerCancellationReport(record, now);
          }
        }
        const storable = assertRecordStorable(interrupted, this.policy);
        await requestResult(jobs.put(storable));
        return { status: 'ineligible', job: storable };
      }
      if (record.status !== 'queued' || record.attempts.length >= this.policy.maxAttemptsPerJob) {
        return { status: 'ineligible', job: record };
      }
      if (record.notBeforeAt !== undefined && record.notBeforeAt > now) {
        return { status: 'ineligible', job: record };
      }
      const runningRaw = await requestResult(jobs.index('byStatus').getAll('running'));
      for (const candidateRaw of runningRaw) {
        const candidate = decodeAutomationJobRecord(candidateRaw);
        if (!candidate || candidate.status !== 'running') {
          const expiresAt = rawCorruptRunningLeaseExpiresAt(candidateRaw);
          if (expiresAt !== null && expiresAt > now && expiresAt - now <= MAX_RUNNING_LEASE_FUTURE_HORIZON_MS) {
            const blocker = candidateRaw && typeof candidateRaw === 'object' && 'id' in candidateRaw
              ? String((candidateRaw as { id: unknown }).id) : 'corrupt-running-record';
            return { status: 'blocked', job: record, blockingJobId: blocker };
          }
          const quarantined = quarantineCorruptRunning(candidateRaw);
          if (quarantined) await requestResult(jobs.put(quarantined));
          // A non-indexed corrupt row is retained for forensic inspection (a newer
          // version's row as stored) but cannot indefinitely deadlock unrelated queued work.
          continue;
        }
        if (needsLeaseDeadlineReanchor(candidate, now)) {
          const reanchored = assertRecordStorable(reanchorLeaseDeadline(candidate, now), this.policy);
          await requestResult(jobs.put(reanchored));
          return { status: 'blocked', job: record, blockingJobId: candidate.id };
        }
        if (candidate.lease.expiresAt <= now) {
          // This is the same recovery boundary used when claiming the job
          // itself or during startup recovery.  Claiming another queued job
          // must not leave an expired batch's active target marked running:
          // that would make its durable ledger falsely resume-safe.
          const items = store(AUTOMATION_JOB_ITEMS_STORE);
          await this.markExpiredActiveItem(items, candidate, now);
          let interrupted = interruptActiveBatchSummary(interruptExpiredJob(candidate, now));
          if (interrupted.status === 'cancelled') {
            try {
              interrupted = await this.withProjectBatchCancellationReport(interrupted, items, now);
            } catch {
              interrupted = this.withCorruptLedgerCancellationReport(candidate, now);
            }
          }
          await requestResult(jobs.put(assertRecordStorable(interrupted, this.policy)));
          continue;
        }
        return { status: 'blocked', job: record, blockingJobId: candidate.id };
      }
      let batchSummary = record.batchSummary;
      if (record.plan.kind === PROJECT_METHOD_JOB_KIND && batchSummary?.candidateStorageBytes === undefined) {
        const ledger = await this.loadTransactionItems(store(AUTOMATION_JOB_ITEMS_STORE), jobId);
        if (!batchSummary || ledger.corruptCount > 0 || ledger.items.length !== batchSummary.total) return { status: 'corrupt' };
        batchSummary = { ...batchSummary, candidateStorageBytes: ledger.items.reduce((sum, item) => sum + (item.methodResult?.storageBytes ?? 0), 0) };
      }
      const fencingEpoch = record.fencingEpoch + 1;
      const fence = { ownerId, fencingEpoch };
      const next: AutomationJobRecord = {
        ...record,
        ...(batchSummary ? { batchSummary } : {}),
        status: 'running',
        updatedAt: bumpedTime(record, now),
        lease: { ...fence, expiresAt: now + leaseMs },
        outcome: null,
        control: { kind: 'none' },
        fencingEpoch,
        attempts: [...record.attempts, { status: 'running', number: record.attempts.length + 1, ...fence, startedAt: now, endedAt: null, error: null }],
      };
      const storable = assertRecordStorable(next, this.policy);
      await requestResult(jobs.put(storable));
      return { status: 'claimed', job: storable, fence };
    });
  }

  private async markExpiredActiveItem(items: IDBObjectStore, record: AutomationJobRecord, now: number): Promise<void> {
    const ordinal = record.batchSummary?.activeOrdinal;
    if (ordinal === null || ordinal === undefined) return;
    const item = decodeAutomationJobItem(await requestResult(items.get([record.id, ordinal])));
    if (item?.status === 'running') await requestResult(items.put({ ...item, status: 'uncertain', endedAt: now, skipReason: 'Lease expired; target completion is uncertain.' } satisfies AutomationJobItem));
  }

  private async loadTransactionItems(items: IDBObjectStore, jobId: string): Promise<AutomationJobItemsResult> {
    const raw = await requestResult(items.index('byJobId').getAll(jobId));
    const decoded: AutomationJobItem[] = [];
    let corruptCount = 0;
    for (const value of raw) {
      const item = decodeAutomationJobItem(value);
      if (item) decoded.push(item);
      else corruptCount += 1;
    }
    decoded.sort((left, right) => left.ordinal - right.ordinal);
    return { items: decoded, corruptCount };
  }

  /**
   * Adds or replaces the canonical cancellation report using only durable
   * record/item metadata already visible in the caller's transaction.
   */
  private async withProjectBatchCancellationReport(
    record: AutomationJobRecord,
    itemsStore: IDBObjectStore,
    cancelledAt: number,
    projectName?: string,
  ): Promise<AutomationJobRecord> {
    if (!isCheckpointedProjectJobKind(record.plan.kind)) return record;
    const ledger = await this.loadTransactionItems(itemsStore, record.id);
    if (record.batchSummary && ledger.corruptCount > 0) throw new Error('The project batch cancellation ledger contains corrupt targets.');
    const report = buildProjectBatchCancellationReport(record, ledger.items, cancelledAt, projectName);
    if (!report) throw new Error('The project batch cancellation report could not be built.');
    const artifacts = upsertCancellationReportArtifact(record.artifacts, report, this.policy.maxArtifactsPerJob);
    return { ...record, artifacts } as AutomationJobRecord;
  }

  private withCorruptLedgerCancellationReport(
    record: Extract<AutomationJobRecord, { status: 'running' }>,
    cancelledAt: number,
  ): AutomationJobRecord {
    const reason = 'Canceled after lease expiry, but the checkpoint ledger is corrupt; counts are unavailable.';
    const uncertainRecord = record.batchSummary
      ? {
          ...record,
          batchSummary: {
            ...record.batchSummary,
            activeOrdinal: null,
            activeTimeMs: null,
            resumeSafety: 'uncertain' as const,
          },
        }
      : record;
    let cancelled = cancelRunningRecord(uncertainRecord, cancelledAt, reason);
    const report = buildProjectBatchUnavailableCancellationReport(
      cancelled,
      cancelledAt,
      'checkpoint-ledger-corrupt',
    );
    if (!report) throw new Error('The corrupt project batch cancellation report could not be built.');
    cancelled = {
      ...cancelled,
      artifacts: upsertCancellationReportArtifact(cancelled.artifacts, report, this.policy.maxArtifactsPerJob),
    } as AutomationJobRecord;
    return assertRecordStorable(cancelled, this.policy);
  }

  async renewLease(jobId: string, fence: AutomationJobFence, leaseMs: number): Promise<AutomationJobMutationResult> {
    if (!Number.isFinite(leaseMs) || leaseMs <= 0) throw new Error('Lease duration must be positive.');
    // Renewal is the one operation which may linearize *after* its previous
    // deadline. It must still see the exact durable owner/fence: recovery or
    // a later claimant winning first changes one of those fields and fences
    // this stale worker. All side-effecting mutations remain expiry-fenced by
    // `mutateFenced`/`isLeaseCurrent`.
    return this.transact(AUTOMATION_JOBS_STORE, 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE);
      const raw = await requestResult(jobs.get(jobId));
      if (raw === undefined) return { status: 'missing' };
      const record = decodeAutomationJobRecord(raw);
      if (!record) return { status: 'corrupt' };
      if (record.status !== 'running'
        || record.lease.ownerId !== fence.ownerId
        || record.lease.fencingEpoch !== fence.fencingEpoch) {
        return { status: 'fenced' };
      }
      const now = this.now;
      const next = assertRecordStorable({
        ...record,
        updatedAt: bumpedTime(record, now),
        lease: { ...record.lease, expiresAt: now + leaseMs },
      }, this.policy);
      await requestResult(jobs.put(next));
      return { status: 'updated', job: next };
    });
  }

  async transition(jobId: string, fence: AutomationJobFence, completion: AutomationJobCompletion): Promise<AutomationJobMutationResult> {
    return this.mutateFenced(jobId, fence, (record, now) => {
      if (record.control.kind === 'cancel' && completion.status !== 'cancelled') return null;
      if (completion.status === 'cancelled') {
        if (isCheckpointedProjectJobKind(record.plan.kind)) return null;
        const reason = completion.reason ?? null;
        if (reason !== null) assertTextSafe(reason, 'cancellation reason');
        return cancelRunningRecord(record, now, reason);
      }
      let status: AutomationJobStatus;
      let attemptStatus: 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
      let outcome: AutomationJobOutcome | null = null;
      let error: string | null = null;
      if (completion.status === 'succeeded') {
        if (record.steps.some((step) => step.status !== 'succeeded' && step.status !== 'skipped')) return null;
        status = attemptStatus = 'succeeded';
        outcome = { kind: 'succeeded', completedAt: now };
      } else if (completion.status === 'failed') {
        assertTextSafe(completion.error, 'failure error');
        status = attemptStatus = 'failed';
        error = completion.error;
        outcome = { kind: 'failed', completedAt: now, error: completion.error };
      } else if (completion.status === 'paused') {
        if (record.control.kind !== 'pause') return null;
        if (record.batchSummary && record.batchSummary.activeOrdinal !== null) return null;
        status = 'paused';
        attemptStatus = 'interrupted';
        error = 'Paused by request.';
      } else {
        error = completion.error ?? null;
        if (error !== null) assertTextSafe(error, 'interruption error');
        status = attemptStatus = 'interrupted';
      }
      const uncertainty = error ?? (completion.status === 'paused' ? 'Paused while a step was running.' : 'Running step completion is uncertain.');
      const steps = completion.status === 'paused' && record.batchSummary
        ? resetRunningSteps(record)
        : completion.status === 'paused' || completion.status === 'interrupted'
          ? markRunningStepsUncertain(record, now, uncertainty)
        : completion.status === 'failed'
          ? closeRunningSteps(record, 'failed', now, error)
          : record.steps;
      return {
        ...record,
        status,
        updatedAt: bumpedTime(record, now),
        lease: null,
        outcome,
        control: { kind: 'none' },
        steps,
        attempts: closeRunningAttempt(record, attemptStatus, now, error),
      } as AutomationJobRecord;
    });
  }

  async updateStep(
    jobId: string,
    fence: AutomationJobFence,
    stepId: string,
    update: AutomationJobStepUpdate,
  ): Promise<AutomationJobMutationResult> {
    return this.mutateFenced(jobId, fence, (record, now) => {
      const index = record.steps.findIndex((step) => step.id === stepId);
      if (index < 0) return null;
      const current = record.steps[index];
      let nextStep: AutomationJobRecord['steps'][number] | null = null;
      if (update.status === 'running' && current.status === 'pending') {
        nextStep = { ...current, status: 'running', startedAt: now, endedAt: null, error: null };
      } else if (update.status === 'skipped' && current.status === 'pending') {
        const reason = update.reason ?? null;
        if (reason !== null) assertTextSafe(reason, 'step skip reason');
        nextStep = { ...current, status: 'skipped', startedAt: null, endedAt: now, error: reason };
      } else if (current.status === 'running' && (update.status === 'succeeded' || update.status === 'failed' || update.status === 'uncertain')) {
        if (update.status === 'uncertain') {
          assertTextSafe(update.error, 'step uncertainty error');
          nextStep = { ...current, status: 'uncertain', endedAt: now, error: update.error };
        } else {
          const error = update.status === 'failed' ? update.error : null;
          if (error !== null) assertTextSafe(error, 'step failure error');
          nextStep = { ...current, status: update.status, endedAt: now, error };
        }
      }
      if (!nextStep) return null;
      const steps = [...record.steps];
      steps[index] = nextStep;
      return { ...record, steps, updatedAt: bumpedTime(record, now) };
    });
  }

  async appendArtifact(
    jobId: string,
    fence: AutomationJobFence,
    artifact: AutomationJobArtifact,
  ): Promise<AutomationJobMutationResult> {
    if (!decodeAutomationJobArtifact(artifact)) {
      throw new Error('Automation job artifact is invalid or contains forbidden content.');
    }
    return this.mutateFenced(jobId, fence, (record, now) => {
      if (record.artifacts.length >= this.policy.maxArtifactsPerJob || record.artifacts.some((item) => item.id === artifact.id)) {
        return null;
      }
      return { ...record, artifacts: [...record.artifacts, artifact], updatedAt: bumpedTime(record, now) };
    });
  }

  private async mutateFenced(
    jobId: string,
    fence: AutomationJobFence,
    mutate: (record: Extract<AutomationJobRecord, { status: 'running' }>, now: number) => AutomationJobRecord | null,
  ): Promise<AutomationJobMutationResult> {
    return this.transact(AUTOMATION_JOBS_STORE, 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE);
      const raw = await requestResult(jobs.get(jobId));
      if (raw === undefined) return { status: 'missing' };
      const record = decodeAutomationJobRecord(raw);
      if (!record) return { status: 'corrupt' };
      if (isInteractiveRunJob(record)) return { status: 'invalid-transition' };
      const now = this.now;
      if (!isLeaseCurrent(record, fence, now)) return { status: 'fenced' };
      const next = mutate(record, now);
      if (!next) return { status: 'invalid-transition' };
      const storable = assertRecordStorable(next, this.policy);
      await requestResult(jobs.put(storable));
      return { status: 'updated', job: storable };
    });
  }

  async readTargetResultsSnapshot(jobId: string, signal?: AbortSignal): Promise<AutomationJobTargetResultsReadResult> {
    const { readAutomationJobTargetResultsSnapshot } = await import('./targetResultsSnapshot');
    if (signal?.aborted) throw new DOMException('Target results read retired.', 'AbortError');
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readonly', ({ store }) =>
      readAutomationJobTargetResultsSnapshot(jobId, store(AUTOMATION_JOBS_STORE), store(AUTOMATION_JOB_ITEMS_STORE), signal));
  }

  async listItems(jobId: string): Promise<AutomationJobItemsResult> {
    const { result, job } = await this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readonly', async ({ store }) => {
      const result = await this.loadTransactionItems(store(AUTOMATION_JOB_ITEMS_STORE), jobId);
      const job = result.items.some(hasPendingMethodJournal)
        ? decodeAutomationJobRecord(await requestResult(store(AUTOMATION_JOBS_STORE).get(jobId))) : null;
      return { result, job };
    });
    return { ...result, items: await this.projectMethodJournalView(job, result.items) };
  }

  private async projectMethodJournalView(job: AutomationJobRecord | null, items: AutomationJobItem[]): Promise<AutomationJobItem[]> {
    const scope = job?.plan.projectMethod;
    const target = job?.plan.target;
    if (!job || !scope || target?.kind !== 'project') return items;
    const ordinals = items.filter(hasPendingMethodJournal).map(item => item.ordinal);
    if (!ordinals.length) return items;
    const { readProjectMethodLibrarySettlements } = await import('@/lib/library/libraryDbLazyReads');
    const rows = await readProjectMethodLibrarySettlements(target.projectId, scope.projectCreatedAt, job.id, ordinals).catch(() => []);
    const settlements = new Map<number, ProjectMethodKeepJournal>();
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const { jobId, ordinal, projectCreatedAt, documentRefId, journal } = row as Partial<import('./projectMethodTypes').ProjectMethodLibrarySettlement>;
      if (jobId !== job.id || projectCreatedAt !== scope.projectCreatedAt || ordinal === undefined
        || scope.targets[ordinal]?.documentRefId !== documentRefId) continue;
      const settled = decodeProjectMethodKeep(journal);
      if (settled?.state === 'kept' || settled?.state === 'undone') settlements.set(ordinal, settled);
    }
    return items.map(item => {
      const pending = item.methodKeep;
      const settled = settlements.get(item.ordinal);
      if (!pending || !settled || pending.operationId !== settled.operationId
        || item.jobId !== job.id || scope.targets[item.ordinal]?.documentRefId !== item.documentRefId) return item;
      const kept = (pending.state === 'intent' || pending.state === 'uncertain') && !pending.publication && settled.state === 'kept'
        && pending.rasterPayloadDigest === settled.publication?.rasterPayloadDigest;
      const undone = pending.state === 'undo-intent' && settled.state === 'undone'
        && canonicalJson(pending.publication) === canonicalJson(settled.publication);
      if (kept || undone) {
        return { ...item, methodKeep: settled };
      }
      return item;
    });
  }

  async listItemsSince(jobId: string, ordinal: number, endOrdinal: number): Promise<AutomationJobItemsResult> {
    if (!Number.isSafeInteger(ordinal) || !Number.isSafeInteger(endOrdinal) || ordinal < 0 || ordinal >= endOrdinal || endOrdinal - ordinal > 10_000) {
      return { items: [], corruptCount: 0 };
    }
    const { items, job, corruptCount } = await this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readonly', async ({ store }) => {
      const storeItems = store(AUTOMATION_JOB_ITEMS_STORE);
      const raw = await Promise.all(Array.from({ length: endOrdinal - ordinal },
        (_, index) => requestResult(storeItems.get([jobId, ordinal + index]))));
      const items = raw.map(decodeAutomationJobItem).filter((item): item is AutomationJobItem => item !== null);
      const job = items.some(hasPendingMethodJournal)
        ? decodeAutomationJobRecord(await requestResult(store(AUTOMATION_JOBS_STORE).get(jobId))) : null;
      return { items, job, corruptCount: raw.length - items.length };
    });
    return { items: await this.projectMethodJournalView(job, items), corruptCount };
  }

  /** Keep needs one current journal row and the job's lease status from the same snapshot. */
  async loadItemWithJob(jobId: string, ordinal: number): Promise<{ job: AutomationJobRecord | null; item: AutomationJobItem | null }> {
    const { job, item } = await this.loadRawMethodItem(jobId, ordinal);
    return { job, item: item ? (await this.projectMethodJournalView(job, [item]))[0]! : null };
  }

  private loadRawMethodItem(jobId: string, ordinal: number): Promise<{ job: AutomationJobRecord | null; item: AutomationJobItem | null }> {
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readonly', async ({ store }) => {
      const [job, item] = await Promise.all([
        requestResult(store(AUTOMATION_JOBS_STORE).get(jobId)),
        requestResult(store(AUTOMATION_JOB_ITEMS_STORE).get([jobId, ordinal])),
      ]);
      return { job: decodeAutomationJobRecord(job), item: decodeAutomationJobItem(item) };
    });
  }

  /** Undo All prefetches only the requested journals. Each later intent still compares its journal against live storage. */
  async loadItemsWithJob(jobId: string, ordinals: readonly number[]): Promise<{
    job: AutomationJobRecord | null; items: ReadonlyMap<number, AutomationJobItem>;
  }> {
    const { job, items } = await this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readonly', async ({ store }) => {
      const items = store(AUTOMATION_JOB_ITEMS_STORE);
      const [job, rows] = await Promise.all([
        requestResult(store(AUTOMATION_JOBS_STORE).get(jobId)),
        Promise.all(ordinals.map(ordinal => requestResult(items.get([jobId, ordinal])))),
      ]);
      const selected = new Map<number, AutomationJobItem>();
      for (const [index, row] of rows.entries()) {
        const item = decodeAutomationJobItem(row);
        if (item && item.ordinal === ordinals[index] && item.jobId === jobId) selected.set(item.ordinal, item);
      }
      return { job: decodeAutomationJobRecord(job), items: selected };
    });
    const projected = await this.projectMethodJournalView(job, [...items.values()]);
    return { job, items: new Map(projected.map(item => [item.ordinal, item])) };
  }

  private async loadMethodStorage() {
    if (this.methodStorage) return this.methodStorage;
    const { createProjectMethodStorage } = await import('./projectMethodStorage');
    return this.methodStorage ??= createProjectMethodStorage({
      transact: this.transact.bind(this),
      load: this.load.bind(this),
      listItems: this.listItems.bind(this),
      now: () => this.now,
      requestResult,
      canonicalJson,
      bumpedTime,
      isLeaseCurrent,
      validateRecord: record => assertRecordStorable(record, this.policy),
      validateRecordWithProvenPlan: (record, planBytes) => {
        // The caller proved `record.plan` (see projectMethodStorage's proven stage plans); only its decoder is skipped.
        const decoded = decodeAutomationJobRecordWithDecodedPlan(record, record.plan);
        if (!decoded) throw new Error('Refusing to persist an invalid automation job record.');
        return assertDecodedRecordWithinPolicy(decoded, this.policy, planBytes);
      },
      advanceJournalRevision: record => {
        // The live record has already been decoded. Only its numeric revision changes.
        const updatedAt = bumpedTime(record, this.now);
        if (!Number.isFinite(updatedAt)) throw new Error('Refusing to persist an invalid automation job record.');
        return assertDecodedRecordWithinPolicy({ ...record, updatedAt }, this.policy);
      },
      readProject: this.options.readProject,
    });
  }

  async writeMethodPublicationData(input: ProjectMethodPublicationData): Promise<boolean> {
    const data = structuredClone(input);
    return (await this.loadMethodStorage()).writeMethodPublicationData(data);
  }

  async readMethodPublicationData(operationId: string): Promise<ProjectMethodPublicationData | null> {
    return (await this.loadMethodStorage()).readMethodPublicationData(operationId);
  }

  async stageMethodCandidate(jobId: string, fence: AutomationJobFence, input: ProjectMethodCandidateRecord): Promise<ProjectMethodStageResult> {
    const candidate = structuredClone(input);
    return (await this.loadMethodStorage()).stageMethodCandidate(jobId, fence, candidate);
  }

  /** The private method worker verifies the candidate against this plan before transferring ownership. */
  async stageNextMethodItem(jobId: string, fence: AutomationJobFence, candidate: ProjectMethodCandidateRecord, verifiedWorkerPlan: AutomationJobPlan): Promise<ProjectMethodStageResult> {
    return (await this.loadMethodStorage()).stageMethodCandidate(jobId, fence, candidate, verifiedWorkerPlan);
  }

  async stageReviewedMethodCandidate(jobId: string, reviewFailure: string, input: ProjectMethodCandidateRecord): Promise<ProjectMethodStageResult> {
    const candidate = structuredClone(input);
    return (await this.loadMethodStorage()).stageMethodCandidate(jobId, { reviewFailure }, candidate);
  }

  async updateReviewedMethodFailure(
    jobId: string,
    ordinal: number,
    override: ProjectMethodReviewOverride | 'shown-outline',
    expectedFailureJson: string,
    nextFailureJson: string,
    nextReason: string,
  ): Promise<AutomationJobMutationResult> {
    return (await this.loadMethodStorage()).updateReviewedMethodFailure(jobId, ordinal, override, expectedFailureJson, nextFailureJson, nextReason);
  }

  async recordMethodRasterFailure(...args: Parameters<ReturnType<typeof import('./projectMethodStorage')['createProjectMethodStorage']>['recordMethodRasterFailure']>): Promise<AutomationJobMutationResult> {
    return (await this.loadMethodStorage()).recordMethodRasterFailure(...args);
  }

  /** Frees the prepared results of this project's stopped Look runs; `dryRun` only measures them. See the storage module. */
  async releaseStoppedRunCandidates(projectId: string, options?: { readonly dryRun?: boolean }): Promise<ProjectMethodStoppedRunRelease> {
    return (await this.loadMethodStorage()).releaseStoppedRunCandidates(projectId, options);
  }

  async readMethodCandidate(jobId: string, ordinal: number): Promise<ProjectMethodCandidateRecord | null> {
    return (await this.loadMethodStorage()).readMethodCandidate(jobId, ordinal);
  }
  async readMethodCandidateGlance(jobId: string, ordinal: number): Promise<StoredCandidateGlance | null> {
    return (await this.loadMethodStorage()).readMethodCandidateGlance(jobId, ordinal);
  }

  /** The picture behind a photo held for a check; it is never a result. See `ProjectMethodHeldDraft`. */
  async storeHeldMethodDraft(...args: Parameters<ReturnType<typeof import('./projectMethodStorage')['createProjectMethodStorage']>['storeHeldMethodDraft']>): Promise<boolean> {
    return (await this.loadMethodStorage()).storeHeldMethodDraft(...args);
  }
  async readHeldMethodDraft(jobId: string, ordinal: number): Promise<ProjectMethodHeldDraft | null> {
    return (await this.loadMethodStorage()).readHeldMethodDraft(jobId, ordinal);
  }

  /** Withdraws an intent that published nothing; see the storage method for the receipt rule. */
  async releaseMethodKeepIntent(jobId: string, ordinal: number, expected: ProjectMethodKeepJournal, confirmedNoOp = false): Promise<AutomationJobMutationResult> {
    const intent = decodeProjectMethodKeep(expected);
    if (!intent || intent.retryFrom === undefined || intent.publication
      || intent.state !== 'intent' && (intent.state !== 'uncertain' || confirmedNoOp)) return { status: 'invalid-transition' };
    const previous = intent.retryFrom && { state: 'undone' as const, operationId: intent.retryFrom.operationId, publication: intent.retryFrom };
    return (await this.loadMethodStorage()).releaseMethodKeepIntent(jobId, ordinal, canonicalJson(intent), intent.operationId, confirmedNoOp, previous);
  }

  async writeMethodKeepJournal(jobId: string, ordinal: number, expected: ProjectMethodKeepJournal | null,
    journal: ProjectMethodKeepJournal, undoTarget?: PrefetchedMethodUndoTarget, expectedCandidateDigest?: string,
    publication?: ProjectMethodPublicationData): Promise<AutomationJobMutationResult> {
    const write = captureMethodJournalWrite({ ordinal, expected, journal, undoTarget, expectedCandidateDigest });
    if (!write) return { status: 'invalid-transition' };
    const marker = publication && structuredClone(publication);
    let guarded = write;
    if (expected?.state === 'kept' || expected?.state === 'undone') {
      const { job, item } = await this.loadRawMethodItem(jobId, ordinal);
      if (item && hasPendingMethodJournal(item) && canonicalJson(item.methodKeep) !== write.expectedJson) {
        const projected = (await this.projectMethodJournalView(job, [item]))[0]?.methodKeep;
        if (!projected || canonicalJson(projected) !== write.expectedJson) return { status: 'invalid-transition' };
        guarded = { ...write, expectedJson: canonicalJson(item.methodKeep), committedPreimage: projected };
      }
    }
    return (await (await this.loadMethodStorage()).writeMethodKeepJournals(jobId, [guarded], marker))[0]!;
  }

  /** Settles finished photo actions together; an update that loses its compare-and-set leaves its row alone. */
  async settleMethodKeepJournals(jobId: string, writes: readonly MethodJournalWrite[]): Promise<AutomationJobMutationResult[]> {
    if (!writes.length) return [];
    if (new Set(writes.map(write => write.ordinal)).size !== writes.length) return writes.map(() => ({ status: 'invalid-transition' }));
    const captured = writes.map(write => write.journal.state === 'kept' || write.journal.state === 'undone'
      ? captureMethodJournalWrite(write) : null);
    const valid = captured.filter(write => write !== null);
    const results = valid.length ? await (await this.loadMethodStorage()).writeMethodKeepJournals(jobId, valid) : [];
    let index = 0;
    return captured.map(write => write ? results[index++]! : { status: 'invalid-transition' });
  }

  async recordProjectMethodMarkLearning(
    jobId: string,
    fence: AutomationJobFence,
    outcome: Extract<ProjectMethodMarkLearningOutcome, { readonly status: 'ok' }>,
    discardStaged = false,
    markSetJson?: string | null,
  ): Promise<AutomationJobMutationResult> {
    return (await this.loadMethodStorage()).recordProjectMethodMarkLearning(jobId, fence, outcome, discardStaged, markSetJson);
  }

  async readProjectMethodMarkSetJson(jobId: string): Promise<string | null> {
    return (await this.loadMethodStorage()).readProjectMethodMarkSetJson(jobId);
  }

  async failProjectMethodMarkLearning(
    jobId: string,
    fence: AutomationJobFence,
    photoSetDigest: string,
    error: string,
    skipReason: string,
    methodFailureJson: string,
    pendingOrdinal?: number,
  ): Promise<AutomationJobMutationResult> {
    return (await this.loadMethodStorage()).failProjectMethodMarkLearning(jobId, fence, photoSetDigest, error, skipReason, methodFailureJson, pendingOrdinal);
  }

  /**
   * Notes why a Look run paused itself. The pause has already released the lease, so the fence is not checked
   * as a live lease: it names the attempt that paused. The note applies only to that attempt's pause: still
   * paused, nothing requested, still waiting at that photo, and not claimed again since. A pause the person
   * makes after a Resume is a later attempt and is never relabelled.
   */
  async recordProjectMethodHold(
    jobId: string,
    fence: AutomationJobFence,
    hold: Readonly<Omit<AutomationJobMethodHold, 'at'>>,
  ): Promise<AutomationJobMutationResult> {
    return this.transact(AUTOMATION_JOBS_STORE, 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE);
      const raw = await requestResult(jobs.get(jobId));
      if (raw === undefined) return { status: 'missing' };
      const record = decodeAutomationJobRecord(raw);
      if (!record) return { status: 'corrupt' };
      const lastAttempt = record.attempts[record.attempts.length - 1];
      if (record.plan.kind !== PROJECT_METHOD_JOB_KIND || record.status !== 'paused' || record.control.kind !== 'none'
        || record.batchSummary?.nextOrdinal !== hold.ordinal || record.batchSummary.resumeSafety !== 'safe'
        || record.fencingEpoch !== fence.fencingEpoch || lastAttempt?.fencingEpoch !== fence.fencingEpoch
        || lastAttempt.ownerId !== fence.ownerId) {
        return { status: 'invalid-transition' };
      }
      const now = this.now;
      const methodHold: AutomationJobMethodHold = { kind: hold.kind, ordinal: hold.ordinal,
        heldByOtherJobs: hold.heldByOtherJobs, neededBytes: hold.neededBytes, at: now };
      const next = assertRecordStorable({ ...record, updatedAt: bumpedTime(record, now), methodHold }, this.policy);
      await requestResult(jobs.put(next));
      return { status: 'updated', job: next };
    });
  }

  /**
   * Returns a claimed target to pending. It reverses only an untouched `beginItem`: the job's active target,
   * still running, with nothing settled on it.
   */
  async releaseItem(jobId: string, fence: AutomationJobFence, ordinal: number): Promise<AutomationJobMutationResult> {
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE); const raw = await requestResult(jobs.get(jobId));
      const record = decodeAutomationJobRecord(raw); const now = this.now;
      if (!record) return raw === undefined ? { status: 'missing' } : { status: 'corrupt' };
      if (!isLeaseCurrent(record, fence, now)) return { status: 'fenced' };
      const summary = record.batchSummary;
      if (!summary || summary.resumeSafety !== 'safe' || summary.activeOrdinal !== ordinal || summary.nextOrdinal !== ordinal) return { status: 'invalid-transition' };
      const itemStore = store(AUTOMATION_JOB_ITEMS_STORE); const item = decodeAutomationJobItem(await requestResult(itemStore.get([jobId, ordinal])));
      if (!item || item.status !== 'running' || item.endedAt !== null || item.exportCount !== 0 || item.skipReason !== null
        || Object.keys(item).some(key => !UNTOUCHED_ITEM_KEYS.has(key))) return { status: 'invalid-transition' };
      const nextItem = decodeAutomationJobItem({ ...item, status: 'pending', startedAt: null });
      if (!nextItem) return { status: 'invalid-transition' };
      const next = assertRecordStorable({ ...record, updatedAt: bumpedTime(record, now), batchSummary: { ...summary, activeOrdinal: null, activeTimeMs: null } }, this.policy);
      await requestResult(itemStore.put(nextItem)); await requestResult(jobs.put(next)); return { status: 'updated', job: next };
    });
  }

  /** Atomically claims the next pending target and records its durable boundary. */
  async beginItem(jobId: string, fence: AutomationJobFence, ordinal: number): Promise<AutomationJobMutationResult> {
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE); const raw = await requestResult(jobs.get(jobId));
      const record = decodeAutomationJobRecord(raw); const now = this.now;
      if (!record) return raw === undefined ? { status: 'missing' } : { status: 'corrupt' };
      if (!isLeaseCurrent(record, fence, now)) return { status: 'fenced' };
      if (!record.batchSummary || record.batchSummary.resumeSafety !== 'safe') return { status: 'invalid-transition' };
      const itemStore = store(AUTOMATION_JOB_ITEMS_STORE); const rawItem = await requestResult(itemStore.get([jobId, ordinal])); const item = decodeAutomationJobItem(rawItem);
      if (!item) return { status: 'invalid-transition' };
      if (item.status !== 'pending' || record.batchSummary.activeOrdinal !== null || ordinal !== record.batchSummary.nextOrdinal) return { status: 'invalid-transition' };
      const nextItem: AutomationJobItem = { ...item, status: 'running', startedAt: now };
      const next = assertRecordStorable({ ...record, updatedAt: bumpedTime(record, now), batchSummary: { ...record.batchSummary, activeOrdinal: ordinal, activeTimeMs: now } }, this.policy);
      await requestResult(itemStore.put(nextItem)); await requestResult(jobs.put(next)); return { status: 'updated', job: next };
    });
  }

  /**
   * CR8 — the optional advisory critic receipt settles in the SAME fenced
   * transaction as the running → succeeded transition, and nowhere else.
   * There is deliberately no `recordItemCriticReceipt` sibling: a pre-terminal
   * advisory write could survive on a running or uncertain target and read as
   * authoritative about work that never finished.
   */
  async finishItem(jobId: string, fence: AutomationJobFence, ordinal: number, exportCount: number, criticReceipt?: AutomationJobCriticReceipt, libraryVersion?: AutomationJobLibraryVersionReceiptV1, projectResult?: AutomationProjectResultReceipt): Promise<AutomationJobMutationResult> {
    if (!Number.isInteger(exportCount) || exportCount < 0) throw new Error('Item export count must be non-negative.');
    if (criticReceipt !== undefined && !decodeAutomationJobItem({ jobId, ordinal, attachmentId: 'validation', documentRefId: 'validation', status: 'succeeded', startedAt: 0, endedAt: 1, exportCount: 0, skipReason: null, criticReceipt })) {
      throw new Error('Automation job critic receipt is invalid.');
    }
    if (libraryVersion !== undefined && !decodeAutomationJobItem({ jobId, ordinal, attachmentId: 'validation', documentRefId: 'validation', status: 'succeeded', startedAt: 0, endedAt: 1, exportCount: 0, skipReason: null, libraryVersion })) {
      throw new Error('Automation job library version receipt is invalid.');
    }
    if (libraryVersion !== undefined && libraryVersion.state !== 'committed') {
      throw new Error('A rollout target settles as succeeded only with a committed Library version.');
    }
    if (projectResult !== undefined && !decodeAutomationJobItem({ jobId, ordinal, attachmentId: 'validation', documentRefId: 'validation', status: 'succeeded', startedAt: 0, endedAt: 1, exportCount: 0, skipReason: null, projectResult })) {
      throw new Error('Automation job saved project result is invalid.');
    }
    return this.settleItem(jobId, fence, ordinal, 'succeeded', exportCount, null, criticReceipt, libraryVersion, projectResult);
  }

  /**
   * CR9 — the pre-terminal Library receipt, written INSIDE the fenced attempt.
   *
   * Unlike CR8's advisory receipt, this one must exist before the work it
   * describes: `intent` is written before the version is reserved and
   * `prepared` after it, so a crash between the two leaves a record that says
   * which side of the reservation it died on. That is the whole reconciliation
   * story, and it is worth the pre-terminal write that CR8's advisory evidence
   * deliberately avoids.
   *
   * Transitions are exact: nothing → `intent` → `prepared`, on a running item
   * of a rollout job, with the same version and prior-head ids throughout.
   * Repeating a write with identical ids is accepted (a retry after an
   * ambiguous failure), and anything else is `invalid-transition`.
   */
  async recordItemLibraryVersion(jobId: string, fence: AutomationJobFence, ordinal: number, receipt: AutomationJobLibraryVersionReceiptV1): Promise<AutomationJobMutationResult> {
    if (!decodeAutomationJobItem({ jobId, ordinal, attachmentId: 'validation', documentRefId: 'validation', status: 'running', startedAt: 0, endedAt: null, exportCount: 0, skipReason: null, libraryVersion: receipt })) {
      throw new Error('Automation job library version receipt is invalid.');
    }
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE); const raw = await requestResult(jobs.get(jobId)); const record = decodeAutomationJobRecord(raw); const now = this.now;
      if (!record) return raw === undefined ? { status: 'missing' } : { status: 'corrupt' };
      if (!isLeaseCurrent(record, fence, now)) return { status: 'fenced' };
      if ((record.plan.kind !== PROJECT_LOOK_ROLLOUT_JOB_KIND && record.plan.kind !== CREATIVE_SERIES_JOB_KIND)) return { status: 'invalid-transition' };
      const summary = record.batchSummary;
      if (!summary || summary.activeOrdinal !== ordinal) return { status: 'invalid-transition' };
      const itemStore = store(AUTOMATION_JOB_ITEMS_STORE);
      const item = decodeAutomationJobItem(await requestResult(itemStore.get([jobId, ordinal])));
      if (!item || item.status !== 'running') return { status: 'invalid-transition' };
      const existing = item.libraryVersion;
      if (existing) {
        // The ids are the identity of one reservation. A receipt naming a
        // different version or a different pre-run head is a different attempt
        // and must not overwrite the evidence of this one.
        if (existing.versionId !== receipt.versionId || existing.priorTileId !== receipt.priorTileId) return { status: 'invalid-transition' };
        if (existing.state === receipt.state) return { status: 'updated', job: record };
        if (!(existing.state === 'intent' && receipt.state === 'prepared')) return { status: 'invalid-transition' };
      } else if (receipt.state !== 'intent') {
        return { status: 'invalid-transition' };
      }
      const nextItem: AutomationJobItem = { ...item, libraryVersion: receipt };
      const next = assertRecordStorable({ ...record, updatedAt: bumpedTime(record, now) }, this.policy);
      await requestResult(itemStore.put(nextItem)); await requestResult(jobs.put(next));
      return { status: 'updated', job: next };
    });
  }

  /**
   * CR9 — the Morning Review verdict, recorded after terminal or interrupted-series settlement.
   *
   * This is the one item write with no lease fence, because the work it
   * annotates is finished and no attempt owns the job any more. It is narrowed
   * instead by exact expectations: only a rollout job, only a succeeded item,
   * only a settled receipt whose current pointers are exactly the ones the
   * caller read before it acted, and only a next receipt that keeps the same
   * reservation identity. A stale caller — one that read the row, then someone
   * else swapped it — refuses rather than writing a verdict about a head that
   * has since moved.
   */
  async recordItemLibraryReviewV1(
    jobId: string,
    ordinal: number,
    input: Readonly<{
      expectedState: 'committed' | 'put-back';
      expectedCurrentTileId: string;
      receipt: AutomationJobLibraryVersionReceiptV1;
      decision: AutomationJobReviewDecisionV1;
    }>,
  ): Promise<AutomationJobMutationResult> {
    if (!decodeAutomationJobItem({ jobId, ordinal, attachmentId: 'validation', documentRefId: 'validation', status: 'succeeded', startedAt: 0, endedAt: 1, exportCount: 0, skipReason: null, libraryVersion: input.receipt, reviewDecision: input.decision })) {
      throw new Error('Automation job review decision is invalid.');
    }
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE); const raw = await requestResult(jobs.get(jobId)); const record = decodeAutomationJobRecord(raw); const now = this.now;
      if (!record) return raw === undefined ? { status: 'missing' } : { status: 'corrupt' };
      // A review happens after the run. A job still holding a live lease is
      // still writing heads, and a verdict on a moving target is not a verdict.
      if (!automationJobAllowsSeriesReviewV1(record)) return { status: 'invalid-transition' };
      const itemStore = store(AUTOMATION_JOB_ITEMS_STORE);
      const item = decodeAutomationJobItem(await requestResult(itemStore.get([jobId, ordinal])));
      if (!item || item.status !== 'succeeded') return { status: 'invalid-transition' };
      if (item.libraryReviewJournal && item.libraryReviewJournal.state !== 'settled') return { status: 'invalid-transition' };
      const existing = item.libraryVersion;
      if (!existing || existing.state !== input.expectedState || existing.currentTileId !== input.expectedCurrentTileId) {
        return { status: 'invalid-transition' };
      }
      // The reservation is what makes this row THIS target's history. A
      // verdict may move the head between the two saved tiles; it may not
      // rewrite which version was reserved or which head preceded the run.
      if (existing.versionId !== input.receipt.versionId && input.receipt.state !== 'committed') return { status: 'invalid-transition' };
      if (existing.priorTileId !== input.receipt.priorTileId) return { status: 'invalid-transition' };
      const nextItem: AutomationJobItem = { ...item, libraryVersion: input.receipt, reviewDecision: input.decision };
      const next = assertRecordStorable({ ...record, updatedAt: bumpedTime(record, now) }, this.policy);
      await requestResult(itemStore.put(nextItem)); await requestResult(jobs.put(next));
      return { status: 'updated', job: next };
    });
  }

  /** Persist the exact user-reviewed restore before calling the Library store. */
  async beginItemLibraryReviewV1(jobId: string, ordinal: number, journal: AutomationJobLibraryReviewJournalV1): Promise<AutomationJobMutationResult> {
    const checked = decodeAutomationJobLibraryReviewJournalV1(journal);
    if (!checked || checked.state !== 'intent') throw new Error('Automation library review intent is invalid.');
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE); const raw = await requestResult(jobs.get(jobId)); const record = decodeAutomationJobRecord(raw);
      if (!record) return raw === undefined ? { status: 'missing' } : { status: 'corrupt' };
      if (!automationJobAllowsSeriesReviewV1(record)) return { status: 'invalid-transition' };
      const items = store(AUTOMATION_JOB_ITEMS_STORE);
      const item = decodeAutomationJobItem(await requestResult(items.get([jobId, ordinal])));
      if (!item || item.status !== 'succeeded' || !item.libraryVersion || !libraryReviewReceiptMatches(item.libraryVersion, checked.expectedReceipt)) return { status: 'invalid-transition' };
      // Even an identical second press cannot replace a pending operation's id.
      if (item.libraryReviewJournal) return { status: 'invalid-transition' };
      if (checked.operationId === checked.expectedReceipt.versionId) return { status: 'invalid-transition' };
      const next = assertRecordStorable({ ...record, updatedAt: bumpedTime(record, this.now) }, this.policy);
      await requestResult(items.put({ ...item, libraryReviewJournal: checked }));
      await requestResult(jobs.put(next));
      return { status: 'updated', job: next };
    });
  }

  /** Metadata reconciliation only: this method never changes a Library head. */
  async settleItemLibraryReviewV1(jobId: string, ordinal: number, operationId: string, outcome: 'settled' | 'conflict' | 'uncertain', projectUpdatedAt?: number): Promise<AutomationJobMutationResult> {
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE); const raw = await requestResult(jobs.get(jobId)); const record = decodeAutomationJobRecord(raw);
      if (!record) return raw === undefined ? { status: 'missing' } : { status: 'corrupt' };
      if (!automationJobAllowsSeriesReviewV1(record)) return { status: 'invalid-transition' };
      const items = store(AUTOMATION_JOB_ITEMS_STORE);
      const item = decodeAutomationJobItem(await requestResult(items.get([jobId, ordinal])));
      const journal = item?.libraryReviewJournal;
      if (!item || !journal || journal.operationId !== operationId) return { status: 'invalid-transition' };
      if (journal.state === 'settled') return outcome === 'settled' ? { status: 'updated', job: record } : { status: 'invalid-transition' };
      if (!item.libraryVersion || !libraryReviewReceiptMatches(item.libraryVersion, journal.expectedReceipt)) return { status: 'invalid-transition' };
      if (outcome === 'settled' && (projectUpdatedAt === undefined || !Number.isFinite(projectUpdatedAt))) return { status: 'invalid-transition' };
      const nextItem: AutomationJobItem = { ...item, libraryReviewJournal: { ...journal, state: outcome },
        ...(outcome === 'settled' ? { libraryVersion: { ...journal.expectedReceipt, state: 'put-back' as const,
          currentTileId: journal.expectedReceipt.priorTileId, alternateVersionId: operationId,
          projectUpdatedAt: projectUpdatedAt!, at: journal.savedAt }, reviewDecision: 'put-back' as const } : {}) };
      if (!decodeAutomationJobItem(nextItem)) return { status: 'invalid-transition' };
      const next = assertRecordStorable({ ...record, updatedAt: bumpedTime(record, this.now) }, this.policy);
      await requestResult(items.put(nextItem)); await requestResult(jobs.put(next));
      return { status: 'updated', job: next };
    });
  }

  /** Fenced, immutable pre-execution receipt for an adaptive target. */
  async recordItemResolvedDecision(jobId: string, fence: AutomationJobFence, ordinal: number, decision: AutomationJobResolvedDecision): Promise<AutomationJobMutationResult> {
    if (!decodeAutomationJobItem({ jobId, ordinal, attachmentId: 'validation', documentRefId: 'validation', status: 'running', startedAt: 0, endedAt: null, exportCount: 0, skipReason: null, resolvedDecision: decision })) {
      throw new Error('Adaptive resolved decision is invalid.');
    }
    // WebCrypto yields to the event loop; do it before opening IndexedDB's
    // short-lived write transaction, then pin the same immutable envelope
    // again under the lease fence before the receipt is written.
    const checked = await this.load(jobId);
    if (!checked.job) return checked.corrupt ? { status: 'corrupt' } : { status: 'missing' };
    const envelope = checked.job.plan.goalEnvelopeSnapshot;
    if (!envelope || !await adaptiveDecisionMatchesEnvelope(envelope, decision)) return { status: 'invalid-transition' };
    const envelopeJson = JSON.stringify(envelope);
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE); const raw = await requestResult(jobs.get(jobId)); const record = decodeAutomationJobRecord(raw); const now = this.now;
      if (!record) return raw === undefined ? { status: 'missing' } : { status: 'corrupt' };
      if (!isLeaseCurrent(record, fence, now)) return { status: 'fenced' };
      if (!record.plan.goalEnvelopeSnapshot || JSON.stringify(record.plan.goalEnvelopeSnapshot) !== envelopeJson || record.batchSummary?.activeOrdinal !== ordinal) return { status: 'invalid-transition' };
      const itemStore = store(AUTOMATION_JOB_ITEMS_STORE); const item = decodeAutomationJobItem(await requestResult(itemStore.get([jobId, ordinal])));
      if (!item || item.status !== 'running') return { status: 'invalid-transition' };
      if (item.resolvedDecision) return item.resolvedDecision.digest === decision.digest ? { status: 'updated', job: record } : { status: 'invalid-transition' };
      const nextItem: AutomationJobItem = { ...item, resolvedDecision: decision };
      const next = assertRecordStorable({ ...record, updatedAt: bumpedTime(record, now) }, this.policy);
      await requestResult(itemStore.put(nextItem)); await requestResult(jobs.put(next));
      return { status: 'updated', job: next };
    });
  }

  /** Fenced after-state proof; it is intentionally distinct from the decision. */
  async recordItemAdaptiveVerification(jobId: string, fence: AutomationJobFence, ordinal: number, verification: AutomationJobAdaptiveVerificationReceipt): Promise<AutomationJobMutationResult> {
    // Validate the receipt's durable shape without inventing an incompatible
    // decision. The actual envelope-canonical verification and real owning
    // decision are checked inside the fenced transaction below.
    if (!decodeAutomationJobItem({ jobId, ordinal, attachmentId: 'validation', documentRefId: 'validation', status: 'running', startedAt: 0, endedAt: null, exportCount: 0, skipReason: null, resolvedDecision: { kind: 'adaptive-resolved-decision-v1', digest: 'a'.repeat(64), measurements: { ...verification.measurements }, operations: [{ operation: 'set-layer-opacity', params: { opacityBps: 1 } }], postconditions: verification.postconditions.map((condition) => ({ ...condition })) }, adaptiveVerification: verification })) {
      throw new Error('Adaptive verification receipt is invalid.');
    }
    // As above, keep async canonical verification outside the IDB write
    // transaction and re-pin the exact envelope under the current fence.
    const checked = await this.load(jobId);
    if (!checked.job) return checked.corrupt ? { status: 'corrupt' } : { status: 'missing' };
    const envelope = checked.job.plan.goalEnvelopeSnapshot;
    if (!envelope || !verification.postconditions.every((condition) => condition.passed)
      || !await adaptiveVerificationMatchesEnvelope(envelope, verification)) return { status: 'invalid-transition' };
    const envelopeJson = JSON.stringify(envelope);
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE); const raw = await requestResult(jobs.get(jobId)); const record = decodeAutomationJobRecord(raw); const now = this.now;
      if (!record) return raw === undefined ? { status: 'missing' } : { status: 'corrupt' };
      if (!isLeaseCurrent(record, fence, now)) return { status: 'fenced' };
      if (!record.plan.goalEnvelopeSnapshot || JSON.stringify(record.plan.goalEnvelopeSnapshot) !== envelopeJson || record.batchSummary?.activeOrdinal !== ordinal) return { status: 'invalid-transition' };
      const itemStore = store(AUTOMATION_JOB_ITEMS_STORE); const item = decodeAutomationJobItem(await requestResult(itemStore.get([jobId, ordinal])));
      if (!item || item.status !== 'running' || !item.resolvedDecision) return { status: 'invalid-transition' };
      if (!adaptiveVerificationMatchesDecision(item.resolvedDecision, verification)) return { status: 'invalid-transition' };
      if (item.adaptiveVerification) return item.adaptiveVerification.digest === verification.digest ? { status: 'updated', job: record } : { status: 'invalid-transition' };
      const nextItem: AutomationJobItem = { ...item, adaptiveVerification: verification };
      const next = assertRecordStorable({ ...record, updatedAt: bumpedTime(record, now) }, this.policy);
      await requestResult(itemStore.put(nextItem)); await requestResult(jobs.put(next));
      return { status: 'updated', job: next };
    });
  }

  /**
   * Records one confirmed browser export while its target is still running.
   * The target counter, batch counter, and (when space remains) sampled
   * receipt are committed in one fenced transaction. `artifact.id` is also
   * the idempotency key for a repeated observer callback in the same attempt.
   */
  async recordItemExport(
    jobId: string,
    fence: AutomationJobFence,
    ordinal: number,
    artifact: AutomationJobArtifact | null,
  ): Promise<AutomationJobMutationResult> {
    if (artifact !== null && (artifact.kind !== 'file-export' || !decodeAutomationJobArtifact(artifact))) {
      throw new Error('Automation job export artifact is invalid or contains forbidden content.');
    }
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE); const raw = await requestResult(jobs.get(jobId)); const record = decodeAutomationJobRecord(raw); const now = this.now;
      if (!record) return raw === undefined ? { status: 'missing' } : { status: 'corrupt' };
      if (!isLeaseCurrent(record, fence, now)) return { status: 'fenced' };
      const summary = record.batchSummary;
      if (record.plan.kind === PROJECT_METHOD_JOB_KIND || !summary || summary.activeOrdinal !== ordinal) return { status: 'invalid-transition' };
      const itemStore = store(AUTOMATION_JOB_ITEMS_STORE); const item = decodeAutomationJobItem(await requestResult(itemStore.get([jobId, ordinal])));
      if (!item || item.status !== 'running') return { status: 'invalid-transition' };
      // A sampled receipt from this target/step proves this callback was
      // already accepted. Do not count it a second time.
      if (artifact !== null && record.artifacts.some((entry) => entry.id === artifact.id)) return { status: 'updated', job: record };
      const nextItem: AutomationJobItem = { ...item, exportCount: item.exportCount + 1 };
      const artifacts = artifact !== null && record.artifacts.length < this.policy.maxArtifactsPerJob
        ? [...record.artifacts, artifact]
        : record.artifacts;
      const next = assertRecordStorable({
        ...record,
        artifacts,
        updatedAt: bumpedTime(record, now),
        batchSummary: { ...summary, exported: summary.exported + 1 },
      }, this.policy);
      await requestResult(itemStore.put(nextItem)); await requestResult(jobs.put(next));
      return { status: 'updated', job: next };
    });
  }
  async skipItem(jobId: string, fence: AutomationJobFence, ordinal: number, reason: string, needsCheck = false, methodFailureJson?: string): Promise<AutomationJobMutationResult> {
    if (methodFailureJson !== undefined) assertTextSafe(methodFailureJson, 'method failure receipt', 32768);
    assertTextSafe(reason, 'item skip reason', 2_000); return this.settleItem(jobId, fence, ordinal, 'skipped', 0, reason, undefined, undefined, undefined, needsCheck, methodFailureJson);
  }
  async skipNextMethodItem(jobId: string, fence: AutomationJobFence, ordinal: number, reason: string, methodFailureJson?: string): Promise<AutomationJobMutationResult> {
    if (methodFailureJson !== undefined) assertTextSafe(methodFailureJson, 'method failure receipt', 32768);
    assertTextSafe(reason, 'item skip reason', 2_000);
    return this.settleItem(jobId, fence, ordinal, 'skipped', 0, reason, undefined, undefined, undefined, true, methodFailureJson, true);
  }

  async markItemUncertain(jobId: string, fence: AutomationJobFence, ordinal: number, reason: string, pendingMethod = false): Promise<AutomationJobMutationResult> {
    assertTextSafe(reason, 'item uncertainty reason', 2_000);
    return this.settleItem(jobId, fence, ordinal, 'uncertain', 0, reason, undefined, undefined, undefined, false, undefined, pendingMethod);
  }
  /** Decodes a stored record for a settle, reusing a proven plan (see `sameStoredPlanValue`). */
  private decodeSettleRecord(raw: unknown): { readonly record: AutomationJobRecord; readonly planBytes: number } | null {
    const stored = raw !== null && typeof raw === 'object' ? raw as { readonly id?: unknown; readonly plan?: unknown } : null;
    const id = typeof stored?.id === 'string' ? stored.id : null;
    const proven = id === null ? undefined : this.provenSettlePlans.get(id);
    if (stored && proven && sameStoredPlanValue(stored.plan, proven.snapshot)) {
      const record = decodeAutomationJobRecordWithDecodedPlan(stored, stored.plan as AutomationJobPlan);
      return record ? { record, planBytes: proven.bytes } : null;
    }
    const record = decodeAutomationJobRecord(raw);
    if (!record) return null;
    const planBytes = utf8AutomationBytes(record.plan);
    if (id !== null && planBytes >= MIN_PROVEN_SETTLE_PLAN_BYTES) {
      // Proven only when the stored plan is exactly what IndexedDB stores for the plan the decoder returned.
      const snapshot = structuredClone(record.plan);
      if (sameStoredPlanValue(snapshot, stored!.plan)) {
        this.provenSettlePlans.delete(id);
        while (this.provenSettlePlans.size >= MAX_PROVEN_SETTLE_PLANS) this.provenSettlePlans.delete(this.provenSettlePlans.keys().next().value!);
        this.provenSettlePlans.set(id, { snapshot, bytes: planBytes });
      }
    }
    return { record, planBytes };
  }

  private async settleItem(jobId: string, fence: AutomationJobFence, ordinal: number, status: 'succeeded' | 'skipped' | 'uncertain', exportCount: number, reason: string | null, criticReceipt?: AutomationJobCriticReceipt, libraryVersion?: AutomationJobLibraryVersionReceiptV1, projectResult?: AutomationProjectResultReceipt, needsCheck = false, methodFailureJson?: string, pendingMethod = false): Promise<AutomationJobMutationResult> {
    // Canonical replay uses WebCrypto and therefore cannot run inside the
    // short-lived IDB write transaction. Capture the complete adaptive state,
    // validate it before opening that transaction, then require those exact
    // snapshots again under the live lease fence below.
    let adaptivePreflight: AdaptiveSettlementPreflight | null = null;
    if (status === 'succeeded') {
      const checked = await this.load(jobId);
      if (!checked.job) return checked.corrupt ? { status: 'corrupt' } : { status: 'missing' };
      const envelope = checked.job.plan.goalEnvelopeSnapshot;
      if (envelope) {
        const item = (await this.listItems(jobId)).items.find((candidate) => candidate.ordinal === ordinal);
        if (!item || !item.resolvedDecision || !item.adaptiveVerification
          || !await adaptiveDecisionMatchesEnvelope(envelope, item.resolvedDecision)
          || !await adaptiveVerificationMatchesEnvelope(envelope, item.adaptiveVerification)) return { status: 'invalid-transition' };
        adaptivePreflight = {
          envelopeJson: JSON.stringify(envelope),
          decisionJson: JSON.stringify(item.resolvedDecision),
          verificationJson: JSON.stringify(item.adaptiveVerification),
        };
      }
    }
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE); const raw = await requestResult(jobs.get(jobId)); const decoded = this.decodeSettleRecord(raw); const now = this.now;
      if (!decoded) return raw === undefined ? { status: 'missing' } : { status: 'corrupt' };
      const { record, planBytes } = decoded; if (!isLeaseCurrent(record, fence, now)) return { status: 'fenced' };
      const summary = record.batchSummary;
      if (!summary) return { status: 'invalid-transition' };
      const itemStore = store(AUTOMATION_JOB_ITEMS_STORE);
      const item = decodeAutomationJobItem(await requestResult(itemStore.get([jobId, ordinal])));
      if (!item || (pendingMethod ? !isNextPendingMethodItem(record, item, ordinal, status === 'uncertain')
        : summary.activeOrdinal !== ordinal || item.status !== 'running')) return { status: 'invalid-transition' };
      // Streaming observers commit exports as they happen. A final result can
      // only fill in exports the observer did not expose; it must never erase
      // an already confirmed receipt from a later failure/uncertainty path.
      if (adaptivePreflight && (!record.plan.goalEnvelopeSnapshot
        || JSON.stringify(record.plan.goalEnvelopeSnapshot) !== adaptivePreflight.envelopeJson
        || !item.resolvedDecision || JSON.stringify(item.resolvedDecision) !== adaptivePreflight.decisionJson
        || !item.adaptiveVerification || JSON.stringify(item.adaptiveVerification) !== adaptivePreflight.verificationJson)) return { status: 'invalid-transition' };
      if (status === 'succeeded' && record.plan.kind === PROJECT_METHOD_JOB_KIND) return { status: 'invalid-transition' };
      if (status === 'succeeded' && record.plan.goalEnvelopeSnapshot && (!item.resolvedDecision || !item.adaptiveVerification || !adaptiveVerificationMatchesDecision(item.resolvedDecision, item.adaptiveVerification) || Math.max(item.exportCount, exportCount) < 1)) return { status: 'invalid-transition' };
      const nextExportCount = status === 'succeeded' ? Math.max(item.exportCount, exportCount) : item.exportCount;
      const additionalExports = nextExportCount - item.exportCount;
      // Advisory evidence rides the exact running → succeeded transition and
      // is dropped on every other settlement, so no non-succeeded ledger row
      // can ever carry one.
      // CR9 — a rollout target settles as succeeded only against the exact
      // reservation it recorded before it mutated anything. Without this a
      // commit receipt could be attached to a target whose version belongs to
      // a different attempt, and the road back would point at the wrong tile.
      if (libraryVersion && (!item.libraryVersion
        || item.libraryVersion.versionId !== libraryVersion.versionId
        || item.libraryVersion.priorTileId !== libraryVersion.priorTileId
        || item.libraryVersion.state !== 'prepared')) return { status: 'invalid-transition' };
      if (status === 'succeeded' && (record.plan.kind === PROJECT_LOOK_ROLLOUT_JOB_KIND || record.plan.kind === CREATIVE_SERIES_JOB_KIND) && !libraryVersion) return { status: 'invalid-transition' };
      if (methodFailureJson !== undefined && (record.plan.kind !== PROJECT_METHOD_JOB_KIND || status !== 'skipped' || !needsCheck)) return { status: 'invalid-transition' };
      const methodTarget = record.plan.kind === PROJECT_METHOD_JOB_KIND ? record.plan.projectMethod?.targets[ordinal] : undefined;
      const methodFailureSourceHead = record.plan.kind === PROJECT_METHOD_JOB_KIND && status === 'skipped' && needsCheck && methodTarget
        ? {
            headTileDocumentId: methodTarget.headTileDocumentId,
            revisionAtAdd: methodTarget.revisionAtAdd,
            versionCount: methodTarget.versionCount,
          }
        : undefined;
      const nextItem: AutomationJobItem = { ...item, startedAt: item.startedAt ?? now, ...(methodFailureJson ? { methodFailureJson } : {}), ...(methodFailureSourceHead ? { methodFailureSourceHead } : {}), status, endedAt: now, exportCount: nextExportCount, skipReason: reason, ...(needsCheck ? { needsCheck: true as const } : {}), ...(status === 'succeeded' && criticReceipt ? { criticReceipt } : {}), ...(status === 'succeeded' && libraryVersion ? { libraryVersion } : {}), ...(status === 'succeeded' && projectResult ? { projectResult } : {}) };
      if (!decodeAutomationJobItem(nextItem)) return { status: 'invalid-transition' };
      const completed = status === 'uncertain' ? summary.completed : summary.completed + 1;
      // The plan is the proven one read above and is not changed here; only its decoder and byte count are skipped.
      const nextRecord = decodeAutomationJobRecordWithDecodedPlan({ ...record, updatedAt: bumpedTime(record, now), batchSummary: { ...summary, completed, processed: summary.processed + (status === 'succeeded' ? 1 : 0), skipped: summary.skipped + (status === 'skipped' ? 1 : 0), ...(summary.needsCheck !== undefined || needsCheck ? { needsCheck: (summary.needsCheck ?? 0) + (needsCheck ? 1 : 0) } : {}), exported: summary.exported + additionalExports, nextOrdinal: status === 'uncertain' ? summary.nextOrdinal : ordinal + 1, activeOrdinal: null, activeTimeMs: null, resumeSafety: status === 'uncertain' ? 'uncertain' as const : summary.resumeSafety } }, record.plan);
      if (!nextRecord) throw new Error('Refusing to persist an invalid automation job record.');
      const next = assertDecodedRecordWithinPolicy(nextRecord, this.policy, planBytes);
      await requestResult(itemStore.put(nextItem)); await requestResult(jobs.put(next)); return { status: 'updated', job: next };
    });
  }

  /**
   * Atomically settles any active target as uncertain, upserts the canonical
   * report, closes the attempt, and terminalizes a running project batch.
   */
  async finalizeProjectBatchCancellation(
    jobId: string,
    fence: AutomationJobFence,
    reason: string | null,
    projectName?: string,
  ): Promise<AutomationJobMutationResult> {
    if (reason !== null) assertTextSafe(reason, 'cancellation reason');
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE);
      const raw = await requestResult(jobs.get(jobId));
      if (raw === undefined) return { status: 'missing' };
      const record = decodeAutomationJobRecord(raw);
      if (!record) return { status: 'corrupt' };
      const now = this.now;
      if (!isLeaseCurrent(record, fence, now)) return { status: 'fenced' };
      if (!isCheckpointedProjectJobKind(record.plan.kind) || record.control.kind !== 'cancel') return { status: 'invalid-transition' };
      const items = store(AUTOMATION_JOB_ITEMS_STORE);
      const ledger = await this.loadTransactionItems(items, jobId);
      if (record.batchSummary && ledger.corruptCount > 0) return { status: 'corrupt' };
      let settled: Extract<AutomationJobRecord, { status: 'running' }> = record;
      let settledItems = ledger.items;
      let itemToPut: AutomationJobItem | null = null;
      const activeOrdinal = record.batchSummary?.activeOrdinal;
      let storable: AutomationJobRecord;
      try {
        if (activeOrdinal !== null && activeOrdinal !== undefined) {
          const item = ledger.items[activeOrdinal];
          if (!item || item.status !== 'running' || !record.batchSummary) return { status: 'corrupt' };
          itemToPut = {
            ...item,
            status: 'uncertain',
            endedAt: now,
            skipReason: 'Cancellation was requested while target completion remained uncertain.',
          };
          settledItems = ledger.items.map((entry, ordinal) => ordinal === activeOrdinal ? itemToPut! : entry);
          settled = {
            ...record,
            batchSummary: {
              ...record.batchSummary,
              activeOrdinal: null,
              activeTimeMs: null,
              resumeSafety: 'uncertain',
            },
          };
        }
        let next = cancelRunningRecord(settled, now, reason);
        const report = buildProjectBatchCancellationReport(next, settledItems, now, projectName);
        if (!report) return { status: 'corrupt' };
        next = {
          ...next,
          artifacts: upsertCancellationReportArtifact(next.artifacts, report, this.policy.maxArtifactsPerJob),
        } as AutomationJobRecord;
        storable = assertRecordStorable(next, this.policy);
      } catch {
        return { status: 'corrupt' };
      }
      // Write errors are intentionally outside the validation catch so
      // `transact` aborts both stores rather than committing only one side.
      if (itemToPut !== null) await requestResult(items.put(itemToPut));
      await requestResult(jobs.put(storable));
      return { status: 'updated', job: storable };
    });
  }

  /** Stops only the exact newly queued series; a worker that claimed first keeps its fence. */
  async interruptUnclaimedCreativeSeries(jobId: string, expectedPlan: AutomationJobRecord['plan']): Promise<AutomationJobMutationResult> {
    const expected = canonicalJson(expectedPlan);
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE);
      const raw = await requestResult(jobs.get(jobId));
      if (raw === undefined) return { status: 'missing' };
      const record = decodeAutomationJobRecord(raw);
      if (!record) return { status: 'corrupt' };
      if (record.plan.kind !== CREATIVE_SERIES_JOB_KIND || record.status !== 'queued' || record.lease !== null
        || record.attempts.length !== 0 || canonicalJson(record.plan) !== expected) return { status: 'invalid-transition' };
      const ledger = await this.loadTransactionItems(store(AUTOMATION_JOB_ITEMS_STORE), jobId);
      if (ledger.corruptCount || ledger.items.length !== record.plan.attachments.length
        || ledger.items.some(item => item.status !== 'pending' || item.libraryVersion || item.libraryReviewJournal)) return { status: 'invalid-transition' };
      const next = assertRecordStorable({ ...record, status: 'interrupted', updatedAt: bumpedTime(record, this.now),
        control: { kind: 'none' } }, this.policy);
      await requestResult(jobs.put(next));
      return { status: 'updated', job: next };
    });
  }

  async requestControl(jobId: string, action: AutomationJobControlAction, requestedBy: string): Promise<AutomationJobMutationResult> {
    return this.controlJob(jobId, action, requestedBy);
  }

  /**
   * Resumes a run only if it is still the exact interrupted record a recovery
   * pass wrote (`expectedUpdatedAt`), in one transaction: a Stop or any other
   * change made since is kept and the resume is refused.
   */
  async resumeOrphanedRun(jobId: string, expectedUpdatedAt: number, requestedBy: string): Promise<AutomationJobMutationResult> {
    return this.controlJob(jobId, 'resume', requestedBy, expectedUpdatedAt);
  }

  private async controlJob(jobId: string, action: AutomationJobControlAction, requestedBy: string, expectedInterruptedAt?: number): Promise<AutomationJobMutationResult> {
    if (!requestedBy) throw new Error('Control requests require an actor.');
    assertTextSafe(requestedBy, 'control actor', 2 * 1024);
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE);
      const raw = await requestResult(jobs.get(jobId));
      if (raw === undefined) return { status: 'missing' };
      const record = decodeAutomationJobRecord(raw);
      if (!record) return { status: 'corrupt' };
      if (isInteractiveRunJob(record)) return { status: 'invalid-transition' };
      if (expectedInterruptedAt !== undefined && (record.status !== 'interrupted' || record.updatedAt !== expectedInterruptedAt))
        return { status: 'invalid-transition' };
      const now = this.now;
      let next: AutomationJobRecord | null = null;
      if (action === 'pause') {
        if (record.status === 'paused') {
          return { status: 'updated', job: record };
        }
        if (record.status === 'queued' || record.status === 'interrupted') {
          next = { ...record, status: 'paused', updatedAt: bumpedTime(record, now), control: { kind: 'none' } };
        } else if (record.status === 'running') {
          if (record.control.kind === 'cancel' || record.control.kind === 'pause') return { status: 'updated', job: record };
          next = { ...record, updatedAt: bumpedTime(record, now), control: { kind: 'pause', requestedAt: now, requestedBy } };
        }
      } else if (action === 'cancel') {
        if (record.status === 'running') {
          if (record.control.kind === 'cancel') return { status: 'updated', job: record };
          next = { ...record, updatedAt: bumpedTime(record, now), control: { kind: 'cancel', requestedAt: now, requestedBy } };
        } else if (record.status === 'cancelled') {
          if (!isCheckpointedProjectJobKind(record.plan.kind)) return { status: 'updated', job: record };
          try {
            const withReport = await this.withProjectBatchCancellationReport(
              record,
              store(AUTOMATION_JOB_ITEMS_STORE),
              record.outcome.completedAt,
            );
            if (withReport.artifacts.every((artifact, index) => artifact === record.artifacts[index])) {
              return { status: 'updated', job: record };
            }
            next = { ...withReport, updatedAt: bumpedTime(record, now) } as AutomationJobRecord;
          } catch {
            return { status: 'corrupt' };
          }
        } else if (record.status === 'succeeded' || record.status === 'failed') {
          // R107 — the runner outran this request. `transition` refuses to
          // settle a job that already carries a cancel, so a request that lands
          // while the job still runs always applies; one that lands after the
          // runner passed its last boundary never can. Record it on the
          // existing control shape rather than refusing as an invalid
          // transition, which reads to the person as a silent no-op. No new
          // persisted key, so a v5 rollback still decodes the row.
          if (record.control.kind === 'cancel') return { status: 'updated', job: record };
          next = { ...record, updatedAt: bumpedTime(record, now), control: { kind: 'cancel', requestedAt: now, requestedBy } } as AutomationJobRecord;
        } else if (!isTerminalAutomationJob(record.status)) {
          next = { ...withoutMethodHold(record), status: 'cancelled', updatedAt: bumpedTime(record, now), control: { kind: 'none' }, lease: null, outcome: { kind: 'cancelled', completedAt: now, reason: `Canceled by ${requestedBy}.` } } as AutomationJobRecord;
          if (isCheckpointedProjectJobKind(next.plan.kind)) {
            try {
              next = await this.withProjectBatchCancellationReport(next, store(AUTOMATION_JOB_ITEMS_STORE), now);
            } catch {
              return { status: 'corrupt' };
            }
          }
        }
      } else if (action === 'resume' && (record.status === 'paused' || record.status === 'interrupted')) {
        // Project batches can have uncertain external exports or partially
        // materialized sources. A pause before the first claim is harmless;
        // after any attempt or step progress, recovery requires review.
        if (isCheckpointedProjectJobKind(record.plan.kind)
          && (!record.batchSummary || record.batchSummary.resumeSafety !== 'safe')) {
          return { status: 'invalid-transition' };
        }
        if ((record.plan.kind === 'project-batch-v1' || record.plan.kind === PROJECT_METHOD_JOB_KIND)
          && record.attempts.length >= this.policy.maxAttemptsPerJob) {
          return { status: 'invalid-transition' };
        }
        // For checkpointed batches the item ledger is the authority. A safe
        // summary proves no target is ambiguous, so coarse phase failures from
        // a stale lease may be reset without replaying completed items.
        const { attentionReviewedAt: _attentionReviewedAt, ...unreviewedRecord } = withoutMethodHold(record);
        next = {
          ...unreviewedRecord,
          status: 'queued',
          updatedAt: bumpedTime(record, now),
          control: { kind: 'none' },
          steps: resetInterruptedSteps(record),
        };
      } else if (action === 'resume' && record.status === 'queued') {
        return { status: 'updated', job: record };
      }
      if (!next) return { status: 'invalid-transition' };
      const storable = assertRecordStorable(next, this.policy);
      await requestResult(jobs.put(storable));
      return { status: 'updated', job: storable };
    });
  }

  /**
   * Interrupts running jobs no live runner can still own. Without options only
   * an expired lease qualifies. `exclusiveOwnerId` may be passed only by a
   * caller holding BOTH origin-wide Web Locks, taken in this order:
   * `automationRunHostGate`, then `automationExecutionGate` (the editor lock).
   * - The run-host lock guards every claim and every renewal: a runner holds it
   *   from its claim to the end of its run.
   * - The editor lock guards the claim too, but a saved Look run releases it
   *   once claimed and renews without it, so a free editor lock does not mean
   *   nothing is running. It is still required here because a tab open on a
   *   build older than the run-host lock holds only the editor lock, for its
   *   whole run.
   * With both held, a running job leased to any other owner is orphaned by a
   * closed or crashed tab and is recovered now instead of at expiry. A job
   * leased to the caller's own owner id is left to expiry, because only that
   * runner can know whether it is still working.
   */
  async recoverStaleRunning(options: Readonly<{ exclusiveOwnerId?: string }> = {}): Promise<AutomationJobRecoveryResult> {
    return this.recoverStale(options);
  }

  /** `recoverStaleRunning`, also reporting each job it recovered with the control it cleared. */
  async recoverStaleRunningReporting(options: Readonly<{ exclusiveOwnerId?: string }> = {}): Promise<AutomationJobRecoveryResult & { runs: AutomationJobRecoveredRun[] }> {
    const runs: AutomationJobRecoveredRun[] = [];
    const result = await this.recoverStale(options, (before, after) => runs.push({
      jobId: before.id, kind: before.plan.kind, ownerId: before.lease.ownerId,
      controlBeforeRecovery: before.control.kind, status: after.status, updatedAt: after.updatedAt,
    }));
    return { ...result, runs };
  }

  private async recoverStale(
    options: Readonly<{ exclusiveOwnerId?: string }>,
    onRecovered?: (before: Extract<AutomationJobRecord, { status: 'running' }>, after: AutomationJobRecord) => void,
  ): Promise<AutomationJobRecoveryResult> {
    const exclusiveOwnerId = options.exclusiveOwnerId;
    if (exclusiveOwnerId !== undefined && (typeof exclusiveOwnerId !== 'string' || exclusiveOwnerId === '')) {
      throw new Error('Instant recovery requires the lock holder\'s owner id.');
    }
    const orphaned = (record: Extract<AutomationJobRecord, { status: 'running' }>): boolean =>
      exclusiveOwnerId !== undefined && record.lease.ownerId !== exclusiveOwnerId;
    const scan = await this.transact(AUTOMATION_JOBS_STORE, 'readonly', async ({ store }) => {
      const raw = await requestResult(store(AUTOMATION_JOBS_STORE).getAll());
      const recoveryCandidateIds: string[] = [];
      let corruptCount = 0;
      const now = this.now;
      for (const value of raw) {
        const record = decodeAutomationJobRecord(value);
        if (!record) {
          corruptCount += 1;
          continue;
        }
        if (record.status === 'running'
          && (record.lease.expiresAt <= now || needsLeaseDeadlineReanchor(record, now) || orphaned(record))) {
          recoveryCandidateIds.push(record.id);
        }
      }
      return { recoveryCandidateIds, corruptCount };
    });
    let recovered = 0;
    let corruptCount = scan.corruptCount;
    for (const jobId of scan.recoveryCandidateIds) {
      try {
        const result = await this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
          const jobs = store(AUTOMATION_JOBS_STORE);
          const raw = await requestResult(jobs.get(jobId));
          const record = decodeAutomationJobRecord(raw);
          if (!record) return { recovered: 0, corrupt: raw === undefined ? 0 : 1 };
          const now = this.now;
          // Renewal or another recovery may have won after the read-only scan.
          if (record.status !== 'running') return { recovered: 0, corrupt: 0 };
          const orphan = orphaned(record);
          if (!orphan && needsLeaseDeadlineReanchor(record, now)) {
            await requestResult(jobs.put(assertRecordStorable(reanchorLeaseDeadline(record, now), this.policy)));
            return { recovered: 0, corrupt: 0 };
          }
          if (!orphan && record.lease.expiresAt > now) return { recovered: 0, corrupt: 0 };
          const items = store(AUTOMATION_JOB_ITEMS_STORE);
          await this.markExpiredActiveItem(items, record, now);
          let next = interruptActiveBatchSummary(interruptExpiredJob(record, now));
          if (next.status === 'cancelled') {
            try {
              next = await this.withProjectBatchCancellationReport(next, items, now);
            } catch {
              next = this.withCorruptLedgerCancellationReport(record, now);
            }
          }
          const stored = assertRecordStorable(next, this.policy);
          await requestResult(jobs.put(stored));
          return { recovered: 1, corrupt: 0, report: { before: record, after: stored } };
        });
        // Reported only once the transaction committed.
        if ('report' in result && result.report) onRecovered?.(result.report.before, result.report.after);
        recovered += result.recovered;
        corruptCount += result.corrupt;
      } catch {
        // Recovery is deliberately isolated per record. A damaged row or
        // transaction must not keep unrelated queued jobs origin-wide blocked.
        corruptCount += 1;
      }
    }
    return { recovered, corruptCount };
  }

  async appendEvent(jobId: string, fence: AutomationJobFence, payload: AutomationJobWorkerEventPayload): Promise<AutomationJobEventRecord> {
    if (!['progress', 'warning', 'error', 'info'].includes(payload.type)) throw new Error('Worker event type requires the worker event API.');
    return this.appendEventRecord(jobId, payload, fence);
  }

  /**
   * A note on a run no tab holds, such as why it was not continued after its
   * tab closed. Only an `info` event, and only while the run is still the
   * exact interrupted record a recovery pass wrote.
   */
  async appendInterruptedRunNote(jobId: string, expectedUpdatedAt: number, message: string): Promise<AutomationJobEventRecord> {
    return this.appendEventRecord(jobId, { type: 'info', message }, null, expectedUpdatedAt);
  }

  private async appendEventRecord(
    jobId: string,
    payload: AutomationJobEventPayload,
    fence: AutomationJobFence | null,
    expectedInterruptedAt?: number,
  ): Promise<AutomationJobEventRecord> {
    assertDurableAutomationMetadataSafe(payload, 'event');
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_EVENTS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE);
      const raw = await requestResult(jobs.get(jobId));
      if (raw === undefined) throw new Error('Cannot append an event to a missing automation job.');
      const record = decodeAutomationJobRecord(raw);
      if (!record) throw new Error('Cannot append an event to a corrupt automation job.');
      const now = this.now;
      if (fence === null
        ? record.status !== 'interrupted' || record.updatedAt !== expectedInterruptedAt
        : !isLeaseCurrent(record, fence, now)) {
        throw new Error('Worker event rejected because its lease or fencing token is no longer current.');
      }
      if (record.nextEventSequence >= this.policy.maxEventsPerJob) {
        throw new Error(`Automation job already has the maximum ${this.policy.maxEventsPerJob} events.`);
      }
      const event: AutomationJobEventRecord = { jobId, sequence: record.nextEventSequence + 1, createdAt: now, payload };
      if (!decodeAutomationJobEvent(event)) throw new Error('Automation job event is invalid.');
      if (utf8AutomationBytes(event) > this.policy.maxEventBytes) throw new Error(`Automation job event exceeds ${this.policy.maxEventBytes} bytes.`);
      await requestResult(store(AUTOMATION_JOB_EVENTS_STORE).add(event));
      const next = assertRecordStorable({ ...record, nextEventSequence: event.sequence, updatedAt: bumpedTime(record, now) }, this.policy);
      await requestResult(jobs.put(next));
      return event;
    });
  }

  async listEvents(jobId: string): Promise<AutomationJobEventsResult> {
    return this.transact(AUTOMATION_JOB_EVENTS_STORE, 'readonly', async ({ store }) => {
      const raw = await requestResult(store(AUTOMATION_JOB_EVENTS_STORE).index('byJobId').getAll(jobId));
      const events: AutomationJobEventRecord[] = [];
      let corruptCount = 0;
      for (const value of raw) {
        const event = decodeAutomationJobEvent(value);
        if (event) events.push(event);
        else corruptCount += 1;
      }
      events.sort((left, right) => left.sequence - right.sequence);
      return { events, corruptCount };
    });
  }

  async setPinned(jobId: string, pinned: boolean): Promise<AutomationJobMutationResult> {
    if (typeof pinned !== 'boolean') throw new Error('Automation job pinned must be a boolean.');
    return this.transact(AUTOMATION_JOBS_STORE, 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE);
      const raw = await requestResult(jobs.get(jobId));
      if (raw === undefined) return { status: 'missing' };
      const record = decodeAutomationJobRecord(raw);
      if (!record) return { status: 'corrupt' };
      const next = assertRecordStorable({ ...record, pinned, updatedAt: bumpedTime(record, this.now) }, this.policy);
      await requestResult(jobs.put(next));
      return { status: 'updated', job: next };
    });
  }

  async setNotBefore(jobId: string, notBeforeAt: number | null): Promise<AutomationJobMutationResult> {
    if (notBeforeAt !== null && (!Number.isInteger(notBeforeAt) || notBeforeAt < 0)) {
      throw new Error('Automation job not-before time must be a non-negative integer or null.');
    }
    return this.transact(AUTOMATION_JOBS_STORE, 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE);
      const raw = await requestResult(jobs.get(jobId));
      if (raw === undefined) return { status: 'missing' };
      const record = decodeAutomationJobRecord(raw);
      if (!record) return { status: 'corrupt' };
      if (record.status !== 'queued') return { status: 'invalid-transition' };
      const now = this.now;
      if (notBeforeAt !== null && notBeforeAt > now + AGENT_SHIFT_NOT_BEFORE_HORIZON_MS) {
        return { status: 'invalid-transition' };
      }
      const candidate: AutomationJobRecord = { ...record, updatedAt: bumpedTime(record, now) };
      if (notBeforeAt === null) delete candidate.notBeforeAt;
      else candidate.notBeforeAt = notBeforeAt;
      const next = assertRecordStorable(candidate, this.policy);
      await requestResult(jobs.put(next));
      return { status: 'updated', job: next };
    });
  }

  /** Acknowledge an existing attention condition without changing job execution facts. */
  async markAttentionReviewed(jobId: string): Promise<AutomationJobMutationResult> {
    return this.transact(AUTOMATION_JOBS_STORE, 'readwrite', async ({ store }) => {
      const jobs = store(AUTOMATION_JOBS_STORE);
      const raw = await requestResult(jobs.get(jobId));
      if (raw === undefined) return { status: 'missing' };
      const record = decodeAutomationJobRecord(raw);
      if (!record) return { status: 'corrupt' };
      if (record.attentionReviewedAt !== undefined) return { status: 'updated', job: record };
      if (!hasAutomationJobAttentionCondition(record)) return { status: 'invalid-transition' };
      const now = bumpedTime(record, this.now);
      const next = assertRecordStorable({ ...record, attentionReviewedAt: now, updatedAt: now }, this.policy);
      await requestResult(jobs.put(next));
      return { status: 'updated', job: next };
    });
  }

  /** Compatibility inspection returns counters only, never resumable draft content. */
  async inspectSeriesDraftStorageV1(): Promise<import('@/lib/automation/agent/creativePartner/series/seriesPersistence').SeriesDraftStorageInspectionV1> {
    const { inspectSeriesDraftStorageValueV1, SERIES_DRAFT_STORAGE_LIMITS_V1: limits } =
      await import('@/lib/automation/agent/creativePartner/series/seriesPersistence');
    return this.transact(AUTOMATION_SERIES_DRAFTS_STORE, 'readonly', async ({ store }) => {
      let records = 0; let measuredBytes = 0; let unknownRecords = 0;
      await new Promise<void>((resolve, reject) => {
        const request = store(AUTOMATION_SERIES_DRAFTS_STORE).openCursor();
        request.onerror = () => reject(request.error ?? new Error('Series storage inspection failed.'));
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) { resolve(); return; }
          records++;
          const entry = inspectSeriesDraftStorageValueV1(cursor.value);
          if (entry) measuredBytes += entry.bytes; else unknownRecords++;
          cursor.continue();
        };
      });
      return { records, measuredBytes, unknownRecords,
        overLimit: records > limits.maxRecords || measuredBytes > limits.maxTotalBytes ? true : unknownRecords > 0 ? null : false,
        writesEnabled: true, influenceEnabled: false };
    });
  }

  /** Fence/capture precedes Library deletion. Stamping legacy rows is inert metadata only. */
  async captureSeriesDraftCleanupV1(projectId: string, projectIncarnation: string): Promise<SeriesDraftCleanupV1 | DeferredSeriesDraftCleanupV1> {
    let persistence: typeof import('@/lib/automation/agent/creativePartner/series/seriesPersistence');
    try { persistence = await import('@/lib/automation/agent/creativePartner/series/seriesPersistence'); }
    catch {
      // These parsers ship in an on-demand chunk that install precache excludes,
      // so a cold-installed offline client cannot fetch them. Deleting a project
      // is a durable local act and must never be refused for a missing fetch:
      // hand the Library an identity-only descriptor it journals with the same
      // delete transaction, and let its explicit retry capture once online.
      const deferred = parseDeferredSeriesDraftCleanupV1({ version: 'series-draft-cleanup-deferred-v1',
        projectId, projectIncarnation, operationId: crypto.randomUUID() });
      if (!deferred) throw new Error('Bounded project and incarnation identities are required.');
      return deferred;
    }
    const { parseSeriesDraftCleanupV1, parseSeriesDraftCleanupFenceV1, seriesDraftCleanupKeyV1, inspectSeriesDraftStorageValueV1, SERIES_DRAFT_STORAGE_LIMITS_V1 } = persistence;
    const operationId = crypto.randomUUID();
    if (!parseSeriesDraftCleanupV1({ version: 'series-draft-cleanup-v1', projectId, projectIncarnation, operationId, targets: [] }))
      throw new Error('Bounded project and incarnation identities are required.');
    return this.transact(AUTOMATION_SERIES_DRAFTS_STORE, 'readwrite', async ({ store }) => {
      const drafts = store(AUTOMATION_SERIES_DRAFTS_STORE);
      const targets: { id: string; incarnation: string }[] = [];
      await new Promise<void>((resolve, reject) => {
        const request = drafts.index('byProjectId').openCursor(projectId);
        request.onerror = () => reject(request.error ?? new Error('Series cleanup capture failed.'));
        request.onsuccess = () => {
          try {
            const cursor = request.result;
            if (!cursor) { resolve(); return; }
            const value: unknown = cursor.value;
            if (parseSeriesDraftCleanupFenceV1(value)) { cursor.continue(); return; }
            if (!isExactDataRecord(value) || typeof value.id !== 'string' || value.id.length === 0 || value.id.length > 128)
              throw new Error('Series cleanup encountered an invalid row identity.');
            if (value.projectIncarnation !== undefined && value.projectIncarnation !== projectIncarnation) { cursor.continue(); return; }
            if (targets.length >= SERIES_DRAFT_STORAGE_LIMITS_V1.maxCleanupTargets) throw new Error('Series cleanup exceeds its bounded capture size.');
            const incarnation = typeof value.incarnation === 'string' && value.incarnation.length > 0 && value.incarnation.length <= 128
              ? value.incarnation : crypto.randomUUID();
            cursor.update({ ...value, incarnation, projectIncarnation });
            targets.push({ id: value.id, incarnation });
            cursor.continue();
          } catch (error) { reject(error); }
        };
      });
      const capture = parseSeriesDraftCleanupV1({ version: 'series-draft-cleanup-v1', projectId, projectIncarnation, operationId, targets });
      if (!capture) throw new Error('Series cleanup capture is invalid.');
      if (capture.targets.length === 0) return capture;
      const nextFence = { id: seriesDraftCleanupKeyV1(capture), projectId, fence: capture };
      let fenceCount = 0;
      let fenceBytes = inspectSeriesDraftStorageValueV1(nextFence)?.bytes;
      if (fenceBytes === undefined) throw new Error('Series cleanup fence exceeds its bounded storage size.');
      await new Promise<void>((resolve, reject) => {
        const request = drafts.openCursor();
        request.onerror = () => reject(request.error ?? new Error('Series cleanup capacity inspection failed.'));
        request.onsuccess = () => {
          try {
            const cursor = request.result;
            if (!cursor) { resolve(); return; }
            if (Array.isArray(cursor.key) && cursor.key[0] === 'series-deletion-fence-v1') {
              const inspected = inspectSeriesDraftStorageValueV1(cursor.value);
              if (!inspected) throw new Error('Series cleanup fence capacity is unknown.');
              fenceCount++; fenceBytes! += inspected.bytes;
            }
            cursor.continue();
          } catch (error) { reject(error); }
        };
      });
      if (fenceCount >= SERIES_DRAFT_STORAGE_LIMITS_V1.maxCleanupFences || fenceBytes > SERIES_DRAFT_STORAGE_LIMITS_V1.maxTotalBytes)
        throw new Error('Series cleanup fence capacity is exhausted.');
      await requestResult(drafts.add(nextFence));
      return capture;
    });
  }

  /** Retry only the captured creation identities; never delete by a reused project/name alone. */
  async deleteCapturedSeriesDraftsV1(value: unknown): Promise<Readonly<{ status: 'completed'; deleted: number; preserved: number }> | Readonly<{ status: 'refused' }>> {
    const { parseSeriesDraftCleanupV1, parseSeriesDraftCleanupFenceV1, seriesDraftCleanupKeyV1 } =
      await import('@/lib/automation/agent/creativePartner/series/seriesPersistence');
    const capture = parseSeriesDraftCleanupV1(value);
    if (!capture) return { status: 'refused' };
    if (capture.targets.length === 0) return { status: 'completed', deleted: 0, preserved: 0 };
    return this.transact(AUTOMATION_SERIES_DRAFTS_STORE, 'readwrite', async ({ store }) => {
      const drafts = store(AUTOMATION_SERIES_DRAFTS_STORE);
      const fence = parseSeriesDraftCleanupFenceV1(await requestResult(drafts.get(seriesDraftCleanupKeyV1(capture))));
      if (!fence || JSON.stringify(fence) !== JSON.stringify(capture)) return { status: 'refused' };
      let deleted = 0; let preserved = 0;
      for (const target of capture.targets) {
        const current: unknown = await requestResult(drafts.get(target.id));
        if (current === undefined) continue;
        if (!isExactDataRecord(current) || current.projectId !== capture.projectId
          || current.projectIncarnation !== capture.projectIncarnation || current.incarnation !== target.incarnation) { preserved++; continue; }
        await requestResult(drafts.delete(target.id)); deleted++;
      }
      // Keep the negative fence: future writers must join the fresh Library incarnation.
      return { status: 'completed', deleted, preserved };
    });
  }

  /** Only for a proven Library precommit abort; removes the fence, never captured rows. */
  async cancelSeriesDraftCleanupV1(value: unknown): Promise<void> {
    const { parseSeriesDraftCleanupV1, parseSeriesDraftCleanupFenceV1, seriesDraftCleanupKeyV1 } =
      await import('@/lib/automation/agent/creativePartner/series/seriesPersistence');
    const capture = parseSeriesDraftCleanupV1(value);
    if (!capture) throw new Error('Series cleanup cancellation identity is invalid.');
    if (capture.targets.length === 0) return;
    await this.transact(AUTOMATION_SERIES_DRAFTS_STORE, 'readwrite', async ({ store }) => {
      const drafts = store(AUTOMATION_SERIES_DRAFTS_STORE);
      const key = seriesDraftCleanupKeyV1(capture);
      const raw: unknown = await requestResult(drafts.get(key));
      if (raw === undefined) return;
      const fence = parseSeriesDraftCleanupFenceV1(raw);
      if (!fence || JSON.stringify(fence) !== JSON.stringify(capture)) throw new Error('Series cleanup cancellation fence changed.');
      await requestResult(drafts.delete(key));
    });
  }

  /** Explicit CP metadata write. Hydration never calls this method or creates execution authority. */
  async putSeriesDraftRecordV1(input: Readonly<{ id: string; projectId: string; projectIncarnation: string; payload: SeriesDraftPayloadV1;
    expected: Readonly<{ incarnation: string; revision: number }> | null }>): Promise<Readonly<{ status: 'stored'; record: SeriesDraftRecordV1 }> | Readonly<{ status: 'refused' }>> {
    let snapshot: typeof input;
    try { snapshot = JSON.parse(canonicalStableJson(input, { maxDepth: 20, maxNodes: 20_000, maxStringCodeUnits: 262144, maxUtf8Bytes: 262144 })) as typeof input; }
    catch { return { status: 'refused' }; }
    if (!isExactDataRecord(snapshot) || Object.keys(snapshot).sort().join(',') !== 'expected,id,payload,projectId,projectIncarnation'
      || snapshot.expected !== null && (!isExactDataRecord(snapshot.expected) || Object.keys(snapshot.expected).sort().join(',') !== 'incarnation,revision')) return { status: 'refused' };
    const { verifySeriesDraftRecordV1, seriesDraftPayloadMayReplaceV1, inspectSeriesDraftStorageValueV1, parseSeriesDraftCleanupFenceV1, SERIES_DRAFT_STORAGE_LIMITS_V1: limits } =
      await import('@/lib/automation/agent/creativePartner/series/seriesPersistence');
    const { readProjectIncarnationV1 } = await import('@/lib/library/libraryDbLazyReads');
    const expected = snapshot.expected ? { ...snapshot.expected } : null;
    const candidate = await verifySeriesDraftRecordV1({ storageVersion: 1, id: snapshot.id, projectId: snapshot.projectId,
      projectIncarnation: snapshot.projectIncarnation, incarnation: crypto.randomUUID(), revision: 0, updatedAt: this.now, retiredAt: null, payload: snapshot.payload });
    if (!candidate) return { status: 'refused' };
    const before: unknown = await this.transact(AUTOMATION_SERIES_DRAFTS_STORE, 'readonly', async ({ store }) =>
      requestResult(store(AUTOMATION_SERIES_DRAFTS_STORE).get(candidate.id)));
    const previous = before === undefined ? null : await verifySeriesDraftRecordV1(before);
    if (expected === null ? before !== undefined : !previous || previous.incarnation !== expected.incarnation || previous.revision !== expected.revision
      || previous.projectId !== candidate.projectId || previous.projectIncarnation !== candidate.projectIncarnation || previous.retiredAt !== null
      || !seriesDraftPayloadMayReplaceV1(previous.payload, candidate.payload)) return { status: 'refused' };
    if (!previous && candidate.payload.version === 'series-put-back-journal-v1' && candidate.payload.status !== 'not-dispatched') return { status: 'refused' };
    if (!previous && (candidate.payload.version === 'series-publication-journal-v1'
      && (candidate.payload.status !== 'running' || candidate.payload.targets.some(target => target.status !== 'not-dispatched'))
      || candidate.payload.version === 'series-preparation-state-v1'
      && (candidate.payload.status !== 'idle' || candidate.payload.targets.some(target => target.phase !== 'not-started')))) return { status: 'refused' };
    const next = await verifySeriesDraftRecordV1({ ...candidate, incarnation: previous?.incarnation ?? candidate.incarnation,
      revision: previous ? previous.revision + 1 : 0, updatedAt: Math.max(candidate.updatedAt, previous?.updatedAt ?? 0) });
    if (!next || await readProjectIncarnationV1(next.projectId) !== next.projectIncarnation) return { status: 'refused' };
    const beforeJson = before === undefined ? null : JSON.stringify(before);
    const stored = await this.transact(AUTOMATION_SERIES_DRAFTS_STORE, 'readwrite', async ({ store }) => {
      const drafts = store(AUTOMATION_SERIES_DRAFTS_STORE);
      const raw: unknown = await requestResult(drafts.get(next.id));
      if ((raw === undefined ? null : JSON.stringify(raw)) !== beforeJson) return false;
      let count = 1; let bytes = inspectSeriesDraftStorageValueV1(next)?.bytes;
      if (bytes === undefined) return false;
      let admitted = true;
      await new Promise<void>((resolve, reject) => {
        const request = drafts.openCursor();
        request.onerror = () => reject(request.error ?? new Error('Series storage capacity inspection failed.'));
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) { resolve(); return; }
          const fence = parseSeriesDraftCleanupFenceV1(cursor.value);
          if (fence && fence.projectId === next.projectId && fence.projectIncarnation === next.projectIncarnation) admitted = false;
          if (cursor.key !== next.id) {
            count++;
            const inspected = inspectSeriesDraftStorageValueV1(cursor.value);
            if (!inspected) admitted = false; else bytes! += inspected.bytes;
          }
          cursor.continue();
        };
      });
      if (!admitted || count > limits.maxRecords || bytes > limits.maxTotalBytes) return false;
      await requestResult(drafts.put(next));
      return true;
    });
    if (!stored) return { status: 'refused' };
    if (await readProjectIncarnationV1(next.projectId) !== next.projectIncarnation) {
      // A deletion/recreation raced the separate DB commit. Never erase a replacement row.
      await this.transact(AUTOMATION_SERIES_DRAFTS_STORE, 'readwrite', async ({ store }) => {
        const drafts = store(AUTOMATION_SERIES_DRAFTS_STORE);
        const current: unknown = await requestResult(drafts.get(next.id));
        if (isExactDataRecord(current) && current.incarnation === next.incarnation && current.revision === next.revision
          && current.projectIncarnation === next.projectIncarnation) await requestResult(drafts.delete(next.id));
      });
      return { status: 'refused' };
    }
    return { status: 'stored', record: next };
  }

  /** Inert inspection only. Missing/recreated Library membership always removes influence. */
  async readSeriesDraftRecordV1(id: string): Promise<SeriesDraftRecordV1 | null> {
    const { verifySeriesDraftRecordV1 } = await import('@/lib/automation/agent/creativePartner/series/seriesPersistence');
    const { readProjectIncarnationV1 } = await import('@/lib/library/libraryDbLazyReads');
    const raw: unknown = await this.transact(AUTOMATION_SERIES_DRAFTS_STORE, 'readonly', async ({ store }) =>
      requestResult(store(AUTOMATION_SERIES_DRAFTS_STORE).get(id)));
    const record = await verifySeriesDraftRecordV1(raw);
    return record && record.retiredAt === null && await readProjectIncarnationV1(record.projectId) === record.projectIncarnation ? record : null;
  }

  /** Bounded metadata-only Activity read. No record can hydrate execution or a native review ticket. */
  async listSeriesDraftRecordsV1(projectId: string): Promise<Readonly<{ status: 'ready'; records: readonly SeriesDraftRecordV1[]; unknownRecords: number }> | Readonly<{ status: 'unavailable' }>> {
    try {
      const { verifySeriesDraftRecordV1, parseSeriesDraftCleanupFenceV1, SERIES_DRAFT_STORAGE_LIMITS_V1 } = await import('@/lib/automation/agent/creativePartner/series/seriesPersistence');
      const { readProjectIncarnationV1 } = await import('@/lib/library/libraryDbLazyReads');
      const incarnation = await readProjectIncarnationV1(projectId);
      if (!incarnation) return { status: 'unavailable' };
      const values: unknown[] = await this.transact(AUTOMATION_SERIES_DRAFTS_STORE, 'readonly', async ({ store }) =>
        requestResult(store(AUTOMATION_SERIES_DRAFTS_STORE).index('byProjectId').getAll(projectId, SERIES_DRAFT_STORAGE_LIMITS_V1.maxRecords + 1)));
      if (values.length > SERIES_DRAFT_STORAGE_LIMITS_V1.maxRecords) return { status: 'unavailable' };
      const records: SeriesDraftRecordV1[] = []; let unknownRecords = 0;
      for (const value of values) {
        if (parseSeriesDraftCleanupFenceV1(value)) continue;
        const record = await verifySeriesDraftRecordV1(value);
        if (!record) { unknownRecords++; continue; }
        if (record.projectId === projectId && record.projectIncarnation === incarnation && record.retiredAt === null) records.push(record);
      }
      if (await readProjectIncarnationV1(projectId) !== incarnation) return { status: 'unavailable' };
      return { status: 'ready', records: Object.freeze(records.sort((left, right) => right.updatedAt - left.updatedAt || left.id.localeCompare(right.id))), unknownRecords };
    } catch { return { status: 'unavailable' }; }
  }

  async garbageCollectSeriesDraftsV1(): Promise<number> {
    const count = await this.transact(AUTOMATION_SERIES_DRAFTS_STORE, 'readonly', async ({ store }) =>
      requestResult(store(AUTOMATION_SERIES_DRAFTS_STORE).count()));
    // The ordinary boot/Jobs GC path must not load dormant CP code for an empty store.
    if (count === 0) return 0;
    const { seriesDraftStorageMayCollectV1 } = await import('@/lib/automation/agent/creativePartner/series/seriesPersistence');
    const now = this.now;
    return this.transact(AUTOMATION_SERIES_DRAFTS_STORE, 'readwrite', async ({ store }) => {
      let deleted = 0;
      await new Promise<void>((resolve, reject) => {
        const request = store(AUTOMATION_SERIES_DRAFTS_STORE).openCursor();
        request.onerror = () => reject(request.error ?? new Error('Series storage cleanup failed.'));
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) { resolve(); return; }
          if (seriesDraftStorageMayCollectV1(cursor.value, now, this.policy.terminalRetentionMs)) {
            cursor.delete(); deleted++;
          }
          cursor.continue();
        };
      });
      return deleted;
    });
  }

  async garbageCollect(): Promise<AutomationJobGcResult> {
    await this.garbageCollectSeriesDraftsV1();
    return this.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_EVENTS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE], 'readwrite', async ({ store }) => {
      const jobsStore = store(AUTOMATION_JOBS_STORE);
      const eventsStore = store(AUTOMATION_JOB_EVENTS_STORE);
      const rawJobs = await requestResult(jobsStore.getAll());
      const retained: AutomationJobRecord[] = [];
      let corruptCount = 0;
      for (const value of rawJobs) {
        const record = decodeAutomationJobRecord(value);
        if (!record) corruptCount += 1;
        else if (record.plan.kind !== PROJECT_METHOD_JOB_KIND && !record.pinned && (isTerminalAutomationJob(record.status) || record.attentionReviewedAt !== undefined)) retained.push(record);
      }
      const retentionAnchor = (record: AutomationJobRecord): number => record.attentionReviewedAt ?? record.outcome?.completedAt ?? record.updatedAt;
      retained.sort((left, right) => retentionAnchor(right) - retentionAnchor(left));
      const cutoff = this.now - this.policy.terminalRetentionMs;
      const deleteIds = new Set(retained
        .filter((record, index) => retentionAnchor(record) < cutoff || index >= this.policy.maxUnpinnedTerminalJobs)
        .map((record) => record.id));
      if (deleteIds.size === 0) return { deletedJobs: 0, deletedEvents: 0, deletedItems: 0, corruptCount };
      const rawEventKeys = await requestResult(eventsStore.getAllKeys());
      let deletedEvents = 0;
      for (const key of rawEventKeys) {
        if (Array.isArray(key) && typeof key[0] === 'string' && deleteIds.has(key[0])) {
          await requestResult(eventsStore.delete(key));
          deletedEvents += 1;
        }
      }
      for (const id of deleteIds) await requestResult(jobsStore.delete(id));
      const itemsStore = store(AUTOMATION_JOB_ITEMS_STORE);
      const keys = await requestResult(itemsStore.getAllKeys()); let deletedItems = 0;
      for (const key of keys) if (Array.isArray(key) && typeof key[0] === 'string' && deleteIds.has(key[0])) { await requestResult(itemsStore.delete(key)); deletedItems += 1; }
      const checkpointsStore = store(AUTOMATION_INTERACTIVE_RUN_CHECKPOINTS_STORE);
      for (const id of deleteIds) await requestResult(checkpointsStore.delete(id));
      return { deletedJobs: deleteIds.size, deletedEvents, deletedItems, corruptCount };
    });
  }
}

// ── 5. Shared Database Singleton ──────────────────────────────────────────────

export const automationJobsDatabase = new AutomationJobsDatabase();
