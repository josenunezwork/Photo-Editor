import { useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { TriangleAlert, type LucideIcon } from 'lucide-react';

import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { Dialog } from './Dialog';
import { CONFIRMATION_FAILED, ConfirmDialogRefusal } from './confirmDialogCopy';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_PRIMARY_LIFT_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from './dialogLayout';
import { DialogChecklist, type DialogFact, type DialogTone } from './dialogParts';

/** Same press feel and height as every other dialog action: 32 px on a fine pointer, 44 px on touch. */
const CONFIRM_PRESS_CLASS =
  'mo-press transition-[color,background-color,box-shadow] duration-[var(--motion-fast)] ease-pro';

/** Quiet Cancel: the one form Cancel, so a confirmation and a form dialog never drift apart. */
export const CONFIRM_CANCEL_BUTTON_CLASS = DIALOG_CANCEL_BUTTON_CLASS;

/** A destructive primary is a plain filled danger button: no border, no inset ring. */
export const CONFIRM_DANGER_BUTTON_CLASS =
  `btn btn-solid btn-danger focus-ring-danger ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-danger-action px-3.5 text-[13px] font-medium text-white ${DIALOG_PRIMARY_LIFT_CLASS} ${CONFIRM_PRESS_CLASS} hover:bg-danger-action-hover`;

/** A non-destructive primary: the one form primary, hover ring included. */
export const CONFIRM_ACTION_BUTTON_CLASS = DIALOG_SUBMIT_BUTTON_CLASS;

interface ConfirmDialogProps {
  /** The consequence sentence. With `facts` it is no longer shown, but stays the dialog's description for screen readers. */
  body: string;
  /** Consequences as glyph rows instead of the paragraph. */
  facts?: readonly DialogFact[];
  /** Detail under the consequence sentence, for a dialog that needs both. */
  children?: ReactNode;
  /** Header tile glyph. A destructive confirmation shows a warning glyph when none is given. */
  icon?: LucideIcon;
  /** Intent; `danger` (the default) keeps the destructive primary, any other tone uses the action primary. */
  tone?: DialogTone;
  /** One line under the title. */
  subtitle?: string;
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
  children,
  facts,
  icon: iconProp,
  subtitle,
  tone = 'danger',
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
  const icon = iconProp ?? (tone === 'danger' ? TriangleAlert : undefined);
  const hasFacts = Boolean(facts && facts.length > 0);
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
      // With facts the checklist shows the consequences; the sentence still describes the alertdialog.
      descriptionClassName={hasFacts ? 'sr-only' : 'mt-1 text-pretty text-[13px] leading-5 text-secondary'}
      descriptionInHeader={!hasFacts}
      icon={icon}
      subtitle={subtitle}
      tone={tone}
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
      footer={
        <div aria-busy={confirming} className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
          {error ? <p className="basis-full rounded bg-danger-surface px-3 py-2 text-[12px] leading-4 text-primary" role="alert">{error}</p> : null}
          <button
            className={CONFIRM_CANCEL_BUTTON_CLASS}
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
            className={tone === 'danger' ? CONFIRM_DANGER_BUTTON_CLASS : CONFIRM_ACTION_BUTTON_CLASS}
            aria-disabled={confirming}
            onClick={() => void confirm()}
            ref={confirmButtonRef}
            type="button"
          >
            <SteadyLabel busy={confirming} rest={confirmLabel} working={CONFIRM_DIALOG_BUSY_LABEL} />
          </button>
        </div>
      }
      title={title}
    >
      {facts && facts.length > 0 ? <DialogChecklist facts={facts} label={title} /> : children}
    </Dialog>
  );
}
