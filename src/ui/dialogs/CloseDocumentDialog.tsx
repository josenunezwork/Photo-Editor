import { memo, useRef } from 'react';

import { Dialog } from '@/ui/primitives';
import { CONFIRM_DIALOG_ACCESSIBILITY } from '@/ui/primitives/ConfirmDialog';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import { DOCUMENT_PAGING_COPY } from '@/ui/canvas/hooks/documentPagingCopy';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { CLOSE_DOCUMENT_DIALOG_COPY } from './CloseDocumentDialog.copy';

export interface CloseDocumentRequest {
  canSave: boolean;
  canSwitchToSave?: boolean;
  canSaveCopy?: boolean;
  copyRequired?: boolean;
  saveToProject?: string;
  leavingEditor?: boolean;
  feedback?: string;
  storagePressure?: boolean;
  resolve: (action: 'cancel' | 'discard' | 'save' | 'switch-to-save' | 'save-copy' | 'save-to-project') => void;
  title: string;
}

/** Close-specific destination note: PROJECT_LINKED_COPY.saveTo is shared with dialogs that save without closing. */
const saveToProjectNotice = (projectName: string): string => `Changes go to ${projectName}.`;

/** Memoised on `request`, so CanvasView's other renders skip the closed dialog. */
export const CloseDocumentDialog = memo(function CloseDocumentDialog({ request }: { request: CloseDocumentRequest | null }) {
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  // Keep the last title through the exit animation: `request` nulls on resolve,
  // but the dialog stays mounted until Radix's close animation finishes.
  const lastTitleRef = useRef('');
  if (request) lastTitleRef.current = request.title;
  const title = request?.title ?? lastTitleRef.current;

  const lines = request?.saveToProject ? [saveToProjectNotice(request.saveToProject)]
    : request?.canSave === false && request.canSwitchToSave
    ? [CLOSE_DOCUMENT_DIALOG_COPY.switchToSave(title)]
    : request?.canSave === false
    ? [CLOSE_DOCUMENT_DIALOG_COPY.noFile, CLOSE_DOCUMENT_DIALOG_COPY.downloadNotice]
    : [];
  const description = (
    <>
      <span className="block">{request?.leavingEditor ? CLOSE_DOCUMENT_DIALOG_COPY.leaveDescription(title)
        : request?.storagePressure ? DOCUMENT_PAGING_COPY.unavailable : CLOSE_DOCUMENT_DIALOG_COPY.description(title)}</span>
      {request?.feedback ? <span className="mt-2 block" role="status">{request.feedback}</span> : null}
      {lines.map((line) => <span className="mt-1 block" key={line}>{line}</span>)}
    </>
  );
  // Live requests refresh the complete explanation; a null request retains only
  // that text while Radix finishes the exit animation.
  const lastDescriptionRef = useRef(description);
  if (request) lastDescriptionRef.current = description;
  // Keep action order stable through the exit animation.
  const lastSavePrimaryRef = useRef(false);
  if (request) lastSavePrimaryRef.current = Boolean(request.saveToProject) || request.canSave || request.canSwitchToSave === true || request.canSaveCopy !== false;
  const savePrimary = lastSavePrimaryRef.current;
  const primaryClass = `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 whitespace-nowrap rounded border border-action-border bg-action px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover`;
  const discardButton = (
    <button
      aria-label={request?.leavingEditor ? CLOSE_DOCUMENT_DIALOG_COPY.leaveWithoutSaving
        : request?.storagePressure ? DOCUMENT_PAGING_COPY.savedClose : CLOSE_DOCUMENT_DIALOG_COPY.closeWithoutSaving}
      className={savePrimary
        ? `focus-ring-danger ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 whitespace-nowrap rounded border border-danger bg-input px-3 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-danger-surface`
        : `focus-ring-danger ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 whitespace-nowrap rounded border border-danger bg-danger-action ring-1 ring-inset ring-danger px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover`}
      onClick={() => request?.resolve('discard')}
      type="button"
    >
      {request?.leavingEditor ? CLOSE_DOCUMENT_DIALOG_COPY.leaveWithoutSaving
        : request?.storagePressure ? DOCUMENT_PAGING_COPY.savedClose : CLOSE_DOCUMENT_DIALOG_COPY.closeWithoutSaving}
    </button>
  );

  return (
    <Dialog
      description={lastDescriptionRef.current}
      descriptionClassName="rounded border border-border bg-input px-3 py-2 text-[12px] leading-5 text-secondary"
      dismissable={CONFIRM_DIALOG_ACCESSIBILITY.dismissable}
      initialFocusRef={cancelButtonRef}
      onOpenChange={(open) => {
        if (!open) request?.resolve('cancel');
      }}
      open={request !== null}
      role={CONFIRM_DIALOG_ACCESSIBILITY.role}
      showCloseButton={CONFIRM_DIALOG_ACCESSIBILITY.showCloseButton}
      title={request?.leavingEditor ? CLOSE_DOCUMENT_DIALOG_COPY.leaveTitle : CLOSE_DOCUMENT_DIALOG_COPY.title}
    >
      <div className={DIALOG_FOOTER_CLASS + ' mt-4 flex-wrap'}>
        {savePrimary && (!request?.storagePressure || request.feedback === CLOSE_DOCUMENT_DIALOG_COPY.copyRequested) ? discardButton : null}
        <button
          className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 whitespace-nowrap rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary`}
          onClick={() => request?.resolve('cancel')}
          ref={cancelButtonRef}
          type="button"
        >
          {request?.storagePressure ? DOCUMENT_PAGING_COPY.keepWorking : CLOSE_DOCUMENT_DIALOG_COPY.cancel}
        </button>
        {request?.saveToProject ? (
          <button className={primaryClass} onClick={() => request.resolve('save-to-project')} type="button">
            {CLOSE_DOCUMENT_DIALOG_COPY.saveAndClose}
          </button>
        ) : request?.canSave ? (
          <button className={primaryClass} onClick={() => request.resolve('save')} type="button">
            {request?.storagePressure ? DOCUMENT_PAGING_COPY.saveAndClose : CLOSE_DOCUMENT_DIALOG_COPY.saveAndClose}
          </button>
        ) : null}
        {!request?.saveToProject && request?.canSave === false && request.canSwitchToSave ? (
          <button className={primaryClass} onClick={() => request.resolve('switch-to-save')} type="button">
            {CLOSE_DOCUMENT_DIALOG_COPY.saveAndClose}
          </button>
        ) : null}
        {!request?.saveToProject && request?.canSave === false && !request.canSwitchToSave && request.canSaveCopy !== false ? (
          <button className={primaryClass} onClick={() => request.resolve('save-copy')} type="button">
            {request.copyRequired ? PROJECT_LINKED_COPY.saveCopy : CLOSE_DOCUMENT_DIALOG_COPY.saveCopy}
          </button>
        ) : null}
        {savePrimary ? null : discardButton}
      </div>
    </Dialog>
  );
});
