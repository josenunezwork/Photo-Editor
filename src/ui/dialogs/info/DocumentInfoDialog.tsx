import { useEffect, useState } from 'react';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { resolveProjectCollectionSaveStatus } from '@/ui/projects/projectCollectionSaveStatus';
import { getProjectDocumentLink, linkedProjectPhoto } from '@/ui/projects/projectDocumentLinkState';
import { documentInfoSections } from './documentInfoModel';
import { INFO_COPY as COPY } from './infoCopy';
import { InfoSheet } from './InfoSheet';
import type { InfoSection } from './infoSheetModel';

export function DocumentInfoDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return open ? <OpenDocumentInfo onClose={() => onOpenChange(false)} /> : null;
}

function OpenDocumentInfo({ onClose }: { onClose: () => void }) {
  const document = useEditorStore(state => state.document);
  const dirty = useEditorStore(state => state.dirty);
  const savedProjectName = useEditorStore(state => state.savedProjectName);
  const savedProjectDestination = useEditorStore(state => state.savedProjectDestination);
  const projects = useLibraryStore(state => state.projects);
  const link = document ? getProjectDocumentLink(document.id) : undefined;
  const photo = link ? linkedProjectPhoto(projects.find(project => project.id === link.projectId), link) : undefined;
  const photoSections = useLinkedPhotoSections(photo);
  if (!document) return null;
  const sections = documentInfoSections(document, {
    dirty, savedProjectName, savedProjectDestination, projectCollection: resolveProjectCollectionSaveStatus(document, projects),
  });
  return <InfoSheet onClose={onClose} privacy={COPY.privacy.document} sections={[...sections, ...photoSections]} subtitle={document.name} title={COPY.document} />;
}

/** Camera and saved versions of the project photo this document was opened from. Loaded only for such a document. */
function useLinkedPhotoSections(photo: LibraryDocumentRef | undefined): readonly InfoSection[] {
  const [read, setRead] = useState<{ photo: LibraryDocumentRef; sections: readonly InfoSection[] } | null>(null);
  useEffect(() => {
    if (!photo) return;
    let active = true;
    void import('./photoInfoModel').then(model => {
      if (active) setRead({ photo, sections: [model.cameraInfoSection(photo), model.versionsInfoSection(photo)] });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [photo]);
  return photo && read?.photo === photo ? read.sections : [];
}
