import { Suspense, lazy, useEffect, useState } from 'react';

import { closeAllPhotos, closeGiveEdit, GIVEN_EDITS_KEY, requestGiveEdit, useGiveEditStore } from '@/state/giveEditStore';
import { useLibraryStore } from '@/state/libraryStore';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { DIALOG_WIDTH_LG, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { getProjectDocumentLink, linkedProjectPhoto } from './projectDocumentLinkState';

const GiveEditDialog = retryableSurface(async () => ({ default: (await import('./give-edit-lazy/GiveEditDialog')).GiveEditDialog }), 'Give This Edit to…', 'dialog', { widthClass: DIALOG_WIDTH_LG, rows: 6 });
const AllPhotosDialog = retryableSurface(async () => ({ default: (await import('./all-photos-lazy/AllPhotosDialog')).AllPhotosDialog }), 'In All Photos', 'dialog', { widthClass: DIALOG_WIDTH_XL, rows: 8 });
// Without its code there is no offer this time; the next start of the app tries again.
const LatePhotoWatch = lazy(() => import('./give-edit-lazy/LatePhotoWatch').then(({ LatePhotoWatch: Watch }) => ({ default: Watch }), () => ({ default: () => null })));

const hasGiven = (): boolean => {
  try { return localStorage.getItem(GIVEN_EDITS_KEY) !== null; } catch { return false; }
};

function placeOf(documentId: string) {
  const link = getProjectDocumentLink(documentId);
  const project = link && useLibraryStore.getState().projects.find(({ id }) => id === link.projectId);
  if (!link || !project || !linkedProjectPhoto(project, link)) return null;
  const others = project.documents.filter(({ id, source }) => id !== link.refId && source.kind !== 'placeholder').length;
  return others === 0 ? null : { projectId: project.id, photoId: link.refId, others };
}

/**
 * Tells the editor whether the open photo's project has other photos, and holds the dialogs that give them its edit or find in them what
 * was marked. A photo that joins a project after an edit was given is offered the same edit; with none ever given, nothing of this is loaded.
 */
export function GiveEditSeat() {
  const isAsked = useGiveEditStore((state) => state.request !== null);
  const [wasAsked, setWasAsked] = useState(false);
  const [gaveBefore] = useState(hasGiven);
  if (isAsked && !wasAsked) setWasAsked(true);
  const isLooking = useGiveEditStore((state) => state.allPhotos !== null);
  const [hasLooked, setHasLooked] = useState(false);
  if (isLooking && !hasLooked) setHasLooked(true);
  useEffect(() => {
    useGiveEditStore.setState({ placeOf, offerFor: (documentId, copied) => {
      const place = placeOf(documentId);
      return place && { photos: place.others, open: () => requestGiveEdit({ projectId: place.projectId, fromPhotoId: place.photoId, copied }) };
    } });
    return () => useGiveEditStore.setState({ placeOf: () => null, offerFor: () => null });
  }, []);
  return (
    <>
      {wasAsked ? <Suspense fallback={null}><GiveEditDialog loadOpen={isAsked} onLoadClose={closeGiveEdit} /></Suspense> : null}
      {hasLooked ? <Suspense fallback={null}><AllPhotosDialog loadOpen={isLooking} onLoadClose={closeAllPhotos} /></Suspense> : null}
      {wasAsked || gaveBefore ? <Suspense fallback={null}><LatePhotoWatch /></Suspense> : null}
    </>
  );
}
