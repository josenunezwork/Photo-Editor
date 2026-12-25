import type { KeyboardEvent } from 'react';

/** A button that is one of several choices in a dialog and is the chosen one. Tiles that are not radios carry the mark. */
const CHOSEN = 'button[role="radio"][aria-checked="true"], button[data-dialog-choice][aria-pressed="true"]';

/**
 * Enter on the choice already made presses the dialog's action, as Enter in a field does: after a click on a fill, the
 * click has chosen it and there is nothing left for Enter to choose. On another choice Enter still chooses.
 */
export function pressDialogActionFromChoice(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'Enter' || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing
    || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(event.target instanceof Element)) return;
  const action = event.target.closest(CHOSEN)?.closest('form')?.querySelector<HTMLButtonElement>('button[data-dialog-form-submit]');
  if (!action || action.disabled) return;
  event.preventDefault();
  action.click();
}
