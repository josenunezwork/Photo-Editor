// Everything except the width so wide dialogs (e.g. Export for Web) can supply
// their own `widthClass` via `dialogSurfaceClass` while sharing canon chrome.
const DIALOG_SURFACE_BASE =
  'fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100vh-24px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded border border-border bg-panel text-primary shadow-2xl shadow-black/50';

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

export const DIALOG_SPLIT_FOOTER_CLASS =
  'sticky bottom-0 z-10 -mx-4 -mb-4 flex shrink-0 justify-between gap-2 border-t border-border bg-panel px-4 py-3';

/*
 * Dialog action buttons are 44px below `md` and the shipped 32px above it.
 *
 * The same rounds that set 44px Home header targets and 44px ConfirmDialog
 * actions left the everyday Create / Apply / Scale / Select buttons at 32 — so
 * confirming a destructive action was comfortably pressable on a phone and the
 * ordinary one was not, eight pixels below the dialog header right above it.
 *
 * `md:min-h-8`, not `md:h-8`: CSS resolves `min-height` after `height`, so a
 * `min-h-11 md:h-8` pair would render 44px at every width and silently change
 * desktop density. The sticky footer keeps the taller row visible inside the
 * scrolling body.
 */
export const DIALOG_ACTION_HEIGHT_CLASS = 'min-h-11 md:min-h-8';

export const DIALOG_CANCEL_BUTTON_CLASS =
  `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary`;

export const DIALOG_SUBMIT_BUTTON_CLASS =
  `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white disabled:cursor-not-allowed disabled:opacity-40`;

export function DialogButtons({
  actionLabel,
  disabled = false,
  onCancel,
}: {
  actionLabel: string;
  disabled?: boolean;
  onCancel: () => void;
}) {
  return (
    <div className={DIALOG_FOOTER_CLASS}>
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        onClick={onCancel}
        type="button"
      >
        Cancel
      </button>
      <button
        className={DIALOG_SUBMIT_BUTTON_CLASS}
        disabled={disabled}
        type="submit"
      >
        {actionLabel}
      </button>
    </div>
  );
}
