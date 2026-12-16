import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';

import {
  HISTORY_CLEAR_COPY,
  historyClearCounts,
  historyClearDocumentLabel,
  historyClearRetainedBytes,
} from '@/lib/history/historyClearCopy';
import type { useHistoryClearWorkflow } from '@/ui/hooks/useHistoryClearWorkflow';
import {
  DIALOG_BODY_CLASS,
  DIALOG_HEADER_RICH_CLASS,
  DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBTITLE_CLASS,
  DIALOG_SURFACE_CLASS,
} from '@/ui/primitives/dialogLayout';
import { CONFIRM_CANCEL_BUTTON_CLASS, CONFIRM_DANGER_BUTTON_CLASS } from '@/ui/primitives/ConfirmDialog';
import { DialogIconTile } from '@/ui/primitives/dialogParts';

interface ClearHistoryDialogProps {
  workflow: ReturnType<typeof useHistoryClearWorkflow>;
}

/** The clear visit owns autofocus; generic dialog restoration cannot establish its document witness. */
export function ClearHistoryDialog({ workflow }: ClearHistoryDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [presentedVisit, setPresentedVisit] = useState<object | null>(null);
  const review = workflow.review;
  const admitPresentation = workflow.admitPresentation;
  const mayFocus = workflow.mayFocus;
  // Admit before mounting Radix's modal effects, so a retired lazy visit cannot hide the destination.
  useLayoutEffect(() => {
    if (review && admitPresentation(review.visit)) setPresentedVisit(review.visit);
  }, [admitPresentation, review]);
  useLayoutEffect(() => {
    if (!review || review.outcome === 'cleared' || !mayFocus(review.visit)) return;
    const active = globalThis.document.activeElement;
    if (!active || active === globalThis.document.body || !active.isConnected) {
      cancelRef.current?.focus();
    }
  }, [mayFocus, review]);
  if (!review || presentedVisit !== review.visit) return null;
  const open = review.outcome !== 'cleared';
  const hasCommands = review.undoCount + review.redoCount > 0;
  const notice = review.outcome ? HISTORY_CLEAR_COPY[review.outcome]
    : review.phase === 'reviewed' ? (hasCommands ? null : HISTORY_CLEAR_COPY.empty) : HISTORY_CLEAR_COPY[review.phase];
  const documentLabel = historyClearDocumentLabel(review.name);
  const close = () => workflow.close(review.visit);

  return (
    <>
      <p aria-atomic="true" aria-live="polite" className="sr-only" role="status">
        {!open ? notice : null}
      </p>
      <DialogPrimitive.Root onOpenChange={(next) => { if (!next) close(); }} open={open}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay
            className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out"
            data-history-clear-visit={workflow.focusId}
          />
          <DialogPrimitive.Content
            className={DIALOG_SURFACE_CLASS + ' data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out'}
            data-gimpshop-focus-layer="true"
            data-history-clear-visit={workflow.focusId}
            onCloseAutoFocus={(event) => event.preventDefault()}
            // Escape reaches onOpenChange(false), which is Cancel; it never confirms.
            onInteractOutside={(event) => event.preventDefault()}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              cancelRef.current?.focus();
            }}
            role="alertdialog"
          >
            <div className={DIALOG_HEADER_RICH_CLASS}>
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <DialogIconTile icon={Trash2} tone="danger" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{HISTORY_CLEAR_COPY.title}</DialogPrimitive.Title>
                  <p className={DIALOG_SUBTITLE_CLASS} title={documentLabel}>{documentLabel}</p>
                </div>
              </div>
            </div>
            <div className={DIALOG_BODY_CLASS}>
              <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">
                {HISTORY_CLEAR_COPY.body}
              </DialogPrimitive.Description>
              <div className="mt-3 space-y-1 rounded-floating bg-control-fill px-3 py-2.5 text-[12px] leading-5">
                <p className="text-secondary">{historyClearCounts(review.undoCount, review.redoCount)}</p>
                <p className="text-secondary">{historyClearRetainedBytes(review.retainedBytes)}</p>
              </div>
              <p className="mt-2 text-[11px] leading-4 text-secondary">{HISTORY_CLEAR_COPY.accounting}</p>
              <div aria-atomic="true" aria-live="polite" className="mt-3" role="status">
                {notice ? (
                  <p className="rounded border border-warn-border bg-warn-surface px-3 py-2 text-[12px] leading-5 text-primary">{notice}</p>
                ) : null}
              </div>
            </div>
            <div className={DIALOG_PINNED_FOOTER_CLASS}>
              <button className={CONFIRM_CANCEL_BUTTON_CLASS} onClick={close} ref={cancelRef} type="button">
                {review.outcome || review.phase === 'retired' ? HISTORY_CLEAR_COPY.close : HISTORY_CLEAR_COPY.cancel}
              </button>
              {!review.outcome && review.phase === 'stale' ? (
                <button className={CONFIRM_CANCEL_BUTTON_CLASS} onClick={() => workflow.refresh(review.visit)} type="button">
                  {HISTORY_CLEAR_COPY.refresh}
                </button>
              ) : null}
              {!review.outcome && review.phase === 'reviewed' && hasCommands ? (
                <button
                  className={CONFIRM_DANGER_BUTTON_CLASS}
                  onClick={() => workflow.confirm(review.visit)}
                  type="button"
                >
                  {HISTORY_CLEAR_COPY.title}
                </button>
              ) : null}
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}
