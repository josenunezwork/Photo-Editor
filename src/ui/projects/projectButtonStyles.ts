/**
 * The one button recipe for the project and hub screens: 28 px tall, 12 / 500 labels, `px-3`, 8 px
 * radius, 44 px floors on a coarse pointer. Pick the style by role, never by screen. This module
 * imports nothing, so lazy chunks may share it without growing the entry.
 *
 * Dialog footers add `DIALOG_ACTION_HEIGHT_CLASS` (32 px) on top of these.
 */
const BASE = 'focus-ring inline-flex min-h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded text-[12px] font-medium transition-colors duration-150 ease-pro disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';

/** The step's one forward action: exactly one per screen or dialog. */
export const PRIMARY = `${BASE} border border-action-border bg-action px-3 text-white hover:bg-action-hover`;
/** The repeated per-row forward action (Keep, Accept) when the screen already has its one primary. */
export const TINTED = `${BASE} border border-transparent bg-accent-surface px-3 text-primary hover:bg-accent-surface-strong`;
/** Other named actions: a quiet fill. */
export const SECONDARY = `${BASE} border border-control bg-input px-3 text-primary hover:bg-hover data-[state=open]:bg-hover`;
/** Secondary on a floating bar or a panel that must not sink into the field inset: the lifted control fill. */
export const SECONDARY_LIFTED = `${BASE} border border-transparent bg-[var(--control-button-fill-on-panel)] px-3 text-primary hover:bg-[var(--control-button-hover-on-panel)]`;
/** No fill until hover, secondary text: toolbars, Back, Close and quiet row actions such as Hold and Reject. */
export const GHOST = `${BASE} border border-transparent px-3 text-secondary hover:bg-hover hover:text-primary data-[state=open]:bg-hover data-[state=open]:text-primary`;
/** A tighter ghost for the grid toolbar (Filters, Sort, View). Pressed and open states take a tint, never a border. */
export const TOOLBAR_GHOST = `${BASE} border border-transparent px-2 text-secondary hover:bg-hover hover:text-primary aria-expanded:bg-hover aria-expanded:text-primary data-[state=open]:bg-hover data-[state=open]:text-primary aria-pressed:bg-accent-surface aria-pressed:text-primary`;
/** Ask is the one coloured control on a bar that offers it. */
export const ASK = `${BASE} border border-transparent bg-ask-muted px-3 text-primary hover:bg-hover`;
/** A ghost on/off choice. Pressed is a neutral fill, so blue stays reserved for the forward action. */
export const GHOST_TOGGLE = `${GHOST} aria-pressed:bg-active aria-pressed:text-primary`;
/** A ghost whose label is a destructive action (Cancel Run, Delete). */
export const DANGER_GHOST = `${BASE} border border-transparent px-3 text-danger hover:bg-danger-surface`;
/** An icon-only ghost: square, no fill until hover or open. */
export const ICON_GHOST = 'focus-ring inline-grid h-7 w-7 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:cursor-not-allowed aria-disabled:opacity-40 data-[state=open]:bg-hover data-[state=open]:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';

/** A Review card that holds keyboard focus wears the accent ring, and its Keep turns Primary: one clear target for J/K. */
export const FOCUS_CARD = 'group/card has-[:focus-visible]:shadow-[inset_0_0_0_2px_var(--accent-hover)]';
export const CARD_KEEP = `${TINTED} group-focus-visible/card:border-action-border group-focus-visible/card:bg-action group-focus-visible/card:text-white group-has-[:focus-visible]/card:border-action-border group-has-[:focus-visible]/card:bg-action group-has-[:focus-visible]/card:text-white`;

/** A full-round 24 px jump chip in a row of places to go (Need a check's groups). The current place takes the accent surface. */
export const CHIP = 'focus-ring inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-[current=true]:bg-accent-surface aria-[current=true]:text-primary [@media(pointer:coarse)]:h-11';
