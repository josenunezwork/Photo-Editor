import { useId } from 'react';

// Everything except the width so wide dialogs (e.g. Export for Web) can supply
// their own `widthClass` via `dialogSurfaceClass` while sharing canon chrome.
// One lifted surface (docs/design/dialog-language.md): no border, the shadow ring is its edge.
// `outline-none` suppresses the browser outline when the `tabIndex={-1}` panel takes fallback
// focus without affecting `.focus-ring` outlines on controls inside.
// The enter/exit classes ride on the base because their keyframes restate the -50%/-50% centring
// transform: every surface built here is centred the same way, so every caller animates.
// The entrance is the slow step with a smaller scale than a menu's: 4% of a 900 px dialog is a 36 px lurch.
const DIALOG_SURFACE_BASE =
  'fixed left-1/2 top-1/2 z-dialog flex max-h-[calc(100vh-24px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-dialog bg-elevated text-primary shadow-dialog outline-none data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out data-[state=open]:[animation-duration:var(--mo-enter)] motion-safe:[--motion-scale:0.985] data-[dialog-dragging]:cursor-grabbing';

/**
 * The one backdrop: it dims the page and never blurs it, so the photo stays readable behind every dialog. A dialog that
 * was dragged aside (`data-dialog-aside`, dialogPlace.ts) was moved to see the photo, so most of the dimming lifts.
 */
export const DIALOG_OVERLAY_CLASS =
  'fixed inset-0 z-dialog bg-scrim transition-[background-color] duration-[var(--mo-swap)] ease-pro data-[dialog-aside]:bg-[color-mix(in_srgb,var(--scrim)_35%,transparent)] data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out';

export const DIALOG_SURFACE_WIDTH_CLASS = 'w-[min(26.25rem,calc(100vw-24px))]';

/*
 * The wider steps, one per size class so sibling dialogs stop differing by 20 px. Round a dialog UP to the
 * next step (440-560 -> MD, 620-720 -> LG, 760-960 -> XL); 400 px canvas-side dialogs and anything
 * 1000 px or wider keep their own width. All keep the 12 px edge gap of the 420 default.
 */
export const DIALOG_WIDTH_MD = 'w-[min(35rem,calc(100vw-24px))]';
export const DIALOG_WIDTH_LG = 'w-[min(45rem,calc(100vw-24px))]';
export const DIALOG_WIDTH_XL = 'w-[min(60rem,calc(100vw-24px))]';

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

/** The header sits on the surface like the body: no grey title bar. One height with or without a tile, so nothing moves when a dialog replaces its wait. */
export const DIALOG_HEADER_CLASS =
  'flex min-h-14 shrink-0 items-center justify-between pl-4 pr-3';

export const DIALOG_TITLE_CLASS =
  'min-w-0 flex-1 truncate text-[15px] font-semibold leading-5';

/** Header with a tile and/or subtitle. */
export const DIALOG_HEADER_RICH_CLASS =
  'flex min-h-14 shrink-0 items-center justify-between gap-2 py-2.5 pl-4 pr-3';

/** Header of a confirmation: title and consequence read as one block beside the tile. It scrolls when the window is too short for it. */
export const DIALOG_HEADER_LEAD_CLASS =
  'flex min-h-14 items-start gap-3 overflow-y-auto px-4 pb-5 pt-4';

/**
 * For the Dialog's own header, which drags the dialog. The hairline shows only while body content has gone under it;
 * `relative` paints it over the body.
 */
export const DIALOG_HEADER_GRIP_CLASS =
  'relative touch-none transition-shadow duration-[var(--mo-hover)] ease-pro data-[scrolled=true]:shadow-[0_1px_0_var(--hairline)]';

/** The title next to a header tile: 15 px semibold, verb + object. */
export const DIALOG_RICH_TITLE_CLASS = 'min-w-0 truncate text-[15px] font-semibold leading-5';

export const DIALOG_SUBTITLE_CLASS = 'min-w-0 truncate text-[12px] leading-4 text-secondary';

export const DIALOG_BODY_CLASS = 'min-h-0 overflow-y-auto px-4 pb-4 pt-2';

/** The one tinted band; opaque, so a body scrolling under the sticky footer never shows through. */
const DIALOG_FOOTER_BAND = 'border-t border-hairline bg-dialog-footer px-4 py-3';

/*
 * The in-body footer cancels the body's bottom padding so the band meets the surface edge.
 * `!`: a host form with `space-y-*` resets its children's bottom margin with a stronger selector,
 * which left a strip of surface under the tinted band (invisible while footer and body shared a colour).
 */
