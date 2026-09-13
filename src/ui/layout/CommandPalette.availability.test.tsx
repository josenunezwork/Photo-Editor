// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { commandPaletteRecentCommandItems, type PaletteCommand } from '@/lib/command/commandPalette';
import { commandPaletteFavoriteCommandAriaLabel } from '@/lib/command/commandPaletteCopy';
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
