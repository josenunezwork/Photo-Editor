import { useEffect, useRef, type CompositionEventHandler, type ReactNode } from 'react';

import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import {
  DIALOG_BODY_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_HEADER_RICH_CLASS,
  DIALOG_OVERLAY_CLASS,
  DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBTITLE_CLASS,
  DIALOG_WIDTH_LG,
  dialogSurfaceClass,
} from '@/ui/primitives/dialogLayout';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';

/** Fades rather than scales: the shared dialog animation restates a -50% centring transform an edge-to-edge surface lacks. */
const FULL_WINDOW_CLASS =
  'fixed inset-0 z-dialog flex h-[100dvh] max-h-[100dvh] flex-col overflow-hidden bg-elevated text-primary data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out';

interface RunReviewDialogProps {
  readonly open: boolean;
  /** The run shown, when it can change while the review stays open. */
  readonly reviewId?: string;
  readonly title: string;
  /** What this review is of, on one line. */
  readonly subtitle?: string;
  readonly description: string;
  /** Keeps the description for assistive technology only. */
  readonly descriptionHidden?: boolean;
  /** Photos need the room; text reviews keep a dialog width. */
  readonly fullWindow?: boolean;
  readonly bodyClassName?: string;
  readonly closeLabel: string;
  /** Quiet actions at the left of the footer. */
  readonly footerStart?: ReactNode;
  /** The one primary action, right of Close. */
  readonly primary?: ReactNode;
  readonly children: ReactNode;
  /** `data-*` hook naming this review. */
  readonly marker: `data-${string}`;
  readonly bindContent?: (element: HTMLDivElement | null) => void;
  /** Answering false on open leaves focus where the person has since put it. */
  readonly mayTakeFocus?: () => boolean;
  readonly onClose: () => void;
  /** Returns focus to the control that opened the review, once the surface has left the page. */
  readonly onRestoreFocus: () => void;
}

/**
 * The frame the three run reviews opened from Activity share. It is not the shared `Dialog` because these
 * reviews own their focus return, may decline focus on open, and must sit inside the automation workspace
 * boundary: the canvas cancels presses outside it while a run opens and closes its documents.
 */
export function RunReviewDialog({
  open, reviewId, title, subtitle, description, descriptionHidden = false, fullWindow = false, bodyClassName = 'space-y-3',
  closeLabel, footerStart, primary, children, marker, bindContent, mayTakeFocus, onClose, onRestoreFocus,
}: RunReviewDialogProps) {
  const closeMeta = dialogCloseMeta(title);
  const closeTooltip = useQuietCloseTooltip(open);
  const composingRef = useRef(false);
  // A field that unmounts mid-composition never reports its end.
  useEffect(() => { composingRef.current = false; }, [open, reviewId]);
  const compositionStart: CompositionEventHandler = () => { composingRef.current = true; };
  const compositionEnd: CompositionEventHandler = () => { composingRef.current = false; };

  return (
    <Dialog.Root onOpenChange={(next) => { if (!next) onClose(); }} open={open}>
      <Dialog.Portal>
        <Dialog.Overlay className={DIALOG_OVERLAY_CLASS} />
        <Dialog.Content
          {...{ [marker]: 'true' }}
          className={fullWindow ? `${FULL_WINDOW_CLASS} outline-none` : dialogSurfaceClass({ widthClass: DIALOG_WIDTH_LG })}
          data-automation-workspace-host="true"
          data-gimpshop-focus-layer="true"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // StrictMode replays this cleanup while the surface is still on the page.
            if (event.target instanceof Node && event.target.isConnected) return;
            onRestoreFocus();
          }}
          onCompositionEnd={compositionEnd}
          onCompositionStart={compositionStart}
          onEscapeKeyDown={(event) => {
            if (composingRef.current || event.isComposing || event.keyCode === 229
              || escapeBelongsToActiveDraft(event.target)) event.preventDefault();
          }}
          onKeyDownCapture={closeTooltip.wake}
          onOpenAutoFocus={(event) => { if (mayTakeFocus && !mayTakeFocus()) event.preventDefault(); }}
          onPointerMove={closeTooltip.wake}
          ref={bindContent}
        >
          <header className={DIALOG_HEADER_RICH_CLASS}>
            <div className="flex min-w-0 flex-1 flex-col">
              <Dialog.Title className={DIALOG_RICH_TITLE_CLASS}>{title}</Dialog.Title>
              {subtitle ? <p className={DIALOG_SUBTITLE_CLASS} title={subtitle}>{subtitle}</p> : null}
            </div>
            <Tooltip content={closeMeta.tooltip} {...closeTooltip.tooltip} side="bottom">
              <Dialog.Close asChild>
                <IconButton
                  className="md:h-7 md:w-7 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                  label={closeMeta.ariaLabel}
                  size="lg"
                >
                  <X aria-hidden="true" className="h-4 w-4" />
                </IconButton>
              </Dialog.Close>
            </Tooltip>
          </header>
          <div className={`${DIALOG_BODY_CLASS} flex-1 text-[12px] ${bodyClassName}`} data-run-review-body="true">
            <Dialog.Description className={descriptionHidden ? 'sr-only' : 'leading-5 text-secondary'}>{description}</Dialog.Description>
            {children}
          </div>
          <footer className={DIALOG_PINNED_FOOTER_CLASS}>
            {footerStart ? <div className="mr-auto flex items-center gap-2">{footerStart}</div> : null}
            <Dialog.Close asChild>
              <button className={DIALOG_CANCEL_BUTTON_CLASS} type="button">{closeLabel}</button>
            </Dialog.Close>
            {primary}
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
