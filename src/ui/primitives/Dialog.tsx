import { useDialogFocusRestore } from './useDialogFocusRestore';
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';

import {
  DIALOG_BODY_CLASS,
  DIALOG_HEADER_CLASS,
  DIALOG_TITLE_CLASS,
  dialogSurfaceClass,
} from './dialogLayout';
import { escapeBelongsToActiveDraft } from './draftInput';
import { IconButton } from './IconButton';
import { Tooltip } from './Tooltip';

interface DialogProps {
  children: ReactNode;
  description?: ReactNode;
  descriptionClassName?: string;
  dismissable?: boolean;
  initialFocusRef?: RefObject<HTMLElement>;
  /** Called after an outside interaction is blocked for a nondismissable dialog. */
  onBlockedInteractOutside?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  overlayClassName?: string;
  role?: 'alertdialog' | 'dialog';
  showCloseButton?: boolean;
  /** Extra utilities appended to the surface (rarely needed). */
  surfaceClassName?: string;
  /** Optional inline sizing for a surface that must respond to browser zoom. */
  surfaceStyle?: CSSProperties;
  /** Override the default 420px surface width, e.g. for wide dialogs. */
  surfaceWidthClass?: string;
  title: string;
}

/** Shared guard for every close gesture Radix exposes on a dialog surface. */
export function preventDialogDismissal(
  dismissable: boolean,
  event: Pick<{ preventDefault: () => void }, 'preventDefault'>,
): void {
  if (!dismissable) {
    event.preventDefault();
  }
}

export function Dialog({
  children,
  description,
  descriptionClassName,
  dismissable = true,
  initialFocusRef,
  onBlockedInteractOutside,
  onOpenChange,
  open,
  overlayClassName,
  role = 'dialog',
  showCloseButton = true,
  surfaceClassName,
  surfaceStyle,
  surfaceWidthClass,
  title,
}: DialogProps) {
  const closeMeta = dialogCloseMeta(title);
  useDialogFocusRestore(open);
  // Radix opens a tooltip on focus, and opening the dialog focuses its close
  // button when nothing else claims focus, so "Close … (Esc)" covered the title
  // before the person had done anything. Until their first pointer move or key
  // press inside the dialog, the close tooltip refuses to open; after that,
  // hovering or tabbing back to the button shows it as everywhere else.
  const closeTooltipQuietRef = useRef(true);
  const [closeTooltipOpen, setCloseTooltipOpen] = useState(false);
  const wakeCloseTooltip = () => {
    closeTooltipQuietRef.current = false;
  };

  // A layout effect, so each open is quiet before Radix's focus scope places
  // focus (a passive effect) — even though the Escape that closed the last open
  // reaches the surface while it animates out, after that close committed.
  useLayoutEffect(() => {
    closeTooltipQuietRef.current = true;
    setCloseTooltipOpen(false);
  }, [open]);

  return (
    <DialogPrimitive.Root onOpenChange={onOpenChange} open={open}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={
            'fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out ' +
            (overlayClassName ?? '')
          }
        />
        <DialogPrimitive.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          className={
            dialogSurfaceClass({
              className: surfaceClassName,
              widthClass: surfaceWidthClass,
            }) +
            ' data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out'
          }
          data-gimpshop-focus-layer="true"
          onKeyDownCapture={wakeCloseTooltip}
          onPointerMove={wakeCloseTooltip}
          onInteractOutside={(event) => {
            preventDialogDismissal(dismissable, event);
            if (!dismissable) {
              onBlockedInteractOutside?.();
            }
          }}
          onCloseAutoFocus={(event) => {
            // Radix's dead trigger restore would otherwise race the rAF above.
            event.preventDefault();
          }}
          onEscapeKeyDown={(event) => {
            preventDialogDismissal(dismissable, event);
            // Radix observes Escape before the composing field can consume it.
            if (event.isComposing || event.keyCode === 229) {
              event.preventDefault();
              return;
            }
            // An uncommitted numeric draft owns the first Escape: Radix's own
            // handler runs in the capture phase, so without this the dialog
            // would close — discarding every other configured field — before
            // the field's documented "revert to the committed value" ever ran.
            // The second Escape, with the draft gone, closes as before.
            if (escapeBelongsToActiveDraft(event.target)) {
              event.preventDefault();
            }
          }}
          onOpenAutoFocus={(event) => {
            const target = initialFocusRef?.current;
            if (target) {
              event.preventDefault();
              target.focus();
              // Radix autofocuses with `{ select: true }`; match it so a
              // pre-filled name or dimension is replaced by typing rather than
              // appended to.
              if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
                target.select();
              }
            }
          }}
          role={role}
          style={surfaceStyle}
        >
          <div className={DIALOG_HEADER_CLASS}>
            <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>
              {title}
            </DialogPrimitive.Title>
            {showCloseButton ? (
              <Tooltip
                content={closeMeta.tooltip}
                onOpenChange={(next) => setCloseTooltipOpen(next && !closeTooltipQuietRef.current)}
                open={closeTooltipOpen}
                side="bottom"
              >
                <DialogPrimitive.Close asChild>
                  <IconButton
                    label={closeMeta.ariaLabel}
                    size="lg"
                  >
                    <X aria-hidden="true" className="h-4 w-4" />
                  </IconButton>
                </DialogPrimitive.Close>
              </Tooltip>
            ) : null}
          </div>
          <div className={DIALOG_BODY_CLASS}>
            {description ? (
              <DialogPrimitive.Description
                className={
                  descriptionClassName ?? 'text-[12px] leading-5 text-secondary'
                }
              >
                {description}
              </DialogPrimitive.Description>
            ) : null}
            {children}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
