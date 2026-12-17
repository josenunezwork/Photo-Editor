// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  commandPaletteRecentCommandItems,
  type PaletteCommand,
} from '@/lib/command/commandPalette';
import { commandPaletteFavoriteCommandAriaLabel } from '@/lib/command/commandPaletteCopy';
import { RECENT_COMMANDS_STORAGE_KEY } from '@/lib/recent/recentCommands';
import { type ExperienceMode } from '@/lib/shell/experienceMode';
import { FAVORITE_COMMANDS_STORAGE_KEY } from '@/lib/shell/favoriteCommands';
import { TooltipProvider } from '@/ui/primitives';

import { CommandPalette } from './CommandPalette';

function renderPalette(commands: PaletteCommand[], experienceMode: ExperienceMode = 'pro') {
  const onOpenChange = vi.fn();
  render(
    <TooltipProvider>
      <CommandPalette
        commands={commands}
        contextualSuggestions={[]}
        experienceMode={experienceMode}
        hasDocument
        isFreshBlankCanvas={false}
        onOpenChange={onOpenChange}
        open
      />
    </TooltipProvider>,
  );
  return { onOpenChange };
}

beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('CommandPalette chip tooltips and consistent wording', () => {
  it('shows a Tooltip with the disabled reason when focusing a disabled favorite chip', () => {
    const disabled: PaletteCommand = {
      disabledReason: 'Select an unlocked raster layer first',
      enabled: false,
      group: 'Layer',
      id: 'layer.delete',
      run: vi.fn(),
      title: 'Delete Layer',
    };
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([disabled.id]));
    renderPalette([disabled]);

    const chip = screen.getByRole('button', { name: commandPaletteFavoriteCommandAriaLabel(disabled) });
    expect(chip.getAttribute('title')).toBeNull();
    act(() => chip.focus());
    expect(screen.getByRole('tooltip').textContent).toBe('Select an unlocked raster layer first');
  });

  it('shows a Tooltip with the disabled reason when focusing a disabled recent chip', () => {
    const disabled: PaletteCommand = {
      disabledReason: 'Open a document first',
      enabled: false,
      group: 'File',
      id: 'file.export',
      run: vi.fn(),
      title: 'Export As',
    };
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([disabled.id]));
    renderPalette([disabled]);

    const chip = screen.getByRole('button', {
      name: commandPaletteRecentCommandItems([disabled], [disabled.id])[0]!.ariaLabel,
    });
    expect(chip.getAttribute('title')).toBeNull();
    act(() => chip.focus());
    expect(screen.getByRole('tooltip').textContent).toBe('Open a document first');
  });

  it('falls back to Unavailable in the Tooltip when a disabled chip has no custom reason', () => {
    const disabled: PaletteCommand = {
      enabled: false,
      group: 'File',
      id: 'file.export',
      run: vi.fn(),
      title: 'Export As',
    };
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([disabled.id]));
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([disabled.id]));
    renderPalette([disabled]);

    const favorite = screen.getByRole('button', { name: commandPaletteFavoriteCommandAriaLabel(disabled) });
    act(() => favorite.focus());
    expect(screen.getByRole('tooltip').textContent).toBe('Unavailable');

    fireEvent.blur(favorite);
    const recent = screen.getByRole('button', {
      name: commandPaletteRecentCommandItems([disabled], [disabled.id])[0]!.ariaLabel,
    });
    act(() => recent.focus());
    expect(screen.getByRole('tooltip').textContent).toBe('Unavailable');
  });

  it('shows the command group in the Tooltip when focusing an enabled chip and still runs it on click', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const runnable: PaletteCommand = {
      enabled: true,
      group: 'File',
      id: 'file.open',
      run,
      title: 'Open',
    };
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([runnable.id]));
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([runnable.id]));
    const { onOpenChange } = renderPalette([runnable]);

    const favorite = screen.getByRole('button', { name: commandPaletteFavoriteCommandAriaLabel(runnable) });
    act(() => favorite.focus());
    expect(screen.getByRole('tooltip').textContent).toBe('File');

    fireEvent.blur(favorite);
    const recent = screen.getByRole('button', {
      name: commandPaletteRecentCommandItems([runnable], [runnable.id])[0]!.ariaLabel,
    });
    act(() => recent.focus());
    expect(screen.getByRole('tooltip').textContent).toBe('File');

    fireEvent.click(recent);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    act(() => vi.runAllTimers());
    expect(run).toHaveBeenCalledOnce();
  });

  it('uses one consistent phrase on the Clear recent button tooltip and aria-label', () => {
    const runnable: PaletteCommand = {
      enabled: true,
      group: 'File',
      id: 'file.open',
      run: vi.fn(),
      title: 'Open',
    };
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([runnable.id]));
    renderPalette([runnable]);

    const clearButton = screen.getByRole('button', { name: 'Clear recent commands' });
    expect(clearButton.getAttribute('aria-label')).toBe('Clear recent commands');
    act(() => clearButton.focus());
    expect(screen.getByRole('tooltip').textContent).toBe('Clear recent commands');
  });

  it('names the Favorite, Recent, and Suggested groups without the internal command palette label', () => {
    const exportCmd: PaletteCommand = {
      enabled: true,
      group: 'File',
      id: 'file.export',
      run: vi.fn(),
      title: 'Export As',
    };
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([exportCmd.id]));
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([exportCmd.id]));
    renderPalette([exportCmd]);

    expect(screen.getByRole('group', { name: 'Favorite commands' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Recent commands' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Suggested searches' })).toBeTruthy();

    expect(screen.queryByLabelText('Command palette favorite commands')).toBeNull();
    expect(screen.queryByLabelText('Command palette recent commands')).toBeNull();
    expect(screen.queryByLabelText('Command palette suggested searches')).toBeNull();
  });

  it.each(['pro', 'essentials'] as const)('uses "commands" rather than "actions" in the %s empty state', (mode) => {
    const runnable: PaletteCommand = {
      enabled: true,
      group: 'File',
      id: 'file.open',
      run: vi.fn(),
      title: 'Open',
    };
    renderPalette([runnable], mode);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzz' } });

    expect(screen.getByText('No matching commands')).toBeTruthy();
    const body = screen.getByText(/No commands match “zzz”/);
    expect(body.textContent).not.toMatch(/\bactions?\b/i);
  });
});
