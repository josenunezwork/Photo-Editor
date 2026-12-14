import { useRef, useState, type CSSProperties } from 'react';

import { Dialog } from './Dialog';
import { CONFIRMATION_FAILED, ConfirmDialogRefusal } from './confirmDialogCopy';
import { DIALOG_FOOTER_CLASS } from './dialogLayout';

interface ConfirmDialogProps {
  body: string;
  cancelLabel?: string;
  confirmLabel: string;
  failureMessage?: string;
  /** Resolving closes the dialog; rejecting leaves it open with a recovery message. */
  onConfirm: () => void | Promise<void>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  overlayClassName?: string;
  /** Local return target when the opener is gone, e.g. a row the confirmation deleted. */
  returnFocusFallback?: () => HTMLElement | null;
  surfaceClassName?: string;
  surfaceStyle?: CSSProperties;
  title: string;
}

export const CONFIRM_DIALOG_ACCESSIBILITY = {
  /** Outside clicks never close a confirmation. */
  dismissable: false,
  /** On a Mac, Escape is Cancel: it closes an idle confirmation, never one whose action is running. */
  escapeCancels: 'when-idle',
  initialFocusTarget: 'cancel',
  role: 'alertdialog',
  showCloseButton: false,
} as const;

export const CONFIRM_DIALOG_BUSY_LABEL = 'Working…';

export function ConfirmDialog({
  body,
  cancelLabel = 'Cancel',
  confirmLabel,
  failureMessage = CONFIRMATION_FAILED,
  onConfirm,
  onOpenChange,
  open,
  overlayClassName,
  returnFocusFallback,
  surfaceClassName,
  surfaceStyle,
  title,
}: ConfirmDialogProps) {
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Hosts keep this mounted and flip `open`, so each opening is a new visit:
  // reset during render (not in an effect) so a stale error never paints.
  const [wasOpen, setWasOpen] = useState(open);
  const visit = useRef(0);
  // One confirmation per instance at a time, across visits: a host that closes
  // and reopens for the same target must not start the action again while the
  // earlier call is still running, so the new visit opens busy until it settles.
  const inFlight = useRef(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      visit.current += 1;
      setConfirming(inFlight.current);
      setError(null);
    }
  }

  const confirm = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const thisVisit = visit.current;
    setConfirming(true);
    setError(null);
    try {
      await onConfirm();
      if (thisVisit === visit.current) onOpenChange(false);
    } catch (error) {
      if (thisVisit !== visit.current) return;
      setError(error instanceof ConfirmDialogRefusal ? error.message : failureMessage);
      const button = confirmButtonRef.current;
      const active = document.activeElement;
      const dialog = button?.closest('[role="alertdialog"]');
      if (button && (!active || active === document.body || !dialog?.contains(active))) button.focus();
    } finally {
      inFlight.current = false;
      setConfirming(false);
    }
  };

  return (
    <Dialog
      description={body}
      descriptionClassName="rounded border border-border bg-input px-3 py-2 text-[12px] leading-5 text-secondary"
      dismissable={CONFIRM_DIALOG_ACCESSIBILITY.dismissable}
      escapeDismissable={!confirming}
      initialFocusRef={cancelButtonRef}
      onOpenChange={onOpenChange}
      overlayClassName={overlayClassName}
      open={open}
      returnFocusFallback={returnFocusFallback}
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
          aria-disabled={confirming}
          onClick={() => {
            if (!confirming) onOpenChange(false);
          }}
          ref={cancelButtonRef}
          type="button"
        >
          {cancelLabel}
        </button>
        <button
          className="focus-ring-danger min-h-11 rounded border border-danger bg-danger-action ring-1 ring-inset ring-danger px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover"
          aria-disabled={confirming}
          onClick={() => void confirm()}
          ref={confirmButtonRef}
          type="button"
        >
          {confirming ? CONFIRM_DIALOG_BUSY_LABEL : confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
