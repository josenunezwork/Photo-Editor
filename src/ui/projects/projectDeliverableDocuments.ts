import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { ProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import type { LibraryDocumentRef } from '@/lib/library/types';

/**
 * The photos the next export would deliver. A photo whose look is held (a result not yet kept) or still needs a
 * check is left out of a kept-look export, so the delivery bar never counts it as changed.
 */
export function projectDeliverableDocuments(
  documents: readonly LibraryDocumentRef[],
  lookStates: ReadonlyMap<string, ProjectPhotoLookState> | undefined,
): readonly LibraryDocumentRef[] {
  return documents.filter(ref => {
    if (ref.source.kind === 'placeholder') return false;
    const state = lookStates?.get(ref.id);
    return state !== 'ready' && state !== 'needs-check';
  });
}

const isRejected = (ref: LibraryDocumentRef) => ref.flag === 'reject';

/**
 * The photos the delivery bar compares with the last export. A culled reject that was never exported was left out on
 * purpose (one-click Export and the dialog's "All except rejects"), so it is not "changed"; one already exported still is.
 */
export function projectDeliveryDiffDocuments(
  documents: readonly LibraryDocumentRef[],
  lookStates: ReadonlyMap<string, ProjectPhotoLookState> | undefined,
  heads: Pick<ProjectDeliveryHeads, 'heads'>,
): readonly LibraryDocumentRef[] {
  return projectDeliverableDocuments(documents, lookStates).filter(ref => !isRejected(ref) || heads.heads[ref.id] !== undefined);
}

/**
 * The one-click export leaves culled rejects out when the photos hold both rejects and others, as the export dialog's
 * "All except rejects" default does. All rejects, or none, export as before. `rejectsLeftOut` is how many went.
 */
export function withoutCulledRejects(documents: readonly LibraryDocumentRef[]): {
  readonly documents: readonly LibraryDocumentRef[];
  readonly rejectsLeftOut: number;
} {
  const kept = documents.filter(ref => !isRejected(ref));
  return kept.length === 0 || kept.length === documents.length ? { documents, rejectsLeftOut: 0 }
    : { documents: kept, rejectsLeftOut: documents.length - kept.length };
}

/**
 * Which scope name a one-click export of every deliverable photo records: everything, everything but culled rejects,
 * or only the finished photos (some held or needing a check stayed out too).
 */
export function quickExportScopeKind(exported: number, exportable: number, rejectsLeftOut: number): 'all' | 'except-rejects' | 'finished' {
  if (exported === exportable) return 'all';
  return rejectsLeftOut > 0 && exported + rejectsLeftOut === exportable ? 'except-rejects' : 'finished';
}
