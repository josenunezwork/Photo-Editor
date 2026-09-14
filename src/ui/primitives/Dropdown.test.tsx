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
