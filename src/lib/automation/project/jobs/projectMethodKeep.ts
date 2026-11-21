import { matchesProjectPhotoHead, photoReplacementEpoch, type ProjectPhotoConflictOrigin } from '@/lib/library/projectPhotoHead';
import { withProjectPhotoWrite, type ProjectPhotoWriteRefusal } from '@/lib/library/projectPhotoOpenLock';
import { anotherProjectTabDetected } from '@/lib/library/libraryNotifications';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { projectMethodResultSize, projectMethodSource } from './projectMethodTypes';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { readProjectMethods } from '@/lib/automation/generalImage/methodLibrary';
import { smallerLocalMethodCanvas } from '@/lib/automation/generalImage/methodLocalFraming';
import type { LocalMethodReceipt } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { AutomationJobsDatabase } from './database';
import type { ProjectMethodExecutionPorts } from './projectMethodExecutor';
import type { ProjectMethodCandidateRecord, ProjectMethodKeepJournal, ProjectMethodPublicationReceipt, ProjectMethodRekeepEditorRefusal, ProjectMethodScope, ProjectMethodTarget } from './projectMethodTypes';
import { decodeProjectMethodKeep, ProjectMethodEditorConflictError, ProjectMethodNotPublishedError } from './projectMethodTypes';
import { methodCapabilityBindingsSuperseded, methodJobJson, projectMethodTargetCurrent, projectMethodTargetHead, readProjectMethodPlan, requireCurrentProjectLook, sameProjectMethodSourceHead } from './projectMethodPlan';
import type { AutomationJobItem, AutomationJobPlan } from './types';
import type { GeneralImageMethodRecipeArtifact } from '@/lib/automation/generalImage/methodRecipeTypes';
import { markProjectMethodTiming, measureProjectMethodTiming } from './projectMethodTiming';

export interface ProjectMethodPublicationRequest {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly target: ProjectMethodTarget;
  readonly candidate: ProjectMethodCandidateRecord;
  readonly operationId: string;
  readonly undoneOperationId?: string;
  /** Rechecked synchronously in the Library transaction immediately before the head changes. */
  readonly assertCurrent: (project: LibraryProject) => boolean;
}
export interface ProjectMethodUndoRequest {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly documentRefId: string;
  readonly receipt: ProjectMethodPublicationReceipt;
}
export type ProjectMethodUndoRefusal = 'edited' | 'close-editor' | 'unavailable' | 'storage-refused' | 'editor-check' | ProjectPhotoWriteRefusal;
export type ProjectMethodUndoOutcome = 'undone' | 'uncertain' | 'journal-check' | ProjectMethodUndoRefusal;
export interface ProjectMethodKeepPorts extends ProjectMethodExecutionPorts {
  readonly database: AutomationJobsDatabase;
  readonly getProject: (projectId: string) => Promise<LibraryProject | null>;
  /** One resource History command and one guarded Library version for this exact detached candidate. */
  readonly publish: (request: ProjectMethodPublicationRequest, start: () => Promise<boolean>) => Promise<ProjectMethodPublicationReceipt>;
  /** Starts the journal only after tab activation and isolation, and restores only if the journal accepts the intent. */
  readonly undo: (request: ProjectMethodUndoRequest, start: () => Promise<boolean>) => Promise<boolean | ProjectMethodUndoRefusal>;
  /**
   * Read-only check before decoding/reopening a photo or writing an intent.
   */
  readonly refusePublication?: (project: LibraryProject, target: ProjectMethodTarget,
    profile: GeneralImageMethodRecipeArtifact['targetProfile'], requireKnownCapacity: boolean) => Promise<ProjectMethodKeepRefusal | null>;
  /** Optional override for the installed capability runtime digest (defaults to the installed manifest). */
  readonly expectedCapabilityRuntimeDigest?: string;
  /** Optional reader for the project's latest saved version of a look, used to reject superseded capability proofs. */
  readonly currentLookVersion?: (projectId: string, methodId: string) => Promise<GeneralImageMethodVersion | null>;
}
export type ProjectMethodKeepRefusal = 'cannot-open' | 'keep-storage' | 'versions-full' | 'keep-check-unavailable';
export type ProjectMethodKeepOutcome = ProjectMethodKeepRefusal | ProjectMethodRekeepEditorRefusal | 'kept' | 'already-kept' | 'stale-source' | 'stale-look' | 'storage-refused' | 'unavailable' | 'uncertain' | 'not-kept' | ProjectPhotoWriteRefusal
  | `editor-conflict-${ProjectPhotoConflictOrigin}`;

