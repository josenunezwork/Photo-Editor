// @vitest-environment jsdom
//
// Select polish: the chevron turns with the open state, option shortcut hints, and the keyboard
// parity Radix provides (type-ahead, Home/End, selected item marked) that these controls rely on.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { Select, type SelectOption } from './Select';

afterEach(cleanup);

beforeAll(() => {
  // jsdom lacks these; Radix Select reads them while positioning and scrolling.
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

const OPTIONS: SelectOption[] = [
  { label: 'Normal', value: 'normal', shortcut: 'Shift+Alt+N' },
  { label: 'Multiply', value: 'multiply', shortcut: 'Shift+Alt+M' },
  { label: 'Screen', value: 'screen' },
  { label: 'Overlay', value: 'overlay' },
];

describe('Select polish', () => {

  it('jumps to an item by typing while open, and Home/End reach the ends', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Select label="Blend" onChange={onChange} options={OPTIONS} value="normal" />);
    await user.click(screen.getByRole('combobox', { name: 'Blend' }));
    await user.keyboard('o');
    expect(document.activeElement?.textContent).toContain('Overlay');
    await user.keyboard('{Home}');
    expect(document.activeElement?.textContent).toContain('Normal');
    await user.keyboard('{End}');
    expect(document.activeElement?.textContent).toContain('Overlay');
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith('overlay');
  });
});
