import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { projectMethodSource } from './projectMethodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { AutomationJobsDatabase } from './database';
import type { ProjectMethodExecutionPorts } from './projectMethodExecutor';
import type { ProjectMethodCandidateRecord, ProjectMethodKeepJournal, ProjectMethodPublicationReceipt, ProjectMethodTarget } from './projectMethodTypes';
import { decodeProjectMethodKeep, ProjectMethodNotPublishedError } from './projectMethodTypes';
import { methodJobJson, projectMethodTargetCurrent, readProjectMethodPlan } from './projectMethodPlan';

export interface ProjectMethodPublicationRequest {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly target: ProjectMethodTarget;
  readonly candidate: ProjectMethodCandidateRecord;
  readonly operationId: string;
  /** Rechecked synchronously in the Library transaction immediately before the head changes. */
  readonly assertCurrent: (project: LibraryProject) => boolean;
}
export interface ProjectMethodUndoRequest {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly documentRefId: string;
  readonly receipt: ProjectMethodPublicationReceipt;
}
export type ProjectMethodUndoRefusal = 'edited' | 'close-editor' | 'unavailable' | 'storage-refused' | 'editor-check';
export type ProjectMethodUndoOutcome = 'undone' | 'uncertain' | ProjectMethodUndoRefusal;
export interface ProjectMethodKeepPorts extends ProjectMethodExecutionPorts {
  readonly database: AutomationJobsDatabase;
  readonly getProject: (projectId: string) => Promise<LibraryProject | null>;
  /** One resource History command and one guarded Library version for this exact detached candidate. */
  readonly publish: (request: ProjectMethodPublicationRequest) => Promise<ProjectMethodPublicationReceipt>;
  /** Refuses if the head or the top History command has moved; never undoes later edits. */
  readonly canUndo?: (request: ProjectMethodUndoRequest) => boolean | ProjectMethodUndoRefusal;
  readonly undo: (request: ProjectMethodUndoRequest) => Promise<boolean | ProjectMethodUndoRefusal>;
  /**
   * A known refusal, such as a photo larger than this device's graphics can open, is found before the durable intent
   * so it never becomes an uncertain Keep that can no longer be retried elsewhere.
   */
  readonly refusePublication?: (target: ProjectMethodTarget) => string | null;
}
export type ProjectMethodKeepOutcome = 'kept' | 'already-kept' | 'stale-source' | 'storage-refused' | 'unavailable' | 'uncertain' | 'cannot-open' | 'not-kept';

/** Called only by the person's Keep action; a run or sample approval never calls this function. */
export async function keepProjectMethodResults(jobId: string, ordinals: readonly number[], ports: ProjectMethodKeepPorts,
  onResult?: (ordinal: number, outcome: ProjectMethodKeepOutcome, done: number) => Promise<void>): Promise<ProjectMethodKeepOutcome[]> {
  const selected = [...ordinals];
  if (!selected.length || selected.length > 256 || selected.some(n => !Number.isSafeInteger(n) || n < 0) || new Set(selected).size !== selected.length) return ['unavailable'];
  const outcomes: ProjectMethodKeepOutcome[] = [];
  for (const ordinal of selected) {
    const outcome = await keepOne(jobId, ordinal, ports);
    outcomes.push(outcome);
    await onResult?.(ordinal, outcome, outcomes.length);
  }
  return outcomes;
}
async function keepOne(jobId: string, ordinal: number, ports: ProjectMethodKeepPorts): Promise<ProjectMethodKeepOutcome> {
  let intent: ProjectMethodKeepJournal | null = null;
  try {
    const job = (await ports.database.load(jobId)).job;
    if (!job || job.lease || !['succeeded', 'interrupted', 'failed', 'cancelled', 'paused'].includes(job.status)) return 'unavailable';
    const { scope, projectId } = await readProjectMethodPlan(job.plan);
    const ledger = await ports.database.listItems(jobId);
    const item = ledger.items.find(row => row.ordinal === ordinal);
    const target = scope.targets[ordinal];
    if (ledger.corruptCount || !item || item.status !== 'succeeded' || !item.methodResult || !target) return 'unavailable';
    if (item.methodKeep) return item.methodKeep.state === 'kept' ? 'already-kept' : 'uncertain';
    const candidate = await ports.database.readMethodCandidate(jobId, ordinal);
    if (!candidate) return 'storage-refused';
    const project = await ports.getProject(projectId);
    if (!projectMethodTargetCurrent(project, scope, target)) return 'stale-source';
    const source = await ports.readSource(project!, target.documentRefId);
    if (methodJobJson(await methodSampleWitness(projectMethodSource(target).id, source)) !== methodJobJson(projectMethodSource(target))) return 'stale-source';
    const latest = await ports.getProject(projectId);
    if (!projectMethodTargetCurrent(latest, scope, target)) return 'stale-source';
    if (ports.refusePublication?.(target)) return 'cannot-open';
    intent = { operationId: crypto.randomUUID(), state: 'intent' };
    if ((await ports.database.writeMethodKeepJournal(jobId, ordinal, null, intent)).status !== 'updated') return 'uncertain';
    // The durable intent precedes the only publication call. A crash from here is never automatically replayed.
    const publication = await ports.publish({ projectId, projectCreatedAt: scope.projectCreatedAt, target, candidate, operationId: intent.operationId,
      assertCurrent: current => current.id === projectId && projectMethodTargetCurrent(current, scope, target) });
    const journal: ProjectMethodKeepJournal = { ...intent, state: 'kept', publication };
    const after = await ports.getProject(projectId);
    const ref = after?.documents.find(row => row.id === target.documentRefId);
    if (!decodeProjectMethodKeep(journal) || publication.operationId !== intent.operationId || target.headTileDocumentId !== null && publication.priorHeadTileDocumentId !== target.headTileDocumentId
      || after?.createdAt !== scope.projectCreatedAt || ref?.source.kind !== 'snapshot' || ref.source.tileDocumentId !== publication.headTileDocumentId
      || ref.revisionAtAdd !== publication.documentRevision || ref.versions?.length !== target.versionCount + 1
      || !ref.versions.some(v => v.id === publication.versionId && v.tileDocumentId === publication.priorHeadTileDocumentId)) throw new Error(COPY.uncertainPublication);
    if ((await ports.database.writeMethodKeepJournal(jobId, ordinal, intent, journal)).status !== 'updated') return 'uncertain';
    return 'kept';
  } catch (error) {
    if (intent) {
      // A proven non-publication withdraws its intent so the photo can be kept later; the store refuses the withdrawal
      // if a publication receipt exists, and then the intent stays the no-replay fence.
      if (error instanceof ProjectMethodNotPublishedError) {
        try { if ((await ports.database.releaseMethodKeepIntent(jobId, ordinal, intent, error.markerWritten)).status === 'updated') return 'not-kept'; } catch { /* Fall through to uncertain. */ }
      }
      try { await ports.database.writeMethodKeepJournal(jobId, ordinal, intent, { ...intent, state: 'uncertain' }); } catch { /* The intent remains the no-replay fence. */ }
      return 'uncertain';
    }
    return 'storage-refused';
  }
}

