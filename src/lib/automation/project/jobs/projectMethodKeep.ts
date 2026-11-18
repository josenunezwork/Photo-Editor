import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { projectMethodSource } from './projectMethodTypes';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { AutomationJobsDatabase } from './database';
import type { ProjectMethodExecutionPorts } from './projectMethodExecutor';
import type { ProjectMethodCandidateRecord, ProjectMethodKeepJournal, ProjectMethodPublicationReceipt, ProjectMethodRekeepEditorRefusal, ProjectMethodScope, ProjectMethodTarget } from './projectMethodTypes';
import { decodeProjectMethodKeep, ProjectMethodNotPublishedError } from './projectMethodTypes';
import { methodJobJson, projectMethodTargetCurrent, readProjectMethodPlan } from './projectMethodPlan';
import type { AutomationJobItem } from './types';
import type { GeneralImageMethodRecipeArtifact } from '@/lib/automation/generalImage/methodRecipeTypes';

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
export type ProjectMethodUndoRefusal = 'edited' | 'close-editor' | 'unavailable' | 'storage-refused' | 'editor-check' | 'editor-busy';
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
}
export type ProjectMethodKeepRefusal = 'cannot-open' | 'keep-storage' | 'versions-full' | 'keep-check-unavailable';
export type ProjectMethodKeepOutcome = ProjectMethodKeepRefusal | ProjectMethodRekeepEditorRefusal | 'kept' | 'already-kept' | 'stale-source' | 'storage-refused' | 'unavailable' | 'uncertain' | 'not-kept' | 'editor-busy';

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
  mode: 'card' | 'ready-only' = 'card'): Promise<ProjectMethodKeepOutcome[]> {
  const selected = [...ordinals];
  if (!selected.length || selected.length > 256 || selected.some(n => !Number.isSafeInteger(n) || n < 0) || new Set(selected).size !== selected.length) return ['unavailable'];
  const outcomes: ProjectMethodKeepOutcome[] = [];
  for (const ordinal of selected) {
    const outcome = await keepOne(jobId, ordinal, ports, mode === 'ready-only');
    outcomes.push(outcome);
    await onResult?.(ordinal, outcome, outcomes.length);
  }
  return outcomes;
}
async function keepOne(jobId: string, ordinal: number, ports: ProjectMethodKeepPorts, readyOnly: boolean): Promise<ProjectMethodKeepOutcome> {
  let attempt: ProjectMethodKeepJournal | null = null;
  let previous: ProjectMethodKeepJournal | null = null;
  let startAttempted = false;
  let started = false;
  try {
    const job = (await ports.database.load(jobId)).job;
    if (!job || job.lease || !['succeeded', 'interrupted', 'failed', 'cancelled', 'paused'].includes(job.status)) return 'unavailable';
    const { scope, projectId, version } = await readProjectMethodPlan(job.plan);
    const ledger = await ports.database.listItems(jobId);
    const item = ledger.items.find(row => row.ordinal === ordinal);
    const target = scope.targets[ordinal];
    if (!item || item.status !== 'succeeded' || !item.methodResult || !target || item.documentRefId !== target.documentRefId) return 'unavailable';
    previous = item.methodKeep ?? null;
    if (previous && previous.state !== 'undone') return previous.state === 'kept' ? 'already-kept' : 'uncertain';
    if (previous && readyOnly) return 'unavailable';
    const project = await ports.getProject(projectId);
    if (!projectMethodTargetCurrent(project, scope, target)) return 'stale-source';
    if (version.definition.schema !== 'general-image-method-v6') return 'unavailable';
    const refusal = await ports.refusePublication?.(project!, target, version.definition.artifact.targetProfile, previous !== null);
    if (refusal) return refusal;
    const candidate = await ports.database.readMethodCandidate(jobId, ordinal);
    if (!candidate) return 'storage-refused';
    if (!await projectMethodSourceMatches(project!, target, ports.readSource)) return 'stale-source';
    const latest = await ports.getProject(projectId);
    if (!projectMethodTargetCurrent(latest, scope, target)) return 'stale-source';
    const journalIntent = { operationId: crypto.randomUUID(), state: 'intent', retryFrom: previous?.publication ?? null } as const;
    attempt = journalIntent;
    activeKeeps.add(journalIntent.operationId);
    const publication = await ports.publish({ projectId, projectCreatedAt: scope.projectCreatedAt, target, candidate, operationId: journalIntent.operationId,
      undoneOperationId: previous?.operationId, assertCurrent: current => current.id === projectId && projectMethodTargetCurrent(current, scope, target) },
      async () => {
        // The host acquires the editor lock and checks History before crossing the durable boundary.
        startAttempted = true;
        started = (await ports.database.writeMethodKeepJournal(jobId, ordinal, previous, journalIntent)).status === 'updated';
        return started;
      });
    if (!started) return 'uncertain';
    const journal: ProjectMethodKeepJournal = { operationId: attempt.operationId, state: 'kept', publication };
    const after = await ports.getProject(projectId);
    const ref = after?.documents.find(row => row.id === target.documentRefId);
    if (!decodeProjectMethodKeep(journal) || publication.operationId !== attempt.operationId || target.headTileDocumentId !== null && publication.priorHeadTileDocumentId !== target.headTileDocumentId
      || after?.createdAt !== scope.projectCreatedAt || ref?.source.kind !== 'snapshot' || ref.source.tileDocumentId !== publication.headTileDocumentId
      || ref.revisionAtAdd !== publication.documentRevision || ref.versions?.length !== target.versionCount + 1
      || !ref.versions.some(v => v.id === publication.versionId && v.tileDocumentId === publication.priorHeadTileDocumentId)) throw new Error(COPY.uncertainPublication);
    if ((await ports.database.writeMethodKeepJournal(jobId, ordinal, attempt, journal)).status !== 'updated') return 'uncertain';
    return 'kept';
  } catch (error) {
    if (attempt && error instanceof ProjectMethodNotPublishedError) {
      try {
        if (!startAttempted || started && (await ports.database.releaseMethodKeepIntent(jobId, ordinal, attempt, error.markerWritten)).status === 'updated') {
          return error.rekeepRefusal ?? (error.staleSource ? 'stale-source' : error.editorBusy ? 'editor-busy' : error.storageFull ? 'keep-storage' : 'not-kept');
        }
      } catch { /* A failed withdrawal leaves the intent fenced. */ }
    }
    if (attempt && startAttempted) {
      try { await ports.database.writeMethodKeepJournal(jobId, ordinal, attempt, { ...attempt, state: 'uncertain' }); } catch { /* The intent remains the no-replay fence. */ }
      return 'uncertain';
    }
    return 'storage-refused';
  } finally { if (attempt) activeKeeps.delete(attempt.operationId); }
}

