// @vitest-environment jsdom
//
// The menu surface itself: how tall it is allowed to grow, and how legible the
// secondary column (shortcut chord) and the unavailable-reason reveal are once they
// land on the raised surface every menu actually renders on.
//
// These assertions read the rendered element rather than an exported constant so
// a class that is moved between the constant and the JSX cannot pass by accident.
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { nextMenuBarIndex } from '@/lib/shell/menuBarNav';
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
      'max-h-[var(--radix-popper-available-height,calc(100vh-24px))]',
    );
    expect(menu.className).not.toContain('max-h-[calc(100vh-24px)]');
    // The cap only helps if the overflow is reachable once the box is bounded.
    expect(menu.className).toContain('overflow-y-auto');
  });
});

describe('Dropdown unavailable reason', () => {
  it('draws a disabled item as one row with no permanent reason text', async () => {
    // The reason used to be a chip on a second row, which made a menu of 20-character
    // labels 410px wide. It now reveals on hover and stays in the accessible name.
    await openMenu([{ disabled: true, disabledReason: LONG_REASON, label: 'Merge Down' }]);

    expect(screen.queryByText(LONG_REASON)).toBeNull();
    const expected = dropdownItemDisabledMeta('Merge Down', true, LONG_REASON).ariaLabel ?? '';
    const item = screen.getByRole('menuitem', { name: expected });

    expect(item.getAttribute('title')).toBeNull();
    expect(item.getAttribute('aria-label')).toBe(expected);
    expect(item.className).toContain('min-h-7');
  });

  it('reveals the whole sentence as a tooltip on hover', async () => {
    const user = userEvent.setup();
    await openMenu([{ disabled: true, disabledReason: LONG_REASON, label: 'Merge Down' }]);

    await user.hover(screen.getByRole('menuitem', { name: /Merge Down/ }));

    expect((await screen.findByRole('tooltip')).textContent).toContain(LONG_REASON);
  });

  it('adds no reveal to an available item', async () => {
    await openMenu([{ label: 'Merge Down' }]);

    expect(screen.getByRole('menuitem', { name: 'Merge Down' }).getAttribute('title')).toBeNull();
  });

  it('keeps menus between 220 and 320px wide', async () => {
    const menu = await openMenu([{ label: 'Canvas Size…' }]);

    expect(menu.className).toContain('min-w-[220px]');
    expect(menu.className).toContain('max-w-[min(320px,');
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

  it('spells the chord the way the Keyboard Shortcuts sheet does', async () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    try {
      await openMenu([{ label: 'Redo', shortcut: 'Shift+Cmd+Z' }, { label: 'Zoom In', shortcut: 'Cmd++' }]);

      expect(screen.getByText('⇧⌘Z')).toBeTruthy();
      expect(screen.getByText('⌘+')).toBeTruthy();
      expect(screen.queryByText('Shift+Cmd+Z')).toBeNull();
    } finally {
      platform.mockRestore();
    }
  });

  it('dims the label and the chord of a disabled item', async () => {
    await openMenu([{ disabled: true, disabledReason: LONG_REASON, label: 'Merge Down', shortcut: '⌘E' }]);

    const item = screen.getByRole('menuitem', { name: /Merge Down/ });

    expect(item.className).not.toContain('data-[disabled]:opacity-dim');
    expect(item.className).toContain('group');
    expect(screen.getByText('Merge Down').parentElement?.className).toContain('group-data-[disabled]:opacity-dim');
    expect(screen.getByText('⌘E').className).toContain('group-data-[disabled]:opacity-dim');
  });
});

describe('Dropdown danger tone', () => {
  it('draws a tone: danger row in the danger hue and leaves every other row byte-identical', async () => {
    const menu = await openMenu([{ label: 'Rename' }, { label: 'Clear all…', tone: 'danger' }]);
    const plain = within(menu).getByRole('menuitem', { name: 'Rename' });
    const danger = within(menu).getByRole('menuitem', { name: 'Clear all…' });

    expect(danger.className).toContain('text-ai-error-raised');
    expect(danger.className).toContain('data-[highlighted]:bg-danger-surface');
    expect(danger.className).not.toContain('text-secondary');
    expect(danger.className).not.toContain('data-[highlighted]:bg-control-fill-hover');
    expect(danger.getAttribute('data-tone')).toBe('danger');

    expect(plain.className).toContain('text-secondary');
    expect(plain.className).toContain('data-[highlighted]:bg-control-fill-hover');
    expect(plain.className).not.toContain('danger');
    expect(plain.hasAttribute('data-tone')).toBe(false);
  });

  it('keeps the danger row selectable and its other classes the same as a plain row', async () => {
    const onSelect = vi.fn();
    const menu = await openMenu([{ label: 'Rename' }, { label: 'Clear all…', tone: 'danger', onSelect }]);
    const plain = within(menu).getByRole('menuitem', { name: 'Rename' });
    const danger = within(menu).getByRole('menuitem', { name: 'Clear all…' });
    const shared = (el: HTMLElement) => el.className.split(' ').filter((c) => !/text-secondary|ai-error-raised|bg-control-fill-hover|danger-surface|text-primary/.test(c)).join(' ');

    expect(shared(danger)).toBe(shared(plain));
    await userEvent.setup().click(danger);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('Dropdown menubar horizontal exit', () => {
  function MenubarHarness({ onExit }: { onExit?: (dir: -1 | 1) => void }) {
    const menus: ReadonlyArray<{ label: string; items: DropdownItem[] }> = [
      {
        label: 'File',
        items: [
          { label: 'New…' },
          { label: 'Open Recent', children: [{ label: 'photo.jpg' }] },
        ],
      },
      {
        label: 'Edit',
        items: [{ label: 'Undo' }],
      },
    ];
    const [openLabel, setOpenLabel] = useState<string | null>(null);

    return (
      <div aria-label="Application menus" role="menubar">
        {menus.map((menu, index) => (
          <Dropdown
            items={menu.items}
            key={menu.label}
            modal={false}
            onHorizontalExit={(direction) => {
              onExit?.(direction);
              const next = nextMenuBarIndex(direction === 1 ? 'ArrowRight' : 'ArrowLeft', index, menus.length);
              if (next !== null) setOpenLabel(menus[next]!.label);
            }}
            onOpenChange={(nextOpen) => {
              setOpenLabel((current) => (nextOpen ? menu.label : current === menu.label ? null : current));
            }}
            open={openLabel === menu.label}
            trigger={<button role="menuitem" tabIndex={index === 0 ? 0 : -1} type="button">{menu.label}</button>}
            triggerRole="menuitem"
          />
        ))}
      </div>
    );
  }

  it('switches to the adjacent top-level menu on ArrowRight/ArrowLeft from a leaf item', async () => {
    const user = userEvent.setup();
    render(<MenubarHarness />);

    await user.click(screen.getByRole('menuitem', { name: 'File' }));
    const newItem = await screen.findByRole('menuitem', { name: 'New…' });
    newItem.focus();
    fireEvent.keyDown(newItem, { key: 'ArrowRight' });

    const undoItem = await screen.findByRole('menuitem', { name: 'Undo' });
    expect(undoItem).toBeTruthy();

    undoItem.focus();
    fireEvent.keyDown(undoItem, { key: 'ArrowLeft' });
    expect(await screen.findByRole('menuitem', { name: 'New…' })).toBeTruthy();
  });

  it('keeps ArrowRight on a submenu trigger opening the submenu and ArrowLeft inside it closing only the submenu', async () => {
    const onExit = vi.fn();
    const user = userEvent.setup();
    render(<MenubarHarness onExit={onExit} />);

    await user.click(screen.getByRole('menuitem', { name: 'File' }));
    const subTrigger = await screen.findByRole('menuitem', { name: 'Open Recent' });
    subTrigger.focus();
    fireEvent.keyDown(subTrigger, { key: 'ArrowRight' });

    const recentItem = await screen.findByRole('menuitem', { name: 'photo.jpg' });
    expect(onExit).not.toHaveBeenCalled();

    recentItem.focus();
    fireEvent.keyDown(recentItem, { key: 'ArrowLeft' });
    expect(onExit).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'photo.jpg' })).toBeNull());
    expect(screen.getByRole('menuitem', { name: 'Open Recent' })).toBeTruthy();
  });

  it('returns focus to the active trigger on Escape', async () => {
    const user = userEvent.setup();
    render(<MenubarHarness />);

    const fileTrigger = screen.getByRole('menuitem', { name: 'File' });
    await user.click(fileTrigger);
    await screen.findByRole('menuitem', { name: 'New…' });

    await user.keyboard('{Escape}');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(document.activeElement).toBe(fileTrigger);
  });
});
