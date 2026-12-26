import { useCallback, useState, useSyncExternalStore } from 'react';

import { anyProjectPhotoSelected, subscribeProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { PrintDialog } from './lazyMenuBarDialogs';

export interface PrintOpenProjectLink {
  readonly projectId: string;
  readonly refId: string;
  readonly projectCreatedAt?: number;
}

/** True when a project open in the Hub (or with chosen photos) has printable photos on this device. */
export function hasPrintableProjectPhotos(): boolean {
  const { hubProjectId, projects } = useLibraryStore.getState();
  if (hubProjectId) {
    const active = projects.find((project) => project.id === hubProjectId);
    if (active?.documents.some((ref) => ref.source.kind !== 'placeholder')) return true;
  }
  return anyProjectPhotoSelected();
}

/** Lazy mount host for File ▸ Print… so the print layout and dialog load only when opened. */
export function usePrintDialog(
  applyTypedWords: () => boolean,
  readOpenProjectLink?: () => PrintOpenProjectLink | undefined,
) {
  const [dialog, setDialog] = useState<{
    readonly mounted: boolean;
    readonly open: boolean;
    readonly openProjectLink: PrintOpenProjectLink | null;
  }>({ mounted: false, open: false, openProjectLink: null });
  const hasHubPrintableProject = useLibraryStore((state) => {
    if (!state.hubProjectId) return false;
    const active = state.projects.find((project) => project.id === state.hubProjectId);
    return active?.documents.some((ref) => ref.source.kind !== 'placeholder') ?? false;
  });
  const hasSelectedProjectPhotos = useSyncExternalStore(
    subscribeProjectPhotoSelection,
    anyProjectPhotoSelected,
    () => false,
  );
  const canPrintProject = hasHubPrintableProject || hasSelectedProjectPhotos;

  const openPrintDialog = useCallback(() => {
    const { document, hubOpen } = useEditorStore.getState();
    if (!hubOpen && !applyTypedWords()) return;
    if (!document && !canPrintProject && !hasPrintableProjectPhotos()) return;
    const link = readOpenProjectLink?.();
    setDialog({
      mounted: true,
      open: true,
      openProjectLink: link
        ? { projectId: link.projectId, refId: link.refId, projectCreatedAt: link.projectCreatedAt }
        : null,
    });
  }, [applyTypedWords, canPrintProject, readOpenProjectLink]);

  const printDialog = dialog.mounted ? (
    <SeparateSuspense>
      <PrintDialog
        onOpenChange={(open) => setDialog((shown) => ({ ...shown, open }))}
        open={dialog.open}
        openProjectLink={dialog.openProjectLink}
      />
    </SeparateSuspense>
  ) : null;
  return { openPrintDialog, printDialog };
}
