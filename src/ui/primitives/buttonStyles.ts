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
  dangerGhost: 'btn-ghost btn-danger-ghost border-transparent text-ai-error-raised hover:bg-danger-surface',
} as const;

const regular = (fill: string): string => `${STATE} ${ROW} ${REGULAR} ${fill}`;
const large = (fill: string): string => `${STATE} ${ROW} ${LARGE} ${fill}`;

export const BUTTON_PRIMARY = regular(BUTTON_FILL.primary);
export const BUTTON_ASK = regular(BUTTON_FILL.ask);
export const BUTTON_SECONDARY = regular(BUTTON_FILL.secondary);
export const BUTTON_GHOST = regular(BUTTON_FILL.ghost);
/** The danger fill takes the two-tone keyboard ring (`.focus-ring-danger`), because the ink ring disappears into red. */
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

/** A square of 24 px or less takes the inner radius: 8 px on 20 px reads as a circle that missed. */
const SMALL_STATE = STATE.replace(' rounded ', ' rounded-inner ');

/** An icon-only ghost: a 28 px square, no fill until hover or open. The icon is 14 px in a button, 16 px alone. */
export const BUTTON_ICON = `${STATE} inline-grid h-7 w-7 shrink-0 place-items-center ${BUTTON_FILL.ghost} [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11`;

/** 24 px: an icon inside a field, a list row or a panel header, where 28 px would grow the row. */
export const BUTTON_ICON_SMALL = `${SMALL_STATE} inline-grid h-6 w-6 shrink-0 place-items-center ${BUTTON_FILL.ghost} [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11`;
/** 20 px to look at, 24 px to press: the stack of row icons that has no room for 24. `.btn-hit` adds the margin. */
export const BUTTON_ICON_MINI = `${SMALL_STATE} btn-hit inline-grid h-5 w-5 shrink-0 place-items-center ${BUTTON_FILL.ghost} [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11`;

/**
 * The on state of a button that stays on: the ink wash behind bright words. The strong wash, because the 10% one is dimmer
 * than the hover fill in dark: an on button looked less chosen than the one under the pointer.
 */
const ON = 'aria-pressed:bg-accent-surface-strong aria-pressed:text-primary';
/** A ghost that stays on (Fit, Point, a panel's view switch). The weight never changes, so the row never shifts. */
export const BUTTON_TOGGLE = `${BUTTON_GHOST} ${ON}`;

export const BUTTON_ICON_TOGGLE = `${BUTTON_ICON} ${ON}`;

/**
 * The door to Ask, in the editor's top bar and on the Projects page: one shape, a quiet button led by the spark, whose
 * edge takes the Ask hue under the pointer (`.btn-ask-entry`). Each call site adds its own touch target.
 */
export const BUTTON_ASK_ENTRY = `${STATE} btn-ask-entry ask-focus-ring inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap px-2.5 text-[12px] ${BUTTON_FILL.secondary}`;

/** 24 px and fully round: a suggestion, a filter or a small action in running content. */
// 9 px and the 1 px edge: a chip row in the Adjust panel fits to the pixel.
const CHIP = 'btn focus-ring mo-press inline-flex h-6 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-[9px] text-[12px] font-medium transition-colors duration-150 ease-pro [@media(pointer:coarse)]:min-h-11';
export const BUTTON_CHIP = `${CHIP} ${BUTTON_FILL.secondary}`;
export const BUTTON_CHIP_GHOST = `${CHIP} ${BUTTON_FILL.ghost}`;
/** A filter chip: no fill until it is on. */
export const BUTTON_CHIP_TOGGLE = `${BUTTON_CHIP_GHOST} ${ON}`;
/**
 * A chip a person saved, so it can be removed: one pill of the same fill and height, holding the chip's action and a
 * small ×. The two parts are bare; the pill lifts under the pointer as a whole.
 */
export const CHIP_REMOVABLE = 'chip-removable inline-flex h-6 shrink-0 items-center rounded-full bg-button-fill text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11';
export const CHIP_REMOVABLE_ACTION = 'btn btn-ghost focus-ring mo-press h-full whitespace-nowrap rounded-full pl-2.5 pr-1';
export const CHIP_REMOVABLE_REMOVE = 'btn btn-ghost focus-ring mo-press grid h-full w-6 place-items-center rounded-full text-secondary transition-colors duration-150 ease-pro hover:text-ai-error-raised [@media(pointer:coarse)]:w-11';

/**
 * One choice of a few, side by side: `SEGMENT_TRACK` holds `BUTTON_SEGMENT`s. The chosen one is raised on `--segment-thumb`;
 * `.btn-segment` (src/index.css) reads it from `aria-pressed`, `aria-current` or `data-state`, so a call site only sets the
 * attribute. Prefer the `ToggleGroup` primitive, which adds arrow keys and the gliding thumb.
 */
export const SEGMENT_TRACK = 'control-segmented inline-flex shrink-0 items-center gap-0.5 rounded bg-control-fill p-0.5';
export const BUTTON_SEGMENT = 'btn btn-ghost btn-segment control-segment focus-ring mo-press inline-flex h-6 min-w-6 items-center justify-center gap-1 whitespace-nowrap rounded-[6px] px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11';

/**
 * The same variants for a button whose label may wrap in a narrow column (Ask beside the photo is 380 px): 28 px for
 * one line, growing by whole 16 px lines. `leading-4` fixes the line so a 12 px label cannot make a 30 px button.
 */
const WRAPPING = 'inline-flex min-h-7 min-w-7 items-center justify-center gap-1.5 px-3 py-1 text-[12px] leading-4 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11';
export const BUTTON_SECONDARY_WRAPPING = `${STATE} ${WRAPPING} ${BUTTON_FILL.secondary}`;
export const BUTTON_ASK_WRAPPING = `${STATE} ${WRAPPING} ${BUTTON_FILL.ask}`;
export const BUTTON_PRIMARY_WRAPPING = `${STATE} ${WRAPPING} ${BUTTON_FILL.primary}`;
export const BUTTON_GHOST_WRAPPING = `${STATE} ${WRAPPING} ${BUTTON_FILL.ghost}`;

/** On the `<span>` that holds a button's label, with `data-reserve` set to the other label it can show: the button is as wide as the wider of the two, so a label swap never moves its neighbours. */
export const RESERVE_LABEL = 'inline-grid justify-items-center after:invisible after:h-0 after:overflow-hidden after:content-[attr(data-reserve)]';

/**
 * For a `relative` button with no icon seat whose words stay the same while it works: the ring sits over the label's place
 * and the label fades out beneath it. Opacity, not `invisible`, so the button keeps its name.
 */
export const BUSY_OVERLAY = 'absolute inset-0 grid place-items-center';
export const BUSY_UNDER = 'opacity-0';
