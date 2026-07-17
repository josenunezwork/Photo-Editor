import { useRef } from 'react';

import { Dialog } from './Dialog';
import { DIALOG_FOOTER_CLASS } from './dialogLayout';

interface ConfirmDialogProps {
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  title: string;
}

export const CONFIRM_DIALOG_ACCESSIBILITY = {
  dismissable: false,
  initialFocusTarget: 'cancel',
  role: 'alertdialog',
  showCloseButton: false,
} as const;

export function ConfirmDialog({ body, confirmLabel, onConfirm, onOpenChange, open, title }: ConfirmDialogProps) {
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog
      description={body}
      descriptionClassName="rounded border border-border bg-input px-3 py-2 text-[12px] leading-5 text-secondary"
      dismissable={CONFIRM_DIALOG_ACCESSIBILITY.dismissable}
      initialFocusRef={cancelButtonRef}
      onOpenChange={onOpenChange}
      open={open}
      role={CONFIRM_DIALOG_ACCESSIBILITY.role}
      showCloseButton={CONFIRM_DIALOG_ACCESSIBILITY.showCloseButton}
      title={title}
    >
      <div className={DIALOG_FOOTER_CLASS + ' mt-4'}>
        <button
          className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={() => onOpenChange(false)}
          ref={cancelButtonRef}
          type="button"
        >
          Cancel
        </button>
        <button
          className="focus-ring-danger h-8 rounded border border-danger bg-danger px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:brightness-110"
          onClick={() => {
            onConfirm();
            onOpenChange(false);
          }}
          type="button"
        >
          {confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
