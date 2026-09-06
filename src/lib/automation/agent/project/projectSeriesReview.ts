import type { AutomationJobItem, AutomationJobLibraryVersionReceiptV1 } from '@/lib/automation/project/jobs/types';
import type { RestoreProjectDocumentVersionExpectationV1 } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';

/** A human's exact reviewed preimage. The runtime rereads and checks it atomically. */
export interface ProjectSeriesReviewDecisionRequestV1 {
  readonly jobId: string;
  readonly ordinal: number;
  readonly decision: 'kept' | 'put-back';
  readonly expectedReceipt: AutomationJobLibraryVersionReceiptV1;
  readonly expectedLibrary: RestoreProjectDocumentVersionExpectationV1;
}

export interface ProjectSeriesReviewDecisionResultV1 {
  readonly status: 'updated' | 'conflict' | 'unavailable' | 'uncertain';
}

export interface ProjectSeriesReviewLoadResultV1 {
  readonly items: readonly AutomationJobItem[];
  readonly corruptCount: number;
}

/** No reads, grants or writes. Null means the reviewed rollout is no longer the Library head. */
export function projectSeriesReviewExpectationV1(
  item: AutomationJobItem,
  project: LibraryProject | null,
): RestoreProjectDocumentVersionExpectationV1 | null {
  const receipt = item.libraryVersion;
  const ref = project?.documents.find((candidate) => candidate.id === item.documentRefId);
  if (item.status !== 'succeeded' || !project || !receipt || receipt.state !== 'committed'
    || !ref || ref.source.kind !== 'snapshot' || ref.source.tileDocumentId !== receipt.currentTileId) return null;
  const version = ref.versions?.find((candidate) => candidate.id === receipt.versionId);
  if (!version || version.tileDocumentId !== receipt.priorTileId) return null;
  return {
    expectedProjectUpdatedAt: project.updatedAt,
    expectedHeadTileDocumentId: ref.source.tileDocumentId,
    expectedHeadRevisionAtAdd: ref.revisionAtAdd,
    expectedVersionTileDocumentId: version.tileDocumentId,
    expectedVersionRevisionAtSave: version.revisionAtSave,
    expectedVersionSavedAt: version.savedAt,
  };
}
