// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { commandPaletteRecentCommandItems, type PaletteCommand } from '@/lib/command/commandPalette';
import { type ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import { COMMAND_PALETTE_PAGE_COPY, commandPaletteFavoriteCommandAriaLabel } from '@/lib/command/commandPaletteCopy';
import { shortcutGlyphLabel } from '@/lib/shell/keymap';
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

/**
 * The ordinary Essentials editor state: a document open and the contextual home
 * populated. `renderPalette` above is Pro with no suggestions, which is the
 * surface on which the Favorites and Recent strips always rendered — and why
 * their being hidden on exactly this home went unnoticed.
 */
function renderEssentialsHome(commands: PaletteCommand[], contextualSuggestions: ContextualCommandSuggestion[]) {
  render(
    <TooltipProvider>
      <CommandPalette
        commands={commands}
        contextualSuggestions={contextualSuggestions}
        experienceMode="essentials"
        hasDocument
        isFreshBlankCanvas={false}
        onOpenChange={vi.fn()}
        open
      />
    </TooltipProvider>,
  );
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

const footerText = (): string => document.querySelector('.bg-dialog-footer')?.textContent ?? '';

describe('CommandPalette quick-action availability', () => {
  it('retains favorites and recents saved under an action alias without rewriting storage on open', () => {
    const command: PaletteCommand = { id: 'edit.transform', aliasIds: ['tool:transform'], title: 'Free Transform',
      group: 'Edit', menuLocation: 'Edit · Tools', enabled: true, run: vi.fn() };
    const saved = JSON.stringify(['tool:transform']);
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, saved);
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, saved);
    renderPalette([command]);
    expect(screen.getByRole('button', { name: commandPaletteFavoriteCommandAriaLabel(command) })).toBeTruthy();
    expect(screen.getByRole('button', { name: commandPaletteRecentCommandItems([command], [command.id])[0]!.ariaLabel })).toBeTruthy();
    expect(localStorage.getItem(FAVORITE_COMMANDS_STORAGE_KEY)).toBe(saved);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'Free Transform' } });
    fireEvent.keyDown(input, { key: 's', code: 'KeyS', altKey: true });
    expect(localStorage.getItem(FAVORITE_COMMANDS_STORAGE_KEY)).toBe('[]');
  });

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
      expect(chip.getAttribute('title')).toBeNull();
      act(() => chip.focus());
      expect(document.activeElement).toBe(chip);
      expect(screen.getByRole('tooltip').textContent).toBe('Select an unlocked raster layer first');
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

  it('says why when Enter or a click lands on an unavailable command, and stops saying it once the words change', () => {
    const { disabled, runnable, unavailableRun } = commands();
    const { onOpenChange } = renderPalette([disabled, runnable]);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'delete layer' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const line = '“Delete Layer” can’t run now: Select an unlocked raster layer first.';
    expect(footerText()).toContain(line);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(unavailableRun).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'delete' } });
    expect(footerText()).not.toContain(line);
    fireEvent.click(screen.getByRole('option', { name: /Delete Layer/ }));
    expect(footerText()).toContain(line);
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

describe('CommandPalette exact requests', () => {
  it.each([false, true])('keeps exact Undo selected and only runs it when enabled (%s)', (enabled) => {
    vi.useFakeTimers();
    const undo = { enabled, disabledReason: 'Nothing to undo', group: 'Edit', id: 'undo', title: 'Undo', run: vi.fn() };
    const summary = { enabled: true, group: 'Edit', id: 'summary', title: 'Copy History Summary', keywords: 'undo', run: vi.fn() };
    const { onOpenChange } = renderPalette([summary, undo]);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'undo' } });
    const row = screen.getAllByRole('option')[0]!;
    expect(row.getAttribute('data-active')).toBe('true');
    expect(row.getAttribute('aria-disabled')).toBe(String(!enabled));
    expect(row.textContent).toContain(undo.title);
    if (!enabled) expect(row.textContent).toContain(undo.disabledReason);
    fireEvent.keyDown(input, { key: 'Enter' });
    act(() => vi.runAllTimers());
    expect(undo.run).toHaveBeenCalledTimes(enabled ? 1 : 0);
    expect(summary.run).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledTimes(enabled ? 1 : 0);
  });

  it('runs an incidental command only after the person explicitly navigates to it', () => {
    vi.useFakeTimers();
    const undo = { enabled: false, disabledReason: 'Nothing to undo', group: 'Edit', id: 'undo', title: 'Undo', run: vi.fn() };
    const summary = { enabled: true, group: 'Edit', id: 'summary', title: 'Copy History Summary', keywords: 'undo', run: vi.fn() };
    const { onOpenChange } = renderPalette([summary, undo]);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'undo' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    act(() => vi.runAllTimers());
    expect(summary.run).toHaveBeenCalledOnce();
    expect(undo.run).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });
});

