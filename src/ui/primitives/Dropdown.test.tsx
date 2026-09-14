// @vitest-environment jsdom
//
// The menu surface itself: how tall it is allowed to grow, and how legible the
// two secondary columns (shortcut chord, unavailable-reason chip) are once they
// land on the raised surface every menu actually renders on.
//
// These assertions read the rendered element rather than an exported constant so
// a class that is moved between the constant and the JSX cannot pass by accident.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { Dropdown, type DropdownItem } from './Dropdown';
import { dropdownItemDisabledMeta } from './dropdownMeta';

// Longer than the chip can draw, and representative: the menu tree's 84 distinct
// reasons run to 75 characters while about 33 of them fit.
const LONG_REASON = 'Merge Down needs a visible layer directly beneath the selected layer';

afterEach(cleanup);

async function openMenu(items: DropdownItem[]): Promise<HTMLElement> {
  const user = userEvent.setup();

  render(<Dropdown items={items} trigger={<button type="button">Image</button>} />);
  await user.click(screen.getByRole('button', { name: 'Image' }));

  return screen.findByRole('menu');
}

describe('Dropdown menu surface height', () => {
  it('caps the menu at the space below its trigger, not at the whole viewport', async () => {
    // A menu-bar dropdown opens at y ≈ 44 (40px topbar + 4px sideOffset), so a
    // `100vh` cap lets the box be laid out ~20px past the fold: the element never
    // exceeds its own max-height, so the last rows are clipped off-screen instead
    // of becoming scrollable. Radix's own collision-aware variable measures the
    // space that actually exists below the anchor; the comma fallback covers the
    // one frame before floating-ui's size middleware writes it.
    const menu = await openMenu([{ label: 'Canvas Size…' }]);

    expect(menu.className).toContain(
      'max-h-[var(--radix-dropdown-menu-content-available-height,calc(100vh-24px))]',
    );
    expect(menu.className).not.toContain('max-h-[calc(100vh-24px)]');
    // The cap only helps if the overflow is reachable once the box is bounded.
    expect(menu.className).toContain('overflow-y-auto');
  });
});

describe('Dropdown unavailable-reason chip', () => {
  it('reveals the whole sentence the truncated chip only shows a fragment of', async () => {
    // The full sentence already reaches assistive technology through the item's
    // aria-label; a sighted reader got a fragment and no way to see the rest.
    // A native title is the reveal the command palette uses for this same chip —
    // a Radix tooltip inside an open menu fights the menu's own focus layer.
    await openMenu([{ disabled: true, disabledReason: LONG_REASON, label: 'Merge Down' }]);

    const chip = screen.getByText(LONG_REASON);

    expect(chip.getAttribute('title')).toBe(LONG_REASON);
    expect(chip.className).toContain('truncate');
    expect(chip.className).toContain('max-w-[200px]');
  });

  it('keeps the reason announced once, with the reveal on an inner span', async () => {
    await openMenu([{ disabled: true, disabledReason: LONG_REASON, label: 'Merge Down' }]);

    const expected = dropdownItemDisabledMeta('Merge Down', true, LONG_REASON).ariaLabel ?? '';
    const item = screen.getByRole('menuitem', { name: expected });

    // Asserted rather than assumed: a title on the item itself would be a second
    // description of the same fact sitting next to the accessible name.
    expect(item.getAttribute('title')).toBeNull();
    expect(item.getAttribute('aria-label')).toBe(expected);
  });

  it('adds no reveal to an available item', async () => {
    await openMenu([{ label: 'Merge Down' }]);

    expect(screen.getByRole('menuitem', { name: 'Merge Down' }).getAttribute('title')).toBeNull();
  });
});
