/**
 * The one look of a card that is a choice (docs/DESIGN_SYSTEM.md, Form controls): a borderless fill that lifts under the
 * pointer, and an ink edge on an ink wash when chosen. No line at rest: a row of outlined cards reads as several chosen
 * ones. `choice-card` lets `src/index.css` give the resting card its outline back under increased contrast. A call site
 * adds layout and a radius only. This module imports nothing, so lazy chunks may share it.
 */
const CARD = 'choice-card transition-[background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-pro ';
/* Pressed takes one more step of fill, so a card answers before the choice lands. */
const REST = 'bg-control-fill hover:bg-control-fill-hover active:bg-button-fill';
const CHOSEN = 'bg-accent-surface hover:bg-accent-surface-hover active:bg-accent-surface-strong shadow-[inset_0_0_0_1.5px_var(--accent)]';

/** For a `<button>` card, which dips when pressed and rings itself: outside, or the ring reads as the ink edge of a chosen card. */
export const choiceCard = (chosen: boolean): string => `${CARD}focus-ring focus-visible:!outline-offset-1 active:scale-[.98] ${chosen ? CHOSEN : REST}`;

/** For a `<label>` card around its own radio or checkbox: the ring follows the control inside. */
export const choiceCardLabel = (chosen: boolean): string => `${CARD}focus-ring-has ${chosen ? CHOSEN : REST}`;

/** The same label card, reading its state from the input inside it. */
export const CHOICE_CARD_LABEL = `${CARD}focus-ring-has ${REST} has-[:checked]:bg-accent-surface has-[:checked]:hover:bg-accent-surface-hover has-[:checked]:active:bg-accent-surface-strong has-[:checked]:shadow-[inset_0_0_0_1.5px_var(--accent)]`;
