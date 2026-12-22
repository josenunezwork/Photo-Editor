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

    expect(screen.getByRole('group', { name: 'Pinned commands' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Recent commands' })).toBeTruthy();
    cleanup();
    localStorage.clear();
    renderPalette([exportCmd]);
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

    expect(screen.getByText('No commands match “zzz”.')).toBeTruthy();
    const body = screen.getByText('Try a shorter word, such as “blur” or “export”.');
    expect(body.textContent).not.toMatch(/\bactions?\b/i);
    expect(screen.getByRole('button', { name: 'Clear Search' })).toBeTruthy();
  });
});

describe('CommandPalette home with nothing typed', () => {
  const exportCmd: PaletteCommand = { enabled: true, group: 'File', id: 'file.export', run: vi.fn(), title: 'Export As' };

  it('puts pins and recents in one chip row: Pinned label first, a hairline before the recents, Clear last', () => {
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([exportCmd.id]));
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([exportCmd.id]));
    renderPalette([exportCmd]);
    const row = screen.getByRole('group', { name: 'Pinned commands' }).parentElement!;
    expect(row.contains(screen.getByRole('group', { name: 'Pinned commands' }))).toBe(true);
    expect(row.contains(screen.getByRole('group', { name: 'Recent commands' }))).toBe(true);
    expect(row.firstElementChild!.firstElementChild!.textContent).toBe('Pinned');
    expect(screen.queryByText('Favorites')).toBeNull();
    const divider = screen.getByRole('group', { name: 'Recent commands' }).firstElementChild!;
    expect(divider.getAttribute('aria-hidden')).toBe('true');
    expect(divider.className).toContain('bg-hairline');
    const recent = row.querySelector('[data-command-palette-recent-command]')!;
    const clear = row.querySelector('[data-command-palette-clear-recent="true"]')!;
    const favorite = row.querySelector('[data-command-palette-favorite-command]')!;
    expect(favorite.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(divider.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(recent.compareDocumentPosition(clear) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the previous search as one line with a text Resume and an icon-only Forget that keep their names', () => {
    renderPalette([exportCmd], 'pro', { previousSearch: { query: 'crop', group: 'Image', page: 0, commandId: null } });
    const line = screen.getByRole('button', { name: 'Resume Previous Search' }).parentElement!;
    expect(line.firstElementChild!.textContent).toBe('Previous search: “crop”');
    const resume = within(line).getByRole('button', { name: 'Resume Previous Search' });
    expect(resume.textContent).toBe('Resume');
    const forget = within(line).getByRole('button', { name: 'Forget Previous Search' });
    expect(forget.textContent).toBe('');
    act(() => forget.focus());
    expect(screen.getByRole('tooltip').textContent).toBe('Forget');
  });

  it.each([
    ['a pin', (): void => localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([exportCmd.id])), {}],
    ['a recent command', (): void => localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([exportCmd.id])), {}],
    ['a previous search', (): void => undefined, { previousSearch: { query: 'crop', group: null, page: 0, commandId: null } }],
  ] as const)('draws no suggested-search row when %s is shown', (_name, seed, extra) => {
    seed();
    renderPalette([exportCmd], 'pro', extra);
    expect(screen.queryByRole('group', { name: 'Suggested searches' })).toBeNull();
  });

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

describe('CommandPalette words with a query', () => {
  const exportCmd: PaletteCommand = { enabled: true, group: 'File', id: 'file.export', run: vi.fn(), title: 'Export As' };
  const hiddenCmd: PaletteCommand = { disabledReason: 'No photo', enabled: false, group: 'File', id: 'file.exportHidden', run: vi.fn(), title: 'Export Hidden' };

  it('shows a rail star only on a pinned, active or hovered row, keeping its name and handlers', () => {
    const third: PaletteCommand = { enabled: true, group: 'File', id: 'file.exportThird', run: vi.fn(), title: 'Export Third' };
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([hiddenCmd.id]));
    renderPalette([exportCmd, third, hiddenCmd]);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'export' } });
    const star = (id: string) => document.querySelector<HTMLElement>(`[data-command-palette-favorite-toggle="${id}"]`)!;
    const active = screen.getAllByRole('option').find((row) => row.getAttribute('data-active') === 'true')!;
    expect(active.textContent).toContain('Export As');
    expect(star(exportCmd.id).className).toContain('opacity-55');
    expect(star(exportCmd.id).className).not.toContain(' opacity-0');
    expect(star(third.id).className).toContain(' opacity-0');
    expect(star(third.id).className).toContain('hover:opacity-100');
    expect(star(third.id).className).toContain('focus-visible:opacity-100');
    expect(star(third.id).getAttribute('aria-label')).toBe('Pin Export Third');
    expect(star(hiddenCmd.id).className).not.toContain(' opacity-0');
    expect(star(hiddenCmd.id).className).toContain('text-accent-hover');
    fireEvent.click(star(third.id));
    expect(star(third.id).getAttribute('aria-label')).toBe('Unpin Export Third');
    expect(star(third.id).className).not.toContain(' opacity-0');
  });

  it('names the star "Pin <title>" / "Unpin <title>", prints no "Best …" line, and joins counts with a dot', () => {
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([exportCmd.id]));
    renderPalette([exportCmd, hiddenCmd]);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'export' } });
    const unpin = document.querySelector<HTMLElement>('[data-command-palette-favorite-toggle="file.export"]')!;
    expect(unpin.getAttribute('aria-label')).toBe('Unpin Export As');
    expect(unpin.getAttribute('title')).toBe('Unpin');
    const pin = document.querySelector<HTMLElement>('[data-command-palette-favorite-toggle="file.exportHidden"]')!;
    expect(pin.getAttribute('aria-label')).toBe('Pin Export Hidden');
    expect(pin.getAttribute('title')).toBe('Pin');
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).not.toMatch(/\bBest\b/);
    expect(dialog.textContent).not.toContain('1 disabled');
    expect(dialog.textContent).not.toContain('results - ');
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

  it('prints the unavailable reason as plain words with room for 240 px, and the menu location 120 px', () => {
    const dead: PaletteCommand = { disabledReason: 'Select a layer first', enabled: false, group: 'File', id: 'file.dead', run: vi.fn(), title: 'Dead Command' };
    renderPalette([dead]);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'dead' } });
    const row = screen.getByRole('option');
    expect(within(row).getByText('Select a layer first').className).toContain('max-w-[240px]');
    expect(within(row).getByText('Select a layer first').className).not.toContain('bg-');
    expect(within(row).getByText('File').className).toContain('max-w-[120px]');
  });

  it.each([
    [menuCommandsCopy.openOrCreateDocument, 'Dimmed commands need an open document.'],
    ['Open or create a document before merging layers', 'Dimmed commands need an open document.'],
    [menuCommandsCopy.returnToEditor, 'Dimmed commands work in the editor.'],
  ])('says the hub reason %s once, on a 28 px line under the search field, not on each row', (reason, line) => {
    const deadA: PaletteCommand = { disabledReason: reason, enabled: false, group: 'File', id: 'file.dead-a', run: vi.fn(), title: 'Dead Command A' };
    const deadB: PaletteCommand = { disabledReason: reason, enabled: false, group: 'Layer', id: 'layer.dead-b', run: vi.fn(), title: 'Dead Command B' };
    const other: PaletteCommand = { disabledReason: 'Select a layer first', enabled: false, group: 'Layer', id: 'layer.dead-c', run: vi.fn(), title: 'Dead Command C' };
    renderPalette([deadA, deadB, other]);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'dead' } });

    const shared = screen.getAllByText(line);
    expect(shared).toHaveLength(1);
    expect(shared[0]!.parentElement!.className).toContain('h-7');
    const [rowA, rowB, rowC] = screen.getAllByRole('option');
    expect(rowA!.textContent).not.toContain(reason);
    expect(rowB!.textContent).not.toContain(reason);
    // The row keeps the reason in its tooltip and accessible name; other reasons stay on their row.
    expect(rowA!.getAttribute('title')).toBe(reason);
    expect(rowA!.getAttribute('aria-label')).toContain('unavailable: ' + reason);
    expect(within(rowC!).getByText('Select a layer first').className).toContain('max-w-[240px]');
  });

  it('draws no shared reason line when no row gives a hub reason', () => {
    const dead: PaletteCommand = { disabledReason: 'Select a layer first', enabled: false, group: 'File', id: 'file.dead', run: vi.fn(), title: 'Dead Command' };
    renderPalette([dead]);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'dead' } });
    expect(screen.queryByText('Dimmed commands need an open document.')).toBeNull();
    expect(screen.queryByText('Dimmed commands work in the editor.')).toBeNull();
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

  it('lists everything in the editor with a document open, though a few rows still say they need one', () => {
    renderPalette([...waiting(menuCommandsCopy.openOrCreateDocument), open]);
    expect(screen.getAllByRole('option')).toHaveLength(4);
    expect(document.body.textContent).not.toContain('Type to find one.');
  });

  it('lists everything with nothing typed when no row waits on a document or the editor', () => {
    const other: PaletteCommand = { disabledReason: 'Select a layer first', enabled: false, group: 'Layer', id: 'layer.dead', run: vi.fn(), title: 'Dead Command' };
    renderPalette([other, open]);
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(document.body.textContent).not.toContain('Type to find one.');
  });
});

