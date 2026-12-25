import { Suspense, lazy, useEffect, useState } from 'react';

import { closeGiveEdit, GIVEN_EDITS_KEY, requestGiveEdit, useGiveEditStore } from '@/state/giveEditStore';
import { useLibraryStore } from '@/state/libraryStore';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { DIALOG_WIDTH_LG } from '@/ui/primitives/dialogLayout';
import { getProjectDocumentLink, linkedProjectPhoto } from './projectDocumentLinkState';

const GiveEditDialog = retryableSurface(async () => ({ default: (await import('./give-edit-lazy/GiveEditDialog')).GiveEditDialog }), 'Give This Edit to…', 'dialog', { widthClass: DIALOG_WIDTH_LG, rows: 6 });
// Without its code there is no offer this time; the next start of the app tries again.
const LatePhotoWatch = lazy(() => import('./give-edit-lazy/LatePhotoWatch').then(({ LatePhotoWatch: Watch }) => ({ default: Watch }), () => ({ default: () => null })));

const hasGiven = (): boolean => {
  try { return localStorage.getItem(GIVEN_EDITS_KEY) !== null; } catch { return false; }
};

/**
 * Tells the editor whether the open photo's project has other photos, and holds the dialog that gives them its edit. A photo that joins a
 * project after that is offered the same edit; with none ever given, nothing of this is loaded.
 */
export function GiveEditSeat() {
  const isAsked = useGiveEditStore((state) => state.request !== null);
  const [wasAsked, setWasAsked] = useState(false);
  const [gaveBefore] = useState(hasGiven);
  if (isAsked && !wasAsked) setWasAsked(true);
  useEffect(() => {
    useGiveEditStore.setState({ offerFor: (documentId, copied) => {
      const link = getProjectDocumentLink(documentId);
      const project = link && useLibraryStore.getState().projects.find(({ id }) => id === link.projectId);
      if (!link || !project || !linkedProjectPhoto(project, link)) return null;
      const photos = project.documents.filter(({ id, source }) => id !== link.refId && source.kind !== 'placeholder').length;
      return photos === 0 ? null : { photos, open: () => requestGiveEdit({ projectId: project.id, fromPhotoId: link.refId, copied }) };
    } });
    return () => useGiveEditStore.setState({ offerFor: () => null });
  }, []);
  return (
    <>
      {wasAsked ? <Suspense fallback={null}><GiveEditDialog loadOpen={isAsked} onLoadClose={closeGiveEdit} /></Suspense> : null}
      {wasAsked || gaveBefore ? <Suspense fallback={null}><LatePhotoWatch /></Suspense> : null}
    </>
  );
}
