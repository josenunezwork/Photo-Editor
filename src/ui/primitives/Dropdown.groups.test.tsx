// @vitest-environment jsdom
//
// Dropdown group labels on separators, plus the keyboard parity Radix gives the menu (type-ahead, Home/End).
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Dropdown, type DropdownItem } from './Dropdown';

afterEach(cleanup);

const onSelect = vi.fn();
const ITEMS: DropdownItem[] = [
  { label: '-', groupLabel: 'Transform' },
  { label: 'Rotate', shortcut: 'Mod+R' },
  { label: 'Scale' },
  { label: '-', groupLabel: 'Arrange' },
  { label: 'Bring Forward' },
  { label: 'Send Back', onSelect },
];

async function open() {
  const user = userEvent.setup();
  render(<Dropdown items={ITEMS} trigger={<button type="button">Menu</button>} />);
  await user.click(screen.getByRole('button', { name: 'Menu' }));
  await screen.findByRole('menu');
  return user;
}

describe('Dropdown groups and keys', () => {
  it('draws a group label for a separator that has one, and a rule only between groups', async () => {
    await open();
    expect(screen.getByText('Transform')).toBeTruthy();
    expect(screen.getByText('Arrange')).toBeTruthy();
    expect(document.querySelectorAll('[role="separator"]')).toHaveLength(1);
    // Labels are not items: the menu still has four selectable rows.
    expect(screen.getAllByRole('menuitem')).toHaveLength(4);
  });

  it('keeps a plain separator exactly as before', async () => {
    const user = userEvent.setup();
    render(<Dropdown items={[{ label: 'A' }, { label: '-' }, { label: 'B' }]} trigger={<button type="button">Menu</button>} />);
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    await screen.findByRole('menu');
    expect(document.querySelectorAll('[role="separator"]')).toHaveLength(1);
  });

  it('jumps by typing and with Home/End, then selects', async () => {
    const user = await open();
    await user.keyboard('sen');
    expect(document.activeElement?.textContent).toContain('Send Back');
    await user.keyboard('{Home}');
    expect(document.activeElement?.textContent).toContain('Rotate');
    await user.keyboard('{End}');
    expect(document.activeElement?.textContent).toContain('Send Back');
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