describe('CommandPalette plain titles', () => {
  const clahe: PaletteCommand = { enabled: true, group: 'Image', id: 'editor.image.adaptive-equalize-clahe', run: vi.fn(), title: 'Adaptive Equalize (CLAHE)' };

  it('prints the menu words, lights the typed letters in them, and finds the registered words as a keyword', () => {
    renderPalette([clahe]);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'local' } });
    const row = screen.getByRole('option');
    expect(row.textContent).toContain('Local Contrast');
    expect(row.textContent).not.toContain('Adaptive Equalize');
    expect(row.querySelector('mark')?.textContent).toBe('Local');

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'clahe' } });
    const found = screen.getByRole('option');
    expect(found.textContent).toContain('Local Contrast');
    expect(within(found).getByText('matches “clahe”')).toBeTruthy();
  });
});

describe('CommandPalette group chip strip', () => {
  it('is one 40 px non-wrapping line with All and at most the four largest groups, and no sideways scroll', () => {
    const groups = ['File', 'Edit', 'Layer', 'Filter', 'Select', 'View', 'Text', 'Tools', 'Window', 'Help'];
    renderPalette(groups.flatMap((group): PaletteCommand[] => [1, 2].map((n) => ({ enabled: true, group, id: 'x.' + group + n, run: vi.fn(), title: 'Wide ' + group + ' ' + n }))));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'wide' } });

    const all = document.querySelector<HTMLElement>('[data-command-palette-filter-chip="all"]')!;
    const strip = all.parentElement!;
    const line = strip.parentElement!;
    expect(line.className).toContain('h-10');
    expect(line.className).toContain('flex-nowrap');
    expect(strip.className).toContain('flex-nowrap');
    expect(strip.className).not.toContain('overflow-x-auto');
    expect(strip.className).not.toContain('flex-wrap');
    const chips = Array.from(strip.querySelectorAll('button'));
    expect(chips[0]).toBe(all);
    expect(chips.length).toBe(5);
    for (const chip of chips) {
      expect(chip.className).toContain('min-w-0');
      expect(chip.className).toContain('max-w-[150px]');
    }
  });

  it('draws no chip strip when fewer than two groups hold two or more results', () => {
    renderPalette(['File', 'Edit', 'Layer'].map((group): PaletteCommand => ({ enabled: true, group, id: 'x.' + group, run: vi.fn(), title: 'Wide ' + group })));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'wide' } });
    expect(document.querySelector('[data-command-palette-filter-chip]')).toBeNull();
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

  it('shows suggested-search chips without their counts and keeps the count in the title', () => {
    renderPalette([exportCmd]);
    const chip = document.querySelector<HTMLElement>('[data-command-palette-suggested-query]')!;
    expect(chip.textContent).toMatch(/^\D+$/);
    expect(chip.getAttribute('title')).toMatch(/\d/);
  });
});

describe('CommandPalette display names', () => {
  const handoff: PaletteCommand = {
    enabled: true,
    group: 'File',
    id: 'editor.file.try-sample-handoff',
    run: vi.fn(),
    title: 'Try Sample: Handoff',
  };

  it('prints the File menu name for Try Sample: Handoff and keeps the catalogue title', () => {
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([handoff.id]));
    renderPalette([handoff]);
    const recent = document.querySelector<HTMLElement>(`[data-command-palette-recent-command="${handoff.id}"]`)!;
    expect(recent.textContent).toContain('Try Sample: Text as Code');
    expect(recent.getAttribute('aria-label')).toContain('Recent command Try Sample: Text as Code');

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'try' } });
    const option = screen.getByRole('option', { name: /^Try Sample: Text as Code, File/ });
    expect(option.textContent).toContain('Try Sample: Text as Code');
    expect(option.textContent).not.toContain('Handoff');
    expect([...option.querySelectorAll('mark')].map((mark) => mark.textContent).join('')).toBe('Try');
    // The row's rail star and the footer button.
    expect(screen.getAllByRole('button', { name: 'Pin Try Sample: Text as Code' })).toHaveLength(2);
    expect(handoff.title).toBe('Try Sample: Handoff');
  });
});
