import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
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
