import type { PreparedClassicalReader } from '@/lib/automation/generalImage/methodLocalSubject';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import {
  deserializeBrandMarkSet,
  serializeBrandMarkSet,
  type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { isMethodCapabilityBindingEnabled } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { MAX_PROJECT_METHOD_TARGETS, PROJECT_METHOD_APPLY_CHUNK_SIZE, projectMethodChunkEnd, projectMethodSource } from './projectMethodTypes';
import { isValidImportedSnapshotProvenance, projectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { StorageFullError } from '@/lib/platform/storageFullCopy';
import {
  type LocalMethodCapabilitySessionHandle,
  type LocalMethodSource,
} from '@/lib/automation/generalImage/methodLocalRunner';
import {
  buildCapabilitySetRasters,
  closeMethodCapabilitySessions,
  openMethodCapabilitySessions,
  resolveBrowserCapabilitySandboxFactory,
} from '@/lib/automation/generalImage/methodCapabilitySessions';
import type { CapabilityDefinition } from '@/lib/automation/generalImage/capability/capabilityProtocol';
import type { CapabilitySandboxFactory, CapabilitySandboxSession } from '@/lib/automation/generalImage/capability/capabilityProof';
import type { MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { AutomationRunGuard } from '@/lib/automation/recipe/runtime';
import type { AutomationJobsDatabase, AutomationJobMutationResult } from './database';
import type { AutomationJobFence, AutomationJobRecord } from './types';
import { projectMethodPhotos } from './projectMethodCoverage';
import { readProjectMethodPlan, projectMethodTargetCurrent, projectMethodTargetHead, methodJobJson, requireCurrentProjectLook } from './projectMethodPlan';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { automationJobPhotoCountsLabel } from './jobOutcomeCopy';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { markProjectMethodTiming, measureProjectMethodTiming } from './projectMethodTiming';
import { formatMarkCheckError, prepareProjectMethodItem, type PreparedProjectMethodItem } from './projectMethodPrepareItem';
import type { OpenObjectSegmentation } from '@/lib/segmentation/objectSegmentationPort';
import type { MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import type { ProjectMethodReadPermission } from './projectMethodSourceReader';
import type { ProjectMethodStorageHold } from './projectMethodApplyParallel';
import type { ContextNoteV1, ContextWhyV1 } from '@/lib/automation/project/context/contextTypes';
import { reasonPhrase } from '@/lib/automation/project/context/contextWhyCopy';
import { buildPhotoContext, type PhotoContextInput } from '@/lib/automation/project/context/photoContext';
import { adjustmentFor, type ProjectAdjustmentV1 } from '@/lib/automation/project/context/projectInference';
import { recordReleasedScene as recordReleasedSceneInLog } from '@/lib/automation/project/context/photoSceneLog';
import type { PhotoSceneV1 } from '@/lib/automation/project/context/contextTypes';

const MARK_SET_CACHE_LIMIT = 8;
const NONE_MARK_SET_DIGEST = '0'.repeat(64);
const MARK_CHECK_FAILED_JSON = methodJobJson({ failures: ['mark-check-failed'] });
const learnedMarkSetCache = new Map<string, BrandMarkSet | null>();
/** The actor and limit the worker path (projectMethodApplyParallel) uses for the same pause. */
const STORAGE_HOLD_ACTOR = 'prepared-results-storage';
const PREPARED_RESULTS_LIMIT_BYTES = 4 * 1024 ** 3;

function holdBytes(value: number | null): number | null {
  return value !== null && Number.isInteger(value) && value >= 0 ? value : null;
}

/** Puts the reason for a storage pause on the job record. A refusal means the pause it described is over. */
async function recordStorageHold(database: AutomationJobsDatabase, jobId: string, fence: AutomationJobFence,
  hold: ProjectMethodStorageHold): Promise<void> {
  await database.recordProjectMethodHold(jobId, fence, { kind: hold.kind, ordinal: hold.ordinal,
    heldByOtherJobs: holdBytes(hold.heldByOtherJobs), neededBytes: holdBytes(hold.neededBytes) }).catch(() => undefined);
}

/**
 * The no-Worker path's storage pause. The claimed photo goes back to pending first, so it and every later photo
 * wait for Resume; then the same warning, pause request and pause the worker path writes. Throws if the pause
 * cannot be written.
 */
async function holdSerialRunForStorage(database: AutomationJobsDatabase, jobId: string, fence: AutomationJobFence,
  hold: ProjectMethodStorageHold): Promise<void> {
  requireWrite(await database.releaseItem(jobId, fence, hold.ordinal));
  const live = (await database.load(jobId)).job;
  // A cancel that is already waiting wins: the run ends cancelled, with no storage warning and no hold.
  if (live?.control.kind === 'cancel') {
    requireWrite(await database.finalizeProjectBatchCancellation(jobId, fence, COPY.cancelled));
    return;
  }
  await database.appendEvent(jobId, fence, { type: 'warning', message: hold.reason }).catch(() => undefined);
  const requested = await database.requestControl(jobId, 'pause', STORAGE_HOLD_ACTOR);
  if (requested.status !== 'updated') throw new Error(COPY.checkpointRefused);
  const paused = await database.transition(jobId, fence, { status: 'paused' });
  if (paused.status !== 'updated') {
    // A cancel that arrived between the two writes: `transition` refuses to pause a job that carries one.
    requireWrite(await database.finalizeProjectBatchCancellation(jobId, fence, COPY.cancelled));
    return;
  }
  await recordStorageHold(database, jobId, fence, hold);
}

function rememberLearnedMarkSet(key: string, value: BrandMarkSet | null): void {
  if (learnedMarkSetCache.has(key)) learnedMarkSetCache.delete(key);
  while (learnedMarkSetCache.size >= MARK_SET_CACHE_LIMIT) {
    const oldest = learnedMarkSetCache.keys().next().value;
    if (oldest !== undefined) learnedMarkSetCache.delete(oldest);
  }
  learnedMarkSetCache.set(key, value);
}

export interface ProjectMethodSubjectEvidenceOptions {
  readonly readClassical?: PreparedClassicalReader;
  readonly capabilitySessions?: ReadonlyMap<string, LocalMethodCapabilitySessionHandle>;
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
}

/** A run's shadow context: the project's adjustments for this run's Look, and where its notes go. Read-only for output. */
export interface ProjectMethodContextShadow {
  readonly adjustments: readonly ProjectAdjustmentV1[];
  readonly recordContextNote: (note: ContextNoteV1) => void;
}

/** The note for one held photo: its hold reason, the override the project's history would apply (or none) and why. */
export function projectMethodContextNote(jobId: string, ordinal: number, input: PhotoContextInput,
  adjustments: readonly ProjectAdjustmentV1[]): ContextNoteV1 | null {
  const photo = buildPhotoContext(input);
  if (!photo) return null;
  const holdReason = photo.holdReason ?? photo.refusalReason ?? 'unknown';
  const adjustment = adjustmentFor(photo, adjustments);
  // No adjustment: the photo stays as the run left it ('original'), backed by no counted decisions.
  const why: ContextWhyV1 = adjustment?.why ?? {
    sentence: `No earlier choice applies to photos held for ${reasonPhrase(holdReason)}.`,
    evidence: { outcome: 'original', reason: holdReason, photos: 0, runs: 0 },
  };
  // A check-first adjustment changes nothing for a photo that is already held.
  const wouldApply = adjustment?.kind === 'relax' && adjustment.override ? adjustment.override : 'none';
  return { jobId, ordinal, holdReason, wouldApply, why, ...(photo.scene ? { scene: photo.scene } : {}) };
}

/** The longest a finished run waits for its shadow notes before its terminal write; later notes are dropped. */
export const CONTEXT_NOTES_SETTLE_MS = 5_000;

/** Waits for the run's queued notes, at most `CONTEXT_NOTES_SETTLE_MS`; never throws. */
async function settleContextNotes(notes: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([notes, new Promise<void>(resolve => { timer = setTimeout(resolve, CONTEXT_NOTES_SETTLE_MS); })]);
  } finally {
    clearTimeout(timer);
  }
}

function startContextShadow(ports: ProjectMethodExecutionPorts,
  run: { readonly projectId: string; readonly lookId: string; readonly jobId: string }): Promise<ProjectMethodContextShadow | null> {
  try {
    return ports.contextShadow ? ports.contextShadow(run).catch(() => null) : Promise.resolve(null);
  } catch {
    return Promise.resolve(null);
  }
}

/**
 * One run's shadow notes, the same for the serial and the worker path. Each call comes after that photo's own write
 * and queues behind the earlier ones; a note is written only while `allowed` says the run is open and its lease live.
 * Nothing here can change a result or fail the run.
 */
export interface ProjectMethodContextNotes {
  /** A held photo, after its skip write: its note, built from the context the prepare step reported. */
  readonly held: (ordinal: number, context: PhotoContextInput | null | undefined) => void;
  /** A released photo, after its stage write: its scene class, when the prepare step measured one. */
  readonly released: (ordinal: number, context: PhotoContextInput | null | undefined) => void;
  /** Waits for the queued notes, at most `CONTEXT_NOTES_SETTLE_MS`; never throws. */
  readonly settle: () => Promise<void>;
}

function startProjectMethodContextNotes(ports: ProjectMethodExecutionPorts,
  run: { readonly projectId: string; readonly lookId: string; readonly jobId: string },
  allowed: () => boolean): ProjectMethodContextNotes {
  const shadow = startContextShadow(ports, run);
  const recordScene = ports.recordReleasedScene ?? defaultRecordReleasedScene;
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (write: () => void | Promise<void>) => { queue = queue.then(write).catch(() => undefined); };
  return {
    held(ordinal, context) {
      if (!context) return;
      enqueue(async () => {
        const resolved = await shadow;
        const note = resolved ? projectMethodContextNote(run.jobId, ordinal, context, resolved.adjustments) : null;
        if (resolved && note && allowed()) resolved.recordContextNote(note);
      });
    },
    released(ordinal, context) {
      const scene = context && context.holdReason === undefined ? context.scene : undefined;
      if (scene) enqueue(() => { if (allowed()) recordScene(run, { ordinal, scene }); });
    },
    settle: () => settleContextNotes(queue),
  };
}

/** Device-only intake; deliberately has no provider, export or publication port. */
export interface ProjectMethodExecutionPorts {
  readonly readSource: (project: LibraryProject, documentRefId: string) => Promise<LocalMethodSource>;
  readonly subjectEvidence?: (
    definition: GeneralImageMethodDefinition,
    source: LocalMethodSource,
    signal?: AbortSignal,
    options?: ProjectMethodSubjectEvidenceOptions,
  ) => Promise<LocalMethodSource['evidence']>;
  readonly browserSubjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence'];
  readonly projectPhotoPrepReader?: (project: LibraryProject, refId: string, source: LocalMethodSource,
    witness: MethodSampleWitness, signal?: AbortSignal) => PreparedClassicalReader;
  readonly learnBrandMarks?: (
    project: LibraryProject,
    definition: GeneralImageMethodDefinition,
    photoSetDigest: string,
    signal?: AbortSignal,
  ) => Promise<BrandMarkSet | null | undefined>;
  readonly browserWorker?: {
    readonly ensureReadPermission: ProjectMethodReadPermission;
    readonly createCurrentProjectReader?: (projectId: string) => () => Promise<LibraryProject | null>;
    readonly getPairedSam?: () => Promise<MethodSamPort | undefined>;
    readonly openObjectSegmentation?: OpenObjectSegmentation;
  };
  /** Optional sandbox opener for saved look capabilities; defaults to the browser opaque-origin sandbox. */
  readonly openCapabilitySandbox?: (
    definition: CapabilityDefinition,
  ) => CapabilitySandboxSession | Promise<CapabilitySandboxSession>;
  /**
   * Shadow mode: built once per run, never awaited by the photo loop. Both the serial and the worker path record one
   * note per held photo through it (`ProjectMethodContextNotes`) after the photo's own write, only while the run's lease is live; the run waits (bounded) for its notes
   * before its terminal write and drops any later one. Nothing it returns or throws reaches a status, receipt or candidate.
   */
  readonly contextShadow?: (run: { readonly projectId: string; readonly lookId: string; readonly jobId: string })
    => Promise<ProjectMethodContextShadow | null>;
  /**
   * Shadow scene log: with `contextShadow` set, both paths record each released (written) photo's scene class
   * through this after the photo's own write, only while the run's lease is live. Defaults to `photoSceneLog`
   * (localStorage). Nothing it returns or throws reaches a status, receipt or candidate.
   */
  readonly recordReleasedScene?: (run: { readonly projectId: string; readonly lookId: string; readonly jobId: string },
    entry: { readonly ordinal: number; readonly scene: PhotoSceneV1 }) => void;
}

const defaultRecordReleasedScene: NonNullable<ProjectMethodExecutionPorts['recordReleasedScene']> = (run, entry) => {
  recordReleasedSceneInLog(run.projectId, run.lookId, run.jobId, entry, Date.now());
};

function requireWrite(result: AutomationJobMutationResult): AutomationJobRecord {
  if (result.status !== 'updated') throw new Error(COPY.checkpointRefused);
  return result.job;
}
/**
 * Resolves the exact photo set to learn corner logos from. When the look was proved on a scoped subset
 * (selection or size group), the run learns from that same scope (plus any extra run targets not already
 * in it) rather than diluting or diverging onto unrelated photos elsewhere in the project.
 */
function resolveMarkLearningDocuments(
  project: LibraryProject | null,
  scope: Awaited<ReturnType<typeof readProjectMethodPlan>>['scope'],
): readonly LibraryDocumentRef[] {
  if (!project) return [];
  if (!scope.markLearningDocumentIds?.length) {
    return project.documents.slice(0, MAX_PROJECT_METHOD_TARGETS);
  }
  const byId = new Map(project.documents.map(doc => [doc.id, doc] as const));
  const selected: LibraryDocumentRef[] = [];
  const seen = new Set<string>();
  for (const id of scope.markLearningDocumentIds) {
    if (selected.length >= MAX_PROJECT_METHOD_TARGETS) break;
    const doc = byId.get(id);
    if (doc && !seen.has(id)) {
      seen.add(id);
      selected.push(doc);
    }
  }
  for (const target of scope.targets) {
    if (selected.length >= MAX_PROJECT_METHOD_TARGETS) break;
    const doc = byId.get(target.documentRefId);
    if (doc && !seen.has(target.documentRefId)) {
      seen.add(target.documentRefId);
      selected.push(doc);
    }
  }
  return selected;
}

async function storedPhotoContentIdentity(
  doc: LibraryDocumentRef,
  targetWitness?: MethodSampleWitness,
) {
  const head = projectPhotoHead(doc);
  const provenance = isValidImportedSnapshotProvenance(doc.importedSnapshot) ? doc.importedSnapshot : null;
  const witness = targetWitness
    ? {
        sourceIdentity: targetWitness.sourceIdentity,
        revision: targetWitness.revision,
        originalByteDigest: targetWitness.originalByteDigest,
        pixelDigest: targetWitness.pixelDigest,
        width: targetWitness.width,
        height: targetWitness.height,
      }
    : null;
  if (doc.source.kind === 'handle') {
    let handleReadable = false;
    let handleByteDigest: string | null = null;
    let handleByteLength: number | null = null;
    const handle = doc.source.handle;
    if (handle && typeof handle.getFile === 'function') {
      try {
        const permission = typeof handle.queryPermission === 'function'
          ? await handle.queryPermission({ mode: 'read' })
          : 'granted';
        if (permission === 'granted') {
          const file = await handle.getFile();
          const bytes = new Uint8Array(await file.arrayBuffer());
          handleByteDigest = await sha256Bytes(bytes);
          handleByteLength = bytes.byteLength;
          handleReadable = true;
        }
      } catch {
        // Handle unreadable without prompt; fall back to stored provenance or target witness.
      }
    }
    return {
      id: doc.id,
      sourceKind: 'handle' as const,
      handleReadable,
      handleByteDigest,
      handleByteLength,
      revisionAtAdd: head?.revisionAtAdd ?? null,
      versionCount: doc.versions?.length ?? 0,
      replacedTileDocumentId: doc.replacedSource?.tileDocumentId ?? null,
      sourceByteHash: doc.sourceByteHash ?? null,
      width: doc.width,
      height: doc.height,
      witness,
    };
  }
  if (doc.source.kind === 'snapshot') {
    return {
      id: doc.id,
      sourceKind: 'snapshot' as const,
      tileDocumentId: head?.tileDocumentId ?? doc.source.tileDocumentId,
      revisionAtAdd: head?.revisionAtAdd ?? null,
      versionCount: doc.versions?.length ?? 0,
      replacedTileDocumentId: doc.replacedSource?.tileDocumentId ?? null,
      sourceByteHash: doc.sourceByteHash ?? null,
      importedSnapshot: provenance
        ? {
            tileDocumentId: provenance.tileDocumentId,
            revision: provenance.revision,
            sourceByteHash: provenance.sourceByteHash,
            byteLength: provenance.byteLength,
            compositeHash: provenance.compositeHash,
          }
        : null,
      width: doc.width,
      height: doc.height,
      witness,
    };
  }
  return {
    id: doc.id,
    sourceKind: 'placeholder' as const,
    sourceByteHash: doc.sourceByteHash ?? null,
    width: doc.width,
    height: doc.height,
    witness,
  };
}

/**
 * Order-independent digest over each photo's stored content identity (snapshot head/provenance, handle file bytes,
 * and target source witnesses) rather than filenames or display thumbnails. Reads one file at a time, and hashes
 * large target lists in blocks so the outer digest stays within the canonical JSON budget.
 */
async function computePhotoSetDigest(
  projectId: string,
  scope: Awaited<ReturnType<typeof readProjectMethodPlan>>['scope'],
  learningDocs: readonly LibraryDocumentRef[],
  assertActive: () => void,
): Promise<string> {
  const targetById = new Map<string, MethodSampleWitness>();
  const targetDigests: string[] = [];
  for (const target of scope.targets) {
    assertActive();
    const witness = projectMethodSource(target);
    targetById.set(target.documentRefId, witness);
    targetDigests.push(await sha256Text(methodJobJson({ id: target.documentRefId, source: witness })));
  }
  targetDigests.sort();

  const learningDigests: string[] = [];
  for (const doc of learningDocs) {
    assertActive();
    const identity = await storedPhotoContentIdentity(doc, targetById.get(doc.id));
    learningDigests.push(await sha256Text(methodJobJson(identity)));
  }
  learningDigests.sort();

  // Keep the hash of existing smaller jobs stable so their cached mark set still matches on resume.
  if (scope.targets.length <= PROJECT_METHOD_APPLY_CHUNK_SIZE) {
    return sha256Text(methodJobJson({ projectId, targets: targetDigests, learningDocuments: learningDigests }));
  }
  const targetChunks: string[] = [];
  for (let start = 0; start < targetDigests.length;) {
    const end = projectMethodChunkEnd(start, targetDigests.length);
    targetChunks.push(await sha256Text(methodJobJson(targetDigests.slice(start, end))));
    start = end;
  }
  return sha256Text(methodJobJson({
    projectId,
    targetChunks,
    learningDocuments: learningDigests,
  }));
}
export async function runProjectMethodJob(job: AutomationJobRecord, fence: AutomationJobFence, database: AutomationJobsDatabase,
  ports: ProjectMethodExecutionPorts, getProject: (id: string) => Promise<LibraryProject | null>, guard: AutomationRunGuard,
  progress?: { readonly signal: AbortSignal; readonly onProgress: () => void }): Promise<void> {
  markProjectMethodTiming('prepare.start');
  const parsed = await readProjectMethodPlan(job.plan);
  const { scope, version, proof, projectId } = parsed;
  // Each staged photo checks its candidate against this parse and proves the stored plan equal to it in its transaction.
  const runPlan = { plan: job.plan, parsed };
  try {
    await requireCurrentProjectLook(version);
  } catch (error) {
    // A run with any prior attempt under an earlier editor version cannot resume with mismatched capabilities,
    // even if interrupted before the first photo settled, while already-kept photos stay untouched.
    const hadPriorAttempt = job.attempts.some(
      attempt => attempt.fencingEpoch !== fence.fencingEpoch || attempt.endedAt !== null,
    );
    if (hadPriorAttempt && error instanceof Error && error.message === COPY.staleLook) {
      throw new Error(COPY.staleRun);
    }
    throw error;
  }
  // The browser port may download model weights. Offline jobs use the installed runner's own subject finder.
  const subjectEvidence = scope.offlineOnly ? undefined : scope.browserOnly ? ports.browserSubjectEvidence : ports.subjectEvidence;
  let fresh = (await measureProjectMethodTiming('prepare.job-read', () => database.load(job.id))).job;
  if (!fresh || fresh.status !== 'running') throw new Error(COPY.leaseUnavailable);
  const ledger = await database.listItems(job.id);
  const candidateBytes = ledger.items.reduce((sum, item) => sum + (item.methodResult?.storageBytes ?? 0), 0);
  if ((fresh.batchSummary?.candidateStorageBytes !== undefined && fresh.batchSummary.candidateStorageBytes !== candidateBytes)
    || ledger.corruptCount || ledger.items.length !== scope.targets.length || !fresh.batchSummary || fresh.batchSummary.resumeSafety !== 'safe'
    || ledger.items.some((item, i) => (item.status === 'succeeded' && !item.methodResult) || item.ordinal !== i || item.documentRefId !== scope.targets[i]?.documentRefId
      || (i < fresh!.batchSummary!.nextOrdinal ? !['succeeded', 'skipped'].includes(item.status) : item.status !== 'pending'))) throw new Error(COPY.ledgerCheck);
  if (fresh.steps[0]?.status === 'pending') fresh = requireWrite(await database.updateStep(job.id, fence, 'run-batch', { status: 'running' }));
  // Restore any durable run-level mark-learning outcome before touching any photo.
  const recordedOutcome = fresh.methodMarkLearning;
  let markCheckError: string | null = recordedOutcome?.status === 'failed' ? recordedOutcome.error : null;
  if (markCheckError === null && !recordedOutcome) {
    for (const item of ledger.items) {
      if (item.status === 'skipped' && item.skipReason === COPY.markCheckFailed) {
        markCheckError = COPY.markCheckFailed;
        break;
      }
      if (item.methodFailureJson) {
        try {
          const parsed = JSON.parse(item.methodFailureJson) as { failures?: readonly string[] };
          if (Array.isArray(parsed.failures) && parsed.failures.includes('mark-check-failed')) {
            markCheckError = COPY.markCheckFailed;
            break;
          }
        } catch {
          // Ignore malformed failure JSON when inspecting prior items.
        }
      }
    }
  }
  // Persist the run's mark-learning outcome before any photo is processed so pause/resume never drops protection.
  let learnedMarkSet: BrandMarkSet | null | undefined;
  let photoSetDigest = recordedOutcome?.photoSetDigest ?? NONE_MARK_SET_DIGEST;
  if (ports.learnBrandMarks && version.definition.schema === 'general-image-method-v6'
    && fresh.batchSummary && fresh.batchSummary.nextOrdinal < scope.targets.length) {
    await guard.checkpoint?.(); guard.assertActive();
    const project = await getProject(projectId);
    guard.assertActive();
    const learningDocs = resolveMarkLearningDocuments(project, scope);
    photoSetDigest = await measureProjectMethodTiming('prepare.photo-set-digest', () => computePhotoSetDigest(projectId, scope, learningDocs, () => guard.assertActive()));
    guard.assertActive();
    if (markCheckError !== null) {
      // Ensure any previously staged candidates are withdrawn and the failure is latched durably.
      const hasStaged = ledger.items.some(item => item.status === 'succeeded');
      if (hasStaged || recordedOutcome?.status !== 'failed') {
        fresh = requireWrite(await database.failProjectMethodMarkLearning(
          job.id, fence, photoSetDigest, markCheckError, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON,
        ));
      }
    } else if (project) {
      const learningProject: LibraryProject = learningDocs.length === project.documents.length
        && learningDocs.every((doc, idx) => doc === project.documents[idx])
        ? project
        : { ...project, documents: [...learningDocs] };
      const recordedOk = recordedOutcome?.status === 'ok' ? recordedOutcome : null;
      const samePhotoSet = recordedOk !== null && recordedOk.photoSetDigest === photoSetDigest;
      const cacheKey = recordedOk ? `${job.id}:${photoSetDigest}:${recordedOk.markSetDigest}` : '';
      let restored = false;
      if (samePhotoSet && recordedOk.markSetDigest === NONE_MARK_SET_DIGEST) {
        learnedMarkSet = null;
        restored = true;
      } else if (samePhotoSet && learnedMarkSetCache.has(cacheKey)) {
        learnedMarkSet = learnedMarkSetCache.get(cacheKey);
        restored = true;
      } else if (samePhotoSet) {
        const persistedJson = await database.readProjectMethodMarkSetJson(job.id);
        guard.assertActive();
        if (persistedJson !== null) {
          const parsed = deserializeBrandMarkSet(persistedJson);
          if (parsed) {
            learnedMarkSet = parsed;
            rememberLearnedMarkSet(cacheKey, parsed);
            restored = true;
          }
        }
      }
      if (restored && scope.provedWithLearnedMarks && (!learnedMarkSet || learnedMarkSet.templates.length === 0)) {
        markCheckError = 'No shared logo was found for a look proved with a logo';
        learnedMarkSet = undefined;
        fresh = requireWrite(await database.failProjectMethodMarkLearning(
          job.id, fence, photoSetDigest, markCheckError, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON,
        ));
      } else if (!restored) {
        let learnedOk = false;
        try {
          learnedMarkSet = await measureProjectMethodTiming('prepare.mark-learning',
            () => ports.learnBrandMarks!(learningProject, version.definition, photoSetDigest, guard.signal));
          guard.assertActive();
          learnedOk = true;
        } catch (error) {
          guard.assertActive();
          markCheckError = formatMarkCheckError(error);
          fresh = requireWrite(await database.failProjectMethodMarkLearning(
            job.id, fence, photoSetDigest, markCheckError, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON,
          ));
        }
        if (learnedOk) {
          if (scope.provedWithLearnedMarks && (!learnedMarkSet || learnedMarkSet.templates.length === 0)) {
            // A look proved with a learned corner logo must never silently run against an empty mark set.
            markCheckError = 'No shared logo was found for a look proved with a logo';
            learnedMarkSet = undefined;
            fresh = requireWrite(await database.failProjectMethodMarkLearning(
              job.id, fence, photoSetDigest, markCheckError, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON,
            ));
          } else {
            const markSetJson = learnedMarkSet ? serializeBrandMarkSet(learnedMarkSet) : null;
            const markSetDigest = markSetJson !== null ? await sha256Text(markSetJson) : NONE_MARK_SET_DIGEST;
            if (samePhotoSet && markSetDigest !== recordedOk.markSetDigest) {
              // An unchanged photo set must reproduce the exact recorded learned-set digest; mismatch fails the run.
              markCheckError = 'Learned marks did not match the recorded set digest on resume';
              learnedMarkSet = undefined;
              fresh = requireWrite(await database.failProjectMethodMarkLearning(
                job.id, fence, photoSetDigest, markCheckError, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON,
              ));
            } else {
              const discardStaged = recordedOk !== null && recordedOk.markSetDigest !== markSetDigest;
              fresh = requireWrite(await database.recordProjectMethodMarkLearning(
                job.id, fence, { status: 'ok', photoSetDigest, markSetDigest }, discardStaged, markSetJson,
              ));
              rememberLearnedMarkSet(`${job.id}:${photoSetDigest}:${markSetDigest}`, learnedMarkSet ?? null);
            }
          }
        }
      }
    }
  }
  const startOrdinal = fresh.batchSummary?.nextOrdinal ?? 0;
  const boundCapabilities = version.definition.schema === 'general-image-method-v6'
    ? (version.definition.artifact.capabilities ?? []).filter(isMethodCapabilityBindingEnabled)
    : [];
  let capabilitySessions: ReadonlyMap<string, LocalMethodCapabilitySessionHandle> = new Map();
  let firstReady = false;
  // Shadow notes are written only while this run is open and its lease is live; closed when the run leaves this block.
  const contextNotesGate = { open: true };
  const contextNotesAllowed = () => {
    if (!contextNotesGate.open) return false;
    try { guard.assertActive(); return true; } catch { return false; }
  };
  try {
    if (boundCapabilities.length > 0 && startOrdinal < scope.targets.length && markCheckError === null) {
      const openSandbox = await resolveBrowserCapabilitySandboxFactory(ports.openCapabilitySandbox);
      if (openSandbox) {
        let setRasters: Awaited<ReturnType<typeof buildCapabilitySetRasters>> = null;
        if (boundCapabilities.some(binding => binding.inputKind === 'photo-and-set-summary')) {
          const projectForSet = await getProject(projectId);
          guard.assertActive();
          if (projectForSet) {
            // Set summaries are computed over the whole project photo set so scoped/retry runs keep full-set consensus.
            setRasters = await buildCapabilitySetRasters(
              projectMethodPhotos(projectForSet),
              doc => ports.readSource(projectForSet, doc.id),
              () => guard.assertActive(),
            );
          }
        }
        // Open exactly one sandbox session per capability for the entire batch job; closed in `finally`.
        const opened = await openMethodCapabilitySessions(boundCapabilities, {
          openSandbox,
          setRasters,
          assertActive: () => guard.assertActive(),
        });
        capabilitySessions = opened.sessions;
      }
    }
    const effectiveMarkSet = learnedMarkSet
      ?? (ports.learnBrandMarks && version.definition.schema === 'general-image-method-v6'
        ? { photos: 0, distinctPhotos: 0, templates: [] } : null);
    // Shadow context: started once, before the first photo, on whichever path runs the photos.
    const contextNotes = ports.contextShadow && startOrdinal < scope.targets.length && markCheckError === null
      ? startProjectMethodContextNotes(ports, { projectId, lookId: job.plan.recipeId, jobId: job.id }, contextNotesAllowed) : null;
    const browserWorker = ports.browserWorker;
    if (browserWorker && typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined'
      && (markCheckError !== null || boundCapabilities.every(binding => capabilitySessions.has(binding.capabilityId)))) {
      const { applyProjectMethodItems } = await import('./projectMethodApplyParallel');
      const outcome = await applyProjectMethodItems({ parsed, job: fresh, fence, database, readProject: getProject, browserWorker,
        capabilitySessions, effectiveMarkSet, photoSetDigest, markCheckError, guard, workerSignal: progress?.signal, onProgress: progress?.onProgress,
        ...(contextNotes ? { contextNotes } : {}) });
      if (outcome.hold) await recordStorageHold(database, job.id, fence, outcome.hold);
      if (outcome.stopped) return;
      markCheckError = outcome.markCheckError;
    } else {
      const capabilityRunOptions = capabilitySessions.size > 0 ? { capabilitySessions } : undefined;
      for (let ordinal = startOrdinal; ordinal < scope.targets.length; ordinal++) {
        await guard.checkpoint?.(); guard.assertActive();
        fresh = (await measureProjectMethodTiming('prepare.job-read', () => database.load(job.id))).job;
        if (!fresh || fresh.status !== 'running') throw new Error(COPY.leaseUnavailable);
        if (fresh.control.kind === 'pause') { requireWrite(await database.transition(job.id, fence, { status: 'paused' })); return; }
        if (fresh.control.kind === 'cancel') { requireWrite(await database.finalizeProjectBatchCancellation(job.id, fence, COPY.cancelled)); return; }
        requireWrite(await measureProjectMethodTiming('prepare.claim', () => database.beginItem(job.id, fence, ordinal)));
        if (ordinal === startOrdinal) markProjectMethodTiming('prepare.first-progress');
        if (markCheckError !== null) {
          requireWrite(await database.skipItem(job.id, fence, ordinal, COPY.markCheckFailed, true, MARK_CHECK_FAILED_JSON));
          continue;
        }
        const target = scope.targets[ordinal]!;
        let prepared: PreparedProjectMethodItem = { kind: 'skip', reason: COPY.unavailableSource };
        let photoContext = null as PhotoContextInput | null;
        try {
          const project = await measureProjectMethodTiming('prepare.head-read', () => getProject(projectId));
          if (!projectMethodTargetCurrent(project, scope, target)) prepared = { kind: 'skip', reason: COPY.staleSource };
          else {
            const source = await measureProjectMethodTiming('prepare.source-read', () => ports.readSource(project!, target.documentRefId));
            const expected = projectMethodSource(target);
            const readClassical = ports.projectPhotoPrepReader?.(project!, target.documentRefId, source, expected, guard.signal);
            const runOptions = readClassical ? { ...capabilityRunOptions, readClassical } : capabilityRunOptions;
            prepared = await prepareProjectMethodItem({ source, expected, definition: version.definition,
              parameters: proof.parameters, markSet: effectiveMarkSet, assertActive: () => guard.assertActive(), runOptions,
              ...(subjectEvidence ? {
                subjectEvidence: (photo: LocalMethodSource) => runOptions
                  ? subjectEvidence(version.definition, photo, guard.signal, runOptions)
                  : subjectEvidence(version.definition, photo, guard.signal),
              } : {}),
              ...(contextNotes ? { onPhotoContext: (context: PhotoContextInput) => { photoContext = context; } } : {}),
            });
          }
        } catch { guard.assertActive(); }
        await guard.checkpoint?.(); guard.assertActive();
        if (prepared.kind === 'mark-error') {
          markCheckError = prepared.error;
          fresh = requireWrite(await database.failProjectMethodMarkLearning(
            job.id, fence, photoSetDigest, markCheckError, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON,
          ));
          continue;
        }
        if (prepared.kind === 'skip') {
          requireWrite(await database.skipItem(job.id, fence, ordinal, prepared.reason, true, prepared.failureJson));
          contextNotes?.held(ordinal, photoContext);
          continue;
        }
        const { result } = prepared;
        let record: Awaited<ReturnType<typeof createMethodCandidateRecord>>;
        try { record = await measureProjectMethodTiming('prepare.pack-candidate',
          () => createMethodCandidateRecord(job.id, ordinal, result, undefined, projectMethodTargetHead(target))); }
        catch { requireWrite(await database.skipItem(job.id, fence, ordinal, COPY.storageRefused, true)); continue; }
        try {
          const stored = await measureProjectMethodTiming('prepare.stage', () => database.stageMethodCandidate(job.id, fence, record, runPlan));
          if (stored.status === 'storage-full') {
            const ownBytes = (await database.load(job.id)).job?.batchSummary?.candidateStorageBytes;
            // As on the worker path: a pause helps only when removing other runs' results would make room.
            if (stored.heldByOtherJobs > 0 && ownBytes !== undefined
              && ownBytes + stored.neededBytes <= PREPARED_RESULTS_LIMIT_BYTES) {
              await holdSerialRunForStorage(database, job.id, fence, { kind: 'storage-full', ordinal,
                reason: COPY.storageLimit(stored.heldByOtherJobs), heldByOtherJobs: stored.heldByOtherJobs, neededBytes: stored.neededBytes });
              return;
            }
            requireWrite(await database.skipItem(job.id, fence, ordinal, COPY.storageLimit(stored.heldByOtherJobs), true));
          }
          else if (stored.status === 'invalid-transition') requireWrite(await database.skipItem(job.id, fence, ordinal, COPY.storageRefused, true));
          else {
            requireWrite(stored);
            contextNotes?.released(ordinal, photoContext);
            if (!firstReady) {
              firstReady = true;
              markProjectMethodTiming('prepare.first-ready');
            }
          }
        } catch (error) {
          if (error instanceof StorageFullError) {
            // The device itself is full. If even the pause cannot be written, the run fails with the storage error.
            try {
              await holdSerialRunForStorage(database, job.id, fence, { kind: 'storage-full', ordinal, reason: error.message,
                heldByOtherJobs: null, neededBytes: error.requiredBytes ?? null });
            } catch { throw error; }
            return;
          }
          // A rejected storage promise can have committed. Preserve uncertainty; never recompute it on resume.
          await database.markItemUncertain(job.id, fence, ordinal, COPY.uncertainStorage);
          throw error;
        }
      }
    }
    // The notes reach storage before the run's terminal write (bounded, so a stuck source never holds the run).
    await contextNotes?.settle();
  } finally {
    contextNotesGate.open = false;
    await closeMethodCapabilitySessions(capabilitySessions);
  }
  fresh = (await database.load(job.id)).job;
  if (!fresh?.batchSummary) throw new Error(COPY.summaryUnavailable);
  if (fresh.control.kind === 'pause') { requireWrite(await database.transition(job.id, fence, { status: 'paused' })); return; }
  if (fresh.control.kind === 'cancel') { requireWrite(await database.finalizeProjectBatchCancellation(job.id, fence, COPY.cancelled)); return; }
  if (fresh.steps[0]?.status === 'running') requireWrite(await database.updateStep(job.id, fence, 'run-batch', { status: 'succeeded' }));
  if (fresh.steps[1]?.status === 'pending') requireWrite(await database.updateStep(job.id, fence, 'record-report', { status: 'running' }));
  const baseSummary = automationJobPhotoCountsLabel(fresh.batchSummary, 'prepared');
  const markNote = markCheckError ? `${COPY.markCheckFailed} (${markCheckError})` : null;
  requireWrite(await database.appendArtifact(job.id, fence, { kind: 'report', id: `report:${job.id}`, name: COPY.reportName,
    summary: markNote ? `${baseSummary} ${markNote}` : baseSummary, metrics: { processed: fresh.batchSummary.processed,
      skipped: fresh.batchSummary.skipped, exported: 0, ...(markNote ? { skippedReasons: [markNote.slice(0, 320)] } : {}) }, createdAt: Date.now() }));
  requireWrite(await database.updateStep(job.id, fence, 'record-report', { status: 'succeeded' }));
  requireWrite(await database.transition(job.id, fence, { status: 'succeeded' }));
  markProjectMethodTiming('prepare.complete');
}
