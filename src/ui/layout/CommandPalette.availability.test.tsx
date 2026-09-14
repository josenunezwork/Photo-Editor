// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { commandPaletteRecentCommandItems, type PaletteCommand } from '@/lib/command/commandPalette';
import { COMMAND_PALETTE_SHORTCUT_HINTS, commandPaletteFavoriteCommandAriaLabel } from '@/lib/command/commandPaletteCopy';
import { shortcutDisplayLabel } from '@/lib/shell/keymap';
import { RECENT_COMMANDS_STORAGE_KEY } from '@/lib/recent/recentCommands';
import { FAVORITE_COMMANDS_STORAGE_KEY } from '@/lib/shell/favoriteCommands';
import { TooltipProvider } from '@/ui/primitives';

import { CommandPalette } from './CommandPalette';

function renderPalette(commands: PaletteCommand[]) {
  const onOpenChange = vi.fn();
  render(
    <TooltipProvider>
      <CommandPalette
        commands={commands}
        contextualSuggestions={[]}
        experienceMode="pro"
        hasDocument
        isFreshBlankCanvas={false}
        onOpenChange={onOpenChange}
        open
      />
    </TooltipProvider>,
  );
  return { onOpenChange };
}

function commands() {
  const unavailableRun = vi.fn();
  const runnableRun = vi.fn();
  const disabled: PaletteCommand = {
    disabledReason: 'Select an unlocked raster layer first',
    enabled: false,
    group: 'Layer',
    id: 'layer.delete',
    managesFocusOnClose: true,
    run: unavailableRun,
    shortcut: 'Cmd+Backspace',
    title: 'Delete Layer',
  };
  const runnable: PaletteCommand = {
    enabled: true,
    group: 'File',
    id: 'file.open',
    run: runnableRun,
    title: 'Open',
  };

  return { disabled, runnable, runnableRun, unavailableRun };
}

beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('CommandPalette quick-action availability', () => {
  it('keeps unavailable favorite and recent chips focusable, explained, and inert for click, Enter, and Space', async () => {
    const user = userEvent.setup();
    const { disabled, unavailableRun } = commands();
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([disabled.id]));
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([disabled.id]));
    const { onOpenChange } = renderPalette([disabled]);

    const favorite = screen.getByRole('button', { name: commandPaletteFavoriteCommandAriaLabel(disabled) });
    const recent = screen.getByRole('button', { name: commandPaletteRecentCommandItems([disabled], [disabled.id])[0]!.ariaLabel });

    for (const chip of [favorite, recent]) {
      expect(chip.getAttribute('aria-disabled')).toBe('true');
      expect((chip as HTMLButtonElement).disabled).toBe(false);
      expect(chip.getAttribute('title')).toBe('Select an unlocked raster layer first');
      chip.focus();
      expect(document.activeElement).toBe(chip);
      await user.click(chip);
      await user.keyboard('{Enter}');
      await user.keyboard(' ');
      expect(document.activeElement).toBe(chip);
    }
    expect(favorite.getAttribute('aria-label')).toBe(commandPaletteFavoriteCommandAriaLabel(disabled));
    expect(favorite.getAttribute('aria-label')).toContain('Layer');
    expect(favorite.getAttribute('aria-label')).toContain('shortcut Cmd+Backspace');
    expect(favorite.getAttribute('aria-label')).toContain('unavailable: Select an unlocked raster layer first');

    expect(unavailableRun).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('keeps runnable favorite chips activatable', () => {
    vi.useFakeTimers();
    const { runnable, runnableRun } = commands();
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([runnable.id]));
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([runnable.id]));
    const { onOpenChange } = renderPalette([runnable]);

    const favorite = screen.getByRole('button', { name: commandPaletteFavoriteCommandAriaLabel(runnable) });
    expect(favorite.getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(favorite);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    act(() => vi.runAllTimers());
    expect(runnableRun).toHaveBeenCalledOnce();
  });
});

describe('CommandPalette footer key strip', () => {
  // The strip used to be a hard-coded literal carrying two macOS glyphs, shown
  // to every viewer: a Windows or Linux user was told `⌥S` for a chord their
  // keyboard spells `Alt+S`. It now renders from the rows the cheat sheet
  // publishes, spelled for the viewer's platform.
  it('renders the footer key strip from the published palette hints', () => {
    const { runnable } = commands();
    renderPalette([runnable]);

    const strip = screen.getByRole('dialog').querySelector('span.numeric.text-right');
    expect(strip).not.toBeNull();

    for (const hint of COMMAND_PALETTE_SHORTCUT_HINTS) {
      expect(strip?.textContent).toContain(shortcutDisplayLabel(hint.footer));
    }

    // The guard: this is what fails if someone re-hard-codes a platform glyph.
    expect(strip?.textContent).not.toContain('⌥');
    expect(strip?.textContent).not.toContain('⌘');
  });
});

describe('CommandPalette accessible names', () => {
  /**
   * ARIA 1.2 maps a roleless div/span/p/pre to role=generic, where naming is
   * PROHIBITED: the browser discards the label and exposes the element unnamed.
   * jsdom does not implement the prohibition, so a `getByLabelText` passes on
   * exactly the markup that fails in a browser — the guard has to be structural.
   *
   * Narrowed to those four tags: the palette is made of named `<button>`s and
   * a `role="listbox"`, all of which may carry a name.
   */
  const PROHIBITED_NAMING_HOSTS =
    'div[aria-label]:not([role]), span[aria-label]:not([role]), '
    + 'p[aria-label]:not([role]), pre[aria-label]:not([role])';

  it('names the favorite, recent and result-rail groups on hosts a browser will honour', () => {
    const { runnable } = commands();
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([runnable.id]));
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([runnable.id]));
    renderPalette([runnable]);

    for (const name of [
      'Command palette favorite commands',
      'Command palette recent commands',
      'Command result favorite controls',
    ]) {
      expect(screen.getByLabelText(name).getAttribute('role')).toBe('group');
    }

    const dialog = screen.getByRole('dialog');
    expect(Array.from(dialog.querySelectorAll(PROHIBITED_NAMING_HOSTS))).toEqual([]);
  });
});
