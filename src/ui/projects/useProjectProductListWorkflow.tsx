import { Suspense, useEffect, useState, type ComponentType } from 'react';

import type { ProductListSaveReceipt } from '@/lib/library/organization-lazy/productListMatch';
import type { LibraryProject } from '@/lib/library/types';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import type { ProjectProductListSavedNoticeProps } from '@/ui/projects/organization-lazy/ProjectProductListDialog';

export const PROJECT_PRODUCT_LIST_MENU_COPY = Object.freeze({
  label: 'Match to a Product List…',
  detail: 'Match photos to SKUs and titles from a shop CSV on this device',
  needsPhotos: 'Add photos before matching a product list',
});

let loadedSavedNoticeComponent: ComponentType<ProjectProductListSavedNoticeProps> | null = null;

const ProjectProductListDialog = retryableSurface(async () => {
  const module = await import('@/ui/projects/organization-lazy/ProjectProductListDialog');
  loadedSavedNoticeComponent = module.ProjectProductListSavedNotice;
  return { default: module.ProjectProductListDialog };
}, 'Match to a Product List');

export function useProjectProductListWorkflow(
  project: LibraryProject,
  busy: boolean,
  reserveWork: () => { current: () => boolean; finish: () => void } | null,
) {
  const [openForProjectId, setOpenForProjectId] = useState<string | null>(null);
  const [savedState, setSavedState] = useState<{
    readonly projectId: string;
    readonly receipt: ProductListSaveReceipt;
    readonly count: number;
  } | null>(null);

  useEffect(() => {
    setOpenForProjectId(null);
    setSavedState(null);
  }, [project.id]);

  const open = openForProjectId === project.id;
  const activeSaved = savedState?.projectId === project.id ? savedState : null;
  const SavedNotice = loadedSavedNoticeComponent;

  return {
    open,
    begin: (opener: HTMLButtonElement | null) => {
      rememberDialogOpener(opener);
      setOpenForProjectId(project.id);
    },
    close: () => setOpenForProjectId(null),
    notice: activeSaved && SavedNotice ? (
      <SavedNotice
        busy={busy}
        count={activeSaved.count}
        onDismiss={() => setSavedState(null)}
        receipt={activeSaved.receipt}
        reserveWork={reserveWork}
      />
    ) : null,
    dialog: open ? (
      <Suspense fallback={null}>
        <ProjectProductListDialog
          busy={busy}
          onClose={() => setOpenForProjectId(null)}
          onLoadClose={() => setOpenForProjectId(null)}
          onSaved={(receipt, count) => {
            setSavedState({ projectId: project.id, receipt, count });
          }}
          open={true}
          project={project}
          reserveWork={reserveWork}
        />
      </Suspense>
    ) : null,
  };
}
