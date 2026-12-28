import type { LocalMethodReceipt } from '@/lib/automation/generalImage/methodLocalRunner';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { publishLibraryChange } from '@/lib/library/libraryNotifications';
import { withProjectPhotoWrite } from '@/lib/library/projectPhotoOpenLock';
import type { LibraryProject } from '@/lib/library/types';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import { normalizeHoldReason } from '@/lib/automation/project/context/contextTypes';
import { recordReviewLedgerEntry, type ReviewLedgerEntry } from '@/lib/automation/project/context/reviewLedgerStore';
import { STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import {
  AUTOMATION_JOBS_STORE,
  AUTOMATION_JOB_ITEMS_STORE,
  AUTOMATION_METHOD_CANDIDATES_STORE,
  AUTOMATION_METHOD_PUBLICATIONS_STORE,
  isNextPendingMethodItem,
  sameStoredPlanValue,
  type AutomationJobLoadResult,
  type AutomationJobMutationResult,
} from './database';
import { methodCandidateByteLength, validateMethodCandidate } from './projectMethodCandidate';
import {
  adoptEncodedCandidate, decodeHeldPicture, decodeStoredCandidate, decodeStoredCandidateGlance, encodeHeldPicture, encodeStoredCandidate, takeEncodedCandidate,
  type EncodedStoredCandidate, type RawHeldPicture, type StoredCandidateGlance, type StoredHeldPicture,
} from './projectMethodCandidateCodec';
import type { ProjectMethodPublicationData } from './projectMethodLibrary';
import { projectMethodTargetCurrent, projectMethodTargetHead, sameProjectMethodSourceHead } from './projectMethodPlan';
import { classifyProjectMethodStorage } from './projectMethodStorageReclaim';
import { methodProductPointDigest, methodShownOutlineDigest } from './heldOutlineReceipt';
import { projectMethodPublicationId } from './projectMethodTypes';
import {
  decodeProjectMethodMarkLearningOutcome,
  isMarginTextReviewOverride,
  methodReviewFailureDigest,
  PROJECT_METHOD_JOB_KIND,
  projectMethodSource,
  type ProjectMethodCandidateRecord,
  type ProjectMethodHeldDraft,
  type ProjectMethodKeepJournal,
  type ProjectMethodMarkLearningOutcome,
  type ProjectMethodReviewOverride,
  type ProjectMethodTarget,
} from './projectMethodTypes';
import { decodeAutomationJobItem, decodeAutomationJobRecord, decodeAutomationJobRecordWithDecodedPlan, utf8AutomationBytes, type AutomationJobFence, type AutomationJobItem, type AutomationJobPlan, type AutomationJobRecord } from './types';
import { automationJobPhotoCountsLabel } from './jobOutcomeCopy';

/** Hard UTF-8 byte cap for detached serialized BrandMarkSet storage, matching `serializeBrandMarkSet`. */
export const MAX_DETACHED_BRAND_MARK_SET_BYTES = 2_500_000;

function withinDetachedMarkSetCap(json: string): boolean {
  return json.length > 0
    && json.length <= MAX_DETACHED_BRAND_MARK_SET_BYTES
    && new TextEncoder().encode(json).byteLength <= MAX_DETACHED_BRAND_MARK_SET_BYTES;
}

/**
 * Equality of two job plans that agrees with `canonicalJson(a) === canonicalJson(b)` (database.ts) without building
 * either string; the plan grows with the catalogue, so serialising it twice per staged photo made a run quadratic.
 * It mirrors that serialiser's rules: undefined, functions, symbols and non-finite numbers all read as `null`; object
 * keys are visited in stable `localeCompare` order (ties keep insertion order); an array hole renders as empty text,
 * so it differs from `undefined`/`null`, and a one-element array that is a hole equals `[]`; only own enumerable
 * string keys count. Where `canonicalJson` throws (a BigInt anywhere it reaches, a cycle) this throws or refuses; it
 * never accepts such a value.
 */
export function sameCanonicalValue(a: unknown, b: unknown): boolean {
  const aObject = typeof a === 'object' && a !== null, bObject = typeof b === 'object' && b !== null;
  if (!aObject || !bObject) {
    if (aObject || bObject) { canonicalLeafKind(aObject ? b : a); return false; }
    const left = canonicalLeafKind(a), right = canonicalLeafKind(b);
    return left === right && (left === 'null' || a === b);
  }
  const aArray = Array.isArray(a);
  if (aArray !== Array.isArray(b)) return false;
  if (aArray) {
    const left = a as readonly unknown[], right = b as readonly unknown[];
    const leftLength = left.length === 1 && !(0 in left) ? 0 : left.length;
    const rightLength = right.length === 1 && !(0 in right) ? 0 : right.length;
    if (leftLength !== rightLength) return false;
    for (let index = 0; index < leftLength; index += 1) {
      const leftHas = index in left;
      if (leftHas !== (index in right)) return false;
      if (leftHas && !sameCanonicalValue(left[index], right[index])) return false;
    }
    return true;
  }
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  let leftKeys = Object.keys(left), rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  // Identical insertion order sorts identically; only a reordering needs the (stable) canonical order on both sides.
  if (leftKeys.some((key, index) => key !== rightKeys[index])) {
    leftKeys = leftKeys.sort(canonicalKeyOrder);
    rightKeys = rightKeys.sort(canonicalKeyOrder);
  }
  for (let index = 0; index < leftKeys.length; index += 1) {
    const key = leftKeys[index]!;
    if (key !== rightKeys[index] || !sameCanonicalValue(left[key], right[key])) return false;
  }
  return true;
}

const canonicalKeyOrder = (left: string, right: string) => left.localeCompare(right);

/** `'null'` for what JSON writes as null, else the primitive's type; a BigInt throws as in `JSON.stringify`. */
function canonicalLeafKind(value: unknown): string {
  if (typeof value === 'bigint') throw new TypeError('Do not know how to serialize a BigInt');
  if (value === null || value === undefined || typeof value === 'function' || typeof value === 'symbol'
    || (typeof value === 'number' && !Number.isFinite(value))) return 'null';
  return typeof value;
}

interface ProjectMethodStoragePorts {
  transact<T>(stores: string | string[], mode: IDBTransactionMode, work: (context: { store: (name: string) => IDBObjectStore }) => Promise<T>): Promise<T>;
  load(jobId: string): Promise<AutomationJobLoadResult>;
  listItems(jobId: string): Promise<{ items: readonly AutomationJobItem[] }>;
  requestResult<T>(request: IDBRequest<T>): Promise<T>;
  canonicalJson(value: unknown): string;
  now(): number;
  bumpedTime(record: AutomationJobRecord, now: number): number;
  isLeaseCurrent(record: AutomationJobRecord, fence: AutomationJobFence, now: number): boolean;
  validateRecord(record: AutomationJobRecord): AutomationJobRecord;
  /**
   * `validateRecord` for a record whose plan the caller proved (strictly equal to a stored plan the full decoder
   * accepted) and whose plan byte count it already knows. Optional: without it, staging validates in full.
   */
  validateRecordWithProvenPlan?(record: AutomationJobRecord, planBytes: number): AutomationJobRecord;
  advanceJournalRevision(record: AutomationJobRecord): AutomationJobRecord;
  readProject?: (projectId: string) => Promise<LibraryProject | null>;
  /**
   * Records a committed Review promotion in the review ledger (`reviewLedgerStore.ts`). Defaults to localStorage when
   * the runtime has one, otherwise nothing. Called only after the promotion committed; its failure is ignored.
   */
  recordReviewLedger?: (projectId: string, jobId: string, entry: ReviewLedgerEntry) => unknown;
}

/** The held run's first failure token (`holdFailureReason`'s rule), read from the stored failure receipt. */
function reviewFailureToken(reviewFailure: string): string {
  try {
    const parsed = JSON.parse(reviewFailure) as { failures?: unknown; failedCapability?: { code?: unknown } } | null;
    const first = Array.isArray(parsed?.failures) ? parsed.failures[0] : undefined;
    if (typeof first === 'string') return first;
    const code = parsed?.failedCapability?.code;
    return typeof code === 'string' ? code : '';
  } catch { return ''; }
}

/**
 * The ledger entry for a promotion the staging guard admitted. Margin text and the two size overrides record the token
 * the guard checked for (as `readProjectContextEvents` reports them from the candidate); a product click records the
 * held photo's own reason, which promotion drops from the item.
 */
export function reviewLedgerEntryFor(candidate: ProjectMethodCandidateRecord, reviewFailure: string, at: number): ReviewLedgerEntry | null {
  const override = candidate.reviewOverride;
  if (isMarginTextReviewOverride(override)) return { ordinal: candidate.ordinal, kind: 'margin-text-leave-out', holdReason: 'margin-text', at };
  if (override === 'keep-size' || override === 'smaller-result') {
    return { ordinal: candidate.ordinal, kind: override, holdReason: 'source-enlargement-required', at };
  }
  const route = candidate.receipt.subject?.route;
  if (route === 'product-click' || route === 'person-outline') {
    return { ordinal: candidate.ordinal, kind: route, holdReason: normalizeHoldReason(reviewFailureToken(reviewFailure)), at };
  }
  return null;
}

export interface PrefetchedMethodUndoTarget {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly target: ProjectMethodTarget;
}

export interface MethodJournalWrite {
  readonly ordinal: number;
  readonly expected: ProjectMethodKeepJournal | null;
  readonly journal: ProjectMethodKeepJournal;
  readonly undoTarget?: PrefetchedMethodUndoTarget;
  readonly expectedCandidateDigest?: string;
}

export interface CapturedMethodJournalWrite extends Omit<MethodJournalWrite, 'expected'> {
  readonly expectedJson: string;
  readonly committedPreimage?: ProjectMethodKeepJournal;
}

const CANDIDATE_STORAGE_TOTAL_ID = 'method-candidate-storage-total-v1';
const MAX_CANDIDATE_STORAGE_BYTES = 4 * 1024 ** 3;

type StoredHeldDraft = Omit<ProjectMethodHeldDraft, 'picture'> & { readonly picture: StoredHeldPicture };
interface HeldDraftSize { readonly id: string; readonly bytes: number }

/** Room for every project's held pictures together, inside `MAX_CANDIDATE_STORAGE_BYTES`. */
export const MAX_HELD_DRAFT_BYTES = 256 * 1024 ** 2;
/**
 * The stored held pictures and their sizes, oldest first. Kept apart from the results' total, which every build lowers
 * only by the results it deletes: a held picture counted there would be room that never came back.
 */
const HELD_DRAFT_INDEX_ID = 'method-held-draft-index-v1';
const heldDraftId = (jobId: string, ordinal: number) => `held:${jobId}:${ordinal}`;
const heldDraftBytes = (rows: readonly HeldDraftSize[]) => rows.reduce((sum, row) => sum + row.bytes, 0);

/**
 * Deletes the oldest held pictures until the rest fit in `room`, and returns the rest. Deleting a project, here or in an
 * older build, takes its pictures without touching the index, so the index is first read against the keys still stored.
 */
async function fitHeldDrafts(candidates: IDBObjectStore, rows: readonly HeldDraftSize[], room: number,
  requestResult: ProjectMethodStoragePorts['requestResult']): Promise<HeldDraftSize[]> {
  const keys = new Set(await requestResult(candidates.getAllKeys()));
  const kept = rows.filter(row => keys.has(row.id));
  while (kept.length && heldDraftBytes(kept) > room) await requestResult(candidates.delete(kept.shift()!.id));
  await requestResult(candidates.put({ id: HELD_DRAFT_INDEX_ID, rows: kept }));
  return kept;
}

async function readHeldDraftSizes(candidates: IDBObjectStore, requestResult: ProjectMethodStoragePorts['requestResult']): Promise<readonly HeldDraftSize[]> {
  return (await requestResult(candidates.get(HELD_DRAFT_INDEX_ID)) as { readonly rows: readonly HeldDraftSize[] } | undefined)?.rows ?? [];
}

/** Staging adds one refusal of its own: the prepared-results limit, with the sizes a person needs to act on it. */
export type ProjectMethodStageResult = AutomationJobMutationResult
  | { status: 'storage-full'; neededBytes: number; heldByOtherJobs: number };

function sumCandidateBytes(rows: readonly unknown[]): number {
  return rows.reduce<number>((sum, row) => sum + (decodeAutomationJobItem(row)?.methodResult?.storageBytes ?? 0), 0);
}

async function readCandidateStorageTotal(items: IDBObjectStore, candidates: IDBObjectStore, requestResult: ProjectMethodStoragePorts['requestResult']): Promise<number> {
  const total = await requestResult(candidates.get(CANDIDATE_STORAGE_TOTAL_ID)) as { bytes?: number } | undefined;
  if (total !== undefined) {
    if (!Number.isSafeInteger(total.bytes) || total.bytes! < 0 || total.bytes! > MAX_CANDIDATE_STORAGE_BYTES) {
      throw new Error('The staged candidate storage total is invalid.');
    }
    return total.bytes!;
  }
  // Existing databases have no total. Walk their receipts once, without retaining a full-store clone.
  return new Promise((resolve, reject) => {
    let bytes = 0;
    const request = items.openCursor();
    request.onerror = () => reject(request.error ?? new Error('Could not read staged candidate storage.'));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { resolve(bytes); return; }
      bytes += decodeAutomationJobItem(cursor.value)?.methodResult?.storageBytes ?? 0;
      cursor.continue();
    };
  });
}