const DIALOG_IN_BODY_FOOTER_EDGE = '-mx-4 !-mb-4';

/*
 * Sticky offsets resolve against the body's content box, not its padding box, so `bottom-0` parked the
 * band 16 px (the body's `p-4`) above the surface edge. `-bottom-4` lets it sit flush on the edge,
 * at rest and while the body scrolls under it.
 */
const DIALOG_IN_BODY_FOOTER_STICK = 'sticky -bottom-4 z-10';

export const DIALOG_FOOTER_CLASS =
  `${DIALOG_IN_BODY_FOOTER_STICK} ${DIALOG_IN_BODY_FOOTER_EDGE} flex shrink-0 justify-end gap-2 ${DIALOG_FOOTER_BAND}`;

/** A footer outside the scrolling body (the Dialog `footer` prop): it never scrolls away. */
export const DIALOG_PINNED_FOOTER_CLASS =
  `flex shrink-0 items-center justify-end gap-2 ${DIALOG_FOOTER_BAND}`;

export const DIALOG_SPLIT_FOOTER_CLASS =
  `${DIALOG_IN_BODY_FOOTER_STICK} ${DIALOG_IN_BODY_FOOTER_EDGE} flex shrink-0 justify-between gap-2 ${DIALOG_FOOTER_BAND}`;

/**
 * `.dialog-scroll-hint` covers its edge shadows with the old panel colour; on the elevated
 * surface that would paint grey bands (white surface, light theme). Same layers, surface colour.
 */
export const DIALOG_SCROLL_HINT_STYLE = {
  background: [
    'linear-gradient(var(--bg-elevated) 30%, transparent) center top / 100% 32px no-repeat local',
    'linear-gradient(transparent, var(--bg-elevated) 70%) center bottom / 100% 32px no-repeat local',
    'radial-gradient(farthest-side at 50% 0, var(--scroll-edge), transparent) center top / 100% 14px no-repeat scroll',
    'radial-gradient(farthest-side at 50% 100%, var(--scroll-edge), transparent) center bottom / 100% 14px no-repeat scroll',
  ].join(', '),
} as const;

/** Buttons and cards press in; `--motion-fast` collapses under reduced motion. */
const PRESS_CLASS =
  'mo-press transition-[color,background-color,box-shadow] duration-[var(--motion-fast)] ease-pro';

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

/** A quiet text button: no border, no fill until hovered. `btn` (src/index.css) draws its pressed and disabled states. */
export const DIALOG_CANCEL_BUTTON_CLASS =
  `btn btn-ghost focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded px-3.5 text-[13px] font-medium text-secondary ${PRESS_CLASS} hover:bg-button-fill hover:text-primary`;

/**
 * The quiet text button for a control that is refused but stays focusable (`aria-disabled`, not native `disabled`):
 * `.btn` (src/index.css) draws its flat inert state while this suppresses the hover fill and press dip.
 */
export const DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS =
  `${DIALOG_CANCEL_BUTTON_CLASS} aria-disabled:hover:bg-transparent aria-disabled:hover:text-secondary aria-disabled:active:scale-100`;

/**
 * Reset, at the far left of a pinned footer. `aria-disabled` at the defaults, never natively `disabled`:
 * pressing Reset lands on the defaults, and a disabled button would drop focus.
 */
export const DIALOG_RESET_BUTTON_CLASS = `${DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} mr-auto`;

/**
 * The 1 px top-inner highlight and small drop shadow light the one primary from above.
 * Held off while focus-visible, where the shared focus ring owns the box shadow.
 */
export const DIALOG_PRIMARY_LIFT_CLASS =
  '[&:not(:focus-visible)]:shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_1px_2px_rgba(0,0,0,0.3)]';

export const DIALOG_SUBMIT_BUTTON_CLASS =
  `btn btn-solid focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-action-border bg-action px-3.5 text-[13px] font-medium text-on-action ${DIALOG_PRIMARY_LIFT_CLASS} ${PRESS_CLASS} hover:bg-action-hover hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-on-action`;

/**
 * Extra classes for a primary action that is unavailable but stays focusable
 * (`aria-disabled`, not native `disabled`): `.btn` (src/index.css) draws its flat
 * inert state while this suppresses the hover ring and press dip.
 */
export const DIALOG_SUBMIT_REASON_CLASS =
  'aria-disabled:hover:ring-0 aria-disabled:active:scale-100';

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
