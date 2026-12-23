import type { MouseEvent, MouseEventHandler } from 'react';

/**
 * Refuse a busy button's click without taking it out of the focus order.
 *
 * A focused button that becomes natively `disabled` drops keyboard focus to the
 * page, so a person who pressed Save is thrown back to the top of the document
 * the moment the save starts. Spread this onto the button instead: it stays
 * mounted and focusable, says it is unavailable with `aria-disabled`, and the
 * click is refused. `preventDefault` also refuses the implicit form submission
 * Enter dispatches through a submit button, as `DialogButtons` does.
 *
 * UI-contract rule 18 (`scripts/check-ui-contract.ts`) holds the tree to this.
 * A leaf on purpose: type imports only, so a boot chunk can take it for free.
 */
export const BUSY_REFUSED_CLASS = 'aria-disabled:cursor-default aria-disabled:bg-[var(--button-disabled-fill)] aria-disabled:text-[var(--button-disabled-text)] aria-disabled:border-transparent aria-disabled:opacity-100 aria-disabled:shadow-none aria-disabled:hover:bg-[var(--button-disabled-fill)] aria-disabled:hover:text-[var(--button-disabled-text)]';

export interface BusyRefusalProps<T extends Element> {
  'aria-disabled': 'true' | undefined;
  /** Refused only for the moment after a swap (`useHeldAfterSwap`): `.btn` keeps its own colours, so nothing flashes grey. */
  'data-swap-held'?: 'true';
  onClick: MouseEventHandler<T>;
  title?: string;
}

export function busyRefusal<T extends Element = HTMLButtonElement>(
  busy: boolean | 'held',
  onClick?: MouseEventHandler<T>,
  reason?: string,
): BusyRefusalProps<T> {
  const props: BusyRefusalProps<T> = {
    'aria-disabled': busy ? 'true' : undefined,
    onClick: (event: MouseEvent<T>) => {
      if (busy) {
        event.preventDefault();
        return;
      }
      onClick?.(event);
    },
  };
  if (busy === 'held') props['data-swap-held'] = 'true';
  if (reason !== undefined) props.title = reason;
  return props;
}