function nextRevealedFailureValid(nextFailureJson: string, expectedPixelDigest: string): boolean {
  try {
    const parsed = JSON.parse(nextFailureJson) as { failures?: unknown; pixelDigest?: unknown };
    if (!Array.isArray(parsed.failures) || parsed.failures.length === 0) return false;
    if (parsed.pixelDigest !== expectedPixelDigest) return false;
    return parsed.failures.every(entry => typeof entry === 'string' && entry.length > 0 && !entry.split('; ').includes('margin-text'));
  } catch {
    return false;
  }
}

function validMethodPublicationData(data: ProjectMethodPublicationData): boolean {
  return !data.priorRef.originalHandle && !data.priorRef.originalFolder && ['handle', 'folder', 'snapshot'].includes(data.priorSourceKind)
    && !!data.operationId && !!data.commandId && !!data.nextTileDocumentId
    && Number.isSafeInteger(data.nextRevision) && data.nextRevision >= 0
    && data.id === projectMethodPublicationId(data.operationId);
}

function methodPublicationMatchesTarget(job: AutomationJobRecord, intent: ProjectMethodKeepJournal, data: ProjectMethodPublicationData): boolean {
  const target = job.plan.projectMethod?.targets[data.ordinal];
  return job.id === data.jobId && job.plan.target.kind === 'project' && job.plan.target.projectId === data.projectId
    && !!target && intent.state === 'intent' && intent.operationId === data.operationId && data.priorRef.id === target.documentRefId
    && data.priorRef.source.kind === 'snapshot' && (target.headTileDocumentId === null ? (data.priorSourceKind === 'handle' || data.priorSourceKind === 'folder')
      : data.priorSourceKind === 'snapshot' && data.priorRef.source.tileDocumentId === target.headTileDocumentId)
    && (data.priorRef.revisionAtAdd ?? null) === target.revisionAtAdd && (data.priorRef.versions?.length ?? 0) === target.versionCount;
}

// Each staged photo reads the job record, decodes it, and validates the record it writes back; the plan carries every
// target, so decoding it twice per photo made a run O(photos²). Staging, and every other writer here that writes back
// the plan it read (review, raster, mark learning, Keep journals), therefore reuses a plan it already proved, as
// the per-photo settle does (database.ts `decodeSettleRecord`): the stored plan must be strictly equal to a private
// snapshot of a stored plan the full decoder accepted and returned unchanged. The stage then uses the plan object
// IndexedDB just returned (owned by this transaction; the snapshot is never handed out); only the plan decoder and its
// byte count are skipped. Any other plan, including a tampered or corrupt one, takes the full decoder. Small plans
// (under the decoder memo's 16 KiB floor) always take the full decoder.
const MAX_PROVEN_STAGE_PLANS = 4;
const MIN_PROVEN_STAGE_PLAN_BYTES = 16 * 1024;
interface ProvenStagePlan { readonly snapshot: unknown; readonly bytes: number }
interface DecodedJobRow { readonly record: AutomationJobRecord; readonly planBytes: number | null }

