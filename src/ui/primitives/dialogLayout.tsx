import { useId } from 'react';

// Everything except the width so wide dialogs (e.g. Export for Web) can supply
// their own `widthClass` via `dialogSurfaceClass` while sharing canon chrome.
const DIALOG_SURFACE_BASE =
  'fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100vh-24px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-panel border border-border bg-panel text-primary shadow-2xl shadow-black/50';

export const DIALOG_SURFACE_WIDTH_CLASS = 'w-[min(420px,calc(100vw-24px))]';

export const DIALOG_SURFACE_CLASS = `${DIALOG_SURFACE_BASE} ${DIALOG_SURFACE_WIDTH_CLASS}`;

/**
 * Builds the shared dialog surface class, letting callers override the default
 * width (`widthClass`) or append extra utilities (`className`). Keeps the
 * overlay/shadow/radius canon in one place so wide dialogs stay in sync.
 */
export function dialogSurfaceClass({
  widthClass,
  className,
}: { widthClass?: string; className?: string } = {}): string {
  return [
    DIALOG_SURFACE_BASE,
    widthClass ?? DIALOG_SURFACE_WIDTH_CLASS,
    className,
  ]
    .filter(Boolean)
    .join(' ');
}

export const DIALOG_HEADER_CLASS =
  'flex min-h-11 shrink-0 items-center justify-between border-b border-border bg-panel-raised px-3';

export const DIALOG_TITLE_CLASS =
  'min-w-0 flex-1 truncate text-[13px] font-medium';

export const DIALOG_BODY_CLASS = 'min-h-0 overflow-y-auto p-4';

export const DIALOG_FOOTER_CLASS =
  'sticky bottom-0 z-10 -mx-4 -mb-4 flex shrink-0 justify-end gap-2 border-t border-border bg-panel px-4 py-3';

/** A footer outside the scrolling body (the Dialog `footer` prop): it never scrolls away. */
export const DIALOG_PINNED_FOOTER_CLASS =
  'flex shrink-0 items-center justify-end gap-2 border-t border-border bg-panel px-4 py-3';

export const DIALOG_SPLIT_FOOTER_CLASS =
  'sticky bottom-0 z-10 -mx-4 -mb-4 flex shrink-0 justify-between gap-2 border-t border-border bg-panel px-4 py-3';

/*
 * Dialog action buttons are 44px for the hand the device actually has, and the
 * shipped 32px only on a wide viewport driven by a fine pointer.
 *
 * The same rounds that set 44px Home header targets and 44px ConfirmDialog
 * actions left the everyday Create / Apply / Scale / Select buttons at 32 — so
 * confirming a destructive action was comfortably pressable on a phone and the
 * ordinary one was not, eight pixels below the dialog header right above it.
 *
 * `md:min-h-8`, not `md:h-8`: CSS resolves `min-height` after `height`, so a
 * `min-h-11 md:h-8` pair would render 44px at every width and silently change
 * desktop density. The sticky footer keeps the taller row visible inside the
 * scrolling body. The coarse-pointer variant is spelled `min-h` for the same
 * reason, and it must stay `min-h` however tempting the shorter token looks.
 *
 * The viewport half alone was a promise the device could defeat: a tablet in
 * landscape is a coarse pointer at 1024–1366px, so every Cancel and primary
 * action dropped back to 32px on exactly the hardware the floor exists for,
 * while the hub, Cull, Projects and Layers surfaces already keyed their targets
 * off `pointer: coarse`. Tailwind emits arbitrary variants after the breakpoint
 * variants, so the coarse rule is the last `min-height` declaration and wins on
 * a wide touch screen; on a fine-pointer desktop it never matches and `md:min-h-8`
 * governs exactly as it did before.
 */
export const DIALOG_ACTION_HEIGHT_CLASS =
  'min-h-11 md:min-h-8 [@media(pointer:coarse)]:min-h-11';

export const DIALOG_CANCEL_BUTTON_CLASS =
  `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-50`;

export const DIALOG_SUBMIT_BUTTON_CLASS =
  `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-action-border bg-action px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white disabled:cursor-not-allowed disabled:opacity-40`;

/**
 * Extra classes for a primary action that is unavailable but stays focusable
 * (`aria-disabled`, not native `disabled`), so it looks exactly like the
 * native disabled state and does not light up on hover.
 */
const DIALOG_SUBMIT_REASON_CLASS =
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-action aria-disabled:hover:ring-0';

export function DialogButtons({
  actionLabel,
  cancelDisabled = false,
  disabled = false,
  disabledReason,
  onCancel,
}: {
  actionLabel: string;
  cancelDisabled?: boolean;
  disabled?: boolean;
  /**
   * Why the primary action is off. While `disabled`, the action keeps keyboard
   * focus (`aria-disabled` instead of native `disabled`, clicks refused), shows
   * the reason as its tooltip, and describes itself with it for screen readers.
   * Without a reason the action is natively disabled, as before.
   */
  disabledReason?: string;
  onCancel: () => void;
}) {
  const reasonId = useId();
  const reason = disabled ? disabledReason?.trim() || null : null;
  return (
    <div className={DIALOG_FOOTER_CLASS}>
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        disabled={cancelDisabled}
        onClick={onCancel}
        type="button"
      >
        Cancel
      </button>
      {/* One element in both states, so focus survives the action turning on. */}
      <button
        aria-describedby={reason ? reasonId : undefined}
        aria-disabled={reason ? 'true' : undefined}
        className={reason ? `${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}` : DIALOG_SUBMIT_BUTTON_CLASS}
        data-dialog-form-submit
        disabled={disabled && !reason}
        // Implicit submission (Enter in a field) arrives as a click on this
        // default button, so refusing the click refuses both.
        onClick={reason ? (event) => event.preventDefault() : undefined}
        title={reason ?? undefined}
        type="submit"
      >
        {actionLabel}
      </button>
      {reason ? (
        <span className="sr-only" id={reasonId}>
          {reason}
        </span>
      ) : null}
    </div>
  );
}
