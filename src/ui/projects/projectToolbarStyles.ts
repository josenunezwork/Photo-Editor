/**
 * Button looks for the Project Detail header and its grid toolbar. One height (28px), 12px
 * medium labels. The header has one primary (filled blue) and quiet-filled secondaries; the grid
 * toolbar under it is ghost only, so it shows no boxes until hovered, pressed or open.
 */
const BASE = 'focus-ring inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded text-[12px] font-medium transition-colors duration-150 ease-pro disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11';

/** The screen's one forward action. */
export const PROJECT_HEADER_PRIMARY = BASE + ' justify-center border border-action-border bg-action px-3 text-white hover:bg-action-hover';
/** Named header actions beside the primary. */
export const PROJECT_HEADER_SECONDARY = BASE + ' border border-control bg-input px-3 text-primary hover:bg-hover data-[state=open]:bg-hover';
/** Icon-only header controls (Back, Options): no fill until hover or open. */
export const PROJECT_HEADER_GHOST_ICON = 'focus-ring inline-grid h-7 w-7 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary data-[state=open]:bg-hover data-[state=open]:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';
/** Grid toolbar controls. Pressed and open states take a tint, never a border. */
export const PROJECT_TOOLBAR_GHOST = BASE + ' px-2 text-secondary hover:bg-hover hover:text-primary aria-expanded:bg-hover aria-expanded:text-primary data-[state=open]:bg-hover data-[state=open]:text-primary aria-pressed:bg-accent-surface aria-pressed:text-primary';
