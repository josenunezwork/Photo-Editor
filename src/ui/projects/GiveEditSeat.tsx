import { Suspense, lazy, useEffect, useRef, useState } from 'react';

import { GIVEN_EDITS_KEY, requestGiveEdit, useGiveEditStore } from '@/state/giveEditStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { getProjectDocumentLink, linkedProjectPhoto } from './projectDocumentLinkState';

const GiveEditDialog = lazy(async () => ({ default: (await import('./give-edit-lazy/GiveEditDialog')).GiveEditDialog }));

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
  const showToast = useCanvasActions()?.showToast;
  const latest = useRef(showToast);
  useEffect(() => { latest.current = showToast; }, [showToast]);
  useEffect(() => {
    if (!wasAsked && !hasGiven()) return;
    let isOver = false;
    let stop: (() => void) | undefined;
    // Without the module there is no offer this time; the next start of the app tries again.
    void import('./give-edit-lazy/givenEdits').then(({ watchForLatePhotos }) => { if (!isOver) stop = watchForLatePhotos(() => latest.current); }, () => undefined);
    return () => { isOver = true; stop?.(); };
  }, [wasAsked]);
  return wasAsked ? <Suspense fallback={null}><GiveEditDialog /></Suspense> : null;
}
