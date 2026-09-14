import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { CSSProperties, ReactNode, RefObject } from 'react';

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
  const restoreRef = useRef<HTMLElement | null>(null);
  // Starts `false` even when the dialog mounts open: a host that mounts the
  // dialog on demand would otherwise never record an opener at all.
  const openRef = useRef(false);

  /*
   * Return focus to whatever opened the dialog. Radix's modal content calls
   * `preventDefault()` on its close-auto-focus and refocuses its own
   * `Dialog.Trigger`; no editor dialog has a Radix trigger — every one is
   * opened from store or menu state — so `triggerRef.current` is null and
   * focus would otherwise land on `<body>`. A layout effect captures the
   * opener before Radix's passive auto-focus effect moves focus, and the
   * restore is deferred one frame so it wins the close-time focus race.
   */
  const restoreFocus = useCallback(() => {
    const target = restoreRef.current;
    restoreRef.current = null;
    window.requestAnimationFrame(() => {
      /*
       * Only rescue focus that fell on the floor. Some closing flows hand focus
       * somewhere deliberately — Agent Run's capability browser closes and then
       * focuses the goal field or the primary action it just configured — and a
       * blanket restore one frame later would steal it back to the opener, which
       * is worse than the `<body>` this exists to prevent. `<body>` and
       * `<html>` are the two resting places that mean nobody claimed it.
       */
      const active = globalThis.document.activeElement;
      const claimed = active !== null
        && active !== globalThis.document.body
        && active !== globalThis.document.documentElement;
      if (claimed) return;

      if (target?.isConnected) {
        target.focus({ preventScroll: true });
        return;
      }
      // The opener unmounted while the dialog was up (a layer row, a recent
      // file, a hub card). The workspace is the one always-present landing
      // site, and focusing it announces the canvas and its guide instructions.
      globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
    });
  }, []);

  useLayoutEffect(() => {
    const wasOpen = openRef.current;
    openRef.current = open;
    if (open === wasOpen) return;
    if (open) {
      const active = globalThis.document.activeElement;
      restoreRef.current = active instanceof HTMLElement ? active : null;
      return;
    }
    restoreFocus();
  }, [open, restoreFocus]);

  /*
   * Several hosts unmount the dialog rather than flipping `open` to false, so
   * closing never runs the transition above. Without this the user's focus is
   * dropped on the floor every time those dialogs close.
   */
  useEffect(
    () => () => {
      if (openRef.current) restoreFocus();
    },
    [restoreFocus],
  );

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
              <Tooltip content={closeMeta.tooltip} side="bottom">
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