/** Detached result storage opens only on a method operation, before any IndexedDB transaction starts. */
export function createProjectMethodStorage(ports: ProjectMethodStoragePorts) {
  const provenStagePlans = new Map<string, ProvenStagePlan>();
  /** A stored job row decoded for a write, with its plan byte count when the plan is (now) proven. */
  const decodeStageRecord = (raw: unknown): DecodedJobRow | null => {
    const stored = raw !== null && typeof raw === 'object' ? raw as { readonly id?: unknown; readonly plan?: unknown } : null;
    const id = typeof stored?.id === 'string' ? stored.id : null;
    const proven = id === null ? undefined : provenStagePlans.get(id);
    if (stored && proven && sameStoredPlanValue(stored.plan, proven.snapshot)) {
      const record = decodeAutomationJobRecordWithDecodedPlan(stored, stored.plan as AutomationJobPlan);
      return record ? { record, planBytes: proven.bytes } : null;
    }
    const record = decodeAutomationJobRecord(raw);
    if (!record) return null;
    if (id === null || !ports.validateRecordWithProvenPlan) return { record, planBytes: null };
    const planBytes = utf8AutomationBytes(record.plan);
    if (planBytes < MIN_PROVEN_STAGE_PLAN_BYTES) return { record, planBytes: null };
    // Proven only when the stored plan is exactly what IndexedDB stores for the plan the decoder returned.
    const snapshot = structuredClone(record.plan);
    if (!sameStoredPlanValue(snapshot, stored!.plan)) return { record, planBytes: null };
    provenStagePlans.delete(id);
    while (provenStagePlans.size >= MAX_PROVEN_STAGE_PLANS) provenStagePlans.delete(provenStagePlans.keys().next().value!);
    provenStagePlans.set(id, { snapshot, bytes: planBytes });
    return { record, planBytes };
  };
  /**
   * Validates `next` before it is written back. A proven plan skips only its decoder and byte count, and only when
   * `next` carries the very plan object `decoded` read (the writer did not change the plan); anything else is
   * validated in full.
   */
  const validateWriteBack = (decoded: DecodedJobRow, next: AutomationJobRecord): AutomationJobRecord =>
    decoded.planBytes !== null && ports.validateRecordWithProvenPlan && next.plan === decoded.record.plan
      ? ports.validateRecordWithProvenPlan(next, decoded.planBytes) : ports.validateRecord(next);
  const settledUndoRows = async (jobId: string) => new Map((await ports.listItems(jobId)).items.flatMap(item =>
    item.methodKeep?.state === 'undone' ? [[item.ordinal, ports.canonicalJson(item.methodKeep)] as const] : []));
  const hasActiveKeep = (item: AutomationJobItem, undone: ReadonlyMap<number, string>): boolean => {
    const keep = item.methodKeep;
    if (!keep || keep.state === 'undone') return false;
    // Compare the exact Jobs preimage before dropping a draft from a committed Library Undo.
    return keep.state !== 'undo-intent' || ports.canonicalJson({ ...keep, state: 'undone' }) !== undone.get(item.ordinal);
  };
  const { requestResult, canonicalJson, bumpedTime, isLeaseCurrent, validateRecord } = ports;
  const readProject = ports.readProject ?? loadProjectStrict;
  /** True when it freed anything. */
  const dropHeldDrafts = () => ports.transact(AUTOMATION_METHOD_CANDIDATES_STORE, 'readwrite', async ({ store }) => {
    const candidates = store(AUTOMATION_METHOD_CANDIDATES_STORE);
    const rows = await readHeldDraftSizes(candidates, requestResult);
    if (rows.length) await fitHeldDrafts(candidates, rows, 0, requestResult);
    return rows.length > 0;
  });
  /**
   * Keeps the picture behind a photo that is held for `failureJson` right now, and says whether it did. It changes no
   * other row: the hold is already stored, and stands without its picture when there is no room for one.
   */
  const storeHeldMethodDraft = async (jobId: string, ordinal: number, failureJson: string, input: RawHeldPicture | StoredHeldPicture): Promise<boolean> => {
    const picture = await encodeHeldPicture(input);
    if (!picture) return false;
    const row: StoredHeldDraft = { id: heldDraftId(jobId, ordinal), jobId, ordinal, state: 'held', failureDigest: await sha256Text(failureJson), picture };
    const bytes = picture.rgba.deflateRaw.byteLength;
    return ports.transact([AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], 'readwrite', async ({ store }) => {
      const items = store(AUTOMATION_JOB_ITEMS_STORE), candidates = store(AUTOMATION_METHOD_CANDIDATES_STORE);
      const item = decodeAutomationJobItem(await requestResult(items.get([jobId, ordinal])));
      if (item?.status !== 'skipped' || !item.needsCheck || item.methodFailureJson !== failureJson) return false;
      const room = Math.min(MAX_HELD_DRAFT_BYTES, MAX_CANDIDATE_STORAGE_BYTES - await readCandidateStorageTotal(items, candidates, requestResult));
      if (bytes > room) return false;
      await requestResult(candidates.put(row));
      const others = (await readHeldDraftSizes(candidates, requestResult)).filter(held => held.id !== row.id);
      await fitHeldDrafts(candidates, [...others, { id: row.id, bytes }], room, requestResult);
      return true;
    });
  };
  return {
    /** The exact prior row is stored before the Library transaction, never in portable method metadata. */
    async writeMethodPublicationData(data: ProjectMethodPublicationData): Promise<boolean> {
      if (!validMethodPublicationData(data)) return false;
      const digest = await sha256Text(canonicalJson(data));
      return ports.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_PUBLICATIONS_STORE], 'readwrite', async ({ store }) => {
        const [rawJob, rawItem] = await Promise.all([
          requestResult(store(AUTOMATION_JOBS_STORE).get(data.jobId)),
          requestResult(store(AUTOMATION_JOB_ITEMS_STORE).get([data.jobId, data.ordinal])),
        ]);
        const job = decodeAutomationJobRecord(rawJob);
        const item = decodeAutomationJobItem(rawItem);
        if (!job || !item?.methodKeep || !methodPublicationMatchesTarget(job, item.methodKeep, data)) return false;
        const publications = store(AUTOMATION_METHOD_PUBLICATIONS_STORE);
        if (await requestResult(publications.get(data.id))) return false;
        await requestResult(publications.add({ ...data, digest }));
        return true;
      }).catch((error: unknown) => {
        if (isQuotaExceededError(error)) {
          throw new StorageFullError(STORAGE_FULL_OPERATION.keep, new Blob([canonicalJson({ ...data, digest })]).size);
        }
        throw error;
      });
    },

    async readMethodPublicationData(operationId: string): Promise<ProjectMethodPublicationData | null> {
      const stored = await ports.transact(AUTOMATION_METHOD_PUBLICATIONS_STORE, 'readonly', async ({ store }) =>
        await requestResult(store(AUTOMATION_METHOD_PUBLICATIONS_STORE).index('byOperationId').get(operationId)) as (ProjectMethodPublicationData & { digest: string }) | undefined);
      if (!stored) return null;
      const { digest, ...data } = stored;
      return data.operationId === operationId && !data.priorRef.originalHandle && !data.priorRef.originalFolder && await sha256Text(canonicalJson(data)) === digest ? data : null;
    },

    /** Candidate bytes and their successful item receipt settle together, without a Library write. */
    async stageMethodCandidate(jobId: string, authority: AutomationJobFence | { readonly reviewFailure: string },
      candidate: ProjectMethodCandidateRecord, verifiedWorkerPlan?: AutomationJobPlan): Promise<ProjectMethodStageResult> {
      const checkedPlan = verifiedWorkerPlan ?? (await ports.load(jobId)).job?.plan;
      if (!checkedPlan || checkedPlan.kind !== PROJECT_METHOD_JOB_KIND || candidate.jobId !== jobId
        || (!verifiedWorkerPlan && !await validateMethodCandidate(checkedPlan, candidate))) {
        return { status: 'invalid-transition' };
      }
      // The per-candidate refusal stays on raw bytes; the store and its totals count the compressed row.
      const preEncoded = takeEncodedCandidate(candidate);
      if (methodCandidateByteLength(candidate) > 1024 ** 3) return { status: 'invalid-transition' };
      // The batch worker usually compressed this record already; its planes are used only when they verifiably
      // belong to it. Otherwise compress here, before the transaction: awaiting a stream inside it would let
      // IndexedDB auto-commit. A compression failure wrote nothing, so the photo is refused, not left uncertain.
      let encoded = (preEncoded ? adoptEncodedCandidate(candidate, preEncoded) : null) as EncodedStoredCandidate | null;
      if (!encoded) {
        try { encoded = await encodeStoredCandidate(candidate); }
        catch { return { status: 'invalid-transition' }; }
      }
      const { row: storedRow, storedBytes: bytes } = encoded;
      const reviewing = 'reviewFailure' in authority;
      // The promoted item's `endedAt`, set only by a transaction that reached its writes.
      let committedAt = null as number | null;
      const runCommit = () => ports.transact<ProjectMethodStageResult>([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], 'readwrite', async ({ store }) => {
        const jobs = store(AUTOMATION_JOBS_STORE);
        const items = store(AUTOMATION_JOB_ITEMS_STORE);
        const candidates = store(AUTOMATION_METHOD_CANDIDATES_STORE);
        const decoded = decodeStageRecord(await requestResult(jobs.get(jobId)));
        const record = decoded?.record;
        const now = ports.now();
        if (!record || (reviewing ? record.lease || !['succeeded', 'interrupted', 'cancelled'].includes(record.status) : !isLeaseCurrent(record, authority, now))) return { status: 'fenced' };
        const summary = record.batchSummary;
        const item = decodeAutomationJobItem(await requestResult(items.get([jobId, candidate.ordinal])));
        const liveTarget = record.plan.projectMethod?.targets[candidate.ordinal];
        if (!sameCanonicalValue(record.plan, checkedPlan) || !summary || !item || !liveTarget
          || item.exportCount || candidate.id !== `method:${jobId}:${candidate.ordinal}`) return { status: 'invalid-transition' };
        const recordedHead = projectMethodTargetHead(liveTarget);
        if (candidate.sourceHead && !sameProjectMethodSourceHead(candidate.sourceHead, recordedHead)) {
          return { status: 'invalid-transition' };
        }
        if (reviewing) {
          // The user can settle only the same held row they saw. A competing click or rerun cannot replace it.
          if (item.status !== 'skipped' || !item.needsCheck || item.methodFailureJson !== authority.reviewFailure
            || summary.activeOrdinal !== null || summary.skipped < 1 || !summary.needsCheck) return { status: 'invalid-transition' };
          const allowedReviewPromotion = isMarginTextReviewOverride(candidate.reviewOverride)
            ? methodReviewFailureDigest(authority.reviewFailure, 'margin-text') === candidate.receipt.pixelDigest
              && candidate.receipt.derived?.marginTextLeftOut === true
            : candidate.reviewOverride === 'keep-size'
              ? methodReviewFailureDigest(authority.reviewFailure, 'source-enlargement-required') === candidate.receipt.pixelDigest
                && candidate.candidate.transform.scale === 1
                && candidate.receipt.derived?.transform.scale === 1
                && candidate.receipt.derived?.enlargement === 1
              : candidate.reviewOverride === 'smaller-result'
                ? methodReviewFailureDigest(authority.reviewFailure, 'source-enlargement-required') === candidate.receipt.pixelDigest
                : candidate.receipt.subject?.route === 'person-outline'
                  ? methodShownOutlineDigest(authority.reviewFailure) === candidate.receipt.pixelDigest
                  : candidate.receipt.subject?.route === 'product-click'
                    && methodProductPointDigest(authority.reviewFailure) === candidate.receipt.pixelDigest;
          if (!allowedReviewPromotion) return { status: 'invalid-transition' };
        } else if (candidate.reviewOverride !== undefined || (verifiedWorkerPlan ? !isNextPendingMethodItem(record, item, candidate.ordinal)
          : summary.activeOrdinal !== candidate.ordinal || item.status !== 'running')) return { status: 'invalid-transition' };
        const storedBytes = await readCandidateStorageTotal(items, candidates, requestResult);
        const jobBytes = summary.candidateStorageBytes ?? sumCandidateBytes(await requestResult(items.index('byJobId').getAll(jobId)));
        if (await requestResult(candidates.getKey(candidate.id))) return { status: 'invalid-transition' };
        if (storedBytes + bytes > MAX_CANDIDATE_STORAGE_BYTES || jobBytes + bytes > MAX_CANDIDATE_STORAGE_BYTES) {
          return { status: 'storage-full', neededBytes: bytes, heldByOtherJobs: Math.max(0, storedBytes - jobBytes) };
        }
        // A result a person can keep comes before any held picture, and replaces the one its own photo had.
        const heldPictures = await readHeldDraftSizes(candidates, requestResult);
        if (heldPictures.length) {
          await requestResult(candidates.delete(heldDraftId(jobId, candidate.ordinal)));
          const room = MAX_CANDIDATE_STORAGE_BYTES - storedBytes - bytes;
          if (heldDraftBytes(heldPictures) > room) await fitHeldDrafts(candidates, heldPictures, room, requestResult);
        }
        const methodResult = {
          candidateId: candidate.id,
          payloadDigest: candidate.payloadDigest,
          storageBytes: bytes,
          executionJson: canonicalJson(candidate.receipt),
          sourceHead: candidate.sourceHead ?? recordedHead,
        };
        const { methodFailureJson: _failure, methodFailureSourceHead: _failureHead, needsCheck: _needsCheck, ...previous } = item;
        const nextItem = { ...previous, status: 'succeeded' as const, startedAt: item.startedAt ?? now, endedAt: now, skipReason: null, methodResult };
        if (!decodeAutomationJobItem(nextItem)) return { status: 'invalid-transition' };
        const nextSummary = reviewing
          ? { ...summary, candidateStorageBytes: jobBytes + bytes, processed: summary.processed + 1, skipped: summary.skipped - 1, needsCheck: summary.needsCheck! - 1 }
          : { ...summary, candidateStorageBytes: jobBytes + bytes, completed: summary.completed + 1, processed: summary.processed + 1, nextOrdinal: candidate.ordinal + 1, activeOrdinal: null, activeTimeMs: null };
        const artifacts = reviewing ? record.artifacts.map(artifact => artifact.kind === 'report' && artifact.id === `report:${jobId}`
          ? { ...artifact, summary: automationJobPhotoCountsLabel(nextSummary, 'prepared'),
            metrics: { processed: nextSummary.processed, skipped: nextSummary.skipped, exported: nextSummary.exported } }
          : artifact) : record.artifacts;
        const nextRecord = { ...record, updatedAt: bumpedTime(record, now), batchSummary: nextSummary, artifacts };
        // The plan is the one read above and is not changed here; a proven plan skips only its decoder and byte count.
        const next = validateWriteBack(decoded!, nextRecord);
        await requestResult(candidates.add(storedRow));
        await requestResult(candidates.put({ id: CANDIDATE_STORAGE_TOTAL_ID, bytes: storedBytes + bytes }));
        await requestResult(items.put(nextItem));
        await requestResult(jobs.put(next));
        committedAt = now;
        return { status: 'updated', job: next };
      });
      const stage = async (): Promise<ProjectMethodStageResult> => {
        try {
          // A device with no room left gives up its held pictures before it refuses a result.
          return await runCommit().catch(async (error: unknown) => {
            if (!isQuotaExceededError(error) || !await dropHeldDrafts().catch(() => false)) throw error;
            return runCommit();
          });
        } catch (error) {
          if (isQuotaExceededError(error)) throw new StorageFullError(STORAGE_FULL_OPERATION.draft, bytes);
          throw error;
        }
      };
      let result: ProjectMethodStageResult;
      if (reviewing) {
        const scope = checkedPlan.projectMethod;
        const target = scope?.targets[candidate.ordinal];
        const projectId = checkedPlan.target.kind === 'project' ? checkedPlan.target.projectId : null;
        if (!scope || !target || !projectId) return { status: 'invalid-transition' };
        // Serialize against photo replacement/Keep and re-read the live photo head before committing.
        const locked = await withProjectPhotoWrite<ProjectMethodStageResult>(projectId, target.documentRefId, async () => {
          const currentProject = await readProject(projectId);
          if (!projectMethodTargetCurrent(currentProject, scope, target)) return { status: 'invalid-transition' };
          return stage();
        });
        result = typeof locked === 'string' ? { status: 'invalid-transition' } : locked;
      } else {
        result = await stage();
      }
      if (result.status === 'updated' && reviewing) {
        // After the commit resolved, never inside it: a rolled-back promotion never reaches the ledger, and a ledger
        // failure leaves the promotion as it is (the reader falls back to the candidate).
        const projectId = checkedPlan.target.kind === 'project' ? checkedPlan.target.projectId : null;
        const entry = committedAt === null ? null : reviewLedgerEntryFor(candidate, authority.reviewFailure, committedAt);
        if (projectId && entry) {
          try { (ports.recordReviewLedger ?? ((p, j, e) => recordReviewLedgerEntry(p, j, e)))(projectId, jobId, entry); }
          catch { /* The ledger is an index; the candidate still carries the override. */ }
        }
        publishLibraryChange({ kind: 'look-results-changed', jobId });
      }
      return result;
    },

    /**
     * Updates a still-held row's failure receipt when the person's action answered its reason and another cause is left:
     * a margin-text action that removed margin-text, or an outline the person showed that no longer stands in the way.
     */
    async updateReviewedMethodFailure(
      jobId: string,
      ordinal: number,
      override: ProjectMethodReviewOverride | 'shown-outline',
      expectedFailureJson: string,
      nextFailureJson: string,
      nextReason: string,
    ): Promise<AutomationJobMutationResult> {
      const outline = override === 'shown-outline';
      if (!outline && !isMarginTextReviewOverride(override)) return { status: 'invalid-transition' };
      const expectedPixelDigest = outline ? methodShownOutlineDigest(expectedFailureJson) : methodReviewFailureDigest(expectedFailureJson, 'margin-text');
      if (!expectedPixelDigest || !nextRevealedFailureValid(nextFailureJson, expectedPixelDigest)
        || (outline && methodShownOutlineDigest(nextFailureJson) !== null)) {
        return { status: 'invalid-transition' };
      }
      // The same proven read as the write below: a tampered, corrupt or changed plan still takes the full decoder.
      const checkedJob = (await ports.transact(AUTOMATION_JOBS_STORE, 'readonly', async ({ store }) =>
        decodeStageRecord(await requestResult(store(AUTOMATION_JOBS_STORE).get(jobId)))))?.record ?? null;
      const scope = checkedJob?.plan.projectMethod;
      const target = scope?.targets[ordinal];
      const projectId = checkedJob?.plan.target.kind === 'project' ? checkedJob.plan.target.projectId : null;
      if (!checkedJob || checkedJob.plan.kind !== PROJECT_METHOD_JOB_KIND || !scope || !target || !projectId) {
        return { status: 'invalid-transition' };
      }
      const checkedPlan = checkedJob.plan;
      const expectedHead = projectMethodTargetHead(target);
      const locked = await withProjectPhotoWrite<AutomationJobMutationResult>(projectId, target.documentRefId, async () => {
        const currentProject = await readProject(projectId);
        if (!projectMethodTargetCurrent(currentProject, scope, target)) return { status: 'invalid-transition' };
        return ports.transact<AutomationJobMutationResult>([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite', async ({ store }) => {
          const jobs = store(AUTOMATION_JOBS_STORE);
          const items = store(AUTOMATION_JOB_ITEMS_STORE);
          const decoded = decodeStageRecord(await requestResult(jobs.get(jobId)));
          const record = decoded?.record;
          const now = ports.now();
          if (!record || record.plan.kind !== PROJECT_METHOD_JOB_KIND || record.lease
            || !['succeeded', 'interrupted', 'cancelled'].includes(record.status)) return { status: 'fenced' };
          const summary = record.batchSummary;
          const liveTarget = record.plan.projectMethod?.targets[ordinal];
          const item = decodeAutomationJobItem(await requestResult(items.get([jobId, ordinal])));
          if (!sameCanonicalValue(record.plan, checkedPlan) || !summary || summary.activeOrdinal !== null || !liveTarget
            || !sameProjectMethodSourceHead(projectMethodTargetHead(liveTarget), expectedHead)
            || !item || item.status !== 'skipped' || item.methodResult || item.methodKeep
            || !item.needsCheck || item.methodFailureJson !== expectedFailureJson) return { status: 'invalid-transition' };
          const nextItem: AutomationJobItem = {
            ...item,
            endedAt: now,
            skipReason: nextReason,
            methodFailureJson: nextFailureJson,
            methodFailureSourceHead: expectedHead,
          };
          if (!decodeAutomationJobItem(nextItem)) return { status: 'invalid-transition' };
          const next = validateWriteBack(decoded!, { ...record, updatedAt: bumpedTime(record, now) });
          await requestResult(items.put(nextItem));
          await requestResult(jobs.put(next));
          return { status: 'updated', job: next };
        });
      });
      const result: AutomationJobMutationResult = typeof locked === 'string' ? { status: 'invalid-transition' } : locked;
      if (result.status === 'updated') publishLibraryChange({ kind: 'look-results-changed', jobId });
      return result;
    },

    storeHeldMethodDraft,

    /** The picture behind a photo that is still held for the failure it was stored with, or null. Never a result. */
    async readHeldMethodDraft(jobId: string, ordinal: number): Promise<ProjectMethodHeldDraft | null> {
      const { item, row } = await ports.transact([AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], 'readonly', async ({ store }) => ({
        item: decodeAutomationJobItem(await requestResult(store(AUTOMATION_JOB_ITEMS_STORE).get([jobId, ordinal]))),
        row: await requestResult(store(AUTOMATION_METHOD_CANDIDATES_STORE).get(heldDraftId(jobId, ordinal))) as StoredHeldDraft | undefined,
      }));
      if (!row || item?.status !== 'skipped' || !item.needsCheck || !item.methodFailureJson
        || row.failureDigest !== await sha256Text(item.methodFailureJson)) return null;
      const picture = await decodeHeldPicture(row.picture);
      return picture && { ...row, picture };
    },

    /**
     * Called under the photo write lock. A full-raster refusal has no publication intent to reconcile. The result goes;
     * its picture stays as the photo's held picture.
     */
    async recordMethodRasterFailure(plan: AutomationJobPlan, jobId: string, ordinal: number, payloadDigest: string,
      receipt: LocalMethodReceipt, reason: string): Promise<AutomationJobMutationResult> {
      const failureJson = canonicalJson(receipt);
      const refused = await ports.transact(AUTOMATION_METHOD_CANDIDATES_STORE, 'readonly', async ({ store }) =>
        await requestResult(store(AUTOMATION_METHOD_CANDIDATES_STORE).get(`method:${jobId}:${ordinal}`)) as {
          readonly payloadDigest: string; readonly candidate: { readonly preview: RawHeldPicture | StoredHeldPicture };
        } | undefined).catch(() => undefined);
      const result = await ports.transact<AutomationJobMutationResult>(
        [AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], 'readwrite', async ({ store }) => {
          const jobs = store(AUTOMATION_JOBS_STORE);
          const items = store(AUTOMATION_JOB_ITEMS_STORE);
          const candidates = store(AUTOMATION_METHOD_CANDIDATES_STORE);
          const decoded = decodeStageRecord(await requestResult(jobs.get(jobId)));
          const job = decoded?.record;
          const item = decodeAutomationJobItem(await requestResult(items.get([jobId, ordinal])));
          const target = job?.plan.projectMethod?.targets[ordinal];
          const summary = job?.batchSummary;
          if (!job || job.lease || !job.plan.projectMethod?.reviewDrafts || !sameCanonicalValue(job.plan, plan) || !summary || !target || item?.status !== 'succeeded'
            || item.methodKeep || !item.methodResult || item.methodResult.payloadDigest !== payloadDigest
            || !receipt.failures.length || receipt.pixelDigest !== projectMethodSource(target).pixelDigest
            || !await requestResult(candidates.getKey(item.methodResult.candidateId))) return { status: 'invalid-transition' };
          const bytes = item.methodResult.storageBytes;
          const storedBytes = await readCandidateStorageTotal(items, candidates, requestResult);
          const jobBytes = summary.candidateStorageBytes ?? sumCandidateBytes(await requestResult(items.index('byJobId').getAll(jobId)));
          if (bytes > storedBytes || bytes > jobBytes || summary.processed < 1) return { status: 'invalid-transition' };
          const { methodResult: _result, ...previous } = item;
          const now = ports.now();
          const nextItem: AutomationJobItem = { ...previous, status: 'skipped', endedAt: now, skipReason: reason, needsCheck: true,
            methodFailureJson: failureJson, methodFailureSourceHead: projectMethodTargetHead(target) };
          if (!decodeAutomationJobItem(nextItem)) return { status: 'invalid-transition' };
          const nextSummary = { ...summary, candidateStorageBytes: jobBytes - bytes, processed: summary.processed - 1,
            skipped: summary.skipped + 1, needsCheck: (summary.needsCheck ?? 0) + 1 };
          const artifacts = job.artifacts.map(artifact => artifact.kind === 'report' && artifact.id === `report:${jobId}`
            ? { ...artifact, summary: automationJobPhotoCountsLabel(nextSummary, 'prepared'),
              metrics: { processed: nextSummary.processed, skipped: nextSummary.skipped, exported: nextSummary.exported } }
            : artifact);
          const next = validateWriteBack(decoded!, { ...job, updatedAt: bumpedTime(job, now), batchSummary: nextSummary, artifacts });
          await requestResult(candidates.delete(item.methodResult.candidateId));
          await requestResult(candidates.put({ id: CANDIDATE_STORAGE_TOTAL_ID, bytes: storedBytes - bytes }));
          await requestResult(items.put(nextItem));
          await requestResult(jobs.put(next));
          return { status: 'updated', job: next };
        });
      if (result.status === 'updated') {
        if (refused?.payloadDigest === payloadDigest) await storeHeldMethodDraft(jobId, ordinal, failureJson, refused.candidate.preview).catch(() => false);
        publishLibraryChange({ kind: 'look-results-changed', jobId });
      }
      return result;
    },

    async readMethodCandidate(jobId: string, ordinal: number): Promise<ProjectMethodCandidateRecord | null> {
      const snapshot = await ports.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], 'readonly', async ({ store }) => ({
        job: decodeAutomationJobRecord(await requestResult(store(AUTOMATION_JOBS_STORE).get(jobId))),
        item: decodeAutomationJobItem(await requestResult(store(AUTOMATION_JOB_ITEMS_STORE).get([jobId, ordinal]))),
        stored: await requestResult(store(AUTOMATION_METHOD_CANDIDATES_STORE).get(`method:${jobId}:${ordinal}`)) as unknown,
      }));
      const { job, item, stored } = snapshot;
      // Decompress after the transaction has settled. A legacy raw row decodes as itself.
      const candidate = stored === undefined ? null : await decodeStoredCandidate(stored);
      if (!job || !item?.methodResult || !candidate || candidate.jobId !== jobId || candidate.ordinal !== ordinal
        || item.methodResult.candidateId !== candidate.id || item.methodResult.payloadDigest !== candidate.payloadDigest
        || item.methodResult.executionJson !== canonicalJson(candidate.receipt)
        || (item.methodResult.sourceHead && candidate.sourceHead
          && !sameProjectMethodSourceHead(item.methodResult.sourceHead, candidate.sourceHead))) return null;
      return await validateMethodCandidate(job.plan, candidate) ? candidate : null;
    },

    /** The small picture of a prepared result, checked against its receipt. Never a result: Keep reads the whole record. */
    async readMethodCandidateGlance(jobId: string, ordinal: number): Promise<StoredCandidateGlance | null> {
      const { item, stored } = await ports.transact([AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], 'readonly', async ({ store }) => ({
        item: decodeAutomationJobItem(await requestResult(store(AUTOMATION_JOB_ITEMS_STORE).get([jobId, ordinal]))),
        stored: await requestResult(store(AUTOMATION_METHOD_CANDIDATES_STORE).get(`method:${jobId}:${ordinal}`)) as unknown,
      }));
      const glance = await decodeStoredCandidateGlance(stored);
      return glance && glance.jobId === jobId && glance.ordinal === ordinal && item?.methodResult?.payloadDigest === glance.payloadDigest
        && await sha256Bytes(glance.preview.rgba) === glance.outputPixelDigest ? glance : null;
    },

    /**
     * Withdraws a Keep intent that published nothing. Without a publication receipt the Library head cannot have moved.
     * A receipt is retired with the intent only when the caller proved the Library transaction committed no change;
     * an ambiguous commit keeps both as the no-replay fence.
     */
    async releaseMethodKeepIntent(jobId: string, ordinal: number, expectedJson: string, operationId: string, confirmedNoOp: boolean,
      previous: ProjectMethodKeepJournal | null): Promise<AutomationJobMutationResult> {
      const result = await ports.transact<AutomationJobMutationResult>([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_PUBLICATIONS_STORE], 'readwrite', async ({ store }) => {
        const jobs = store(AUTOMATION_JOBS_STORE), items = store(AUTOMATION_JOB_ITEMS_STORE), publications = store(AUTOMATION_METHOD_PUBLICATIONS_STORE);
        const decoded = decodeStageRecord(await requestResult(jobs.get(jobId)));
        const record = decoded?.record;
        const item = decodeAutomationJobItem(await requestResult(items.get([jobId, ordinal])));
        const intent = item?.methodKeep;
        if (!record || record.plan.kind !== PROJECT_METHOD_JOB_KIND || record.lease || !item || !intent
          || (intent.state !== 'intent' && intent.state !== 'uncertain') || intent.publication
          || intent.operationId !== operationId || canonicalJson(intent) !== expectedJson) return { status: 'invalid-transition' };
        const marker = await requestResult(publications.index('byOperationId').get(operationId)) as ProjectMethodPublicationData | undefined;
        if (marker && (!confirmedNoOp || marker.jobId !== jobId || marker.ordinal !== ordinal || marker.operationId !== operationId)) return { status: 'invalid-transition' };
        if (marker) await requestResult(publications.delete(marker.id));
        const { methodKeep: _withdrawn, ...rest } = item;
        const next = validateWriteBack(decoded!, { ...record, updatedAt: bumpedTime(record, ports.now()) });
        await requestResult(items.put(previous ? { ...rest, methodKeep: previous } : rest));
        await requestResult(jobs.put(next));
        return { status: 'updated', job: next };
      });
      if (result.status === 'updated') publishLibraryChange({ kind: 'look-results-changed', jobId });
      return result;
    },

    /** Compare-and-set each journal against the live job and item in one transaction. */
    async writeMethodKeepJournals(jobId: string, writes: readonly CapturedMethodJournalWrite[],
      publication?: ProjectMethodPublicationData): Promise<AutomationJobMutationResult[]> {
      const invalid = { status: 'invalid-transition' } as const;
      if (publication && (writes.length !== 1 || writes[0]?.ordinal !== publication.ordinal
        || writes[0].expectedCandidateDigest === undefined || !validMethodPublicationData(publication))) return writes.map(() => invalid);
      const marker = publication && { ...publication, digest: await sha256Text(canonicalJson(publication)) };
      const result = await ports.transact<AutomationJobMutationResult[]>([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE, AUTOMATION_METHOD_PUBLICATIONS_STORE], 'readwrite', async ({ store }) => {
        const jobs = store(AUTOMATION_JOBS_STORE);
        const items = store(AUTOMATION_JOB_ITEMS_STORE);
        const [rawJob, rawItems] = await Promise.all([
          requestResult(jobs.get(jobId)),
          Promise.all(writes.map(({ ordinal }) => requestResult(items.get([jobId, ordinal])))),
        ]);
        // Only the revision changes (`advanceJournalRevision`), so a proven plan needs no decode here either.
        const record = decodeStageRecord(rawJob)?.record;
        if (!record || record.plan.kind !== PROJECT_METHOD_JOB_KIND || record.lease
          || !['succeeded', 'interrupted', 'cancelled', 'failed', 'paused'].includes(record.status)) return writes.map(() => invalid);
        const updated = await Promise.all(writes.map(async ({ ordinal, expectedJson, journal, undoTarget, expectedCandidateDigest, committedPreimage }, index) => {
          const rawItem = rawItems[index];
          const item = decodeAutomationJobItem(rawItem);
          if (!item?.methodResult || item.status !== 'succeeded' || canonicalJson(item.methodKeep ?? null) !== expectedJson
            || expectedCandidateDigest !== undefined && item.methodResult.payloadDigest !== expectedCandidateDigest) return null;
          // A batch read schedules work. Only the current job and row authorize one restore.
          if (undoTarget && (journal.state !== 'undo-intent' || record.id !== jobId || item.jobId !== jobId || item.ordinal !== ordinal
            || record.plan.target.kind !== 'project' || record.plan.target.projectId !== undoTarget.projectId
            || record.plan.projectMethod?.projectCreatedAt !== undoTarget.projectCreatedAt || item.documentRefId !== undoTarget.target.documentRefId
            || canonicalJson(record.plan.projectMethod.targets[ordinal]) !== canonicalJson(undoTarget.target))) return null;
          const publications = store(AUTOMATION_METHOD_PUBLICATIONS_STORE);
          const [candidateKey, existingMarker] = await Promise.all([
            requestResult(store(AUTOMATION_METHOD_CANDIDATES_STORE).getKey(item.methodResult.candidateId)),
            marker ? requestResult(publications.getKey(marker.id)) : undefined,
          ]);
          if (!candidateKey) return null;
          const from = committedPreimage ?? item.methodKeep;
          const startsKeep = journal.state === 'intent' && journal.retryFrom !== undefined
            && (!from || from.state === 'undone' && from.operationId !== journal.operationId)
            && canonicalJson(journal.retryFrom) === canonicalJson(from?.publication ?? null);
          const sameRetryBase = journal.retryFrom === from?.retryFrom || journal.retryFrom != null && from?.retryFrom != null
            && canonicalJson(journal.retryFrom) === canonicalJson(from.retryFrom);
          const continuesAttempt = from && from.operationId === journal.operationId && (
            from.state === 'intent' && (journal.state === 'kept' || journal.state === 'uncertain' && sameRetryBase)
            || from.state === 'uncertain' && !from.publication && journal.state === 'kept'
            || from.state === 'kept' && journal.state === 'undo-intent'
            || from.state === 'undo-intent' && ['kept', 'undone', 'uncertain'].includes(journal.state));
          const keepsRasterProof = !from?.rasterPayloadDigest || (journal.state === 'kept'
            ? journal.publication?.rasterPayloadDigest === from.rasterPayloadDigest
            : journal.rasterPayloadDigest === from.rasterPayloadDigest);
          if (!startsKeep && (!continuesAttempt || !keepsRasterProof
            || from?.publication && canonicalJson(from.publication) !== canonicalJson(journal.publication))) return null;
          if (marker && (existingMarker || !startsKeep || !methodPublicationMatchesTarget(record, journal, marker))) return null;
          // Retire the previous Undo's marker in the same transaction as a new attempt.
          if (journal.state === 'undone' || committedPreimage?.state === 'undone' && journal.state === 'intent') {
            const retired = await requestResult(publications.get(projectMethodPublicationId(committedPreimage?.operationId ?? journal.operationId))) as ProjectMethodPublicationData | undefined;
            if (retired?.jobId === jobId && retired.ordinal === ordinal) await requestResult(publications.delete(retired.id));
          }
          // A detached result already has both tile reservations. Recover its intent and preimage together.
          if (marker) await requestResult(publications.add(marker));
          await requestResult(items.put({ ...item, methodKeep: journal }));
          return journal;
        }));
        if (!updated.some(Boolean)) return writes.map(() => invalid);
        // A staged intent alone does not change the view. The Library settlement notifies readers.
        const next = marker ? record : ports.advanceJournalRevision(record);
        if (!marker) await requestResult(jobs.put(next));
        return updated.map(journal => journal ? { status: 'updated', job: next } : invalid);
      }).catch((error: unknown) => {
        if (isQuotaExceededError(error)) {
          const undoing = writes[0]?.journal.state === 'undo-intent' || writes[0]?.journal.state === 'undone';
          throw new StorageFullError(undoing ? STORAGE_FULL_OPERATION.undo : STORAGE_FULL_OPERATION.keep,
            new Blob([canonicalJson(writes.map(write => write.journal)), ...(marker ? [canonicalJson(marker)] : [])]).size);
        }
        throw error;
      });
      // Intent is still in flight across two databases. Peers show the settled transition.
      if (result.some((row, index) => row.status === 'updated'
        && writes[index]?.journal.state !== 'intent' && writes[index]?.journal.state !== 'undo-intent')) {
        publishLibraryChange({ kind: 'look-results-changed', jobId });
      }
      return result;
    },

    /**
     * Persists a successful mark-learning outcome before any photo runs. When a resume re-learns a different
     * mark set, atomically discards unkept candidates staged under the prior set and rewinds those items to pending.
     */
    async recordProjectMethodMarkLearning(
      jobId: string,
      fence: AutomationJobFence,
      outcome: Extract<ProjectMethodMarkLearningOutcome, { readonly status: 'ok' }>,
      discardStaged: boolean,
      markSetJson?: string | null,
    ): Promise<AutomationJobMutationResult> {
      const parsed = decodeProjectMethodMarkLearningOutcome(outcome);
      if (!parsed || parsed.status !== 'ok') return { status: 'invalid-transition' };
      if (typeof markSetJson === 'string') {
        if (!withinDetachedMarkSetCap(markSetJson)) {
          return { status: 'invalid-transition' };
        }
        if (await sha256Text(markSetJson) !== parsed.markSetDigest) {
          return { status: 'invalid-transition' };
        }
      }
      const undone = discardStaged ? await settledUndoRows(jobId) : new Map<number, string>();
      return ports.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], 'readwrite', async ({ store }) => {
        const jobs = store(AUTOMATION_JOBS_STORE);
        const items = store(AUTOMATION_JOB_ITEMS_STORE);
        const candidates = store(AUTOMATION_METHOD_CANDIDATES_STORE);
        const decoded = decodeStageRecord(await requestResult(jobs.get(jobId)));
        const record = decoded?.record;
        const now = ports.now();
        if (!record) return { status: 'missing' };
        if (!isLeaseCurrent(record, fence, now)) return { status: 'fenced' };
        const summary = record.batchSummary;
        if (record.plan.kind !== PROJECT_METHOD_JOB_KIND || !summary || summary.resumeSafety !== 'safe' || summary.activeOrdinal !== null) {
          return { status: 'invalid-transition' };
        }
        let nextSummary = summary;
        if (discardStaged && summary.nextOrdinal > 0) {
          const storedBytes = await readCandidateStorageTotal(items, candidates, requestResult);
          let removedBytes = 0;
          const allItems: AutomationJobItem[] = [];
          for (let i = 0; i < summary.total; i += 1) {
            const item = decodeAutomationJobItem(await requestResult(items.get([jobId, i])));
            if (!item) return { status: 'invalid-transition' };
            allItems.push(item);
          }
          // Find the last ordinal that has an active keep/publication journal; items after it reset to pending.
          let lastKeptOrdinal = -1;
          for (let i = 0; i < summary.nextOrdinal; i += 1) {
            if (hasActiveKeep(allItems[i]!, undone)) lastKeptOrdinal = i;
          }
          for (let i = 0; i < summary.nextOrdinal; i += 1) {
            const item = allItems[i]!;
            if (hasActiveKeep(item, undone)) continue;
            if (item.methodResult) {
              removedBytes += item.methodResult.storageBytes;
              await requestResult(candidates.delete(item.methodResult.candidateId));
            }
            const reset: AutomationJobItem = i > lastKeptOrdinal
              ? {
                  jobId,
                  ordinal: i,
                  attachmentId: item.attachmentId,
                  documentRefId: item.documentRefId,
                  status: 'pending',
                  startedAt: null,
                  endedAt: null,
                  exportCount: 0,
                  skipReason: null,
                }
              : {
                  jobId,
                  ordinal: i,
                  attachmentId: item.attachmentId,
                  documentRefId: item.documentRefId,
                  status: 'skipped',
                  startedAt: item.startedAt ?? now,
                  endedAt: now,
                  exportCount: 0,
                  skipReason: 'Marks changed after resume.',
                  needsCheck: true,
                };
            allItems[i] = reset;
            await requestResult(items.put(reset));
          }
          let processed = 0, skipped = 0, needsCheck = 0;
          let nextOrdinal = summary.total;
          for (let i = 0; i < allItems.length; i += 1) {
            const item = allItems[i]!;
            if (item.status === 'succeeded') processed += 1;
            else if (item.status === 'skipped') { skipped += 1; if (item.needsCheck) needsCheck += 1; }
            else if (item.status === 'pending' && nextOrdinal === summary.total) nextOrdinal = i;
          }
          if (removedBytes > storedBytes) throw new Error('The staged candidate storage total is invalid.');
          if (removedBytes) await requestResult(candidates.put({ id: CANDIDATE_STORAGE_TOTAL_ID, bytes: storedBytes - removedBytes }));
          nextSummary = {
            ...summary,
            candidateStorageBytes: sumCandidateBytes(allItems),
            completed: processed + skipped,
            processed,
            skipped,
            ...(summary.needsCheck !== undefined || needsCheck > 0 ? { needsCheck } : {}),
            nextOrdinal,
            activeOrdinal: null,
            activeTimeMs: null,
          };
        }
        const markSetKey = `markset:${jobId}`;
        if (typeof markSetJson === 'string') {
          await requestResult(candidates.put({
            id: markSetKey,
            jobId,
            photoSetDigest: parsed.photoSetDigest,
            markSetDigest: parsed.markSetDigest,
            markSetJson,
          }));
        } else if (markSetJson === null) {
          await requestResult(candidates.delete(markSetKey));
        }
        const next = validateWriteBack(decoded!, { ...record, updatedAt: bumpedTime(record, now), methodMarkLearning: parsed, batchSummary: nextSummary });
        await requestResult(jobs.put(next));
        return { status: 'updated', job: next };
      });
    },

    /** Reads the detached serialized BrandMarkSet for a job only when its SHA-256 matches the durable outcome. */
    async readProjectMethodMarkSetJson(jobId: string): Promise<string | null> {
      const snapshot = await ports.transact([AUTOMATION_JOBS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], 'readonly', async ({ store }) => ({
        job: decodeAutomationJobRecord(await requestResult(store(AUTOMATION_JOBS_STORE).get(jobId))),
        stored: await requestResult(store(AUTOMATION_METHOD_CANDIDATES_STORE).get(`markset:${jobId}`)) as {
          readonly id?: string;
          readonly jobId?: string;
          readonly photoSetDigest?: string;
          readonly markSetDigest?: string;
          readonly markSetJson?: string;
        } | undefined,
      }));
      const { job, stored } = snapshot;
      const outcome = job?.methodMarkLearning;
      if (!outcome || outcome.status !== 'ok' || !stored || typeof stored.markSetJson !== 'string'
        || !withinDetachedMarkSetCap(stored.markSetJson)
        || stored.id !== `markset:${jobId}` || stored.jobId !== jobId
        || stored.photoSetDigest !== outcome.photoSetDigest || stored.markSetDigest !== outcome.markSetDigest) {
        return null;
      }
      return await sha256Text(stored.markSetJson) === outcome.markSetDigest ? stored.markSetJson : null;
    },

    /**
     * Durably latches mark-learning failure on the job and atomically withdraws every unkept Ready candidate
     * already staged by this run (and settles any running item) as Need a check.
     */
    async failProjectMethodMarkLearning(
      jobId: string,
      fence: AutomationJobFence,
      photoSetDigest: string,
      error: string,
      skipReason: string,
      methodFailureJson: string,
      pendingOrdinal?: number,
    ): Promise<AutomationJobMutationResult> {
      const outcome = decodeProjectMethodMarkLearningOutcome({ status: 'failed', photoSetDigest, error });
      if (!outcome || outcome.status !== 'failed') return { status: 'invalid-transition' };
      const undone = await settledUndoRows(jobId);
      return ports.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], 'readwrite', async ({ store }) => {
        const jobs = store(AUTOMATION_JOBS_STORE);
        const items = store(AUTOMATION_JOB_ITEMS_STORE);
        const candidates = store(AUTOMATION_METHOD_CANDIDATES_STORE);
        const decoded = decodeStageRecord(await requestResult(jobs.get(jobId)));
        const record = decoded?.record;
        const now = ports.now();
        if (!record) return { status: 'missing' };
        if (!isLeaseCurrent(record, fence, now)) return { status: 'fenced' };
        const summary = record.batchSummary;
        if (record.plan.kind !== PROJECT_METHOD_JOB_KIND || !summary || summary.resumeSafety !== 'safe') {
          return { status: 'invalid-transition' };
        }
        const allItems: AutomationJobItem[] = [];
        for (let i = 0; i < summary.total; i += 1) {
          const item = decodeAutomationJobItem(await requestResult(items.get([jobId, i])));
          if (!item) return { status: 'invalid-transition' };
          allItems.push(item);
        }
        if (pendingOrdinal !== undefined && (!allItems[pendingOrdinal]
          || !isNextPendingMethodItem(record, allItems[pendingOrdinal]!, pendingOrdinal))) return { status: 'invalid-transition' };
        const storedBytes = await readCandidateStorageTotal(items, candidates, requestResult);
        await requestResult(candidates.delete(`markset:${jobId}`));
        let processed = 0, skipped = 0, needsCheck = 0, removedBytes = 0;
        let nextOrdinal = summary.activeOrdinal !== null ? summary.activeOrdinal + 1 : summary.nextOrdinal;
        for (const [i, item] of allItems.entries()) {
          const targetForItem = record.plan.projectMethod?.targets[i];
          const failureHead = targetForItem ? projectMethodTargetHead(targetForItem) : undefined;
          if (item.status === 'succeeded' && !hasActiveKeep(item, undone)) {
            if (item.methodResult) {
              removedBytes += item.methodResult.storageBytes;
              await requestResult(candidates.delete(item.methodResult.candidateId));
            }
            const withdrawn: AutomationJobItem = {
              jobId,
              ordinal: i,
              attachmentId: item.attachmentId,
              documentRefId: item.documentRefId,
              status: 'skipped',
              startedAt: item.startedAt ?? now,
              endedAt: now,
              exportCount: 0,
              skipReason,
              needsCheck: true,
              methodFailureJson,
              ...(failureHead ? { methodFailureSourceHead: failureHead } : {}),
            };
            await requestResult(items.put(withdrawn));
            skipped += 1;
            needsCheck += 1;
          } else if (item.status === 'running' || i === pendingOrdinal) {
            const settled: AutomationJobItem = {
              jobId,
              ordinal: i,
              attachmentId: item.attachmentId,
              documentRefId: item.documentRefId,
              status: 'skipped',
              startedAt: item.startedAt ?? now,
              endedAt: now,
              exportCount: 0,
              skipReason,
              needsCheck: true,
              methodFailureJson,
              ...(failureHead ? { methodFailureSourceHead: failureHead } : {}),
            };
            await requestResult(items.put(settled));
            skipped += 1;
            needsCheck += 1;
            nextOrdinal = Math.max(nextOrdinal, i + 1);
          } else if (item.status === 'succeeded') {
            processed += 1;
          } else if (item.status === 'skipped') {
            skipped += 1;
            if (item.needsCheck) needsCheck += 1;
          }
        }
        if (removedBytes > storedBytes) throw new Error('The staged candidate storage total is invalid.');
        if (removedBytes) await requestResult(candidates.put({ id: CANDIDATE_STORAGE_TOTAL_ID, bytes: storedBytes - removedBytes }));
        const nextSummary = {
          ...summary,
          candidateStorageBytes: sumCandidateBytes(allItems) - removedBytes,
          completed: processed + skipped,
          processed,
          skipped,
          ...(summary.needsCheck !== undefined || needsCheck > 0 ? { needsCheck } : {}),
          nextOrdinal,
          activeOrdinal: null,
          activeTimeMs: null,
        };
        const next = validateWriteBack(decoded!, { ...record, updatedAt: bumpedTime(record, now), methodMarkLearning: outcome, batchSummary: nextSummary });
        await requestResult(jobs.put(next));
        return { status: 'updated', job: next };
      });
    },

    /**
     * Frees the prepared results of this project's stopped Look runs: every un-kept result of an interrupted, failed
     * or cancelled run that no tab holds, and a finished run's result a newer run already re-prepared for the same
     * photo. A running, queued or paused run and any photo with a Keep in flight or kept are never touched. This
     * deletes stored data, so it runs only from a person's explicit action that showed the size; `dryRun` reads
     * the same selection without writing so the button can show it first.
     */
    async releaseStoppedRunCandidates(projectId: string, options: { readonly dryRun?: boolean } = {}): Promise<ProjectMethodStoppedRunRelease> {
      const project = await readProject(projectId).catch(() => null);
      const listJobs = (jobs: IDBObjectStore) => requestResult(jobs.getAll()).then(raw => (raw as unknown[])
        .map(value => decodeAutomationJobRecord(value))
        .filter((job): job is AutomationJobRecord => job !== null && releasableProjectJob(job, projectId)));
      const jobIds = await ports.transact(AUTOMATION_JOBS_STORE, 'readonly', ({ store }) => listJobs(store(AUTOMATION_JOBS_STORE)))
        .then(jobs => jobs.map(job => job.id));
      const undoneByJob = new Map<string, ReadonlyMap<number, string>>();
      for (const jobId of jobIds) undoneByJob.set(jobId, await settledUndoRows(jobId));
      const dryRun = options.dryRun === true;
      return ports.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], dryRun ? 'readonly' : 'readwrite', async ({ store }) => {
        const jobs = store(AUTOMATION_JOBS_STORE);
        const items = store(AUTOMATION_JOB_ITEMS_STORE);
        const candidates = store(AUTOMATION_METHOD_CANDIDATES_STORE);
        const now = ports.now();
        // Re-read inside this transaction: a run that resumed or took a lease since the first read is left alone.
        // Read the total before any row changes: a database that never stored one walks the receipts to find it.
        const storedBytes = dryRun ? 0 : await readCandidateStorageTotal(items, candidates, requestResult);
        const records: AutomationJobRecord[] = [];
        const itemsByJob = new Map<string, AutomationJobItem[]>();
        for (const record of (await listJobs(jobs)).filter(job => undoneByJob.has(job.id))) {
          const rows: AutomationJobItem[] = [];
          for (let i = 0; i < record.batchSummary!.total; i += 1) {
            const item = decodeAutomationJobItem(await requestResult(items.get([record.id, i])));
            if (item) rows.push(item);
          }
          // A run with a row that cannot be read is left whole, as every other ledger rewrite refuses it.
          if (rows.length !== record.batchSummary!.total) continue;
          records.push(record);
          itemsByJob.set(record.id, rows);
        }
        const superseded = new Set<string>();
        if (project && project.id === projectId) {
          const classified = classifyProjectMethodStorage({ jobs: records, itemsByJob, liveProjects: new Map([[project.id, project.createdAt]]), now });
          for (const row of classified.reclaimable) {
            if (row.reason === 'superseded') for (const ordinal of row.ordinals) superseded.add(JSON.stringify([row.jobId, ordinal]));
          }
        }
        let bytes = 0, released = 0;
        const freedJobs = new Set<string>();
        for (const record of records) {
          const undone = undoneByJob.get(record.id)!;
          const stopped = record.status !== 'succeeded';
          const rows = itemsByJob.get(record.id)!;
          const summary = record.batchSummary!;
          const frees = (item: AutomationJobItem) => item.status === 'succeeded' && !!item.methodResult && !hasActiveKeep(item, undone)
            && (stopped || superseded.has(JSON.stringify([record.id, item.ordinal])));
          // A closed-tab run Review can still Resume: freed photos at the end of what it settled go back to waiting
          // and the run rewinds to the first of them, so Resume prepares them again instead of skipping them. Freed
          // photos before a photo that stays settled cannot rewind without redoing that photo, so they are skipped.
          let rewindTo = summary.nextOrdinal;
          if (record.status === 'interrupted' && summary.resumeSafety === 'safe') {
            while (rewindTo > 0 && frees(rows[rewindTo - 1]!)) rewindTo -= 1;
          }
          let removedBytes = 0;
          const nextRows = rows.map(item => {
            if (!frees(item)) return item;
            removedBytes += item.methodResult!.storageBytes;
            released += 1;
            if (item.ordinal >= rewindTo) {
              const waiting: AutomationJobItem = {
                jobId: record.id,
                ordinal: item.ordinal,
                attachmentId: item.attachmentId,
                documentRefId: item.documentRefId,
                status: 'pending',
                startedAt: null,
                endedAt: null,
                exportCount: 0,
                skipReason: null,
              };
              return waiting;
            }
            const freed: AutomationJobItem = {
              jobId: record.id,
              ordinal: item.ordinal,
              attachmentId: item.attachmentId,
              documentRefId: item.documentRefId,
              status: 'skipped',
              startedAt: item.startedAt ?? now,
              endedAt: now,
              exportCount: 0,
              skipReason: PROJECT_METHOD_RELEASED_REASON,
            };
            return freed;
          });
          if (!removedBytes) continue;
          bytes += removedBytes;
          freedJobs.add(record.id);
          if (dryRun) continue;
          for (const [index, item] of rows.entries()) {
            const next = nextRows[index]!;
            if (next === item) continue;
            await requestResult(candidates.delete(item.methodResult!.candidateId));
            await requestResult(items.put(next));
          }
          let processed = 0, skipped = 0, needsCheck = 0;
          for (const item of nextRows) {
            if (item.status === 'succeeded') processed += 1;
            else if (item.status === 'skipped') { skipped += 1; if (item.needsCheck) needsCheck += 1; }
          }
          const nextSummary = {
            ...summary,
            candidateStorageBytes: sumCandidateBytes(nextRows),
            completed: processed + skipped,
            processed,
            skipped,
            ...(summary.needsCheck !== undefined || needsCheck > 0 ? { needsCheck } : {}),
            nextOrdinal: Math.min(summary.nextOrdinal, rewindTo),
          };
          await requestResult(jobs.put(validateRecord({ ...record, updatedAt: bumpedTime(record, now), batchSummary: nextSummary })));
        }
        if (!dryRun && bytes) {
          if (bytes > storedBytes) throw new Error('The staged candidate storage total is invalid.');
          await requestResult(candidates.put({ id: CANDIDATE_STORAGE_TOTAL_ID, bytes: storedBytes - bytes }));
        }
        return { runs: freedJobs.size, results: released, bytes };
      });
    },
  };
}

/** What freeing stopped runs gives back: how many runs, prepared results and bytes. */
export interface ProjectMethodStoppedRunRelease {
  readonly runs: number;
  readonly results: number;
  readonly bytes: number;
}

/** The skip reason left on a photo whose prepared result was freed; a new run prepares it again. */
export const PROJECT_METHOD_RELEASED_REASON = 'Prepared result removed to free space. Run the look again to prepare this photo.';

/** A Look run of this project that no tab holds and that can no longer prepare more results by itself. */
function releasableProjectJob(job: AutomationJobRecord, projectId: string): boolean {
  return job.plan.kind === PROJECT_METHOD_JOB_KIND && job.plan.target.kind === 'project' && job.plan.target.projectId === projectId
    && !job.lease && !!job.batchSummary && job.batchSummary.activeOrdinal === null
    && (job.status === 'interrupted' || job.status === 'failed' || job.status === 'cancelled' || job.status === 'succeeded');
}
