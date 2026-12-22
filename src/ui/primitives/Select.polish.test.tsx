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
  it('rotates the trigger chevron while open, and not when motion is reduced', async () => {
    const user = userEvent.setup();
    render(<Select label="Blend" options={OPTIONS} value="normal" />);
    const trigger = screen.getByRole('combobox', { name: 'Blend' });
    const chevron = trigger.querySelector('svg');
    expect(trigger.className).toContain('group');
    expect(chevron?.getAttribute('class')).toContain('group-data-[state=open]:rotate-180');
    expect(chevron?.getAttribute('class')).toContain('motion-reduce:transition-none');
    expect(trigger.getAttribute('data-state')).toBe('closed');
    await user.click(trigger);
    expect(trigger.getAttribute('data-state')).toBe('open');
  });

  it('shows a right-aligned shortcut hint only on options that have one', async () => {
    const user = userEvent.setup();
    render(<Select label="Blend" options={OPTIONS} value="normal" />);
    await user.click(screen.getByRole('combobox', { name: 'Blend' }));
    const hints = document.querySelectorAll('[data-select-shortcut]');
    expect(hints).toHaveLength(2);
    expect(hints[0].getAttribute('aria-hidden')).toBe('true');
    expect(hints[0].className).toContain('text-secondary');
    // The accessible name of an option stays its label, not label plus chord.
    expect(screen.getByRole('option', { name: 'Multiply' })).toBeTruthy();
  });

  it('keeps the trigger text to the label when the chosen option has a shortcut', async () => {
    render(<Select label="Blend" options={OPTIONS} value="multiply" />);
    expect(screen.getByRole('combobox', { name: 'Blend' }).textContent).toBe('Multiply');
  });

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

  it('marks the selected item with a check', async () => {
    const user = userEvent.setup();
    render(<Select label="Blend" options={OPTIONS} value="screen" />);
    await user.click(screen.getByRole('combobox', { name: 'Blend' }));
    const selected = screen.getByRole('option', { name: 'Screen' });
    expect(selected.getAttribute('aria-selected')).toBe('true');
    expect(selected.querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('option', { name: 'Overlay' }).querySelector('svg')).toBeNull();
  });
});
