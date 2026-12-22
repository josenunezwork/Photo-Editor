import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';

const OPEN_LAYERS = [OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR, '[data-notification-center-open="true"]',
  ...['dialog', 'alertdialog', 'menu'].map(role => `[role="${role}"]:not([data-state="closed"], [hidden])`)].join(', ');

function drawn(panel: Element): boolean {
  if (panel.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  return typeof panel.checkVisibility === 'function' ? panel.checkVisibility({ visibilityProperty: true }) : panel.closest('.hidden, .invisible') === null;
}

/**
 * Whether Escape pressed with nothing focused belongs to the send card in `panel`. Ask stays mounted while it is closed
 * or behind the hub, and a card nobody can see must not take the editor's Escape; an open layer closes first.
 */
export function sendCardOwnsPageEscape(panel: Element): boolean {
  return drawn(panel) && ![...document.querySelectorAll(OPEN_LAYERS)].some(layer => !layer.contains(panel));
}

/**
 * The key that closed the send card may still be down when focus lands on the opener or the box. Its repeats there would
 * be new commands: Escape clears the words or closes the set review, Enter sends the words. They are dropped until the
 * key is released or another key is pressed. Not tied to the panel, which is gone by the first repeat.
 */
export function ignoreHeldKeyUntilRelease(): void {
  const stop = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', stop, true);
    window.removeEventListener('blur', stop);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.repeat) { stop(); return; }
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', stop, true);
  window.addEventListener('blur', stop);
}
