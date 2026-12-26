import { useCallback, useState, useSyncExternalStore } from 'react';

import { anyProjectPhotoSelected, subscribeProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkState';

import { PrintDialog } from './lazyMenuBarDialogs';

export interface PrintOpenProjectLink { readonly projectId: string; readonly refId: string; readonly projectCreatedAt?: number; }

/** True when an open Hub project (or chosen project photos) can be printed on this device. */
export function hasPrintableProjectPhotos(): boolean {
  const { hubProjectId, projects } = useLibraryStore.getState();
  const active = hubProjectId ? projects.find((p) => p.id === hubProjectId) : undefined;
  return Boolean(active?.documents.some((r) => r.source.kind !== 'placeholder')) || anyProjectPhotoSelected();
}

/** Lazy mount host for File ▸ Print… so the print dialog loads only when opened. */
export function usePrintDialog(applyTypedWords: () => boolean) {
  const [dialog, setDialog] = useState<{ readonly mounted: boolean; readonly open: boolean; readonly openProjectLink: PrintOpenProjectLink | null }>({ mounted: false, open: false, openProjectLink: null });
  const hasHubProject = useLibraryStore((s) => Boolean(s.hubProjectId && s.projects.find((p) => p.id === s.hubProjectId)?.documents.some((r) => r.source.kind !== 'placeholder')));
  const hasSelected = useSyncExternalStore(subscribeProjectPhotoSelection, anyProjectPhotoSelected, () => false);

  const openPrintDialog = useCallback(() => {
    const { document, hubOpen } = useEditorStore.getState();
    if (!hubOpen && !applyTypedWords()) return;
    if (!document && !hasHubProject && !hasSelected && !hasPrintableProjectPhotos()) return;
    const link = document ? getProjectDocumentLink(document.id) : undefined;
    setDialog({ mounted: true, open: true, openProjectLink: link ? { projectId: link.projectId, refId: link.refId, projectCreatedAt: link.projectCreatedAt } : null });
  }, [applyTypedWords, hasHubProject, hasSelected]);

  const printDialog = dialog.mounted ? (
    <SeparateSuspense>
      <PrintDialog onOpenChange={(open) => setDialog((shown) => ({ ...shown, open }))} open={dialog.open} openProjectLink={dialog.openProjectLink} />
    </SeparateSuspense>
  ) : null;
  return { openPrintDialog, printDialog };
}