describe('CommandPalette composition', () => {
  it('does not activate or dismiss a result while an IME owns Enter or Escape', () => {
    const { runnable, runnableRun } = commands();
    const { onOpenChange } = renderPalette([runnable]);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'open' } });

    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(runnableRun).not.toHaveBeenCalled();

    fireEvent.compositionEnd(input);
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(input, { key: 'Escape', keyCode: 229 });
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(runnableRun).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });
});

describe('CommandPalette Essentials contextual home', () => {
  it('reads the pinned and recent sets back on the home a first-hour user opens', () => {
    // Both strips were gated on `!showContextualHome`, which is false in the
    // ordinary Essentials state with a document open: a user pinned from the
    // results list, reopened the palette, and the pinned set was not there.
    // The suggested-searches strip below them already gated on the starter
    // home; these two now match it.
    const { runnable } = commands();
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([runnable.id]));
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([runnable.id]));
    renderEssentialsHome([runnable], [{ command: runnable, rationale: 'Pick up where you left off.' }]);

    expect(screen.getByRole('dialog').querySelector('[data-command-center-home]')).not.toBeNull();
    expect(screen.getByLabelText('Pinned commands')).toBeTruthy();
    expect(screen.getByLabelText('Recent commands')).toBeTruthy();
  });

  it('keeps both strips off the document-less starter home', () => {
    // The starter home is the one surface where they must not render: it is a
    // first-run screen whose whole job is the three opening moves.
    const { runnable } = commands();
    localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify([runnable.id]));
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([runnable.id]));
    render(
      <TooltipProvider>
        <CommandPalette
          commands={[runnable]}
          contextualSuggestions={[{ command: runnable, rationale: 'Open or create a document to begin.' }]}
          experienceMode="essentials"
          hasDocument={false}
          isFreshBlankCanvas={false}
          onOpenChange={vi.fn()}
          open
        />
      </TooltipProvider>,
    );

    expect(screen.queryByLabelText('Pinned commands')).toBeNull();
    expect(screen.queryByLabelText('Recent commands')).toBeNull();
  });
});

describe('CommandPalette unavailable-reason chip', () => {
  it('dims the title, the group and the chord without dimming the reason', () => {
    // The palette twin of Dropdown's split. A disabled row set `opacity-dim` on
    // the whole `<li>`, compositing the chip that explains the refusal down
    // with everything else - the exact defect the menu fixed and documented at
    // Dropdown.tsx:70-74.
    const { disabled } = commands();
    renderPalette([disabled]);

    const row = screen.getByRole('option', { name: /Delete Layer/ });
    // The footer reads the same reason for the active row; the chip is the one inside the row.
    const chip = within(row).getByText(disabled.disabledReason ?? '');
    const title = screen.getByText(disabled.title);
    const group = screen.getByText(disabled.group);
    // Rows spell the chord through the sheet's formatter, so the cap reads the viewer's platform.
    const shortcut = screen.getByText(shortcutGlyphLabel(disabled.shortcut ?? ''));

    expect(row.className).not.toContain('opacity-dim');
    expect(row.className).toContain('cursor-not-allowed');
    for (const dimmed of [title, group, shortcut]) {
      expect(dimmed.className).toContain('opacity-dim');
    }
    expect(chip.className).not.toContain('opacity-dim');
    expect(chip.className).not.toContain('text-muted');
    expect(chip.className).toContain('text-secondary');
    expect(chip.className).toContain('max-w-[240px]');
    expect(chip.className).toContain('truncate');
  });
});

