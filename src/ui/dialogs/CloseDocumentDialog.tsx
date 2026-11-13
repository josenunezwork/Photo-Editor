import { useRef } from 'react';

import { Dialog } from '@/ui/primitives';
import { CONFIRM_DIALOG_ACCESSIBILITY } from '@/ui/primitives/ConfirmDialog';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import { CLOSE_DOCUMENT_DIALOG_COPY } from './CloseDocumentDialog.copy';

export interface CloseDocumentRequest {
  canSave: boolean;
  canSwitchToSave?: boolean;
  resolve: (action: 'cancel' | 'discard' | 'save' | 'switch-to-save') => void;
  title: string;
}

const CLOSE_WITHOUT_SAVING_LABEL = 'Close without saving';

export function CloseDocumentDialog({ request }: { request: CloseDocumentRequest | null }) {
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  // Keep the last title through the exit animation: `request` nulls on resolve,
  // but the dialog stays mounted until Radix's close animation finishes.
  const lastTitleRef = useRef('');
  if (request) lastTitleRef.current = request.title;
  const title = request?.title ?? lastTitleRef.current;

  const lines = request?.canSave === false && request.canSwitchToSave
    ? [CLOSE_DOCUMENT_DIALOG_COPY.switchToSave]
    : request?.canSave === false
    ? [CLOSE_DOCUMENT_DIALOG_COPY.noFile, CLOSE_DOCUMENT_DIALOG_COPY.saveProjectAs]
    : [];
  const description = (
    <>
      <span className="block">{CLOSE_DOCUMENT_DIALOG_COPY.description(title)}</span>
      {lines.map((line) => <span className="mt-1 block" key={line}>{line}</span>)}
    </>
  );
  // Live requests refresh the complete explanation; a null request retains only
  // that text while Radix finishes the exit animation.
  const lastDescriptionRef = useRef(description);
  if (request) lastDescriptionRef.current = description;
  // One primary, last. With a save route that is the save; without one, the
  // destructive close is the only way forward and keeps its danger fill. When it
  // is not the primary it keeps a danger outline, never the accent.
  const lastSavePrimaryRef = useRef(false);
  if (request) lastSavePrimaryRef.current = request.canSave || request.canSwitchToSave === true;
  const savePrimary = lastSavePrimaryRef.current;
  const primaryClass = `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 whitespace-nowrap rounded border border-action-border bg-action px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover`;
  const discardButton = (
    <button
      aria-label={CLOSE_WITHOUT_SAVING_LABEL}
      className={savePrimary
        ? `focus-ring-danger ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 whitespace-nowrap rounded border border-danger bg-input px-3 text-[12px] text-danger transition-colors duration-150 ease-pro hover:bg-danger-surface`
        : `focus-ring-danger ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 whitespace-nowrap rounded border border-danger bg-danger-action ring-1 ring-inset ring-danger px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover`}
      onClick={() => request?.resolve('discard')}
      type="button"
    >
      Close Without Saving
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
      title="Close Document"
    >
      <div className={DIALOG_FOOTER_CLASS + ' mt-4 flex-wrap'}>
        {savePrimary ? discardButton : null}
        <button
          className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 whitespace-nowrap rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary`}
          onClick={() => request?.resolve('cancel')}
          ref={cancelButtonRef}
          type="button"
        >
          Cancel
        </button>
        {request?.canSave ? (
          <button className={primaryClass} onClick={() => request.resolve('save')} type="button">
            Save and Close
          </button>
        ) : null}
        {request?.canSave === false && request.canSwitchToSave ? (
          <button className={primaryClass} onClick={() => request.resolve('switch-to-save')} type="button">
            Switch to Tab to Save
          </button>
        ) : null}
        {savePrimary ? null : discardButton}
      </div>
    </Dialog>
  );
}
