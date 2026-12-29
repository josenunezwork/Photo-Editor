import { goesOut, type PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import type { ProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import type { LibraryDocumentRef } from '@/lib/library/types';

/** The photos on this device the next export would deliver, by the one rule for what goes out (`photoStanding`). */
export function projectDeliverableDocuments(
  documents: readonly LibraryDocumentRef[],
  decisions: PhotoDecisions,
): readonly LibraryDocumentRef[] {
  return documents.filter(ref => ref.source.kind !== 'placeholder' && goesOut(ref.id, decisions));
}

const isRejected = (ref: LibraryDocumentRef) => ref.flag === 'reject';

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
 * The photos the delivery bar compares with the last export. Built on withoutCulledRejects so it never drifts from
 * one-click Export: a culled reject that was never exported was left out on purpose, so it is not "changed"; one
 * already exported still is. When every photo is a reject nothing is culled, so all of them count.
 */
export function projectDeliveryDiffDocuments(
  documents: readonly LibraryDocumentRef[],
  decisions: PhotoDecisions,
  heads: Pick<ProjectDeliveryHeads, 'heads'>,
): readonly LibraryDocumentRef[] {
  const deliverable = projectDeliverableDocuments(documents, decisions);
  const delivered = new Set(withoutCulledRejects(deliverable).documents);
  return deliverable.filter(ref => delivered.has(ref) || heads.heads[ref.id] !== undefined);
}

/**
 * Whether a broken-off export was asked for every photo that goes out, or every finished one. Its receipt keeps a
 * count only, so what remains of any smaller export is not known; the changed photos are offered there instead.
 */
export function wasWholeExport(total: number, documents: readonly LibraryDocumentRef[], finished: readonly LibraryDocumentRef[], decisions: PhotoDecisions): boolean {
  return total === finished.length || total === withoutCulledRejects(projectDeliverableDocuments(documents, decisions)).documents.length;
}

/**
 * Which scope name a one-click export of every deliverable photo records: everything, everything but culled rejects,
 * or only the finished photos (some held or needing a check stayed out too).
 */
export function quickExportScopeKind(exported: number, exportable: number, rejectsLeftOut: number): 'all' | 'except-rejects' | 'finished' {
  if (exported === exportable) return 'all';
  return rejectsLeftOut > 0 && exported + rejectsLeftOut === exportable ? 'except-rejects' : 'finished';
}