describe('CommandPalette complete result corpus', () => {
  it('keeps a formerly capped match reachable on the next page', () => {
    const overflowingCommands = Array.from({ length: 61 }, (_, index): PaletteCommand => ({
      enabled: true,
      group: 'Layer',
      id: 'layer.match.' + index,
      run: vi.fn(),
      title: 'Matching Layer Command ' + index,
    }));
    renderPalette(overflowingCommands);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'matching layer command' } });

    expect(screen.queryByRole('option', { name: /Matching Layer Command 60/ })).toBeNull();
    expect(screen.getByText('Showing 1–60 of 61')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next command result page' }));
    expect(screen.getByRole('option', { name: /Matching Layer Command 60/ })).toBeTruthy();
    expect(screen.getByText('Showing 61–61 of 61')).toBeTruthy();
  });

  it('moves Arrow navigation, the active descendant, and Enter activation across result pages', () => {
    vi.useFakeTimers();
    const overflowingCommands = Array.from({ length: 61 }, (_, index): PaletteCommand => ({
      enabled: true,
      group: 'Layer',
      id: 'layer.match.' + index,
      run: vi.fn(),
      title: 'Matching Layer Command ' + index,
    }));
    const { onOpenChange } = renderPalette(overflowingCommands);
    const input = screen.getByRole('combobox');

    fireEvent.change(input, { target: { value: 'matching layer command' } });
    for (let index = 0; index < 60; index += 1) {
      fireEvent.keyDown(input, { key: 'ArrowDown' });
    }

    const finalCommand = overflowingCommands[60]!;
    expect(screen.getByRole('option', { name: /Matching Layer Command 60/ }).getAttribute('data-active')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe('command-option-0');
    expect(screen.getByText('Showing 61–61 of 61')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(screen.getByRole('option', { name: /Matching Layer Command 59/ }).getAttribute('data-active')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe('command-option-59');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    act(() => vi.runAllTimers());
    expect(finalCommand.run).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('takes modified Home and End to the complete filtered corpus boundaries', () => {
    const overflowingCommands = Array.from({ length: 61 }, (_, index): PaletteCommand => ({
      enabled: true,
      group: 'Layer',
      id: 'layer.match.' + index,
      run: vi.fn(),
      title: 'Matching Layer Command ' + index,
    }));
    renderPalette(overflowingCommands);
    const input = screen.getByRole('combobox');

    fireEvent.change(input, { target: { value: 'matching layer command' } });
    fireEvent.keyDown(input, { key: 'End', metaKey: true });
    expect(screen.getByRole('option', { name: /Matching Layer Command 60/ }).getAttribute('data-active')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe('command-option-0');

    fireEvent.keyDown(input, { key: 'Home', metaKey: true });
    expect(screen.getByRole('option', { name: /Matching Layer Command 0/ }).getAttribute('data-active')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe('command-option-0');
    expect(screen.getByText('Showing 1–60 of 61')).toBeTruthy();
  });

  it('reports disabled matches from the complete corpus on every page', () => {
    const commandsWithTrailingDisabled = Array.from({ length: 62 }, (_, index): PaletteCommand => ({
      enabled: index < 60,
      group: 'Layer',
      id: 'layer.match.' + index,
      run: vi.fn(),
      title: 'Matching Layer Command ' + index,
    }));
    renderPalette(commandsWithTrailingDisabled);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'matching layer command' } });
    // The page bar counts the matches; the footer carries no count at all.
    expect(screen.getByText('Showing 1–60 of 62')).toBeTruthy();
    expect(footerText()).not.toMatch(/disabled|62/);
    fireEvent.click(screen.getByRole('button', { name: 'Next command result page' }));
    expect(screen.getByText('Showing 61–62 of 62')).toBeTruthy();
    expect(footerText()).not.toMatch(/disabled|62/);
  });

  it('keeps the match count out of the footer when every match fits one page', () => {
    const { runnable } = commands();
    renderPalette([runnable]);

    expect(screen.queryByRole('navigation', { name: COMMAND_PALETTE_PAGE_COPY.navigationAriaLabel })).toBeNull();
    expect(footerText()).not.toMatch(/\d+ commands?/);
  });

  it('lets keyboard users inspect a disabled result across pages without activating it', () => {
    const disabledCommands = Array.from({ length: 61 }, (_, index): PaletteCommand => ({
      disabledReason: 'Open a document first',
      enabled: false,
      group: 'Layer',
      id: 'layer.disabled.' + index,
      run: vi.fn(),
      title: 'Matching Disabled Layer ' + index,
    }));
    const { onOpenChange } = renderPalette(disabledCommands);
    const input = screen.getByRole('combobox');

    fireEvent.change(input, { target: { value: 'matching disabled layer' } });
    for (let index = 0; index < 60; index += 1) {
      fireEvent.keyDown(input, { key: 'ArrowDown' });
    }
    expect(screen.getByRole('option', { name: /Matching Disabled Layer 60/ }).getAttribute('aria-disabled')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe('command-option-0');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(disabledCommands[60]!.run).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('resets an unpaged Arrow selection when the query or group changes', () => {
    const smallCorpus: PaletteCommand[] = [
      { enabled: true, group: 'Alpha', id: 'alpha.match', run: vi.fn(), title: 'Matching Alpha' },
      { enabled: true, group: 'Bravo', id: 'bravo.match', run: vi.fn(), title: 'Matching Bravo' },
      // Second rows: a group earns a filter chip only with two or more results.
      { enabled: true, group: 'Alpha', id: 'alpha.extra', run: vi.fn(), title: 'Alpha Matching Extra' },
      { enabled: true, group: 'Bravo', id: 'bravo.extra', run: vi.fn(), title: 'Bravo Matching Extra' },
    ];
    renderPalette(smallCorpus);
    const input = screen.getByRole('combobox');

    fireEvent.change(input, { target: { value: 'matching' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.change(input, { target: { value: 'matching bravo' } });
    expect(input.getAttribute('aria-activedescendant')).toBe('command-option-0');
    expect(screen.getByRole('option', { name: /Matching Bravo/ }).getAttribute('data-active')).toBe('true');

    fireEvent.change(input, { target: { value: 'matching' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 results in Alpha' }));
    expect(input.getAttribute('aria-activedescendant')).toBe('command-option-0');
    expect(screen.getByRole('option', { name: /Matching Alpha/ }).getAttribute('data-active')).toBe('true');
  });

  it('offers every matching category and filters against the full ranked corpus', () => {
    // Two rows per group: a group earns a filter chip only with two or more results.
    const categoryCommands = ['Alpha', 'Bravo', 'Charlie', 'Delta'].flatMap((group): PaletteCommand[] => [{
      enabled: true,
      group,
      id: 'match.' + group.toLowerCase(),
      run: vi.fn(),
      title: 'Matching ' + group,
    }, {
      enabled: true,
      group,
      id: 'match.' + group.toLowerCase() + '.extra',
      run: vi.fn(),
      title: group + ' Matching Extra',
    }]);
    renderPalette(categoryCommands);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'matching' } });

    const delta = screen.getByRole('button', { name: 'Show 2 results in Delta' });
    expect(delta).toBeTruthy();
    fireEvent.click(delta);
    expect(screen.getByRole('option', { name: /Matching Delta/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Matching Alpha/ })).toBeNull();
    expect(delta.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('combobox').getAttribute('aria-activedescendant')).toBe('command-option-0');
  });
});

describe('CommandPalette counts', () => {
  const rows = (): PaletteCommand[] => Array.from({ length: 62 }, (_, index): PaletteCommand => ({
    disabledReason: 'Needs a layer',
    enabled: index !== 0,
    // Two groups, so the All chip (the one visible count) is drawn.
    group: index % 2 === 0 ? 'Layer' : 'Filter',
    id: 'layer.count.' + index,
    run: vi.fn(),
    title: 'Counted Layer Command ' + index,
  }));

  it('shows the size of a search once: the All chip, with no summary strip and no "Page x of y"', () => {
    renderPalette(rows());
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'counted layer command' } });

    expect(screen.getByRole('button', { name: /^Show all 62 results/ }).textContent).toContain('62');
    const dialog = screen.getByRole('dialog').textContent ?? '';
    expect(dialog).not.toContain('runnable');
    expect(dialog).not.toMatch(/Page \d+ of \d+/);
    expect(dialog).not.toMatch(/disabled/i);
    expect(screen.getByText('Showing 1–60 of 62')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Previous command result page' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next command result page' })).toBeTruthy();
  });

  it('reads the reason alone in the footer when the active row is unavailable', () => {
    renderPalette(rows());
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'counted layer command 0' } });

    expect(footerText()).toContain('Needs a layer');
    expect(footerText()).not.toContain('unavailable -');
  });
});

