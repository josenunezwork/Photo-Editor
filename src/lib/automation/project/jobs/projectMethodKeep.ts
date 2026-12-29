import { matchesProjectPhotoHead, photoReplacementEpoch, type ProjectPhotoConflictOrigin } from '@/lib/library/projectPhotoHead';
import { withProjectPhotoWrite, type ProjectPhotoWriteRefusal } from '@/lib/library/projectPhotoOpenLock';
import { anotherProjectTabDetected } from '@/lib/library/libraryNotifications';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { MAX_PROJECT_METHOD_RUN_TARGETS, projectMethodResultSize, projectMethodSource } from './projectMethodTypes';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { createProjectMethodReader, readProjectMethods } from '@/lib/automation/generalImage/methodLibrary';
import { lookHasUnreadableVersion } from '@/lib/automation/generalImage/methodUnavailable';
import { smallerLocalMethodCanvas } from '@/lib/automation/generalImage/methodLocalFraming';
import type { LocalMethodReceipt } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodDefinition, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { digestGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import type { AutomationJobsDatabase } from './database';
import type { MethodJournalWrite } from './projectMethodStorage';
import type { ProjectMethodExecutionPorts } from './projectMethodExecutor';
import type { MaterializedProjectMethodCandidate, ProjectMethodCandidateRecord, ProjectMethodKeepJournal, ProjectMethodPublicationReceipt, ProjectMethodRekeepEditorRefusal, ProjectMethodScope, ProjectMethodTarget } from './projectMethodTypes';
import { decodeProjectMethodKeep, ProjectMethodEditorConflictError, ProjectMethodNotPublishedError } from './projectMethodTypes';
import { methodCapabilityBindingsSuperseded, methodJobJson, projectMethodTargetCurrent, projectMethodTargetHead, readProjectMethodPlan, requireCurrentProjectLook, sameProjectMethodSourceHead } from './projectMethodPlan';
import type { AutomationJobItem, AutomationJobPlan, AutomationJobRecord } from './types';
import type { GeneralImageMethodRecipeArtifact } from '@/lib/automation/generalImage/methodRecipeTypes';
import { projectMethodFolderSource, sameProjectMethodFolderWitness } from './projectMethodSourceReader';
import { materializeProjectMethodCandidate, validateMethodCandidate, type ProjectMethodMaterialization } from './projectMethodCandidate';
import { markProjectMethodTiming, measureProjectMethodTiming } from './projectMethodTiming';
import type { AuthoritativeSavedProjectDocumentSnapshot, PreparedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { ProjectMethodReviewRasters } from './projectMethodReviewRasters';
import { STORAGE_FULL_OPERATION, StorageFullError, storageFullErrorFor } from '@/lib/platform/storageFullCopy';
import type { ProjectMethodPublicationData } from './projectMethodLibrary';

export interface ProjectMethodPublicationAuthority {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly target: ProjectMethodTarget;
  readonly operationId: string;
  readonly undoneOperationId?: string;
  readonly rasterPayloadDigest?: string;
  /** Rechecked synchronously in the Library transaction immediately before the head changes. */
  readonly assertCurrent: (project: LibraryProject) => boolean;
}
export interface ProjectMethodPublicationRequest extends ProjectMethodPublicationAuthority {
  readonly candidate: ProjectMethodCandidateRecord;
}

export interface PreparedProjectMethodKeep {
  readonly jobId: string;
  readonly ordinal: number;
  readonly candidateId: string;
  readonly payloadDigest: string;
  readonly rasterPayloadDigest?: string;
  readonly snapshot: PreparedProjectDocumentSnapshot;
  readonly originalSnapshot?: PreparedProjectDocumentSnapshot;
  readonly thumbnail: string | null;
  readonly ref: LibraryDocumentRef;
  readonly priorThumbnail?: string;
  readonly staged?: ProjectMethodStagedSnapshot;
}

export interface ProjectMethodStagedSnapshot {
  readonly capacity: Promise<ProjectMethodKeepRefusal | null>;
  take(): Promise<{
    readonly result: AuthoritativeSavedProjectDocumentSnapshot;
    readonly original: AuthoritativeSavedProjectDocumentSnapshot | null;
  } | null>;
  discard(): Promise<void>;
}

export interface ProjectMethodPreparedPublication {
  readonly receipt: ProjectMethodPublicationReceipt;
  readonly project: LibraryProject;
}

export type StartPreparedProjectMethodKeep = (publication?: ProjectMethodPublicationData) => Promise<boolean>;

interface ProjectMethodKeepPreparation {
  readonly lookahead?: number;
  takeNext(remaining: ReadonlySet<number>): Promise<{ index: number; result: PreparedProjectMethodKeep | null }>;
  release?(index: number): void | Promise<void>;
  dispose(): void | Promise<void>;
}

export interface ProjectMethodUndoRequest {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly documentRefId: string;
  readonly receipt: ProjectMethodPublicationReceipt;
  readonly reportStorageRefusal?: (detail: string) => void;
  /** The job's plan target: a linked photo is relinked on Undo only when its file still holds the bytes it witnessed. */
  readonly target?: ProjectMethodTarget;
}
export type ProjectMethodUndoRefusal = 'edited' | 'close-editor' | 'unavailable' | 'storage-refused' | 'undo-storage' | 'editor-check' | ProjectPhotoWriteRefusal;
export type ProjectMethodUndoOutcome = 'undone' | 'uncertain' | 'journal-check' | ProjectMethodUndoRefusal;
export interface ProjectMethodKeepPorts extends ProjectMethodExecutionPorts {
  readonly database: AutomationJobsDatabase;
  readonly getProject: (projectId: string) => Promise<LibraryProject | null>;
  readonly onStorageRefusal?: (ordinal: number, message: string) => void;
  /** The Library adapter commits the terminal journal with the photo head. */
  readonly durableLibraryJournal?: true;
  /** One resource History command and one guarded Library version for this exact detached candidate. */
  readonly publish: (request: ProjectMethodPublicationRequest, start: () => Promise<boolean>) => Promise<ProjectMethodPublicationReceipt>;
  readonly prepareKeep?: (jobId: string, ordinals: readonly number[], project: LibraryProject,
    plan: Awaited<ReturnType<typeof readProjectMethodPlan>>, signal?: AbortSignal,
    reviewRasters?: ProjectMethodReviewRasters) => ProjectMethodKeepPreparation | null;
  /** Returns null when an opened editor tab must take the live History route. */
  readonly publishPrepared?: (request: ProjectMethodPublicationAuthority, project: LibraryProject,
    prepared: PreparedProjectMethodKeep, start: StartPreparedProjectMethodKeep,
    enterPublication?: () => Promise<boolean>) => Promise<ProjectMethodPreparedPublication | null>;
  /** Starts the journal only after tab activation and isolation, and restores only if the journal accepts the intent. */
  readonly undo: (request: ProjectMethodUndoRequest, start: () => Promise<boolean>) => Promise<boolean | ProjectMethodUndoRefusal>;
  /**
   * Read-only check before decoding/reopening a photo or writing an intent.
   */
  readonly refusePublication?: (project: LibraryProject, target: ProjectMethodTarget,
    profile: GeneralImageMethodRecipeArtifact['targetProfile'], requireKnownCapacity: boolean) => Promise<ProjectMethodKeepRefusal | null>;
  /** The browser replays detached raster checks in the Apply worker pool. */
  readonly materializeCandidate?: (plan: AutomationJobPlan, candidate: ProjectMethodCandidateRecord) => Promise<ProjectMethodMaterialization>;
  readonly reviewRasters?: ProjectMethodReviewRasters;
  /** Optional override for the installed capability runtime digest (defaults to the installed manifest). */
  readonly expectedCapabilityRuntimeDigest?: string;
  /**
   * Optional reader for the project's latest saved version of a look. Keep refuses (`stale-look`) a draft whose version
   * is older than it with other content (a rename alone excepted), or whose capability proofs it supersedes.
   */
  readonly currentLookVersion?: (projectId: string, methodId: string) => Promise<GeneralImageMethodVersion | null>;
  /** Told which check refused a draft as `stale-look`, so the person can be given the matching reason. */
  readonly onStaleLook?: (ordinal: number, reason: ProjectMethodStaleLookReason) => void;
}
/**
 * Why Keep answered `stale-look`: the installed editor no longer runs the draft's look version, the person saved
 * other content for that look after the draft was made (or changed its added parts), or the saved looks could not
 * be read. The outcome stays one value so every existing caller still refuses; this only names the cause.
 */
export type ProjectMethodStaleLookReason = 'editor-updated' | 'look-changed' | 'look-unreadable';
export type ProjectMethodKeepRefusal = 'cannot-open' | 'keep-storage' | 'versions-full' | 'keep-check-unavailable';
export type ProjectMethodKeepOutcome = ProjectMethodKeepRefusal | ProjectMethodRekeepEditorRefusal | 'kept' | 'already-kept' | 'stale-source' | 'stale-look' | 'storage-refused' | 'unavailable' | 'uncertain' | 'not-kept' | 'full-size-check-failed' | ProjectPhotoWriteRefusal
  | `editor-conflict-${ProjectPhotoConflictOrigin}`;

/**
 * Rereads the photo's original and compares it with the run's witness. A desktop folder link is read from `current`
 * (the project as it is now, when given) and must still name the same grant and path as in `project`; its
 * lastModified is the read time, so only its size, bytes and pixels are compared. Handles and snapshots compare the
 * whole witness, as before.
 */
export async function projectMethodSourceMatches(project: LibraryProject, target: ProjectMethodTarget,
  readSource: ProjectMethodExecutionPorts['readSource'], current?: () => Promise<LibraryProject | null>): Promise<boolean> {
  const witness = projectMethodSource(target);
  const folder = projectMethodFolderSource(project, target.documentRefId);
  if (folder) {
    const latest = current ? await current() : project;
    const link = projectMethodFolderSource(latest, target.documentRefId);
    const read = latest && link ? await methodSampleWitness(witness.id, await readSource(latest, target.documentRefId)) : null;
    return sameProjectMethodFolderWitness(witness, read, folder, link);
  }
  return methodJobJson(await methodSampleWitness(witness.id, await readSource(project, target.documentRefId))) === methodJobJson(witness);
}

export async function checkUndoneProjectMethodSource(project: LibraryProject | null, scope: ProjectMethodScope, target: ProjectMethodTarget,
  readSource: ProjectMethodExecutionPorts['readSource']): Promise<'stale-source' | 'storage-refused' | null> {
  if (!project || !projectMethodTargetCurrent(project, scope, target)) return 'stale-source';
  try { return await projectMethodSourceMatches(project, target, readSource) ? null : 'stale-source'; }
  catch { return 'storage-refused'; }
}

function projectMethodPlanReader(timing?: 'keep.plan'): typeof readProjectMethodPlan {
  let validated: { key: string; value: Awaited<ReturnType<typeof readProjectMethodPlan>> } | undefined;
  return async plan => {
    // Restored rows and new claims are still read live; only the identical frozen plan may reuse validation.
    const key = JSON.stringify(plan);
    if (validated?.key === key) return validated.value;
    const value = timing ? await measureProjectMethodTiming(timing, () => readProjectMethodPlan(plan)) : await readProjectMethodPlan(plan);
    validated = { key, value };
    return value;
  };
}

const canKeepJob = (job: AutomationJobRecord | null) =>
  job && !job.lease && ['succeeded', 'interrupted', 'failed', 'cancelled', 'paused'].includes(job.status) ? job : null;

/** Called only by explicit Keep. Outcomes index the original selection, with gaps for photos skipped by Stop. */
export type ProjectMethodKeepSelection = 'card' | 'ready-only' | { readonly undoneOperations: ReadonlyMap<number, string> };

export async function keepProjectMethodResults(jobId: string, ordinals: readonly number[], ports: ProjectMethodKeepPorts,
  onResult?: (ordinal: number, outcome: ProjectMethodKeepOutcome, done: number) => Promise<void>,
  mode: ProjectMethodKeepSelection = 'card',
  stop?: (() => boolean) | AbortSignal,
  onProgress?: (done: number) => void): Promise<(ProjectMethodKeepOutcome | undefined)[]> {
  const selected = [...ordinals];
  const selection = typeof mode === 'object' ? { undoneOperations: new Map(mode.undoneOperations) } : mode;
  if (!selected.length || selected.length > MAX_PROJECT_METHOD_RUN_TARGETS
    || selected.some(n => !Number.isSafeInteger(n) || n < 0) || new Set(selected).size !== selected.length) return ['unavailable'];
  markProjectMethodTiming('keep.start');
  const outcomes: (ProjectMethodKeepOutcome | undefined)[] = [];
  const loadPlan = projectMethodPlanReader('keep.plan');
  const signal = typeof stop === 'function' ? undefined : stop;
  const stopping = typeof stop === 'function' ? stop : () => signal?.aborted === true;
  ports.reviewRasters?.beginKeep(selected);
  let preparation: ProjectMethodKeepPreparation | null = null;
  let preparationPlan: Awaited<ReturnType<typeof readProjectMethodPlan>> | null = null;
  if (ports.prepareKeep && ports.publishPrepared && !stopping()) {
    try {
      const job = canKeepJob((await ports.database.load(jobId)).job);
      if (job) {
        preparationPlan = await loadPlan(job.plan);
        const project = await ports.getProject(preparationPlan.projectId);
        if (project && !stopping()) preparation = ports.prepareKeep(jobId, selected, project, preparationPlan, signal, ports.reviewRasters);
      }
    } catch { /* Fall back before any publication if the worker cannot be prepared. */ }
  }
  const checkedLooks = new WeakMap<GeneralImageMethodVersion, Promise<void>>();
  const renameChecks = new Map<string, Promise<boolean>>();
  let pool: import('./projectMethodBatchPool').ProjectMethodBatchPool | undefined;
  // Only a write the device refused ends the rest: one photo too large to keep says nothing about the next.
  let storageStopped = false;
  const keepPorts: ActiveProjectMethodKeepPorts = {
    ...ports,
    onStorageRefusal: (ordinal, message) => { storageStopped = true; ports.onStorageRefusal?.(ordinal, message); },
    readSavedLooks: preparation?.lookahead ? createProjectMethodReader() : readProjectMethods,
    onlyRenamed: (earlier, later) => {
      // A digest names one verified definition, so one comparison serves every photo of this Keep.
      const key = `${earlier.contentDigest}:${later.contentDigest}`;
      let checked = renameChecks.get(key);
      if (!checked) renameChecks.set(key, checked = savedLookOnlyRenamed(earlier, later));
      return checked;
    },
    materializeCandidate: ports.materializeCandidate ?? (async (plan, candidate) => {
      if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return materializeProjectMethodCandidate(plan, candidate);
      const { ProjectMethodBatchPool } = await import('./projectMethodBatchPool');
      pool ??= new ProjectMethodBatchPool(1);
      try {
        return await pool.materialize(plan, candidate, signal);
      } catch {
        pool.dispose();
        pool = undefined;
        if (stopping()) return { kind: 'unavailable' };
        // The failed worker may have taken ownership of the buffers. Re-read the same detached draft.
        const restored = await ports.database.readMethodCandidate(candidate.jobId, candidate.ordinal);
        return restored && restored.payloadDigest === candidate.payloadDigest
          ? materializeProjectMethodCandidate(plan, restored) : { kind: 'unavailable' };
      }
    }),
  };
  const checkLook = (version: GeneralImageMethodVersion) => {
    const checked = checkedLooks.get(version);
    if (checked) return checked;
    const pending = measureProjectMethodTiming('keep.catalog-check', () => requireCurrentProjectLook(version,
      ports.expectedCapabilityRuntimeDigest ? { capabilityRuntimeDigest: ports.expectedCapabilityRuntimeDigest } : undefined));
    checkedLooks.set(version, pending);
    return pending;
  };
  let firstCommitted = false;
  let done = 0;
  const keepStopping = () => stopping() || storageStopped;
  const remaining = new Set(selected.keys());
  const batch = !ports.durableLibraryJournal && onProgress && selected.length > 1
    ? createProjectMethodJournalBatch(jobId, ports.database, 'keep.journal-commit', keepPorts.onStorageRefusal) : null;
  const tried: number[] = [];
  let refused: ReadonlySet<number> | undefined;
  const pending = new Set<Promise<void>>();
  let tail = Promise.resolve();
  let failed: { error: unknown } | undefined;
  try {
    while (remaining.size) {
      if (pending.size >= (preparation?.lookahead ?? 1)) await Promise.race(pending);
      if (keepStopping() || failed) break;
      const { index, result: detached } = preparation ? await preparation.takeNext(remaining)
        : { index: remaining.values().next().value!, result: null };
      // An editor-path photo owns the live renderer. Finish any detached publications before opening it.
      if (!detached) await tail;
      if (keepStopping() || failed) break;
      remaining.delete(index);
      const ordinal = selected[index]!;
      const previous = tail;
      let admitted = pending.size === 0;
      const enterPublication = async () => {
        if (!admitted) await measureProjectMethodTiming('keep.publication-turn', () => previous, ordinal);
        if (keepStopping() || failed) return false;
        admitted = true;
        return true;
      };
      const run = async () => {
        try {
          const attempt = (settle?: DeferJournalSettlement) => keepOne(jobId, ordinal, keepPorts, selection, loadPlan, checkLook, keepStopping,
            detached && preparationPlan ? { detached, plan: preparationPlan } : undefined, settle, enterPublication);
          const outcome = batch ? await batch.run(ordinal, attempt)
            : await withMethodKeepItem(jobId, ordinal, 'action', 'editor-busy' as const, attempt);
          await previous;
          if (!admitted && (keepStopping() || failed)) return;
          outcomes[index] = outcome;
          done++;
          if (outcome === 'kept' && !firstCommitted) {
            firstCommitted = true;
            markProjectMethodTiming('keep.first-committed');
          }
          if (batch) tried.push(index);
          else await onResult?.(ordinal, outcome, done);
          onProgress?.(done);
        } finally {
          ports.reviewRasters?.release(ordinal);
          await preparation?.release?.(index);
        }
      };
      const task = run().catch(error => { failed ??= { error }; }).finally(() => { pending.delete(task); });
      pending.add(task);
      tail = task;
      if (!detached) await task;
    }
  } finally {
    await Promise.all(pending);
    try { refused = await batch?.flush(); }
    finally {
      pool?.dispose();
      await preparation?.dispose();
    }
  }
  if (failed) throw failed.error;
  for (const [position, index] of tried.entries()) {
    const ordinal = selected[index]!;
    if (refused?.has(ordinal)) outcomes[index] = 'uncertain';
    await onResult?.(ordinal, outcomes[index]!, position + 1);
  }
  markProjectMethodTiming('keep.complete');
  return outcomes;
}
type ActiveProjectMethodKeepPorts = ProjectMethodKeepPorts & Required<Pick<ProjectMethodKeepPorts, 'materializeCandidate'>> & {
  readonly readSavedLooks: typeof readProjectMethods;
  readonly onlyRenamed: (earlier: GeneralImageMethodVersion, later: GeneralImageMethodVersion) => Promise<boolean>;
};

/**
 * A saved version's digest covers its name, and a hand-built look also copies the name into its recipe's name, so a
 * rename alone is a newer version with another digest. Neither name reaches a draft's pixels. Digesting the later
 * definition under the earlier names reuses the one canonical form, so any other difference still reads as changed.
 */
export async function savedLookOnlyRenamed(earlier: GeneralImageMethodVersion, later: GeneralImageMethodVersion): Promise<boolean> {
  const before = earlier.definition;
  const after = later.definition;
  const definition: GeneralImageMethodDefinition = before.schema === 'general-image-method-v6' && after.schema === 'general-image-method-v6'
    ? { ...after, name: before.name, artifact: { ...after.artifact, recipe: { ...after.artifact.recipe, name: before.artifact.recipe.name } } }
    : { ...after, name: before.name };
  try { return await digestGeneralImageMethodDefinition(definition) === earlier.contentDigest; }
  catch { return false; }
}

/** Keep's saved-look rule for one draft's look version; an `ordinal` times the read as that photo's Keep step. */
async function savedLookRefusal(version: GeneralImageMethodVersion, projectId: string,
  ports: Pick<ActiveProjectMethodKeepPorts, 'currentLookVersion' | 'readSavedLooks' | 'onlyRenamed'>, ordinal?: number,
): Promise<ProjectMethodStaleLookReason | null> {
  const timed = <T>(read: () => Promise<T>) => ordinal === undefined ? read() : measureProjectMethodTiming('keep.saved-look-read', read, ordinal);
  let latestVersion: GeneralImageMethodVersion | null = null;
  if (ports.currentLookVersion) {
    latestVersion = await timed(() => ports.currentLookVersion!(projectId, version.methodId));
  } else {
    const stored = await timed(() => ports.readSavedLooks(projectId));
    // An unreadable version of this look may be a newer one the person saved after this draft was made.
    if (stored.status === 'corrupt' || stored.status === 'ready' && lookHasUnreadableVersion(stored, version.methodId)) return 'look-unreadable';
    // 'unavailable' means IndexedDB threw: a newer saved Look cannot be ruled out, so refuse. Every browser and worker
    // defines indexedDB; only Node test runs without one keep passing through here.
    if (stored.status === 'unavailable' && typeof globalThis.indexedDB !== 'undefined') return 'look-unreadable';
    if (stored.status === 'ready') {
      for (const candidateVersion of stored.methods) {
        if (candidateVersion.methodId === version.methodId
          && (!latestVersion || candidateVersion.version > latestVersion.version)) {
          latestVersion = candidateVersion;
        }
      }
    }
  }
  // A newer saved version with other content means the person changed the look after this draft was made.
  const changedSince = latestVersion !== null && latestVersion.methodId === version.methodId
    && latestVersion.version > version.version && latestVersion.contentDigest !== version.contentDigest
    && !await ports.onlyRenamed(version, latestVersion);
  return changedSince || methodCapabilityBindingsSuperseded(version, latestVersion) ? 'look-changed' : null;
}

/**
 * Keep's look rule for a whole run, for a page that must not measure or count as ready the drafts Keep would refuse.
 * Every draft of a run shares its look version, so one answer covers them all: null when they may be kept, else the
 * cause Keep would name, or 'unavailable' when the run's plan cannot be read. It reads the saved looks once and
 * writes nothing. A look saved after it answers is still caught by Keep itself.
 */
export async function projectMethodRunLookRefusal(plan: AutomationJobPlan,
  readSavedLooks: typeof readProjectMethods = readProjectMethods): Promise<ProjectMethodStaleLookReason | 'unavailable' | null> {
  let read: Awaited<ReturnType<typeof readProjectMethodPlan>>;
  try { read = await readProjectMethodPlan(plan); }
  catch { return 'unavailable'; }
  try { await requireCurrentProjectLook(read.version); }
  catch (error) { return error instanceof Error && error.message === COPY.staleLook ? 'editor-updated' : 'unavailable'; }
  return savedLookRefusal(read.version, read.projectId, { readSavedLooks, onlyRenamed: savedLookOnlyRenamed });
}

async function keepOne(jobId: string, ordinal: number, ports: ActiveProjectMethodKeepPorts, selection: ProjectMethodKeepSelection,
  loadPlan: typeof readProjectMethodPlan, checkLook: (version: GeneralImageMethodVersion) => Promise<void>,
  stopping: () => boolean, prepared?: { detached: PreparedProjectMethodKeep; plan: Awaited<ReturnType<typeof readProjectMethodPlan>> },
  settle?: DeferJournalSettlement, enterPublication?: () => Promise<boolean>): Promise<ProjectMethodKeepOutcome> {
  try {
    const live = await measureProjectMethodTiming('keep.item-with-job-read', () => ports.database.loadItemWithJob(jobId, ordinal), ordinal);
    const job = canKeepJob(live.job);
    if (!job) return 'unavailable';
    const plan = await loadPlan(job.plan);
    const { item } = live;
    const { scope, projectId, version } = plan;
    const target = scope.targets[ordinal];
    if (!item || item.status !== 'succeeded' || !item.methodResult || !target || item.documentRefId !== target.documentRefId) return 'unavailable';
    const methodResult = item.methodResult;
    const previous = item.methodKeep ?? null;
    // A batch repeat applies only to the Undo the person saw when choosing Keep Again.
    if (typeof selection === 'object'
      && (previous?.state !== 'undone' || previous.operationId !== selection.undoneOperations.get(ordinal))) return 'unavailable';
    if (previous && previous.state !== 'undone') return previous.state === 'kept' ? 'already-kept' : 'uncertain';
    if (previous && selection === 'ready-only') return 'unavailable';
    if (version.definition.schema !== 'general-image-method-v6') return 'unavailable';
    const refuseStale = (reason: ProjectMethodStaleLookReason) => {
      ports.onStaleLook?.(ordinal, reason);
      return 'stale-look' as const;
    };
    try {
      await checkLook(version);
    } catch (error) {
      if (error instanceof Error && error.message === COPY.staleLook) return refuseStale('editor-updated');
      return 'unavailable';
    }
    const checkSavedLook = () => savedLookRefusal(version, projectId, ports, ordinal);
    const beforeLock = prepared ? null : await checkSavedLook();
    if (beforeLock) return refuseStale(beforeLock);
    return await withProjectPhotoWrite<ProjectMethodKeepOutcome>(projectId, target.documentRefId, async () => {
      let attempt: ProjectMethodKeepJournal | null = null;
      let startAttempted = false;
      let started = false;
      let staleLook: ProjectMethodStaleLookReason | null = null;
      let savedLookCheck: Promise<ProjectMethodStaleLookReason | null> | undefined;
      const admitPublication = async () => {
        if ((enterPublication && !await enterPublication()) || stopping()) return false;
        // An overlapping render can wait behind another Keep while the saved Look changes.
        staleLook = prepared ? await (savedLookCheck ??= checkSavedLook()) : null;
        if (staleLook) return false;
        return !stopping();
      };
      try {
        const project = await measureProjectMethodTiming('keep.head-read', () => ports.getProject(projectId), ordinal);
        if (!projectMethodTargetCurrent(project, scope, target)) return 'stale-source';
        const expectedHead = projectMethodTargetHead(target);
        if (methodResult.sourceHead && !sameProjectMethodSourceHead(methodResult.sourceHead, expectedHead)) return 'stale-source';
        if (version.definition.schema !== 'general-image-method-v6') return 'unavailable';
        const { targetProfile } = version.definition.artifact;
        // The capacity check can refuse before loading candidate pixels. Bound the reported size to the frozen source.
        const smaller = smallerLocalMethodCanvas(targetProfile, projectMethodSource(target));
        let resultProfile = targetProfile;
        if (smaller) {
          const receipt = JSON.parse(methodResult.executionJson) as LocalMethodReceipt | null;
          const reported = projectMethodResultSize(receipt?.derived);
          if (reported?.width === smaller.width && reported.height === smaller.height) {
            resultProfile = { ...targetProfile, ...smaller };
          }
        }
        const detached = prepared && prepared.plan === plan && prepared.detached.jobId === jobId && prepared.detached.ordinal === ordinal
          && prepared.detached.candidateId === methodResult.candidateId && prepared.detached.payloadDigest === methodResult.payloadDigest
          && prepared.detached.snapshot.document.width === resultProfile.width && prepared.detached.snapshot.document.height === resultProfile.height
          ? prepared.detached : undefined;
        const refusal = !previous && detached?.staged ? await detached.staged.capacity
          : await measureProjectMethodTiming('keep.capacity', async () => ports.refusePublication?.(project!, target, resultProfile, previous !== null));
        if (refusal) return refusal;
        let rasterPayloadDigest = detached?.rasterPayloadDigest;
        const operationId = crypto.randomUUID();
        const request: ProjectMethodPublicationAuthority = { projectId, projectCreatedAt: scope.projectCreatedAt, target,
          operationId, undoneOperationId: previous?.operationId,
          assertCurrent: current => current.id === projectId && projectMethodTargetCurrent(current, scope, target) };
        const intent = () => ({ operationId, state: 'intent', retryFrom: previous?.publication ?? null,
          ...(rasterPayloadDigest ? { rasterPayloadDigest } : {}) }) as const;
        attempt = intent();
        const start: StartPreparedProjectMethodKeep = async publication => {
          // History or the closed-photo preimage is checked before crossing the durable boundary.
          if (!await admitPublication()) return false;
          const journalIntent = intent();
          startAttempted = true;
          started = (await measureProjectMethodTiming(publication ? 'keep.journal-intent-and-marker' : 'keep.journal-intent',
            () => ports.database.writeMethodKeepJournal(jobId, ordinal, previous, journalIntent, undefined, methodResult.payloadDigest, publication),
          ordinal)).status === 'updated';
          return started;
        };
        const preparedPublication = detached ? await ports.publishPrepared?.({ ...request, rasterPayloadDigest }, project!, detached, start, admitPublication) : null;
        let publication = preparedPublication?.receipt;
        if (!publication) {
          if (!await admitPublication()) return staleLook ? refuseStale(staleLook) : 'not-kept';
          if (!previous && detached?.staged) {
            await detached.staged.discard();
            const liveRefusal = await ports.refusePublication?.(project!, target, resultProfile, false);
            if (liveRefusal) return liveRefusal;
          }
          // A folder link is reread from the project as it is now, so a relink during Keep refuses.
          const revalidateSource = () => measureProjectMethodTiming('keep.source-revalidation',
            () => projectMethodSourceMatches(project!, target, ports.readSource, () => ports.getProject(projectId)));
          const [candidate, snapshotMatches] = await Promise.all([
            measureProjectMethodTiming('keep.candidate-read', () => ports.database.readMethodCandidate(jobId, ordinal)),
            // Linked originals can prompt for permission. Snapshot reads can run alongside the draft read.
            ports.reviewRasters && target.headTileDocumentId !== null ? revalidateSource().catch(() => 'storage-refused' as const) : undefined,
          ]);
          if (!candidate || candidate.payloadDigest !== methodResult.payloadDigest) return 'storage-refused';
          if (candidate.candidate.width !== resultProfile.width || candidate.candidate.height !== resultProfile.height) return 'storage-refused';
          if (candidate.sourceHead && !sameProjectMethodSourceHead(candidate.sourceHead, expectedHead)) return 'stale-source';
          if (snapshotMatches === 'storage-refused') return snapshotMatches;
          if (!(snapshotMatches ?? await revalidateSource())) return 'stale-source';
          let publishable: MaterializedProjectMethodCandidate;
          if (candidate.candidate.deferredRaster) {
            const { result, checkedInReview } = await measureProjectMethodTiming('keep.materialize', async () => {
              const prepared = await ports.reviewRasters?.take(job.plan, candidate);
              return prepared ? { result: prepared, checkedInReview: true }
                : { result: await ports.materializeCandidate(job.plan, candidate), checkedInReview: false };
            });
            if (stopping()) return 'not-kept';
            if (result.kind === 'needs-check') {
              const latest = await ports.getProject(projectId);
              if (!projectMethodTargetCurrent(latest, scope, target)) return 'stale-source';
              if (!previous && (await ports.database.recordMethodRasterFailure(
                job.plan, jobId, ordinal, candidate.payloadDigest, result.receipt, COPY.fullSizeCheckFailed,
              )).status !== 'updated') return 'storage-refused';
              return 'full-size-check-failed';
            }
            if (result.kind !== 'full' || result.record.id !== candidate.id
              || result.record.receipt.planDigest !== candidate.receipt.planDigest
              || result.record.candidate.deferredRaster || !result.record.nativePixels
              || (!checkedInReview && !await validateMethodCandidate(job.plan, result.record))) return 'storage-refused';
            publishable = result.record;
            rasterPayloadDigest = publishable.payloadDigest;
          } else {
            if (!candidate.nativePixels) return 'storage-refused';
            publishable = { ...candidate, nativePixels: candidate.nativePixels };
            rasterPayloadDigest = undefined;
          }
          const latest = await measureProjectMethodTiming('keep.head-read', () => ports.getProject(projectId));
          if (!projectMethodTargetCurrent(latest, scope, target)) return 'stale-source';
          attempt = intent();
          publication = await ports.publish({ ...request, rasterPayloadDigest, candidate: publishable }, start);
        }
        if (!started) return 'uncertain';
        const journalIntent = intent();
        const after = preparedPublication?.project ?? await measureProjectMethodTiming('keep.head-read', () => ports.getProject(projectId));
        const ref = after?.documents.find(row => row.id === target.documentRefId);
        const recordedPublication: ProjectMethodPublicationReceipt = {
          ...publication,
          replacementEpoch: publication.replacementEpoch ?? photoReplacementEpoch(ref),
          ...(rasterPayloadDigest ? { rasterPayloadDigest } : {}),
        };
        const journal: ProjectMethodKeepJournal = { operationId: journalIntent.operationId, state: 'kept', publication: recordedPublication };
        if (!decodeProjectMethodKeep(journal) || publication.operationId !== journalIntent.operationId || target.headTileDocumentId !== null && publication.priorHeadTileDocumentId !== target.headTileDocumentId
          || after?.createdAt !== scope.projectCreatedAt || ref?.source.kind !== 'snapshot'
          || !matchesProjectPhotoHead(ref, { tileDocumentId: publication.headTileDocumentId, revisionAtAdd: publication.documentRevision }) || ref.versions?.length !== target.versionCount + 1
          || !ref.versions.some(v => v.id === publication.versionId && v.tileDocumentId === publication.priorHeadTileDocumentId)) throw new Error(COPY.uncertainPublication);
        if (ports.durableLibraryJournal) return 'kept';
        if (settle) {
          settle({ ordinal, expected: journalIntent, journal });
          return 'kept';
        }
        if ((await measureProjectMethodTiming('keep.journal-commit',
          () => ports.database.writeMethodKeepJournal(jobId, ordinal, journalIntent, journal))).status !== 'updated') return 'uncertain';
        return 'kept';
      } catch (error) {
        if (staleLook) return refuseStale(staleLook);
        if (error instanceof ProjectMethodNotPublishedError) {
          if (error.quotaRefusal) {
            ports.onStorageRefusal?.(ordinal, error.quotaRefusal.message);
            // The quota abort refused the intent transaction itself.
            if (!started) return 'keep-storage';
          }
          try {
            if (!startAttempted || attempt && started && (await ports.database.releaseMethodKeepIntent(jobId, ordinal, attempt, error.markerWritten)).status === 'updated') {
              if (error instanceof ProjectMethodEditorConflictError) return `editor-conflict-${error.origin}`;
              return error.rekeepRefusal ?? (error.staleSource ? 'stale-source' : error.editorBusy ? 'editor-busy' : error.storageFull ? 'keep-storage' : 'not-kept');
            }
          } catch { /* A failed withdrawal leaves the intent fenced. */ }
        }
        if (error instanceof StorageFullError) {
          ports.onStorageRefusal?.(ordinal, error.message);
          if (!started) return 'keep-storage';
        }
        if (attempt && startAttempted) {
          if (!ports.durableLibraryJournal) {
            try { await ports.database.writeMethodKeepJournal(jobId, ordinal, attempt, { ...attempt, state: 'uncertain' }); } catch { /* The intent remains the no-replay fence. */ }
          }
          return 'uncertain';
        }
        return 'storage-refused';
      }
    });
  } catch { return 'storage-refused'; }
}

const localMethodItems = new Set<string>();

async function withMethodKeepItem<T, R>(jobId: string, ordinal: number, mode: 'action' | 'recovery',
  busy: R, run: () => Promise<T>, failed: T | R = busy): Promise<T | R> {
  const name = `${scopedResourceName(PROCESS_RESOURCE_NAMES.methodKeepItem)}:${JSON.stringify([jobId, ordinal])}`;
  const locks = globalThis.navigator?.locks;
  try {
    if (locks) return await locks.request(name, { ifAvailable: true }, lock => lock ? run() : busy);
    if (localMethodItems.has(name)) return busy;
    localMethodItems.add(name);
    try {
      // Photo actions check for a peer before starting their intent; recovery
      // has no photo writer, so it must make that check here.
      return mode !== 'action' && await anotherProjectTabDetected() ? busy : await run();
    } finally { localMethodItems.delete(name); }
  } catch { return failed; }
}

type DeferJournalSettlement = (write: MethodJournalWrite) => void;

export function createProjectMethodJournalBatch(jobId: string, database: AutomationJobsDatabase,
  timing: 'keep.journal-commit' | 'undo.journal-commit', onStorageRefusal?: ProjectMethodKeepPorts['onStorageRefusal']) {
  const writes: MethodJournalWrite[] = [];
  const held: Promise<unknown>[] = [];
  let release!: () => void;
  const flushed = new Promise<void>(resolve => { release = resolve; });
  return {
    run<T>(ordinal: number, work: (settle: DeferJournalSettlement) => Promise<T>): Promise<T | 'editor-busy'> {
      return new Promise(resolve => {
        const locked = withMethodKeepItem(jobId, ordinal, 'action', 'editor-busy' as const, async () => {
          let deferred = false;
          const outcome = await work(write => { writes.push(write); deferred = true; });
          resolve(outcome);
          // Recovery and duplicate actions must wait while our durable intent still owns this photo.
          if (deferred) await flushed;
          return outcome;
        });
        held.push(locked);
        void locked.then(resolve);
      });
    },
    async flush(): Promise<ReadonlySet<number>> {
      const refused = new Set<number>();
      try {
        if (writes.length) {
          const results = await measureProjectMethodTiming(timing, () => database.settleMethodKeepJournals(jobId, writes));
          for (const [index, write] of writes.entries()) {
            if (results[index]?.status !== 'updated') refused.add(write.ordinal);
          }
        }
      } catch (error) {
        for (const write of writes) {
          refused.add(write.ordinal);
          if (error instanceof StorageFullError) onStorageRefusal?.(write.ordinal, error.message);
        }
      } finally {
        release();
        await Promise.all(held);
      }
      return refused;
    },
  };
}

function matchesKeptHead(ref: LibraryDocumentRef | undefined, target: ProjectMethodTarget, receipt: ProjectMethodPublicationReceipt): boolean {
  return ref?.source.kind === 'snapshot' && matchesProjectPhotoHead(ref, { tileDocumentId: receipt.headTileDocumentId, revisionAtAdd: receipt.documentRevision }) && ref.versions?.length === target.versionCount + 1
    && ref.versions.some(version => version.id === receipt.versionId && version.tileDocumentId === receipt.priorHeadTileDocumentId);
}

/** A linked photo whose file changed or went missing after Keep is undone onto the archived original, not relinked. */
function restoredArchivedOriginal(project: LibraryProject | null, target: ProjectMethodTarget, receipt: ProjectMethodPublicationReceipt): boolean {
  const refs = project?.documents.filter(row => row.id === target.documentRefId) ?? [];
  const ref = refs.length === 1 ? refs[0] : undefined;
  return target.headTileDocumentId === null && ref?.source.kind === 'snapshot' && !!(ref.originalHandle || ref.originalFolder)
    && ref.source.tileDocumentId === receipt.priorHeadTileDocumentId && (ref.versions?.length ?? 0) === target.versionCount;
}

export function undoProjectMethodResult(jobId: string, ordinal: number, ports: ProjectMethodKeepPorts): Promise<ProjectMethodUndoOutcome> {
  return createProjectMethodUndo(jobId, ports)(ordinal);
}

type UndoRead = Awaited<ReturnType<AutomationJobsDatabase['loadItemsWithJob']>>;

export function createProjectMethodUndo(jobId: string, ports: ProjectMethodKeepPorts, prefetched?: UndoRead,
  batch?: ReturnType<typeof createProjectMethodJournalBatch>) {
  const loadPlan = projectMethodPlanReader();
  return (ordinal: number): Promise<ProjectMethodUndoOutcome> => {
    const run = (settle?: DeferJournalSettlement) => undoOne(jobId, ordinal, ports, loadPlan, prefetched, settle);
    return batch ? batch.run(ordinal, run) : withMethodKeepItem(jobId, ordinal, 'action', 'editor-busy', run);
  };
}

async function undoOne(jobId: string, ordinal: number, ports: ProjectMethodKeepPorts,
  loadPlan: typeof readProjectMethodPlan, prefetched?: UndoRead, settle?: DeferJournalSettlement): Promise<ProjectMethodUndoOutcome> {
  let intentAttempted = false;
  let intentWritten = false;
  try {
    const { job, item } = prefetched ? { job: prefetched.job, item: prefetched.items.get(ordinal) }
      : await ports.database.loadItemWithJob(jobId, ordinal);
    if (!job || job.lease) return 'unavailable';
    const { scope, projectId } = await loadPlan(job.plan);
    const journal = item?.methodKeep;
    const target = scope.targets[ordinal];
    const receipt = journal?.publication;
    if (!item || journal?.state !== 'kept' || !receipt || !target || item.documentRefId !== target.documentRefId) return 'unavailable';
    return await withProjectPhotoWrite<ProjectMethodUndoOutcome>(projectId, item.documentRefId, async () => {
      const project = await measureProjectMethodTiming('undo.head-read', () => ports.getProject(projectId));
      const refs = project?.documents.filter(row => row.id === item.documentRefId) ?? [];
      if (project?.createdAt !== scope.projectCreatedAt || refs.length !== 1 || !matchesKeptHead(refs[0], target, receipt)) return 'unavailable';
      const request = { projectId, projectCreatedAt: scope.projectCreatedAt, documentRefId: item.documentRefId, receipt, target,
        reportStorageRefusal: (detail: string) => ports.onStorageRefusal?.(ordinal, detail) };
      const intent = { ...journal, state: 'undo-intent' } as const;
      let started = false;
      const outcome = await ports.undo(request, async () => {
        intentAttempted = true;
        started = (await measureProjectMethodTiming('undo.journal-intent', () => ports.database.writeMethodKeepJournal(jobId, ordinal,
          journal, intent, prefetched && { projectId, projectCreatedAt: scope.projectCreatedAt, target }))).status === 'updated';
        intentWritten = started;
        return started;
      });
      if (outcome !== true) {
        if (outcome === false) return 'uncertain';
        if (started) {
          try {
            if ((await ports.database.writeMethodKeepJournal(jobId, ordinal, intent, journal)).status !== 'updated') return 'journal-check';
          } catch { return 'journal-check'; }
        }
        return outcome;
      }
      const restored = await measureProjectMethodTiming('undo.head-read', () => ports.getProject(projectId));
      if (!started || !projectMethodTargetCurrent(restored, scope, target) && !restoredArchivedOriginal(restored, target, receipt)) return 'uncertain';
      if (ports.durableLibraryJournal) return 'undone';
      const undone = { ...intent, state: 'undone' } as const;
      if (settle) {
        settle({ ordinal, expected: intent, journal: undone });
        return 'undone';
      }
      return (await measureProjectMethodTiming('undo.journal-commit',
        () => ports.database.writeMethodKeepJournal(jobId, ordinal, intent, undone))).status === 'updated' ? 'undone' : 'uncertain';
    });
  } catch (error) {
    const quota = storageFullErrorFor(error, STORAGE_FULL_OPERATION.undo);
    if (quota) {
      ports.onStorageRefusal?.(ordinal, quota.message);
      if (!intentWritten) return 'undo-storage';
    }
    return intentAttempted ? 'uncertain' : 'unavailable';
  }
}

export type ProjectMethodUndoReconciliation = 'kept' | 'undone' | 'uncertain' | 'peer-busy';

/** A reopened review can settle an old intent from the Library head without replaying History or writing any photo. */
export function reconcileProjectMethodUndo(jobId: string, item: AutomationJobItem,
  ports: Pick<ProjectMethodKeepPorts, 'database' | 'getProject'>, mode?: 'review'): Promise<ProjectMethodUndoReconciliation> {
  if (item.jobId !== jobId || item.methodKeep?.state !== 'undo-intent') return Promise.resolve('uncertain');
  return withMethodKeepItem<ProjectMethodUndoReconciliation, 'uncertain' | 'peer-busy'>(jobId, item.ordinal, 'recovery', mode === 'review' ? 'peer-busy' : 'uncertain', async () => {
    const job = (await ports.database.load(jobId)).job;
    if (!job || job.lease) return 'uncertain';
    const fresh = (await ports.database.listItems(jobId)).items.find(row => row.ordinal === item.ordinal);
    const intent = fresh?.methodKeep;
    if (!intent?.publication || intent.operationId !== item.methodKeep?.operationId || fresh?.documentRefId !== item.documentRefId) return 'uncertain';
    if (intent.state === 'kept' || intent.state === 'undone') return intent.state;
    if (intent.state !== 'undo-intent') return 'uncertain';
    const { scope, projectId } = await readProjectMethodPlan(job.plan);
    const target = scope.targets[item.ordinal];
    if (!target || target.documentRefId !== item.documentRefId) return 'uncertain';
    const project = await ports.getProject(projectId);
    const refs = project?.documents.filter(ref => ref.id === item.documentRefId) ?? [];
    if (project?.createdAt !== scope.projectCreatedAt || refs.length !== 1) return 'uncertain';
    const state = matchesKeptHead(refs[0], target, intent.publication) ? 'kept'
      : projectMethodTargetCurrent(project, scope, target) || restoredArchivedOriginal(project, target, intent.publication) ? 'undone' : null;
    if (!state) return 'uncertain';
    return (await ports.database.writeMethodKeepJournal(jobId, item.ordinal, intent, { ...intent, state })).status === 'updated' ? state : 'uncertain';
  }, 'uncertain');
}

export type ProjectMethodKeepReconciliation = 'kept' | 'prepared' | 'uncertain' | 'unavailable' | 'peer-busy' | { readonly undoneOperationId: string };

/** A lost Keep acknowledgement can settle the journal without replaying History or writing a photo. */
export function reconcileProjectMethodKeep(jobId: string, ordinal: number,
  ports: Pick<ProjectMethodKeepPorts, 'database' | 'getProject'>, mode?: 'review'): Promise<ProjectMethodKeepReconciliation> {
  return withMethodKeepItem<ProjectMethodKeepReconciliation, 'uncertain' | 'peer-busy'>(jobId, ordinal, 'recovery', mode === 'review' ? 'peer-busy' : 'uncertain', async () => {
    const job = (await ports.database.load(jobId)).job;
    if (!job || job.lease) return 'unavailable';
    const { scope, projectId } = await readProjectMethodPlan(job.plan);
    const item = (await ports.database.listItems(jobId)).items.find(row => row.ordinal === ordinal);
    const journal = item?.methodKeep;
    if (!item?.methodResult) return 'unavailable';
    if (!journal) return mode === 'review' ? 'prepared' : 'unavailable';
    if (mode === 'review' && journal.state === 'undone') return { undoneOperationId: journal.operationId };
    if (journal.state === 'kept') return 'kept';
    if (!['intent', 'uncertain'].includes(journal.state) || journal.publication) return 'uncertain';
    // Check raw receipt absence and withdraw in one Jobs transaction. A concurrent publisher
    // either records its receipt first or loses the intent required to record it.
    if (journal.retryFrom !== undefined && (await ports.database.releaseMethodKeepIntent(jobId, ordinal, journal)).status === 'updated') {
      return journal.retryFrom ? { undoneOperationId: journal.retryFrom.operationId } : 'prepared';
    }
    const data = await ports.database.readMethodPublicationData(journal.operationId);
    if (!data) return 'uncertain';
    const candidate = await ports.database.readMethodCandidate(jobId, ordinal);
    const target = scope.targets[ordinal];
    const project = await ports.getProject(projectId);
    const ref = project?.documents.find(row => row.id === item.documentRefId);
    if (!candidate || !target || data.jobId !== jobId || data.ordinal !== ordinal || data.projectId !== projectId
      || data.priorRef.id !== item.documentRefId || data.priorRef.source.kind !== 'snapshot'
      || target.headTileDocumentId !== null && data.priorRef.source.tileDocumentId !== target.headTileDocumentId
      || project?.createdAt !== scope.projectCreatedAt || ref?.source.kind !== 'snapshot'
      || !matchesProjectPhotoHead(ref, { tileDocumentId: data.nextTileDocumentId, revisionAtAdd: data.nextRevision }) || ref.versions?.length !== target.versionCount + 1
      || !ref.versions.some(version => version.id === data.operationId && version.tileDocumentId === (data.priorRef.source.kind === 'snapshot' ? data.priorRef.source.tileDocumentId : ''))) return 'uncertain';
    const publication: ProjectMethodPublicationReceipt = { operationId: data.operationId, commandId: data.commandId, versionId: data.operationId,
      headTileDocumentId: data.nextTileDocumentId, priorHeadTileDocumentId: data.priorRef.source.tileDocumentId, documentRevision: data.nextRevision,
      replacementEpoch: photoReplacementEpoch(data.priorRef),
      ...(journal.rasterPayloadDigest ? { rasterPayloadDigest: journal.rasterPayloadDigest } : {}) };
    return (await ports.database.writeMethodKeepJournal(jobId, ordinal, journal, { operationId: journal.operationId, state: 'kept', publication })).status === 'updated'
      ? 'kept' : 'uncertain';
  }, 'uncertain');
}