const activeKeeps = new Set<string>();
const activeUndos = new Set<string>();
const undoKey = (jobId: string, ordinal: number) => JSON.stringify([jobId, ordinal]);

function matchesKeptHead(ref: LibraryDocumentRef | undefined, target: ProjectMethodTarget, receipt: ProjectMethodPublicationReceipt): boolean {
  return ref?.source.kind === 'snapshot' && ref.source.tileDocumentId === receipt.headTileDocumentId
    && ref.revisionAtAdd === receipt.documentRevision && ref.versions?.length === target.versionCount + 1
    && ref.versions.some(version => version.id === receipt.versionId && version.tileDocumentId === receipt.priorHeadTileDocumentId);
}

export async function undoProjectMethodResult(jobId: string, ordinal: number, ports: ProjectMethodKeepPorts): Promise<ProjectMethodUndoOutcome> {
  const key = undoKey(jobId, ordinal);
  if (activeUndos.has(key)) return 'editor-busy';
  activeUndos.add(key);
  let intentAttempted = false;
  try {
    const job = (await ports.database.load(jobId)).job;
    if (!job || job.lease) return 'unavailable';
    const { scope, projectId } = await readProjectMethodPlan(job.plan);
    const item = (await ports.database.listItems(jobId)).items.find(row => row.ordinal === ordinal);
    const journal = item?.methodKeep;
    const target = scope.targets[ordinal];
    if (!journal || journal.state !== 'kept' || !journal.publication || !target || item.documentRefId !== target.documentRefId) return 'unavailable';
    const project = await ports.getProject(projectId);
    const refs = project?.documents.filter(row => row.id === item.documentRefId) ?? [];
    if (project?.createdAt !== scope.projectCreatedAt || refs.length !== 1 || !matchesKeptHead(refs[0], target, journal.publication)) return 'unavailable';
    const request = { projectId, projectCreatedAt: scope.projectCreatedAt, documentRefId: item.documentRefId, receipt: journal.publication };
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
  } catch { return intentAttempted ? 'uncertain' : 'unavailable'; }
  finally { activeUndos.delete(key); }
}