export async function projectMethodSourceMatches(project: LibraryProject, target: ProjectMethodTarget,
  readSource: ProjectMethodExecutionPorts['readSource']): Promise<boolean> {
  const witness = projectMethodSource(target);
  return methodJobJson(await methodSampleWitness(witness.id, await readSource(project, target.documentRefId))) === methodJobJson(witness);
}

export async function checkUndoneProjectMethodSource(project: LibraryProject | null, scope: ProjectMethodScope, target: ProjectMethodTarget,
  readSource: ProjectMethodExecutionPorts['readSource']): Promise<'stale-source' | 'storage-refused' | null> {
  if (!project || !projectMethodTargetCurrent(project, scope, target)) return 'stale-source';
  try { return await projectMethodSourceMatches(project, target, readSource) ? null : 'stale-source'; }
  catch { return 'storage-refused'; }
}

/** Called only by the person's Keep action; a run or sample approval never calls this function. */
export async function keepProjectMethodResults(jobId: string, ordinals: readonly number[], ports: ProjectMethodKeepPorts,
  onResult?: (ordinal: number, outcome: ProjectMethodKeepOutcome, done: number) => Promise<void>,
  mode: 'card' | 'ready-only' = 'card',
  shouldStop?: () => boolean): Promise<ProjectMethodKeepOutcome[]> {
  const selected = [...ordinals];
  if (!selected.length || selected.length > 256 || selected.some(n => !Number.isSafeInteger(n) || n < 0) || new Set(selected).size !== selected.length) return ['unavailable'];
  markProjectMethodTiming('keep.start');
  const outcomes: ProjectMethodKeepOutcome[] = [];
  let validatedPlan: { key: string; value: Awaited<ReturnType<typeof readProjectMethodPlan>> } | undefined;
  const loadPlan = async (plan: AutomationJobPlan) => {
    // Jobs reload from storage for every photo. Reuse verification only for the exact same decoded plan.
    const key = JSON.stringify(plan);
    if (validatedPlan?.key === key) return validatedPlan.value;
    const value = await measureProjectMethodTiming('keep.plan', () => readProjectMethodPlan(plan));
    validatedPlan = { key, value };
    return value;
  };
  let firstCommitted = false;
  for (const ordinal of selected) {
    if (shouldStop?.()) break;
    const outcome = await withMethodKeepItem(jobId, ordinal, 'action', 'editor-busy' as const,
      () => keepOne(jobId, ordinal, ports, mode === 'ready-only', loadPlan));
    outcomes.push(outcome);
    if (outcome === 'kept' && !firstCommitted) {
      firstCommitted = true;
      markProjectMethodTiming('keep.first-committed');
    }
    await onResult?.(ordinal, outcome, outcomes.length);
  }
  markProjectMethodTiming('keep.complete');
  return outcomes;
}
async function keepOne(jobId: string, ordinal: number, ports: ProjectMethodKeepPorts, readyOnly: boolean,
  loadPlan: typeof readProjectMethodPlan): Promise<ProjectMethodKeepOutcome> {
  try {
    const { job, item } = await measureProjectMethodTiming('keep.item-with-job-read', () => ports.database.loadItemWithJob(jobId, ordinal));
    if (!job || job.lease || !['succeeded', 'interrupted', 'failed', 'cancelled', 'paused'].includes(job.status)) return 'unavailable';
    const { scope, projectId, version } = await loadPlan(job.plan);
    const target = scope.targets[ordinal];
    if (!item || item.status !== 'succeeded' || !item.methodResult || !target || item.documentRefId !== target.documentRefId) return 'unavailable';
    const methodResult = item.methodResult;
    const previous = item.methodKeep ?? null;
    if (previous && previous.state !== 'undone') return previous.state === 'kept' ? 'already-kept' : 'uncertain';
    if (previous && readyOnly) return 'unavailable';
    if (version.definition.schema !== 'general-image-method-v6') return 'unavailable';
    try {
      await measureProjectMethodTiming('keep.catalog-check', () => requireCurrentProjectLook(
        version,
        ports.expectedCapabilityRuntimeDigest
          ? { capabilityRuntimeDigest: ports.expectedCapabilityRuntimeDigest }
          : undefined,
      ));
    } catch (error) {
      if (error instanceof Error && error.message === COPY.staleLook) return 'stale-look';
      return 'unavailable';
    }
    {
      let latestVersion: GeneralImageMethodVersion | null = null;
      if (ports.currentLookVersion) {
        latestVersion = await measureProjectMethodTiming('keep.saved-look-read', () => ports.currentLookVersion!(projectId, version.methodId));
      } else {
        const stored = await measureProjectMethodTiming('keep.saved-look-read', () => readProjectMethods(projectId));
        if (stored.status === 'corrupt') return 'stale-look';
        if (stored.status === 'ready') {
          for (const candidateVersion of stored.methods) {
            if (candidateVersion.methodId === version.methodId
              && (!latestVersion || candidateVersion.version > latestVersion.version)) {
              latestVersion = candidateVersion;
            }
          }
        }
      }
      if (methodCapabilityBindingsSuperseded(version, latestVersion)) return 'stale-look';
    }
    return await withProjectPhotoWrite<ProjectMethodKeepOutcome>(projectId, target.documentRefId, async () => {
      let attempt: ProjectMethodKeepJournal | null = null;
      let startAttempted = false;
      let started = false;
      try {
        const project = await measureProjectMethodTiming('keep.head-read', () => ports.getProject(projectId));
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
        const refusal = await measureProjectMethodTiming('keep.capacity', async () => ports.refusePublication?.(project!, target, resultProfile, previous !== null));
        if (refusal) return refusal;
        const candidate = await measureProjectMethodTiming('keep.candidate-read', () => ports.database.readMethodCandidate(jobId, ordinal));
        if (!candidate) return 'storage-refused';
        if (candidate.sourceHead && !sameProjectMethodSourceHead(candidate.sourceHead, expectedHead)) return 'stale-source';
        if (candidate.candidate.width !== resultProfile.width || candidate.candidate.height !== resultProfile.height) return 'storage-refused';
        if (!await measureProjectMethodTiming('keep.source-revalidation', () => projectMethodSourceMatches(project!, target, ports.readSource))) return 'stale-source';
        const latest = await measureProjectMethodTiming('keep.head-read', () => ports.getProject(projectId));
        if (!projectMethodTargetCurrent(latest, scope, target)) return 'stale-source';
        const journalIntent = { operationId: crypto.randomUUID(), state: 'intent', retryFrom: previous?.publication ?? null } as const;
        attempt = journalIntent;
        const publication = await ports.publish({ projectId, projectCreatedAt: scope.projectCreatedAt, target, candidate, operationId: journalIntent.operationId,
          undoneOperationId: previous?.operationId, assertCurrent: current => current.id === projectId && projectMethodTargetCurrent(current, scope, target) },
          async () => {
            // The host acquires the editor lock and checks History before crossing the durable boundary.
            startAttempted = true;
            started = (await measureProjectMethodTiming('keep.journal-intent',
              () => ports.database.writeMethodKeepJournal(jobId, ordinal, previous, journalIntent))).status === 'updated';
            return started;
          });
        if (!started) return 'uncertain';
        const after = await measureProjectMethodTiming('keep.head-read', () => ports.getProject(projectId));
        const ref = after?.documents.find(row => row.id === target.documentRefId);
        const recordedPublication: ProjectMethodPublicationReceipt = {
          ...publication,
          replacementEpoch: publication.replacementEpoch ?? photoReplacementEpoch(ref),
        };
        const journal: ProjectMethodKeepJournal = { operationId: attempt.operationId, state: 'kept', publication: recordedPublication };
        if (!decodeProjectMethodKeep(journal) || publication.operationId !== attempt.operationId || target.headTileDocumentId !== null && publication.priorHeadTileDocumentId !== target.headTileDocumentId
          || after?.createdAt !== scope.projectCreatedAt || ref?.source.kind !== 'snapshot'
          || !matchesProjectPhotoHead(ref, { tileDocumentId: publication.headTileDocumentId, revisionAtAdd: publication.documentRevision }) || ref.versions?.length !== target.versionCount + 1
          || !ref.versions.some(v => v.id === publication.versionId && v.tileDocumentId === publication.priorHeadTileDocumentId)) throw new Error(COPY.uncertainPublication);
        if ((await measureProjectMethodTiming('keep.journal-commit',
          () => ports.database.writeMethodKeepJournal(jobId, ordinal, journalIntent, journal))).status !== 'updated') return 'uncertain';
        return 'kept';
      } catch (error) {
        if (attempt && error instanceof ProjectMethodNotPublishedError) {
          try {
            if (!startAttempted || started && (await ports.database.releaseMethodKeepIntent(jobId, ordinal, attempt, error.markerWritten)).status === 'updated') {
              if (error instanceof ProjectMethodEditorConflictError) return `editor-conflict-${error.origin}`;
              return error.rekeepRefusal ?? (error.staleSource ? 'stale-source' : error.editorBusy ? 'editor-busy' : error.storageFull ? 'keep-storage' : 'not-kept');
            }
          } catch { /* A failed withdrawal leaves the intent fenced. */ }
        }
        if (attempt && startAttempted) {
          try { await ports.database.writeMethodKeepJournal(jobId, ordinal, attempt, { ...attempt, state: 'uncertain' }); } catch { /* The intent remains the no-replay fence. */ }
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

function matchesKeptHead(ref: LibraryDocumentRef | undefined, target: ProjectMethodTarget, receipt: ProjectMethodPublicationReceipt): boolean {
  return ref?.source.kind === 'snapshot' && matchesProjectPhotoHead(ref, { tileDocumentId: receipt.headTileDocumentId, revisionAtAdd: receipt.documentRevision }) && ref.versions?.length === target.versionCount + 1
    && ref.versions.some(version => version.id === receipt.versionId && version.tileDocumentId === receipt.priorHeadTileDocumentId);
}

export function undoProjectMethodResult(jobId: string, ordinal: number, ports: ProjectMethodKeepPorts): Promise<ProjectMethodUndoOutcome> {
  return withMethodKeepItem(jobId, ordinal, 'action', 'editor-busy', () => undoOne(jobId, ordinal, ports));
}

async function undoOne(jobId: string, ordinal: number, ports: ProjectMethodKeepPorts): Promise<ProjectMethodUndoOutcome> {
  let intentAttempted = false;
  try {
    const job = (await ports.database.load(jobId)).job;
    if (!job || job.lease) return 'unavailable';
    const { scope, projectId } = await readProjectMethodPlan(job.plan);
    const item = (await ports.database.listItems(jobId)).items.find(row => row.ordinal === ordinal);
    const journal = item?.methodKeep;
    const target = scope.targets[ordinal];
    const receipt = journal?.publication;
    if (!item || journal?.state !== 'kept' || !receipt || !target || item.documentRefId !== target.documentRefId) return 'unavailable';
    return await withProjectPhotoWrite<ProjectMethodUndoOutcome>(projectId, item.documentRefId, async () => {
      const project = await ports.getProject(projectId);
      const refs = project?.documents.filter(row => row.id === item.documentRefId) ?? [];
      if (project?.createdAt !== scope.projectCreatedAt || refs.length !== 1 || !matchesKeptHead(refs[0], target, receipt)) return 'unavailable';
      const request = { projectId, projectCreatedAt: scope.projectCreatedAt, documentRefId: item.documentRefId, receipt };
      const intent = { ...journal, state: 'undo-intent' } as const;
      let started = false;
      const outcome = await ports.undo(request, async () => {
        intentAttempted = true;
        started = (await ports.database.writeMethodKeepJournal(jobId, ordinal, journal, intent)).status === 'updated';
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
      const restored = await ports.getProject(projectId);
      if (!started || !projectMethodTargetCurrent(restored, scope, target)) return 'uncertain';
      return (await ports.database.writeMethodKeepJournal(jobId, ordinal, intent, { ...intent, state: 'undone' })).status === 'updated' ? 'undone' : 'uncertain';
    });
  } catch { return intentAttempted ? 'uncertain' : 'unavailable'; }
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
      : projectMethodTargetCurrent(project, scope, target) ? 'undone' : null;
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
      replacementEpoch: photoReplacementEpoch(data.priorRef) };
    return (await ports.database.writeMethodKeepJournal(jobId, ordinal, journal, { operationId: journal.operationId, state: 'kept', publication })).status === 'updated'
      ? 'kept' : 'uncertain';
  }, 'uncertain');
}
