import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/**
 * Arrow keys over the picture cards of Start and Recents. Every card carries `data-hub-card`; the cards of one page
 * are one field, even when they sit in two rows of their own (recent files, then projects). Start's Choose Photos…
 * button is `data-hub-card="door"`: Up from the first row reaches it and Down from it goes back to the cards.
 */
const CARD = '[data-hub-card]:not([data-hub-card="door"])';

const middle = (rect: DOMRect) => rect.left + rect.width / 2;

/** The nearest stop in the next row up or down, by where it is on screen. */
function verticalNeighbour(stops: readonly HTMLElement[], current: HTMLElement, down: boolean): HTMLElement | null {
  const from = current.getBoundingClientRect();
  let best: { node: HTMLElement; row: number; column: number } | null = null;
  for (const node of stops) {
    const rect = node.getBoundingClientRect();
    const row = down ? rect.top - from.top : from.top - rect.top;
    if (node === current || row < 2) continue;
    const column = Math.abs(middle(rect) - middle(from));
    if (!best || row < best.row - 1 || (row < best.row + 1 && column < best.column)) best = { node, row, column };
  }
  return best?.node ?? null;
}

/** The page's keydown: moves focus between its cards and leaves every other key and control alone. */
export function moveHubCardFocus(event: ReactKeyboardEvent<HTMLElement>): void {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
  const current = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-hub-card]') : null;
  if (!current) return;
  const cards = [...event.currentTarget.querySelectorAll<HTMLElement>(CARD)];
  const index = cards.indexOf(current);
  let next: HTMLElement | null | undefined;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    next = verticalNeighbour([...event.currentTarget.querySelectorAll<HTMLElement>('[data-hub-card]')], current, event.key === 'ArrowDown');
  } else if (index < 0) return;
  else if (event.key === 'ArrowRight') next = cards[index + 1];
  // Left of the first card is the rail, the way Right from the rail reached the cards.
  else if (event.key === 'ArrowLeft') next = index > 0 ? cards[index - 1] : document.querySelector<HTMLElement>('[data-hub-nav][aria-current="page"]');
  else if (event.key === 'Home') next = cards[0];
  else if (event.key === 'End') next = cards.at(-1);
  else return;
  event.preventDefault();
  next?.focus();
}

/** Moves focus from the rail (or from nothing) into the page: its current card, else its one main action. False when the page has neither. */
export function focusHubCards(root: HTMLElement | null): boolean {
  const target = root?.querySelector<HTMLElement>(`${CARD}[tabindex="0"]`) ?? root?.querySelector<HTMLElement>('[data-hub-card="door"]');
  target?.focus();
  return !!target;
}