/** A reopened review can settle an old intent from the Library head without replaying History or writing any photo. */
export async function reconcileProjectMethodUndo(jobId: string, item: AutomationJobItem,
  ports: Pick<ProjectMethodKeepPorts, 'database' | 'getProject'>): Promise<'kept' | 'undone' | 'uncertain'> {
  const key = undoKey(jobId, item.ordinal);
  const intent = item.methodKeep;
  if (item.jobId !== jobId || intent?.state !== 'undo-intent' || !intent.publication || activeUndos.has(key)) return 'uncertain';
  activeUndos.add(key);
  try {
    const job = (await ports.database.load(jobId)).job;
    if (!job || job.lease) return 'uncertain';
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
  } catch { return 'uncertain'; }
  finally { activeUndos.delete(key); }
}

export type ProjectMethodKeepReconciliation = 'kept' | 'prepared' | 'uncertain' | 'unavailable' | { readonly undoneOperationId: string };

/** A lost Keep acknowledgement can settle the journal without replaying History or writing a photo. */
export async function reconcileProjectMethodKeep(jobId: string, ordinal: number,
  ports: Pick<ProjectMethodKeepPorts, 'database' | 'getProject'>): Promise<ProjectMethodKeepReconciliation> {
  try {
    const job = (await ports.database.load(jobId)).job;
    if (!job || job.lease) return 'unavailable';
    const { scope, projectId } = await readProjectMethodPlan(job.plan);
    const item = (await ports.database.listItems(jobId)).items.find(row => row.ordinal === ordinal);
    const journal = item?.methodKeep;
    if (!journal || !item.methodResult) return 'unavailable';
    if (journal.state === 'kept') return 'kept';
    if (!['intent', 'uncertain'].includes(journal.state) || journal.publication || activeKeeps.has(journal.operationId)) return 'uncertain';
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
      || project?.createdAt !== scope.projectCreatedAt || ref?.source.kind !== 'snapshot' || ref.source.tileDocumentId !== data.nextTileDocumentId
      || ref.revisionAtAdd !== data.nextRevision || ref.versions?.length !== target.versionCount + 1
      || !ref.versions.some(version => version.id === data.operationId && version.tileDocumentId === (data.priorRef.source.kind === 'snapshot' ? data.priorRef.source.tileDocumentId : ''))) return 'uncertain';
    const publication: ProjectMethodPublicationReceipt = { operationId: data.operationId, commandId: data.commandId, versionId: data.operationId,
      headTileDocumentId: data.nextTileDocumentId, priorHeadTileDocumentId: data.priorRef.source.tileDocumentId, documentRevision: data.nextRevision };
    return (await ports.database.writeMethodKeepJournal(jobId, ordinal, journal, { operationId: journal.operationId, state: 'kept', publication })).status === 'updated'
      ? 'kept' : 'uncertain';
  } catch { return 'uncertain'; }
}
