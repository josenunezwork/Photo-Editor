import { useEffect, useState } from 'react';
import { useLibraryStore } from '@/state/libraryStore';
import type { ProjectDocumentTarget } from '@/ui/projects/projectDocumentBatch';
import { unsavedPhotoIdsInAnyWindow } from './unsavedPhotosInAnyWindow';

/** Under the question that asks before removing photos: which of them have unsaved changes, and what becomes of those. */
export function RemovedUnsavedPhotos({ projectId, targets }: { projectId: string; targets: readonly ProjectDocumentTarget[] }) {
  const [unsaved, setUnsaved] = useState<readonly ProjectDocumentTarget[]>([]);
  useEffect(() => {
    let current = true;
    const project = useLibraryStore.getState().projects.find(candidate => candidate.id === projectId);
    if (project) void unsavedPhotoIdsInAnyWindow(project).then(ids => { if (current) setUnsaved(targets.filter(target => ids.has(target.id))); }, () => undefined);
    return () => { current = false; };
  }, [projectId, targets]);
  return <p className="mt-2 text-[12px] leading-5 text-primary empty:hidden" role="status">{unsaved.length === 0 ? null
    : unsaved.length === 1
      ? `“${unsaved[0]!.title}” also has unsaved changes. Those are kept, but Save will no longer put them in this project.`
      : `${unsaved.length} of these photos also have unsaved changes. Those are kept, but Save will no longer put them in this project.`}</p>;
}
