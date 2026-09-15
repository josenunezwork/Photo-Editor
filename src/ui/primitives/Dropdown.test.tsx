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
    expect(chip.className).not.toContain('truncate');
    expect(chip.className).not.toContain('max-w-[200px]');
    expect(chip.className).toContain('whitespace-normal');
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

  it('gives the reason its own row under the label instead of a peer beside it', async () => {
    // The worst pair in the menu tree: a 39-character label whose own name was drawn at 178 of
    // the 240px it needs, because a `shrink-0` chip beside it took 198px first. About 33
    // characters fit in that chip, so 30 of the tree's 33 visible reasons were cut mid-word.
    const label = 'Merge Selected as HDR (Exposure Fusion)';
    const reason = 'Select 2 to 8 visible raster layers before merging them to one HDR';
    expect(label).toHaveLength(39);
    expect(reason).toHaveLength(66);

    await openMenu([{ disabled: true, disabledReason: reason, label }]);

    const chip = screen.getByText(reason);
    const column = chip.parentElement;
    const dimmedLabel = screen.getByText(label).parentElement;

    // The sentence wraps in the menu's own width rather than being cut at 200px.
    expect(chip.className).not.toContain('truncate');
    expect(chip.className).not.toContain('max-w-[200px]');
    expect(chip.getAttribute('title')).toBe(reason);

    // In the label's column, not the right-hand cluster: the column is the growing half of the
    // row, and the cluster it left is the one that still refuses to shrink. The column wraps —
    // a short reason sits beside its label, a long one drops under it — rather than stacking
    // unconditionally, which grew Edit from 557 to 719 px and hid Preferences at 1280×720.
    expect(column?.className).toContain('flex-wrap');
    expect(column?.className).not.toContain('flex-col');
    expect(column?.className).not.toContain('shrink-0');
    expect(chip.previousElementSibling).toBe(dimmedLabel);

    // Round 3's finding survives the move: dimming the reason composited it to about 2.74.
    expect(dimmedLabel?.className).toContain('group-data-[disabled]:opacity-55');
    expect(dimmedLabel?.contains(chip)).toBe(false);
  });
});

describe('Dropdown secondary-column legibility', () => {
  it('puts the shortcut chord on a token that clears AA on the surface it sits on', async () => {
    // Every dropdown renders on bg-panel-raised, where text-muted measures 4.27,
    // and on the keyboard-highlighted row (bg-hover) 3.91 — the row a keyboard
    // user is reading the chord from. text-secondary is 5.59 / 5.11. The row's
    // own `data-[highlighted]:text-primary` never reaches the chord, because the
    // span carries its own colour.
    await openMenu([{ label: 'Undo', shortcut: '⌘Z' }]);

    const shortcut = screen.getByText('⌘Z');

    expect(shortcut.className).toContain('text-secondary');
    expect(shortcut.className).not.toContain('text-muted');
  });

  it('dims the label and the chord without dimming the reason for unavailability', async () => {
    await openMenu([{ disabled: true, disabledReason: LONG_REASON, label: 'Merge Down', shortcut: '⌘E' }]);

    const item = screen.getByRole('menuitem', { name: /Merge Down/ });
    const chip = screen.getByText(LONG_REASON);

    // The dimming moved off the row so the chip keeps full opacity: composited
    // under the row's old 55% it measured about 2.74.
    expect(item.className).not.toContain('data-[disabled]:opacity-55');
    expect(item.className).toContain('group');
    expect(screen.getByText('Merge Down').closest('span')?.parentElement?.className)
      .toContain('group-data-[disabled]:opacity-55');
    expect(screen.getByText('⌘E').className).toContain('group-data-[disabled]:opacity-55');
    expect(chip.className).not.toContain('opacity-55');
    expect(chip.className).toContain('text-secondary');
  });
});
