import type { ProjectSeriesReviewDecisionRequestV1, ProjectSeriesReviewDecisionResultV1 } from '@/lib/automation/agent/project/projectSeriesReview';
import type { LibraryProject } from '@/lib/library/types';
import type { RestoreProjectDocumentVersionExpectationV1, RestoreProjectDocumentVersionResultV1 } from '@/lib/library/libraryDb';
import type { AutomationJobsDatabase } from './database';
import { automationJobAllowsSeriesReviewV1 } from './types';
import type { AutomationJobItem, AutomationJobLibraryReviewJournalV1, AutomationJobLibraryVersionReceiptV1 } from './types';

export interface ProjectSeriesRestorePortsV1 {
  readonly database: Pick<AutomationJobsDatabase, 'load' | 'listItems' | 'beginItemLibraryReviewV1' | 'settleItemLibraryReviewV1' | 'recordItemLibraryReviewV1'>;
  readonly readProject: (id: string) => Promise<LibraryProject | null>;
  readonly isOpen: (projectId: string, documentRefId: string) => boolean;
  readonly restore: (projectId: string, documentRefId: string, versionId: string, archiveId: string, savedAt: number, expected: RestoreProjectDocumentVersionExpectationV1, assertMayRestore: () => boolean) => Promise<RestoreProjectDocumentVersionResultV1>;
  readonly createOperationId: () => string;
  readonly now: () => number;
}

function sameReceipt(a: AutomationJobLibraryVersionReceiptV1 | undefined, b: AutomationJobLibraryVersionReceiptV1): boolean {
  return !!a && a.version === b.version && a.state === b.state && a.versionId === b.versionId
    && a.priorTileId === b.priorTileId && a.currentTileId === b.currentTileId
    && a.alternateVersionId === b.alternateVersionId && a.projectUpdatedAt === b.projectUpdatedAt && a.at === b.at;
}

/** Exact evidence of our swap, including the outgoing version; a matching head alone is insufficient. */
export function projectSeriesRestoreEvidenceV1(item: AutomationJobItem, project: LibraryProject | null): 'settled' | 'unchanged' | 'uncertain' {
  const journal = item.libraryReviewJournal;
  const ref = project?.documents.find((candidate) => candidate.id === item.documentRefId);
  if (!journal || !ref || ref.source.kind !== 'snapshot') return 'uncertain';
  const expected = journal.expectedReceipt;
  const original = ref.versions?.find((version) => version.id === expected.versionId);
  const archived = ref.versions?.find((version) => version.id === journal.operationId);
  if (ref.source.tileDocumentId === expected.priorTileId && ref.revisionAtAdd === journal.expectedVersionRevisionAtSave
    && !original && archived?.tileDocumentId === expected.currentTileId
    && archived.revisionAtSave === (journal.expectedHeadRevisionAtAdd ?? 0) && archived.savedAt === journal.savedAt) return 'settled';
  if (project?.updatedAt === journal.expectedProjectUpdatedAt && !archived
    && ref.source.tileDocumentId === expected.currentTileId && (ref.revisionAtAdd ?? null) === journal.expectedHeadRevisionAtAdd
    && original?.tileDocumentId === expected.priorTileId && original.revisionAtSave === journal.expectedVersionRevisionAtSave
    && original.savedAt === journal.expectedVersionSavedAt) return 'unchanged';
  return 'uncertain';
}

/** On reload only settle proven metadata. Never replay the Library mutation. */
export async function reconcileProjectSeriesRestoreV1(jobId: string, ordinal: number, ports: ProjectSeriesRestorePortsV1): Promise<ProjectSeriesReviewDecisionResultV1> {
  try {
    const loaded = await ports.database.load(jobId);
    const scope = loaded.job?.plan.projectLookRollout;
    if (!scope || !loaded.job || !automationJobAllowsSeriesReviewV1(loaded.job)) return { status: 'unavailable' };
    const item = (await ports.database.listItems(jobId)).items.find((row) => row.ordinal === ordinal);
    if (!item?.libraryReviewJournal) return { status: 'unavailable' };
    if (item.libraryReviewJournal.state === 'settled') return { status: 'updated' };
    const project = await ports.readProject(scope.projectId);
    const evidence = projectSeriesRestoreEvidenceV1(item, project);
    if (evidence === 'unchanged') return { status: 'unavailable' };
    const result = await ports.database.settleItemLibraryReviewV1(jobId, ordinal, item.libraryReviewJournal.operationId,
      evidence === 'settled' ? 'settled' : 'uncertain', project?.updatedAt);
    return { status: result.status === 'updated' && evidence === 'settled' ? 'updated' : 'uncertain' };
  } catch { return { status: 'uncertain' }; }
}

