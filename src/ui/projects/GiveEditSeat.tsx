import { Suspense, lazy, useEffect, useState } from 'react';

import { requestGiveEdit, useGiveEditStore } from '@/state/giveEditStore';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink, linkedProjectPhoto } from './projectDocumentLinkState';

const GiveEditDialog = lazy(async () => ({ default: (await import('./give-edit-lazy/GiveEditDialog')).GiveEditDialog }));

/** Tells the editor whether the open photo's project has other photos, and holds the dialog that gives them its edit. */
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
  return wasAsked ? <Suspense fallback={null}><GiveEditDialog /></Suspense> : null;
}
