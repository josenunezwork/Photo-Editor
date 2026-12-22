import { Suspense, useEffect, useState, type ComponentType } from 'react';

import type { ProductListSaveReceipt } from '@/lib/library/organization-lazy/productListMatch';
import type { LibraryProject } from '@/lib/library/types';
import { useProjectChanges } from '@/state/projectChangeOrder';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import type { ProjectProductListSavedNoticeProps } from '@/ui/projects/organization-lazy/ProjectProductListDialog';

export const PROJECT_PRODUCT_LIST_MENU_COPY = Object.freeze({
  label: 'Match to a Product List…',
  needsPhotos: 'Add photos before matching a product list',
});

let loadedSavedNoticeComponent: ComponentType<ProjectProductListSavedNoticeProps> | null = null;

const ProjectProductListDialog = retryableSurface(async () => {
  const module = await import('@/ui/projects/organization-lazy/ProjectProductListDialog');
  loadedSavedNoticeComponent = module.ProjectProductListSavedNotice;
  return { default: module.ProjectProductListDialog };
}, 'Match to a Product List', 'dialog', { widthClass: 'w-[min(880px,calc(100vw-2rem))]', rows: 6 });

export function useProjectProductListWorkflow(
  project: LibraryProject,
  busy: boolean,
  reserveWork: () => { current: () => boolean; finish: () => void } | null,
  onUndo: (change: ProductListSaveReceipt) => void,
  onUndoFocusLost: () => void,
  onSelectUnmatched?: (photoIds: readonly string[]) => void,
) {
  const [openForProjectId, setOpenForProjectId] = useState<string | null>(null);
  const [savedState, setSavedState] = useState<{
    readonly projectId: string;
    readonly receipt: ProductListSaveReceipt;
  } | null>(null);

  useEffect(() => {
    setOpenForProjectId(null);
    setSavedState(null);
  }, [project.id]);

  const open = openForProjectId === project.id;
  const changes = useProjectChanges(project.id);
  const saved = savedState?.projectId === project.id && changes.includes(savedState.receipt) ? savedState.receipt : null;
  const SavedNotice = loadedSavedNoticeComponent;

  return {
    open,
    begin: (opener: HTMLButtonElement | null) => {
      rememberDialogOpener(opener);
      setOpenForProjectId(project.id);
    },
    close: () => setOpenForProjectId(null),
    notice: saved && SavedNotice ? (
      <SavedNotice
        busy={busy}
        count={saved.changes.length}
        onDismiss={() => setSavedState(null)}
        onUndo={changes[0] === saved ? () => onUndo(saved) : null}
        onUndoFocusLost={onUndoFocusLost}
      />
    ) : null,
    dialog: open ? (
      <Suspense fallback={null}>
        <ProjectProductListDialog
          busy={busy}
          onClose={() => setOpenForProjectId(null)}
          onLoadClose={() => setOpenForProjectId(null)}
          onSaved={receipt => setSavedState({ projectId: project.id, receipt })}
          onSelectUnmatched={onSelectUnmatched}
          open={true}
          project={project}
          reserveWork={reserveWork}
        />
      </Suspense>
    ) : null,
  };
}
