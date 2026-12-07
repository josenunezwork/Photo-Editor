import { fireEvent, screen } from '@testing-library/react';

// Radix Select needs pointer-capture and scroll stubs that jsdom lacks; installing them on import keeps each test file short.
for (const key of ['hasPointerCapture', 'releasePointerCapture', 'setPointerCapture', 'scrollIntoView'] as const) {
  if (!(key in Element.prototype)) Object.defineProperty(Element.prototype, key, { configurable: true, value: () => false, writable: true });
}

/**
 * Opens the Select primitive named `name` and picks the option with the visible label `optionName`.
 * Fires events directly instead of using user-event pacing: the live preview behind the form renders on a debounce, and
 * a slow gesture lets it run (and call the mocked sampler) before the test's own next step.
 */
export async function chooseSelectOption(name: string, optionName: string): Promise<void> {
  fireEvent.keyDown(screen.getByRole('combobox', { name }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: optionName }));
}

/** The visible value of a Select primitive, as shown on its trigger. */
export function selectValueText(name: string): string {
  return screen.getByRole('combobox', { name }).textContent ?? '';
}
