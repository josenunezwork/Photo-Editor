import { memo, useRef } from 'react';

import { FileImage, TriangleAlert } from 'lucide-react';

import { Dialog } from '@/ui/primitives/Dialog';
import {
  CONFIRM_ACTION_BUTTON_CLASS,
  CONFIRM_CANCEL_BUTTON_CLASS,
  CONFIRM_DANGER_BUTTON_CLASS,
  CONFIRM_DIALOG_ACCESSIBILITY,
} from '@/ui/primitives/ConfirmDialog';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';

import { DOCUMENT_PAGING_COPY } from '@/ui/canvas/hooks/documentPagingCopy';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { CLOSE_DOCUMENT_DIALOG_COPY, closeCopyDelivered } from './CloseDocumentDialog.copy';

export interface CloseDocumentRequest {
  canSave: boolean;
  canSwitchToSave?: boolean;
  canSaveCopy?: boolean;
  copyRequired?: boolean;
  saveToProject?: string;
  /** The opened file Save and Close writes, when `canSave`. */
  saveFileName?: string;
  feedback?: string;
  storagePressure?: boolean;
  /** Close All with more photos to ask about: one answer saves them all and closes what was saved. */
  canSaveAll?: boolean;
  /** Small preview of the document; without it the body shows a document glyph. */
  thumbnail?: string;
  resolve: (action: 'cancel' | 'discard' | 'save' | 'switch-to-save' | 'save-copy' | 'save-to-project' | 'save-all') => void;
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