export async function undoProjectMethodResult(jobId: string, ordinal: number, ports: ProjectMethodKeepPorts): Promise<ProjectMethodUndoOutcome> {
  let intent: ProjectMethodKeepJournal | null = null;
  try {
    const job = (await ports.database.load(jobId)).job;
    if (!job || job.lease) return 'unavailable';
    const { scope, projectId } = await readProjectMethodPlan(job.plan);
    const item = (await ports.database.listItems(jobId)).items.find(row => row.ordinal === ordinal);
    const journal = item?.methodKeep;
    if (!journal || journal.state !== 'kept' || !journal.publication) return 'unavailable';
    const project = await ports.getProject(projectId);
    const ref = project?.documents.find(row => row.id === item.documentRefId);
    if (!project || project.createdAt !== scope.projectCreatedAt || ref?.source.kind !== 'snapshot'
      || ref.source.tileDocumentId !== journal.publication.headTileDocumentId || ref.revisionAtAdd !== journal.publication.documentRevision) return 'unavailable';
    const request = { projectId, projectCreatedAt: scope.projectCreatedAt, documentRefId: item.documentRefId, receipt: journal.publication };
    const allowed = ports.canUndo?.(request) ?? true;
    if (allowed !== true) return allowed || 'unavailable';
    intent = { ...journal, state: 'undo-intent' };
    if ((await ports.database.writeMethodKeepJournal(jobId, ordinal, journal, intent)).status !== 'updated') return 'uncertain';
    const outcome = await ports.undo(request);
    if (outcome !== true) {
      if (!outcome) return 'uncertain';
      await ports.database.writeMethodKeepJournal(jobId, ordinal, intent, journal).catch(() => undefined);
      return outcome;
    }
    const restored = await ports.getProject(projectId);
    if (!projectMethodTargetCurrent(restored, scope, scope.targets[ordinal]!)) return 'uncertain';
    return (await ports.database.writeMethodKeepJournal(jobId, ordinal, intent, { ...intent, state: 'undone' })).status === 'updated' ? 'undone' : 'uncertain';
  } catch { return intent ? 'uncertain' : 'unavailable'; }
}

/** Read-only reconciliation of a lost Keep acknowledgement; this never dispatches publication again. */
export async function reconcileProjectMethodKeep(jobId: string, ordinal: number, ports: ProjectMethodKeepPorts): Promise<'kept' | 'uncertain' | 'unavailable'> {
  try {
    const job = (await ports.database.load(jobId)).job;
    if (!job || job.lease) return 'unavailable';
    const { scope, projectId } = await readProjectMethodPlan(job.plan);
    const item = (await ports.database.listItems(jobId)).items.find(row => row.ordinal === ordinal);
    const journal = item?.methodKeep;
    if (!journal || !item.methodResult) return 'unavailable';
    if (journal.state === 'kept') return 'kept';
    if (!['intent', 'uncertain'].includes(journal.state) || journal.publication) return 'uncertain';
    const data = await ports.database.readMethodPublicationData(journal.operationId);
    const candidate = await ports.database.readMethodCandidate(jobId, ordinal);
    const target = scope.targets[ordinal];
    const project = await ports.getProject(projectId);
    const ref = project?.documents.find(row => row.id === item.documentRefId);
    if (!data || !candidate || !target || data.jobId !== jobId || data.ordinal !== ordinal || data.projectId !== projectId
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
