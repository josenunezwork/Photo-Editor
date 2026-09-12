// @vitest-environment jsdom
//
// The ARIA role a checkable dropdown item is exposed with.
//
// `aria-checked` is the same attribute for both checkable menu roles, so a
// screen reader's entire account of what an item *is* comes from the role
// beside it: `menuitemradio` says "one of several mutually exclusive options",
// `menuitemcheckbox` says "an independent switch". The primitive used to derive
// the role from `typeof item.checked === 'boolean'` alone, which cannot tell
// those apart, so every standalone toggle was announced as a member of a group
// that does not exist.
//
// Both roles are already shortcut boundaries in `LOCAL_SHORTCUT_BOUNDARY_SELECTOR`
// (`src/lib/shell/keymap.ts:367`), which is the reason this is purely an
// announcement change — that fact is pinned below so a future narrowing of the
// boundary list cannot silently make one of the two roles key-porous.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { isEditableTarget } from '@/lib/shell/keymap';

import { Dropdown, type DropdownItem } from './Dropdown';

afterEach(cleanup);

const ITEMS: DropdownItem[] = [
  // A standalone toggle: nothing else in this menu is mutually exclusive with it.
  { checked: false, label: 'Toggle Quick Mask', standaloneToggle: true },
  { label: '-' },
  // A genuine one-of-N group: three options, exactly one of them current.
  { checked: true, label: 'Backdrop' },
  { checked: false, label: 'Parent Group' },
  { checked: false, label: 'Clipping Base' },
  { label: '-' },
  // No checked state at all.
  { label: 'Alpha to Selection' },
];

async function openMenu(): Promise<void> {
  const user = userEvent.setup();

  render(<Dropdown items={ITEMS} trigger={<button type="button">Select</button>} />);
  await user.click(screen.getByRole('button', { name: 'Select' }));
  // Role-neutral: waiting on a checkable role here would make every assertion
  // below fail through the same line instead of on its own claim.
  await screen.findByRole('menu');
}

describe('Dropdown checkable item roles', () => {
  it('announces a standalone toggle as a checkbox, not a member of a radio group', async () => {
    await openMenu();

    const toggle = screen.getByRole('menuitemcheckbox', { name: 'Toggle Quick Mask' });

    expect(toggle.getAttribute('role')).toBe('menuitemcheckbox');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    // The mismatch this guards: no radio group exists around it.
    expect(screen.queryByRole('menuitemradio', { name: 'Toggle Quick Mask' })).toBeNull();
  });

  it('keeps menuitemradio for items that really are one of a mutually exclusive set', async () => {
    await openMenu();

    const options = screen.getAllByRole('menuitemradio');

    expect(options.map((option) => option.textContent)).toEqual([
      'Backdrop',
      'Parent Group',
      'Clipping Base',
    ]);
    expect(options.map((option) => option.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
    ]);
  });

  it('leaves an unchecked item a plain menuitem with no aria-checked', async () => {
    await openMenu();

    const plain = screen.getByRole('menuitem', { name: 'Alpha to Selection' });

    expect(plain.getAttribute('aria-checked')).toBeNull();
  });

  it('treats both checkable roles as shortcut boundaries, so the role choice is announcement-only', async () => {
    await openMenu();

    expect(isEditableTarget(screen.getByRole('menuitemcheckbox', { name: 'Toggle Quick Mask' }))).toBe(true);
    expect(isEditableTarget(screen.getByRole('menuitemradio', { name: 'Backdrop' }))).toBe(true);
  });
});