  // The project lives in the same full storage, so saving there would most likely fail; a file does not.
  const copyFirst = request?.storagePressure === true && Boolean(request.saveToProject) && request.canSaveCopy === true;
  const lines = request?.saveToProject ? (copyFirst ? [] : [saveToProjectNotice(request.saveToProject)])
    : request?.canSave === false && request.canSwitchToSave
    ? [CLOSE_DOCUMENT_DIALOG_COPY.switchToSave(title)]
    // Once a copy has gone out, its own status line says what is left to do.
    : request?.canSave === false && !closeCopyDelivered(request.feedback)
    ? [CLOSE_DOCUMENT_DIALOG_COPY.downloadNotice]
    : request?.canSave && request.saveFileName ? [CLOSE_DOCUMENT_DIALOG_COPY.savesToFile(request.saveFileName)]
    : [];
  const description = (
    <>
      <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded bg-inset text-muted" data-close-document-thumb="">
        {request?.thumbnail ? <img alt="" className="h-full w-full object-cover" src={request.thumbnail} />
          : <FileImage className="h-5 w-5" strokeWidth={1.75} />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
      <span className="block text-primary">{request?.storagePressure ? DOCUMENT_PAGING_COPY.unavailable : CLOSE_DOCUMENT_DIALOG_COPY.description(title)}</span>
      {request?.feedback ? <span className="mt-2 block" role="status">{request.feedback}</span> : null}
      {lines.map((line) => <span className="mt-1 block" key={line}>{line}</span>)}
      </span>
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
  // Nobody asked to close here: another photo was wanted and there was no room to set this one aside.
  const lastPressureRef = useRef(false);
  if (request) lastPressureRef.current = request.storagePressure === true;
  // Four answers need one row.
  const lastSaveAllRef = useRef(false);
  if (request) lastSaveAllRef.current = request.canSaveAll === true;
  const primaryClass = `${CONFIRM_ACTION_BUTTON_CLASS} shrink-0 whitespace-nowrap`;
  const discardButton = (
    <button
      aria-label={request?.storagePressure ? DOCUMENT_PAGING_COPY.savedClose : CLOSE_DOCUMENT_DIALOG_COPY.closeWithoutSaving}
      className={savePrimary
        // With a save path, discarding is a quiet danger link on the far left, away from the primary.
        ? `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} mr-auto shrink-0 whitespace-nowrap rounded px-2 text-[12px] font-medium text-ai-error-raised transition-colors duration-150 ease-pro hover:bg-danger-surface hover:underline`
        : `${CONFIRM_DANGER_BUTTON_CLASS} shrink-0 whitespace-nowrap`}
      onClick={() => request?.resolve('discard')}
      type="button"
    >
      {request?.storagePressure ? DOCUMENT_PAGING_COPY.savedClose : CLOSE_DOCUMENT_DIALOG_COPY.closeWithoutSaving}
    </button>
  );

  const footer = (
    <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
        {savePrimary && (!request?.storagePressure || closeCopyDelivered(request.feedback)) ? discardButton : null}
        <button
          className={`${CONFIRM_CANCEL_BUTTON_CLASS} shrink-0 whitespace-nowrap`}
          onClick={() => request?.resolve('cancel')}
          ref={cancelButtonRef}
          type="button"
        >
          {request?.storagePressure ? DOCUMENT_PAGING_COPY.keepWorking : CLOSE_DOCUMENT_DIALOG_COPY.cancel}
        </button>
        {request?.canSaveAll ? (
          <button className={`${CONFIRM_CANCEL_BUTTON_CLASS} shrink-0 whitespace-nowrap`} onClick={() => request.resolve('save-all')} type="button">
            {CLOSE_DOCUMENT_DIALOG_COPY.saveAllAndClose}
          </button>
        ) : null}
        {request?.saveToProject ? (
          <button className={copyFirst ? `${CONFIRM_CANCEL_BUTTON_CLASS} shrink-0 whitespace-nowrap` : primaryClass} onClick={() => request.resolve('save-to-project')} type="button">
            {CLOSE_DOCUMENT_DIALOG_COPY.saveAndClose}
          </button>
        ) : request?.canSave ? (
          <button className={primaryClass} onClick={() => request.resolve('save')} type="button">
            {request?.storagePressure ? DOCUMENT_PAGING_COPY.saveAndClose : CLOSE_DOCUMENT_DIALOG_COPY.saveAndClose}
          </button>
        ) : null}
        {copyFirst ? (
          <button className={primaryClass} onClick={() => request?.resolve('save-copy')} type="button">
            {closeCopyDelivered(request?.feedback) ? CLOSE_DOCUMENT_DIALOG_COPY.saveAnotherCopy : CLOSE_DOCUMENT_DIALOG_COPY.saveCopy}
          </button>
        ) : null}
        {!request?.saveToProject && request?.canSave === false && request.canSwitchToSave ? (
          <button className={primaryClass} onClick={() => request.resolve('switch-to-save')} type="button">
            {CLOSE_DOCUMENT_DIALOG_COPY.saveAndClose}
          </button>
        ) : null}
        {!request?.saveToProject && request?.canSave === false && !request.canSwitchToSave && request.canSaveCopy !== false ? (
          <button className={primaryClass} onClick={() => request.resolve('save-copy')} type="button">
            {request.copyRequired ? PROJECT_LINKED_COPY.saveCopy
              : closeCopyDelivered(request.feedback) ? CLOSE_DOCUMENT_DIALOG_COPY.saveAnotherCopy
                : CLOSE_DOCUMENT_DIALOG_COPY.saveCopy}
          </button>
        ) : null}
        {savePrimary ? null : discardButton}
    </div>
  );

  return (
    <Dialog
      footer={footer}
      description={lastDescriptionRef.current}
      descriptionClassName="flex items-start gap-3 text-[13px] leading-5 text-secondary"
      dismissable={CONFIRM_DIALOG_ACCESSIBILITY.dismissable}
      escapeDismissable
      icon={TriangleAlert}
      initialFocusRef={cancelButtonRef}
      onOpenChange={(open) => {
        if (!open) request?.resolve('cancel');
      }}
      open={request !== null}
      role={CONFIRM_DIALOG_ACCESSIBILITY.role}
      surfaceWidthClass={lastSaveAllRef.current ? 'w-[min(560px,calc(100vw-24px))]' : undefined}
      // The header × cancels, like Escape: it never discards.
      showCloseButton
      subtitle={title}
      title={lastPressureRef.current ? DOCUMENT_PAGING_COPY.title : CLOSE_DOCUMENT_DIALOG_COPY.title}
      tone="danger"
    >
      {null}
    </Dialog>
  );
});
