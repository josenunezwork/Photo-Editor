import { PROJECT_METHOD_EXPORTED_FIX_KINDS } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { goesOut, photoStanding, type PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { BatchExportReviewRequest } from './batch-export-review-lazy/ProjectBatchExportReviewDialog';
import { earlierVersionCount } from './projectPhotoCardMeta';

/** What an export sends, by kind. The three add up to its photos. */
export interface ExportSplit {
  readonly results: number;
  /** Photos the person chose to send as they are, and photos with neither a look nor any edit. */
  readonly originals: number;
  /** Photos without a look that have edits of their own, so "original" would be untrue. */
  readonly withoutLook: number;
}

const hasEdits = (ref: LibraryDocumentRef) => (ref.versions?.length ?? 0) > 0;

export function exportSplit(documents: readonly LibraryDocumentRef[], decisions: PhotoDecisions): ExportSplit {
  const split = { results: 0, originals: 0, withoutLook: 0 };
  for (const ref of documents) {
    const standing = photoStanding(ref.id, decisions);
    split[standing === 'result' ? 'results' : standing === 'original' || !hasEdits(ref) ? 'originals' : 'withoutLook'] += 1;
  }
  return split;
}

/** What the band and Ask say about the band's Export: its count, its split, and the photos the look does not cover. */
export function bandExport(documents: readonly LibraryDocumentRef[], decisions: PhotoDecisions, leftAloneIds: ReadonlySet<string>) {
  const leftAlone = documents.filter(ref => leftAloneIds.has(ref.id));
  return {
    exportCount: documents.length,
    exportSplit: exportSplit(documents, decisions),
    ...(leftAloneIds.size > 0 ? { leftAloneInExport: leftAlone.length } : {}),
    ...(leftAlone.some(ref => hasEdits(ref) || photoStanding(ref.id, decisions) === 'result') ? { leftAloneEdited: true as const } : {}),
  };
}

/**
 * The photos with nothing left to decide: every result, every original the person chose, and photos they edited
 * without a look.
 */
export function finishedPhotos(documents: readonly LibraryDocumentRef[], decisions: PhotoDecisions): readonly LibraryDocumentRef[] {
  return documents.filter(ref => goesOut(ref.id, decisions)
    && (photoStanding(ref.id, decisions) !== 'plain' || earlierVersionCount(ref) > 0));
}

/** The photos the person finished themselves, by hand or with Ask. */
export const ownFixPhotoIds = (fixKinds: PhotoDecisions['fixKinds']): ReadonlySet<string> =>
  new Set([...fixKinds].flatMap(([id, kind]) => PROJECT_METHOD_EXPORTED_FIX_KINDS.includes(kind) ? [id] : []));

/** The photos the person chose to leave out of every export (Leave Out). */
export const leftOutPhotoIds = (fixKinds: PhotoDecisions['fixKinds']): ReadonlySet<string> =>
  new Set([...fixKinds].flatMap(([id, kind]) => kind === 'left-out' ? [id] : []));

/**
 * An export request without the photos the person left out, in every choice of its menu: "All photos" too. The sheet
 * still names them, from the project's own list.
 */
export function withoutLeftOut(request: BatchExportReviewRequest): BatchExportReviewRequest {
  const { fixKinds, documents, scopeOptions } = request;
  const leftOut = fixKinds && leftOutPhotoIds(fixKinds);
  if (!leftOut?.size) return request;
  const stay = (refs: readonly LibraryDocumentRef[]) => refs.filter(ref => !leftOut.has(ref.id));
  return { ...request, documents: stay(documents),
    ...(scopeOptions ? { scopeOptions: scopeOptions.map(option => ({ ...option, documents: stay(option.documents) })) } : {}) };
}
