import { act, fireEvent, screen } from '@testing-library/react';

/** Radix Select needs these pointer and scroll stubs in jsdom. */
function polyfillRadixSelect(): void {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
}

/** The `Select` primitive opens from the keyboard: focus the trigger, press Enter, then choose an option by name. */
export function chooseSelectOption(trigger: HTMLElement, name: string | RegExp): void {
  polyfillRadixSelect();
  act(() => { trigger.focus(); });
  fireEvent.keyDown(trigger, { key: 'Enter' });
  // A list that is still closing can stay mounted in jsdom, so take the newest match.
  fireEvent.click(screen.getAllByRole('option', { name }).at(-1)!);
}
