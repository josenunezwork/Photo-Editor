import { useRef, useState, type CSSProperties } from 'react';

import { Dialog } from './Dialog';
import { DIALOG_FOOTER_CLASS } from './dialogLayout';

interface ConfirmDialogProps {
  body: string;
  cancelLabel?: string;
  confirmLabel: string;
  /** Resolving closes the dialog; rejecting leaves it open with a recovery message. */
  onConfirm: () => void | Promise<void>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  overlayClassName?: string;
  surfaceClassName?: string;
  surfaceStyle?: CSSProperties;
  title: string;
}

export const CONFIRM_DIALOG_ACCESSIBILITY = {
  dismissable: false,
  initialFocusTarget: 'cancel',
  role: 'alertdialog',
  showCloseButton: false,
} as const;

export const CONFIRM_DIALOG_BUSY_LABEL = 'Working…';

export function confirmationErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Could not complete this action. Try again.';
}

export function ConfirmDialog({
  body,
  cancelLabel = 'Cancel',
  confirmLabel,
  onConfirm,
  onOpenChange,
  open,
  overlayClassName,
  surfaceClassName,
  surfaceStyle,
  title,
}: ConfirmDialogProps) {
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (confirming) return;
    setConfirming(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (confirmationError) {
      setError(confirmationErrorMessage(confirmationError));
    } finally {
      setConfirming(false);
    }
  };

  return (
    <Dialog
      description={body}
      descriptionClassName="rounded border border-border bg-input px-3 py-2 text-[12px] leading-5 text-secondary"
      dismissable={CONFIRM_DIALOG_ACCESSIBILITY.dismissable}
      initialFocusRef={cancelButtonRef}
      onOpenChange={onOpenChange}
      overlayClassName={overlayClassName}
      open={open}
      role={CONFIRM_DIALOG_ACCESSIBILITY.role}
      showCloseButton={CONFIRM_DIALOG_ACCESSIBILITY.showCloseButton}
      surfaceClassName={surfaceClassName}
      surfaceStyle={surfaceStyle}
      title={title}
    >
      <div aria-busy={confirming} className={DIALOG_FOOTER_CLASS + ' mt-4'}>
        {error ? <p className="mr-auto rounded border border-danger bg-danger-surface px-2 py-1 text-[11px] leading-4 text-primary" role="alert">{error}</p> : null}
        <button
          className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          disabled={confirming}
          onClick={() => onOpenChange(false)}
          ref={cancelButtonRef}
          type="button"
        >
          {cancelLabel}
        </button>
        <button
          className="focus-ring-danger min-h-11 rounded border border-danger bg-danger-action ring-1 ring-inset ring-danger px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover"
          disabled={confirming}
          onClick={() => void confirm()}
          type="button"
        >
          {confirming ? CONFIRM_DIALOG_BUSY_LABEL : confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