describe('CommandPalette footer', () => {
  // The footer is one non-wrapping line: the run hint on the left, the Pin button with its
  // key chip on the right. No count and no key strip; the chord is spelled for the viewer.
  it('is one line holding the run hint and the Pin button with its key chip, and nothing else', () => {
    const { runnable } = commands();
    renderPalette([runnable]);

    const footer = document.querySelector('.bg-dialog-footer')!;
    expect(footer.className).toContain('flex-nowrap');
    expect(footer.className).not.toContain('flex-wrap');
    const pin = footer.querySelector('button')!;
    expect(pin.textContent).toBe('Pin' + shortcutGlyphLabel('Alt+S'));
    expect(footer.textContent).not.toContain('move');
    expect(footer.textContent).not.toContain('jump');
    expect(footer.textContent).not.toMatch(/\d+ (commands?|results?)/);
    expect(footer.textContent?.match(/Enter/g) ?? []).toHaveLength(1);
    expect(screen.getByRole('dialog').textContent?.match(/Esc/g) ?? []).toHaveLength(1);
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
      'Pinned commands',
      'Recent commands',
      'Pin controls',
    ]) {
      expect(screen.getByLabelText(name).getAttribute('role')).toBe('group');
    }

    const dialog = screen.getByRole('dialog');
    expect(Array.from(dialog.querySelectorAll(PROHIBITED_NAMING_HOSTS))).toEqual([]);
  });
});
