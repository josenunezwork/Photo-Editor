// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  commandPaletteRecentCommandItems,
  type PaletteCommand,
} from '@/lib/command/commandPalette';
import { commandPaletteFavoriteCommandAriaLabel } from '@/lib/command/commandPaletteCopy';
import { shortcutGlyphLabel } from '@/lib/shell/keymap';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { RECENT_COMMANDS_STORAGE_KEY } from '@/lib/recent/recentCommands';
import { type ExperienceMode } from '@/lib/shell/experienceMode';
import { FAVORITE_COMMANDS_STORAGE_KEY } from '@/lib/shell/favoriteCommands';
import { TooltipProvider } from '@/ui/primitives';

import { CommandPalette } from './CommandPalette';

function renderPalette(commands: PaletteCommand[], experienceMode: ExperienceMode = 'pro', extra: Partial<React.ComponentProps<typeof CommandPalette>> = {}) {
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
        {...extra}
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
});

describe('CommandPalette home with nothing typed', () => {
  const exportCmd: PaletteCommand = { enabled: true, group: 'File', id: 'file.export', run: vi.fn(), title: 'Export As' };

  it('shows the suggested-search row only when the suggestion block is not shown', () => {
    renderPalette([exportCmd]);
    expect(screen.queryByRole('group', { name: 'Suggested searches' })).not.toBeNull();
    cleanup();
    const suggestion = { command: exportCmd, rationale: 'Because' } as never;
    renderPalette([exportCmd], 'essentials', { contextualSuggestions: [suggestion] });
    expect(document.querySelector('[data-command-center-home="true"]')).not.toBeNull();
    expect(screen.queryByRole('group', { name: 'Suggested searches' })).toBeNull();
  });
});

describe('CommandPalette row meta', () => {
  const picker: PaletteCommand = { enabled: true, group: 'Tools', id: 'tool.picker', keywords: 'eyedropper', run: vi.fn(), shortcut: 'I', title: 'Color Picker' };
  const sampler: PaletteCommand = { enabled: true, group: 'Tools', id: 'tool.sampler', keywords: 'eyedropper', run: vi.fn(), title: 'Color Sampler' };

  it('shows the alias word on every keyword-matched row, never the word "Recent", and the shortcut as a last key chip', () => {
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([picker.id]));
    renderPalette([picker, sampler]);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'eyedropper' } });

    const rows = screen.getAllByRole('option');
    const active = rows.find((row) => row.getAttribute('data-active') === 'true')!;
    const others = rows.filter((row) => row !== active);
    expect(others.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.textContent).not.toContain('Alias:');
      const cue = within(row).getByText('matches “eyedropper”');
      expect(cue.className).toContain('text-[11px] text-muted');
      // Same left block as the title, and it gives way first.
      expect(cue.parentElement?.firstElementChild?.textContent).toMatch(/^Color (Picker|Sampler)$/);
      expect(cue.className).toContain('shrink-[999]');
    }
    expect(active.getAttribute('aria-label')).toContain('matches eyedropper');
    for (const row of rows) expect(row.textContent).not.toContain('Recent');

    const pickerRow = rows.find((row) => row.textContent?.includes('Color Picker'))!;
    const meta = pickerRow.querySelector('.max-w-\\[400px\\]')!;
    const last = meta.lastElementChild as HTMLElement;
    expect(last.textContent).toBe(shortcutGlyphLabel('I'));
    expect(last.className).toContain('rounded bg-control-fill px-1.5 py-0.5 text-[11px]');
  });
});

describe('CommandPalette home on the Project Hub', () => {
  const open: PaletteCommand = { enabled: true, group: 'File', id: 'file.open', run: vi.fn(), title: 'Open' };
  const newProject: PaletteCommand = { enabled: true, group: 'File', id: 'file.new-project', run: vi.fn(), title: 'New Project' };
  const waiting = (reason: string): PaletteCommand[] => [1, 2, 3].map((n) => (
    { disabledReason: reason, enabled: false, group: 'Image', id: 'image.wait-' + n, run: vi.fn(), title: 'Waiting Command ' + n }
  ));
  const shownTitles = () => screen.getAllByRole('option').map((row) => row.textContent ?? '');

  it.each([
    [menuCommandsCopy.openOrCreateDocument, '3 more commands need an open document. Type to find one.'],
    [menuCommandsCopy.returnToEditor, '3 more commands work in the editor. Type to find one.'],
  ])('lists only what runs with nothing typed, counts the rest on the reason line, and any typed word finds them (%s)', (reason, line) => {
    // The Hub with no photo says "open document"; the Hub over an open photo says "return to the editor".
    renderPalette([...waiting(reason), open, newProject], 'pro', { hasDocument: reason === menuCommandsCopy.returnToEditor });

    expect(shownTitles()).toEqual([expect.stringContaining('Open'), expect.stringContaining('New Project')]);
    expect(screen.getByText(line).parentElement!.className).toContain('h-7');
    expect(screen.queryByText('Dimmed commands need an open document.')).toBeNull();
    expect(document.body.textContent).not.toContain('Showing 1–');

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'waiting' } });
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(screen.queryByText(line)).toBeNull();
  });
});

describe('CommandPalette home strips', () => {
  const exportCmd: PaletteCommand = { enabled: true, group: 'File', id: 'file.export', run: vi.fn(), title: 'Export As' };

  it('labels the recent chips "Recent" like "Pinned", and "Clear Recent" has no icon and clears only the recents', () => {
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([exportCmd.id]));
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([exportCmd.id]));
    renderPalette([exportCmd]);

    const recentGroup = screen.getByRole('group', { name: 'Recent commands' });
    const label = Array.from(recentGroup.children).find((child) => child.textContent === 'Recent')!;
    expect(label.className).toContain('uppercase');
    expect(label.querySelector('svg')).toBeNull();
    const recentChip = recentGroup.querySelector('[data-command-palette-recent-command]')!;
    expect(label.compareDocumentPosition(recentChip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const clear = recentGroup.querySelector<HTMLElement>('[data-command-palette-clear-recent="true"]')!;
    expect(clear.textContent).toBe('Clear Recent');
    expect(clear.querySelector('svg')).toBeNull();
    expect(clear.getAttribute('aria-label')).toBe('Clear recent commands');
    fireEvent.click(clear);
    expect(JSON.parse(localStorage.getItem(FAVORITE_COMMANDS_STORAGE_KEY) ?? '[]')).toEqual([exportCmd.id]);
    expect(screen.queryByRole('group', { name: 'Recent commands' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Pinned commands' })).toBeTruthy();
  });
});
