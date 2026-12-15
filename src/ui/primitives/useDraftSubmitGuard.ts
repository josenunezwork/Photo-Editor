import { useEffect, useRef, useState, type MouseEvent } from 'react';

import { UNSETTLED_NUMBER_ATTRIBUTE } from './draftInput';

export const DRAFT_SUBMIT_HELD_NOTICE = 'The size changed. Check it, then export.';

/**
 * Keeps a button that uses number fields from acting on a number the person never saw.
 *
 * Pressing the button blurs the field being typed in, and that blur settles the draft: an empty
 * field goes back to its last number, and one past the limit becomes the limit. The click that
 * follows would already use the new number. So the press remembers what the field said, and
 * `admit` refuses that one click when the field settled on something else.
 *
 * Spread `press` on the button and call `admit(event)` first in its click handler. Show `notice`
 * near the button or the field: a refused click must say why.
 */
export function useDraftSubmitGuard(): {
  admit: (event: MouseEvent<HTMLElement>) => boolean;
  notice: string | null;
  press: { onPointerDownCapture: () => void };
} {
  const pressed = useRef<{ field: HTMLInputElement; typed: string } | null>(null);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (!held) return;
    const clear = () => setHeld(false);
    document.addEventListener('pointerdown', clear, true);
    document.addEventListener('keydown', clear, true);
    return () => {
      document.removeEventListener('pointerdown', clear, true);
      document.removeEventListener('keydown', clear, true);
    };
  }, [held]);

  const unsettledField = () => {
    const active = document.activeElement;
    return active instanceof HTMLInputElement && active.hasAttribute(UNSETTLED_NUMBER_ATTRIBUTE) ? active : null;
  };

  return {
    notice: held ? DRAFT_SUBMIT_HELD_NOTICE : null,
    press: {
      onPointerDownCapture: () => {
        const field = unsettledField();
        pressed.current = field && { field, typed: field.value };
      },
    },
    admit: (event) => {
      // A click from the keyboard or a screen reader (detail 0) had no press of its own.
      const press = event.detail === 0 ? null : pressed.current;
      pressed.current = null;
      const unsettled = unsettledField();
      // The caller's handler was made before this draft settles, so it must not run in this click.
      unsettled?.blur();
      const changed = press !== null
        && (press.typed.trim() === '' || !press.field.isConnected || Number(press.field.value) !== Number(press.typed));
      const refuse = unsettled !== null || changed;
      setHeld(refuse);
      // Settling blurs the field, and Safari does not focus a pressed button: do not leave focus on the page.
      if (refuse && document.activeElement === document.body) (unsettled ?? event.currentTarget).focus();
      return !refuse;
    },
  };
}
