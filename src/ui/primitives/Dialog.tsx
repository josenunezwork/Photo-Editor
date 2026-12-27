import { useDialogFocusRestore } from './useDialogFocusRestore';
import { memo, useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject, type UIEvent } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X, type LucideIcon } from 'lucide-react';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';

import {
  DIALOG_BODY_CLASS,
  DIALOG_HEADER_CLASS,
  DIALOG_HEADER_GRIP_CLASS,
  DIALOG_HEADER_LEAD_CLASS,
  DIALOG_HEADER_RICH_CLASS,
  DIALOG_OVERLAY_CLASS,
  DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  DIALOG_SCROLL_HINT_STYLE,
  DIALOG_SUBTITLE_CLASS,
  DIALOG_TITLE_CLASS,
  dialogSurfaceClass,
} from './dialogLayout';
import { DialogIconTile, type DialogTone } from './dialogParts';
import { pressDialogActionFromChoice } from './dialogChoiceEnter';
import { useDialogPlace } from './dialogPlace';
import { escapeBelongsToActiveDraft } from './draftInput';
import { IconButton } from './IconButton';
import { Tooltip } from './Tooltip';

interface DialogProps {
  children: ReactNode;
  description?: ReactNode;
  descriptionClassName?: string;
  /** Seats the description under the title, beside the tile, as a confirmation reads; the body is left out when it has nothing else. */
  descriptionInHeader?: boolean;
  dismissable?: boolean;
  /** Whether Escape closes the dialog; defaults to `dismissable`. Outside clicks always follow `dismissable`. */
  escapeDismissable?: boolean;
  /** Fades and shadows the body's clipped edge(s) while more content lies beyond them. */
  scrollHint?: boolean;
  /** Actions pinned below the scrolling body, so the primary action is never scrolled out of view. */
  footer?: ReactNode;
  initialFocusRef?: RefObject<HTMLElement>;
  /** Called after an outside interaction is blocked for a nondismissable dialog. */
  onBlockedInteractOutside?: () => void;
  /** Called once per open with the content surface, as soon as it mounts. */
  onPresent?: (surface: HTMLDivElement) => void;
  /** Receives the content surface on mount and `null` on unmount, for hosts that need the node itself. */
  bindContent?: (surface: HTMLDivElement | null) => void;
  /** Set `false` to leave focus where the host puts it on close instead of returning it to the opener. Defaults to `true`. */
  restoreFocusToOpener?: boolean;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  overlayClassName?: string;
  /** Local return target when the opener can no longer receive focus. */
  returnFocusFallback?: () => HTMLElement | null;
  /** Preferred completion target, resolved after the closing surface leaves the DOM. */
  returnFocusTarget?: () => HTMLElement | null;
  role?: 'alertdialog' | 'dialog';
  showCloseButton?: boolean;
  /** Extra utilities appended to the surface (rarely needed). */
  surfaceClassName?: string;
  /** Optional inline sizing for a surface that must respond to browser zoom. */
  surfaceStyle?: CSSProperties;
  /** Override the default 420px surface width, e.g. for wide dialogs. */
  surfaceWidthClass?: string;
  title: string;
  /** A control placed before the title in the title bar, such as a step's Back, so it costs no body row. */
  titleLeading?: ReactNode;
  /** One line under the title: what, on what ("scene · 1600 × 1067"). Describes the dialog when there is no `description`. */
  subtitle?: string;
  /** Hover text for the subtitle, such as the full name when the line is cut short. */
  subtitleTitle?: string;
  /** Header tile glyph. With it the title grows to 15 px semibold; without it the header is the plain title row. */
  icon?: LucideIcon;
  /** The tile's intent; defaults to `tool`. */
  tone?: DialogTone;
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

/**
 * Radix opens a tooltip on focus, and opening a dialog can focus its close
 * button, so "Close … (Esc)" covered the title before the person had done
 * anything and swallowed their first Escape. Until their first pointer move or
 * key press inside the dialog (`wake`, on the surface), the close tooltip
 * refuses to open; after that, hovering or tabbing back shows it as elsewhere.
 * Spread `tooltip` onto the close button's Tooltip.
 */
export function useQuietCloseTooltip(open: boolean) {
  const quietRef = useRef(true);
  const [tooltipOpen, setTooltipOpen] = useState(false);

  // A layout effect, so each open is quiet before Radix's focus scope places
  // focus (a passive effect) — even though the Escape that closed the last open
  // reaches the surface while it animates out, after that close committed.
  useLayoutEffect(() => {
    quietRef.current = true;
    setTooltipOpen(false);
  }, [open]);

  return {
    tooltip: { onOpenChange: (next: boolean) => setTooltipOpen(next && !quietRef.current), open: tooltipOpen },
    wake: () => {
      quietRef.current = false;
    },
  };
}

function DialogSurface({
  children,
  description,
  descriptionClassName,
  descriptionInHeader = false,
  dismissable = true,
  escapeDismissable = dismissable,
  footer,
  initialFocusRef,
  onBlockedInteractOutside,
  onPresent,
  bindContent,
  restoreFocusToOpener = true,
  onOpenChange,
  open,
  overlayClassName,
  returnFocusFallback,
  returnFocusTarget,
  role = 'dialog',
  scrollHint = false,
  showCloseButton = true,
  subtitle,
  subtitleTitle,
  surfaceClassName,
  surfaceStyle,
  surfaceWidthClass,
  title,
  titleLeading,
  icon,
  tone = 'tool',
}: DialogProps) {
  const subtitleText = subtitle?.trim() || null;
  // The subtitle describes the dialog only when nothing else does.
  const subtitleDescribes = Boolean(subtitleText) && !description;
  const richHeader = Boolean(icon) || Boolean(subtitleText);
  const closeMeta = dialogCloseMeta(title);
  const restoreAfterExit = useDialogFocusRestore(open && restoreFocusToOpener, returnFocusFallback, returnFocusTarget);
  const closeFocusSurface = useRef<HTMLDivElement | null>(null);
  const hooksRef = useRef({ bindContent, onPresent, tracksClose: returnFocusTarget !== undefined });
  useLayoutEffect(() => {
    hooksRef.current = { bindContent, onPresent, tracksClose: returnFocusTarget !== undefined };
  });
  const presentedSurface = useRef<HTMLDivElement | null>(null);
  const bindSurface = useCallback((surface: HTMLDivElement | null) => {
    const hooks = hooksRef.current;
    if (surface && hooks.tracksClose) closeFocusSurface.current = surface;
    hooks.bindContent?.(surface);
    // One call per mounted surface, even if StrictMode re-attaches the same node.
    if (surface && presentedSurface.current !== surface) {
      presentedSurface.current = surface;
      hooks.onPresent?.(surface);
    }
  }, []);
  const closeTooltip = useQuietCloseTooltip(open);
  // A confirmation comes back to the middle each time: it must be seen, and it is never one of a series.
  const place = useDialogPlace({ name: title, remember: role === 'dialog', seat: surfaceStyle?.translate?.toString() });
  const { bindSurface: placeSurface } = place;
  const bindContentNode = useCallback((surface: HTMLDivElement | null) => {
    placeSurface(surface);
    bindSurface(surface);
  }, [bindSurface, placeSurface]);
  const headerRef = useRef<HTMLDivElement>(null);
  const markScrolled = (event: UIEvent<HTMLDivElement>) => {
    const scrolled = event.currentTarget.scrollTop > 0 ? 'true' : 'false';
    if (headerRef.current && headerRef.current.dataset.scrolled !== scrolled) headerRef.current.dataset.scrolled = scrolled;
  };
  const leadDescription = descriptionInHeader ? description : null;
  const bodyDescription = descriptionInHeader ? null : description;
  const hasBody = !descriptionInHeader || Boolean(children);

  return (
    <DialogPrimitive.Root onOpenChange={onOpenChange} open={open}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={
            DIALOG_OVERLAY_CLASS + ' ' + (overlayClassName ?? '')
          }
          ref={place.bindOverlay}
        />
        <DialogPrimitive.Content
          {...(description || subtitleDescribes ? {} : { 'aria-describedby': undefined })}
          className={
            dialogSurfaceClass({
              className: surfaceClassName,
              widthClass: surfaceWidthClass,
            })
          }
          data-gimpshop-focus-layer="true"
          onKeyDown={pressDialogActionFromChoice}
          onKeyDownCapture={closeTooltip.wake}
          onPointerMove={closeTooltip.wake}
          onInteractOutside={(event) => {
            // The opening card lies over the dialog that started the opening; focus moving there must not close it. Nor does
            // a look closer: beside a window that leaves the photo in sight, the zoom bar and the status bar still work.
            if (event.target instanceof Element && event.target.closest('[data-opening-wait], [data-canvas-bottom-controls], footer[data-document-state]')) {
              event.preventDefault();
              return;
            }
            preventDialogDismissal(dismissable, event);
            if (!dismissable) {
              onBlockedInteractOutside?.();
            }
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const surface = closeFocusSurface.current;
            // Ignore StrictMode cleanup and late callbacks from an earlier surface.
            if (surface && event.target === surface && !surface.isConnected) {
              closeFocusSurface.current = null;
              restoreAfterExit();
            }
          }}
          onEscapeKeyDown={(event) => {
            preventDialogDismissal(escapeDismissable, event);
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
          ref={bindContentNode}
          role={role}
          style={surfaceStyle}
        >
          <div
            {...place.header}
            className={`${leadDescription ? DIALOG_HEADER_LEAD_CLASS : richHeader ? DIALOG_HEADER_RICH_CLASS : DIALOG_HEADER_CLASS} ${DIALOG_HEADER_GRIP_CLASS}`}
            ref={headerRef}
          >
            {titleLeading ? <div className="mr-2 flex shrink-0 items-center">{titleLeading}</div> : null}
            {leadDescription ? (
              <>
                {icon ? <DialogIconTile icon={icon} tone={tone} /> : null}
                {/* 6 px down puts the first line on the tile's centre. */}
                <div className={`min-w-0 flex-1 ${icon ? 'pt-1.5' : ''}`}>
                  <DialogPrimitive.Title className="break-words text-[15px] font-semibold leading-5">{title}</DialogPrimitive.Title>
                  {subtitleText ? <p className={DIALOG_SUBTITLE_CLASS} title={subtitleTitle}>{subtitleText}</p> : null}
                  <DialogPrimitive.Description className={descriptionClassName}>{leadDescription}</DialogPrimitive.Description>
                </div>
              </>
            ) : richHeader ? (
              <div className="flex min-w-0 flex-1 items-center gap-3">
                {icon ? <DialogIconTile icon={icon} tone={tone} /> : null}
                <div className="flex min-w-0 flex-1 flex-col">
                  <DialogPrimitive.Title className={icon ? DIALOG_RICH_TITLE_CLASS : DIALOG_TITLE_CLASS}>
                    {title}
                  </DialogPrimitive.Title>
                  {subtitleText && subtitleDescribes ? (
                    <DialogPrimitive.Description className={DIALOG_SUBTITLE_CLASS} title={subtitleTitle}>{subtitleText}</DialogPrimitive.Description>
                  ) : subtitleText ? (
                    <p className={DIALOG_SUBTITLE_CLASS} title={subtitleTitle}>{subtitleText}</p>
                  ) : null}
                </div>
              </div>
            ) : (
              <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>
                {title}
              </DialogPrimitive.Title>
            )}
            {showCloseButton ? (
              <Tooltip
                content={closeMeta.tooltip}
                {...closeTooltip.tooltip}
                side="bottom"
              >
                <DialogPrimitive.Close asChild>
                  <IconButton
                    className="md:h-7 md:w-7 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                    label={closeMeta.ariaLabel}
                    size="lg"
                  >
                    <X aria-hidden="true" className="h-4 w-4" />
                  </IconButton>
                </DialogPrimitive.Close>
              </Tooltip>
            ) : null}
          </div>
          {hasBody ? <div
            className={scrollHint ? `${DIALOG_BODY_CLASS} dialog-scroll-hint` : DIALOG_BODY_CLASS}
            onScroll={markScrolled}
            data-dialog-scroll-hint={scrollHint ? 'true' : undefined}
            style={scrollHint ? DIALOG_SCROLL_HINT_STYLE : undefined}
          >
            {bodyDescription ? (
              <DialogPrimitive.Description
                className={
                  descriptionClassName ?? 'text-[12px] leading-5 text-secondary'
                }
              >
                {bodyDescription}
              </DialogPrimitive.Description>
            ) : null}
            {children}
          </div> : null}
          {footer ? <div className={DIALOG_PINNED_FOOTER_CLASS}>{footer}</div> : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * Owners keep their dialogs mounted closed (for Radix's exit animation and
 * focus return) and rebuild the children on every render of their own, so a
 * closed dialog re-rendered its Radix tree with each canvas, layer or tool
 * change. While it stays closed it shows nothing, so it skips those renders;
 * the render that closes it and every render while open still run.
 */
export const Dialog = memo(DialogSurface, (previous, next) => !previous.open && !next.open);