/** One explicit review choice; the journal bridges Jobs and Library without pretending they share a transaction. */
export async function decideProjectSeriesReviewV1(request: ProjectSeriesReviewDecisionRequestV1, ports: ProjectSeriesRestorePortsV1): Promise<ProjectSeriesReviewDecisionResultV1> {
  // Copy the reviewed primitives before the first await. Later UI edits cannot change this choice.
  const accepted = { ...request, expectedReceipt: { ...request.expectedReceipt }, expectedLibrary: { ...request.expectedLibrary } };
  let journalWritten = false;
  try {
    const loaded = await ports.database.load(accepted.jobId);
    const job = loaded.job; const scope = job?.plan.projectLookRollout;
    if (!job || !scope || !automationJobAllowsSeriesReviewV1(job)) return { status: 'unavailable' };
    const item = (await ports.database.listItems(accepted.jobId)).items.find((row) => row.ordinal === accepted.ordinal);
    if (!item || item.status !== 'succeeded' || !sameReceipt(item.libraryVersion, accepted.expectedReceipt)
      || accepted.expectedReceipt.state !== 'committed' || !accepted.expectedReceipt.currentTileId) return { status: 'conflict' };
    if (item.libraryReviewJournal) return reconcileProjectSeriesRestoreV1(accepted.jobId, accepted.ordinal, ports);
    const project = await ports.readProject(scope.projectId);
    const ref = project?.documents.find((row) => row.id === item.documentRefId);
    const version = ref?.versions?.find((row) => row.id === accepted.expectedReceipt.versionId);
    const expected = accepted.expectedLibrary;
    if (!project || !ref || ref.source.kind !== 'snapshot' || !version
      || project.updatedAt !== expected.expectedProjectUpdatedAt
      || ref.source.tileDocumentId !== expected.expectedHeadTileDocumentId || ref.revisionAtAdd !== expected.expectedHeadRevisionAtAdd
      || version.tileDocumentId !== expected.expectedVersionTileDocumentId || version.revisionAtSave !== expected.expectedVersionRevisionAtSave
      || version.savedAt !== expected.expectedVersionSavedAt
      || expected.expectedHeadTileDocumentId !== accepted.expectedReceipt.currentTileId
      || expected.expectedVersionTileDocumentId !== accepted.expectedReceipt.priorTileId) return { status: 'conflict' };
    if (accepted.decision === 'kept') {
      const result = await ports.database.recordItemLibraryReviewV1(accepted.jobId, accepted.ordinal, {
        expectedState: 'committed', expectedCurrentTileId: accepted.expectedReceipt.currentTileId,
        receipt: accepted.expectedReceipt, decision: 'kept',
      });
      return { status: result.status === 'updated' ? 'updated' : 'conflict' };
    }
    if (ports.isOpen(scope.projectId, item.documentRefId)) return { status: 'conflict' };
    const journal: AutomationJobLibraryReviewJournalV1 = {
      version: 1, operationId: ports.createOperationId(), state: 'intent', expectedReceipt: accepted.expectedReceipt,
      expectedProjectUpdatedAt: expected.expectedProjectUpdatedAt, expectedHeadRevisionAtAdd: expected.expectedHeadRevisionAtAdd ?? null,
      expectedVersionRevisionAtSave: expected.expectedVersionRevisionAtSave, expectedVersionSavedAt: expected.expectedVersionSavedAt, savedAt: ports.now(),
    };
    const begun = await ports.database.beginItemLibraryReviewV1(accepted.jobId, accepted.ordinal, journal);
    if (begun.status !== 'updated') return { status: 'conflict' };
    journalWritten = true;
    const restored = await ports.restore(scope.projectId, item.documentRefId, accepted.expectedReceipt.versionId,
      journal.operationId, journal.savedAt, expected, () => !ports.isOpen(scope.projectId, item.documentRefId));
    if (restored.status !== 'changed') {
      const recorded = await ports.database.settleItemLibraryReviewV1(accepted.jobId, accepted.ordinal, journal.operationId, 'conflict');
      return { status: recorded.status === 'updated' ? 'conflict' : 'uncertain' };
    }
    // Re-read both stores to prove the swap instead of trusting a returned success alone.
    return reconcileProjectSeriesRestoreV1(accepted.jobId, accepted.ordinal, ports);
  } catch {
    // A missing intent proves no restore was dispatched. After intent, retain
    // it for a read-only reconciliation; a thrown storage call may have committed.
    return { status: journalWritten ? 'uncertain' : 'unavailable' };
  }
}
