/**
 * The one button system (docs/DESIGN_SYSTEM.md, Buttons). A button is a variant plus a size; pick the variant by the
 * action's role, never by the screen. `btn` carries the states no utility string can keep in step across 2,000 call
 * sites: pressed, disabled, busy and the increased-contrast outline all live in `src/index.css` under `.btn`, so a
 * recipe here never spells `disabled:opacity-50` or `cursor-not-allowed`. This module imports nothing, so lazy chunks
 * may share it without growing the entry.
 */
const STATE = 'btn focus-ring mo-press rounded border font-medium transition-colors duration-150 ease-pro';
const ROW = 'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap';

/** 28 px: every button in a row, a toolbar or a card. Touch keeps the 44 px floor. */
const REGULAR = 'min-h-7 px-3 text-[12px] [@media(pointer:coarse)]:min-h-11';
/** 32 px: a dialog footer, and a view's one main action when it stands alone. */
const LARGE = 'min-h-8 px-3.5 text-[13px] [@media(pointer:coarse)]:min-h-11';

/** The fill and label of each variant, without size or layout, for a control that brings its own box. */
export const BUTTON_FILL = {
  /** Ink: the view's one forward action. */
  primary: 'btn-solid border-action-border bg-action text-on-action hover:bg-action-hover',
  /** Coral: Ask's own action, and nothing else. The edge is the darker Ask ink, so the fill has a 3:1 boundary on light surfaces. */
  ask: 'btn-solid ask-focus-ring border-ask bg-ask-action text-on-ask-action hover:bg-ask-action-hover',
  /** The default: a quiet grey fill, no outline. Always primary text; secondary text fails 4.5:1 on the hover fill. */
  secondary: 'btn-quiet border-transparent bg-button-fill text-primary hover:bg-button-fill-hover data-[state=open]:bg-button-fill-hover',
  /** No fill until hover: Cancel, Back, Close, toolbar and repeated row actions. */
  ghost: 'btn-ghost border-transparent text-secondary hover:bg-button-fill hover:text-primary data-[state=open]:bg-button-fill data-[state=open]:text-primary',
  /** A destructive action that is the view's main action (Delete in a confirmation). */
  danger: 'btn-solid btn-danger border-transparent bg-danger-action text-white hover:bg-danger-action-hover',
  /** A destructive action among others: red words, a red wash on hover. */
  dangerGhost: 'btn-ghost border-transparent text-ai-error-raised hover:bg-danger-surface',
} as const;

const regular = (fill: string): string => `${STATE} ${ROW} ${REGULAR} ${fill}`;
const large = (fill: string): string => `${STATE} ${ROW} ${LARGE} ${fill}`;

export const BUTTON_PRIMARY = regular(BUTTON_FILL.primary);
export const BUTTON_ASK = regular(BUTTON_FILL.ask);
export const BUTTON_SECONDARY = regular(BUTTON_FILL.secondary);
export const BUTTON_GHOST = regular(BUTTON_FILL.ghost);
/** The danger fill takes the white keyboard ring, because the ink ring disappears into red. */
export const BUTTON_DANGER = regular(BUTTON_FILL.danger).replace('btn focus-ring ', 'btn focus-ring-danger ');
export const BUTTON_DANGER_GHOST = regular(BUTTON_FILL.dangerGhost);

export const BUTTON_PRIMARY_LARGE = large(BUTTON_FILL.primary);
export const BUTTON_ASK_LARGE = large(BUTTON_FILL.ask);
export const BUTTON_SECONDARY_LARGE = large(BUTTON_FILL.secondary);
export const BUTTON_GHOST_LARGE = large(BUTTON_FILL.ghost);
export const BUTTON_DANGER_LARGE = large(BUTTON_FILL.danger).replace('btn focus-ring ', 'btn focus-ring-danger ');

/**
 * A button that opens a list and shows the current choice: the quiet fill, the value on the left and a 14 px chevron
 * on the right (the caller renders the chevron as the last child).
 */
export const BUTTON_SELECT = `${STATE} inline-flex min-w-0 items-center justify-between gap-1.5 whitespace-nowrap ${REGULAR.replace('px-3', 'pl-3 pr-2')} ${BUTTON_FILL.secondary}`;

/** An icon-only ghost: a 28 px square, no fill until hover or open. The icon is 14 px in a button, 16 px alone. */
export const BUTTON_ICON = `${STATE} inline-grid h-7 w-7 shrink-0 place-items-center ${BUTTON_FILL.ghost} [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11`;

/**
 * The same variants for a button whose label may wrap in a narrow column (Ask beside the photo is 380 px): 28 px for
 * one line, growing by whole 16 px lines. `leading-4` fixes the line so a 12 px label cannot make a 30 px button.
 */
const WRAPPING = 'inline-flex min-h-7 min-w-7 items-center justify-center gap-1.5 px-3 py-1 text-[12px] leading-4 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11';
export const BUTTON_SECONDARY_WRAPPING = `${STATE} ${WRAPPING} ${BUTTON_FILL.secondary}`;
export const BUTTON_ASK_WRAPPING = `${STATE} ${WRAPPING} ${BUTTON_FILL.ask}`;
export const BUTTON_PRIMARY_WRAPPING = `${STATE} ${WRAPPING} ${BUTTON_FILL.primary}`;
export const BUTTON_GHOST_WRAPPING = `${STATE} ${WRAPPING} ${BUTTON_FILL.ghost}`;
