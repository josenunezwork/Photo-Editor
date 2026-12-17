import { act } from 'react';
import { expect } from 'vitest';

/**
 * Focus `element`, run `change` inside `act()`, then assert the element still
 * holds focus, is still mounted and was never natively disabled. This is the
 * failure UI-contract rule 18 exists for: a focused button that turns
 * `disabled` hands focus to the page.
 */
export function expectFocusSurvives(element: HTMLElement, change: () => void): void {
  element.focus();
  expect(document.activeElement).toBe(element);
  act(() => { change(); });
  expect(document.activeElement).toBe(element);
  expect(element.isConnected).toBe(true);
  expect((element as HTMLButtonElement).disabled).toBeFalsy();
}

/** A click on `element` while it is `aria-disabled="true"` does not reach `spy`. */
export function expectClickRefused(element: HTMLElement, spy: { mock: { calls: readonly unknown[] } }): void {
  expect(element.getAttribute('aria-disabled')).toBe('true');
  const before = spy.mock.calls.length;
  act(() => { element.click(); });
  expect(spy.mock.calls.length).toBe(before);
}
