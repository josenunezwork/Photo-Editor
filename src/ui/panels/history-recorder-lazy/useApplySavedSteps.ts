import { useEffect, useState } from 'react';

interface PhotoLink { readonly projectId: string; readonly refId: string }

/** Once steps are saved from a project photo: opens that project on Apply Recorded Steps. `null` for any other photo. */
export function useApplySavedSteps(saved: boolean, documentId: string | null, close: () => void): (() => void) | null {
  const [link, setLink] = useState<PhotoLink | null>(null);
  useEffect(() => {
    if (!saved || documentId === null) { setLink(null); return; }
    let live = true;
    void Promise.all([import('@/ui/projects/projectDocumentLinkage'), import('@/state/libraryStore')]).then(([linkage, library]) => {
      const found = linkage.getProjectDocumentLink(documentId);
      const open = found && library.useLibraryStore.getState().projects.some((project) => project.id === found.projectId && project.deletedAt === undefined);
      if (live) setLink(found && open ? { projectId: found.projectId, refId: found.refId } : null);
    }).catch(() => { if (live) setLink(null); });
    return () => { live = false; };
  }, [saved, documentId]);
  if (!saved || link === null) return null;
  return () => {
    close();
    void Promise.all([
      import('@/lib/shell/projectHub'), import('@/state/libraryStore'), import('@/ui/automation/applyRecordedSteps/recordedStepsSource'),
    ]).then(([hub, library, source]) => {
      hub.openProjectHub({
        section: 'projects', projectId: link.projectId,
        onApplied: () => {
          source.rememberRecordedStepsSource(link);
          library.useLibraryStore.getState().openProjectAutomation(link.projectId);
        },
      });
    });
  };
}
