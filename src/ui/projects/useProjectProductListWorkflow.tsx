import { Suspense, useEffect, useState } from 'react';

import type { ProductListSaveReceipt } from '@/lib/library/organization-lazy/productListMatch';
import type { LibraryProject } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';

export const PROJECT_PRODUCT_LIST_MENU_COPY = Object.freeze({
  label: 'Match to a Product List…',
  detail: 'Match photos to SKUs and titles from a shop CSV on this device',
  needsPhotos: 'Add photos before matching a product list',
  saved: (count: number) => `Saved product details on ${countNoun(count, 'photo')}.`,
  undone: 'Restored earlier product details.',
  nothingToUndo: 'Nothing to undo: those photos changed since.',
  undoFailed: 'Could not undo the product details change.',
  undo: 'Undo',
  dismiss: 'Dismiss',
});

const ProjectProductListDialog = retryableSurface(async () => {
  const module = await import('@/ui/projects/organization-lazy/ProjectProductListDialog');
  return { default: module.ProjectProductListDialog };
}, 'Match to a Product List');

const NOTICE_BUTTON_CLASS =
  'focus-ring min-h-7 rounded border border-border bg-input px-2.5 text-[11px] font-medium text-primary hover:bg-hover disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';

export function useProjectProductListWorkflow(
  project: LibraryProject,
  busy: boolean,
  reserveWork: () => { current: () => boolean; finish: () => void } | null,
) {
  const [openForProjectId, setOpenForProjectId] = useState<string | null>(null);
  const [receiptState, setReceiptState] = useState<{
    readonly projectId: string;
    readonly receipt: ProductListSaveReceipt | null;
    readonly message: string;
  } | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);

  useEffect(() => {
    setOpenForProjectId(null);
    setReceiptState(null);
    setUndoBusy(false);
  }, [project.id]);

  const open = openForProjectId === project.id;
  const activeReceipt = receiptState?.projectId === project.id ? receiptState : null;

  const undo = async () => {
    if (!activeReceipt?.receipt || undoBusy || busy) return;
    const reservation = reserveWork();
    if (!reservation) return;
    setUndoBusy(true);
    try {
      const { undoProjectProductListMatches } = await import(
        '@/lib/library/organization-lazy/productListMatch'
      );
      if (!reservation.current()) return;
      const result = await undoProjectProductListMatches(activeReceipt.receipt);
      if (result.status !== 'missing') {
        try {
          useLibraryStore.getState().applySyncProjectPostimage(result.project);
        } catch {
          // Cache catches up on next store read.
        }
      }
      if (!reservation.current()) return;
      setReceiptState({
        projectId: project.id,
        receipt: null,
        message:
          result.status === 'changed'
            ? PROJECT_PRODUCT_LIST_MENU_COPY.undone
            : PROJECT_PRODUCT_LIST_MENU_COPY.nothingToUndo,
      });
    } catch {
      if (reservation.current()) {
        setReceiptState((prev) =>
          prev?.projectId === project.id
            ? { ...prev, message: PROJECT_PRODUCT_LIST_MENU_COPY.undoFailed }
            : prev,
        );
      }
    } finally {
      reservation.finish();
      setUndoBusy(false);
    }
  };

  return {
    open,
    begin: (opener: HTMLButtonElement | null) => {
      rememberDialogOpener(opener);
      setOpenForProjectId(project.id);
    },
    close: () => setOpenForProjectId(null),
    notice: activeReceipt ? (
      <div
        className="mt-2 flex flex-wrap items-center gap-2 rounded border border-border bg-panel-raised px-3 py-1.5 text-[12px] text-primary"
        data-product-list-notice="true"
        role="status"
      >
        <span className="min-w-0 flex-1">{activeReceipt.message}</span>
        {activeReceipt.receipt ? (
          <button
            className={NOTICE_BUTTON_CLASS}
            disabled={undoBusy || busy}
            onClick={() => void undo()}
            type="button"
          >
            {PROJECT_PRODUCT_LIST_MENU_COPY.undo}
          </button>
        ) : null}
        <button
          className={NOTICE_BUTTON_CLASS}
          disabled={undoBusy}
          onClick={() => setReceiptState(null)}
          type="button"
        >
          {PROJECT_PRODUCT_LIST_MENU_COPY.dismiss}
        </button>
      </div>
    ) : null,
    dialog: open ? (
      <Suspense fallback={null}>
        <ProjectProductListDialog
          busy={busy}
          onClose={() => setOpenForProjectId(null)}
          onSaved={(receipt, count) => {
            setReceiptState({
              projectId: project.id,
              receipt,
              message: PROJECT_PRODUCT_LIST_MENU_COPY.saved(count),
            });
          }}
          onLoadClose={() => setOpenForProjectId(null)}
          open={true}
          project={project}
          reserveWork={reserveWork}
        />
      </Suspense>
    ) : null,
  };
}
