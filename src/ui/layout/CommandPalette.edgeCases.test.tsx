// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  commandPalettePaginationMeta,
  commandPaletteRecentCommandItems,
  rankPaletteCommands,
  type PaletteCommand,
} from '@/lib/command/commandPalette';
import { fuzzyMatch } from '@/lib/command/commandPaletteCore';
import type { CommandPaletteSearchSnapshot } from '@/lib/command/commandPaletteSearchSnapshot';
import {
  MAX_RECENT_COMMANDS,
  RECENT_COMMANDS_STORAGE_KEY,
  loadRecentCommands,
  persistRecentCommands,
  recentCommandsWith,
} from '@/lib/recent/recentCommands';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import {
  publishAskWorkspaceDraft,
  setAskWorkspaceComposerOccupied,
  useAskWorkspaceDraftStore,
} from '@/lib/shell/askWorkspaceDraft';
import { TooltipProvider } from '@/ui/primitives';

import { CommandPalette } from './CommandPalette';

vi.mock('@/lib/command/commandPaletteRequestProbe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/command/commandPaletteRequestProbe')>()),
  loadCommandPaletteRequestProbe: async () => null,
}));

function makeCommand(overrides: Partial<PaletteCommand> = {}): PaletteCommand {
  return {
    enabled: true,
    group: 'Edit',
    id: 'editor.edit.sample',
    run: vi.fn(),
    title: 'Sample Action',
    ...overrides,
  };
}

function askFailureStatus(): HTMLElement | undefined {
  return screen
    .queryAllByRole('status')
    .find((node) => !node.hasAttribute('data-command-palette-announcement'));
}

beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false, nextSequence: 1 });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('CommandPalette state left behind after Ask failure or cancel', () => {
  const askOpen = () =>
    makeCommand({
      id: 'editor.window.agent-run',
      group: 'Window',
      title: ASK_ENTRY_COPY.label,
    });

  it.fails(
    'clears the stale Ask draft failure banner when clicking the Clear search button (CommandPalette.tsx:513-518)',
    () => {
      // Defect: CommandPalette.tsx:513-518 clears query/group/navigation on Clear search click
      // without calling setAskDraftFailure(null), leaving the old Ask error banner visible
      // over an empty search box.
      setAskWorkspaceComposerOccupied(true);
      render(
        <TooltipProvider>
          <CommandPalette
            commands={[makeCommand({ id: 'filter.blur', group: 'Filter', title: 'Gaussian Blur' }), askOpen()]}
            contextualSuggestions={[]}
            experienceMode="pro"
            hasDocument
            isFreshBlankCanvas={false}
            onOpenChange={vi.fn()}
            open
          />
        </TooltipProvider>,
      );

      const input = screen.getByRole('combobox');
      fireEvent.change(input, { target: { value: 'make the sky warmer' } });
      fireEvent.click(document.querySelector('[data-command-palette-agent-offer="true"]')!);
      expect(askFailureStatus()?.textContent).toBe(ASK_ENTRY_COPY.draftOccupied);

      const clearButton = screen.getByRole('button', { name: /clear/i });
      fireEvent.click(clearButton);

      expect((input as HTMLInputElement).value).toBe('');
      expect(askFailureStatus()).toBeUndefined();
    },
  );

  it.fails(
    'clears the stale Ask draft failure banner when clicking a group filter chip (CommandPalette.tsx:877-881)',
    () => {
      // Defect: CommandPalette.tsx:877-881 updates groupFilter and resets navigation without
      // calling setAskDraftFailure(null), so switching to a specific command group keeps the
      // unrelated Ask failure notice pinned at the top of the dialog.
      publishAskWorkspaceDraft('existing request');
      render(
        <TooltipProvider>
          <CommandPalette
            commands={[
              makeCommand({ id: 'filter.warm', group: 'Filter', title: 'Warm Tone', keywords: 'make sky warmer' }),
              makeCommand({ id: 'image.warm', group: 'Image', title: 'Color Temperature', keywords: 'make sky warmer' }),
              askOpen(),
            ]}
            contextualSuggestions={[]}
            experienceMode="pro"
            hasDocument
            isFreshBlankCanvas={false}
            onOpenChange={vi.fn()}
            open
          />
        </TooltipProvider>,
      );

      const input = screen.getByRole('combobox');
      fireEvent.change(input, { target: { value: 'make sky warmer' } });
      fireEvent.click(document.querySelector('[data-command-palette-agent-offer="true"]')!);
      expect(askFailureStatus()?.textContent).toBe(ASK_ENTRY_COPY.draftPending);

      fireEvent.click(screen.getByRole('button', { name: /Filter command palette to 1 result in Filter/ }));

      expect(askFailureStatus()).toBeUndefined();
    },
  );

  it.fails(
    'clears askDraftFailure and syncs previousSearch when reopened while staying mounted (CommandPalette.tsx:147,318-333)',
    () => {
      // Defect: CommandPalette.tsx:318-333 resets query/group/navigation when `open` transitions
      // false -> true, but omits `setAskDraftFailure(null)` and never syncs `previousSearch`
      // from the updated `previousSearch` prop initialized once via `useState(retainedSearch)` at L147.
      setAskWorkspaceComposerOccupied(true);
      const commands = [
        makeCommand({ id: 'filter.blur', group: 'Filter', title: 'Gaussian Blur' }),
        askOpen(),
      ];

      function ControlledHarness() {
        const [open, setOpen] = useState(true);
        const [snapshot, setSnapshot] = useState<CommandPaletteSearchSnapshot | null>(null);
        return (
          <TooltipProvider>
            <button onClick={() => setOpen(true)} type="button">Reopen palette</button>
            <CommandPalette
              commands={commands}
              contextualSuggestions={[]}
              experienceMode="pro"
              hasDocument
              isFreshBlankCanvas={false}
              onOpenChange={setOpen}
              onSearchSnapshotChange={setSnapshot}
              open={open}
              previousSearch={snapshot}
            />
          </TooltipProvider>
        );
      }

      render(<ControlledHarness />);

      const input = screen.getByRole('combobox');
      fireEvent.change(input, { target: { value: 'make the sky warmer' } });
      fireEvent.click(document.querySelector('[data-command-palette-agent-offer="true"]')!);
      expect(askFailureStatus()?.textContent).toBe(ASK_ENTRY_COPY.draftOccupied);

      // Cancel with Escape, then reopen while the same CommandPalette instance stays mounted.
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Reopen palette' }));

      // Stale Ask failure should be gone, and the captured previous search should appear for Resume.
      expect(askFailureStatus()).toBeUndefined();
      expect(screen.getByRole('button', { name: 'Resume Previous Search' })).toBeTruthy();
    },
  );
});

describe('CommandPalette execution races and recent-command hygiene', () => {
  it.fails(
    'does not execute a command twice when Enter is pressed twice in the same tick before unmount (CommandPalette.tsx:341-371)',
    () => {
      // Defect: CommandPalette.tsx:341-371 calls `onOpenChange(false)` and queues
      // `window.setTimeout(() => command.run(), 0)` with no re-entrancy guard. Two rapid
      // Enter presses or double-clicks before React unmounts queue `command.run()` twice.
      vi.useFakeTimers();
      const run = vi.fn();
      const onOpenChange = vi.fn();
      render(
        <TooltipProvider>
          <CommandPalette
            commands={[makeCommand({ id: 'image.invert', group: 'Image', title: 'Invert', run })]}
            contextualSuggestions={[]}
            experienceMode="pro"
            hasDocument
            isFreshBlankCanvas={false}
            onOpenChange={onOpenChange}
            open
          />
        </TooltipProvider>,
      );

      const input = screen.getByRole('combobox');
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.keyDown(input, { key: 'Enter' });
      act(() => vi.runAllTimers());

      expect(run).toHaveBeenCalledTimes(1);
    },
  );

  it.fails(
    'does not pollute Recent commands when running Command Palette from inside Command Palette (CommandPalette.tsx:407 vs MenuBar.tsx:4493)',
    () => {
      // Defect: MenuBar.tsx:4493 deliberately skips persisting 'editor.edit.command-palette'
      // into recentCommands so Command Palette never occupies a Recent slot, but
      // CommandPalette.tsx:407 only excludes COMMAND_PALETTE_AGENT_OFFER_ROW_ID.
      vi.useFakeTimers();
      const openPalette = vi.fn();
      render(
        <TooltipProvider>
          <CommandPalette
            commands={[
              makeCommand({
                id: 'editor.edit.command-palette',
                group: 'Edit',
                title: 'Command Palette',
                run: openPalette,
              }),
            ]}
            contextualSuggestions={[]}
            experienceMode="pro"
            hasDocument
            isFreshBlankCanvas={false}
            onOpenChange={vi.fn()}
            open
          />
        </TooltipProvider>,
      );

      const input = screen.getByRole('combobox');
      fireEvent.change(input, { target: { value: 'Command Palette' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      act(() => vi.runAllTimers());

      expect(loadRecentCommands()).not.toContain('editor.edit.command-palette');
    },
  );

  it('keeps focus return intact and does not record recents when beforeRun refuses execution', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const onReturnFocus = vi.fn();
    const commands = [
      makeCommand({
        id: 'image.dehaze',
        group: 'Image',
        title: 'Dehaze',
        managesFocusOnClose: true,
        run,
      }),
    ];

    function RefusalHarness() {
      const [open, setOpen] = useState(true);
      return (
        <TooltipProvider>
          <CommandPalette
            beforeRun={() => false}
            commands={commands}
            contextualSuggestions={[]}
            experienceMode="pro"
            hasDocument
            isFreshBlankCanvas={false}
            onOpenChange={setOpen}
            onReturnFocus={onReturnFocus}
            open={open}
          />
        </TooltipProvider>
      );
    }

    render(<RefusalHarness />);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    act(() => vi.runAllTimers());

    expect(run).not.toHaveBeenCalled();
    expect(loadRecentCommands()).toEqual([]);
    expect(onReturnFocus).toHaveBeenCalledOnce();
  });

  it('promotes a second run to the front of recent commands and restores input focus after Clear', () => {
    vi.useFakeTimers();
    const first = makeCommand({ id: 'cmd.first', title: 'Alpha Command' });
    const second = makeCommand({ id: 'cmd.second', title: 'Beta Command' });
    persistRecentCommands(['cmd.first', 'cmd.second']);

    const { rerender } = render(
      <TooltipProvider>
        <CommandPalette
          commands={[first, second]}
          contextualSuggestions={[]}
          experienceMode="pro"
          hasDocument
          isFreshBlankCanvas={false}
          onOpenChange={vi.fn()}
          open
        />
      </TooltipProvider>,
    );

    // Run second command via its recent chip -> moves ahead of first in MRU order.
    fireEvent.click(screen.getByRole('button', { name: /Recent command Beta Command/ }));
    act(() => vi.runAllTimers());
    expect(loadRecentCommands()).toEqual(['cmd.second', 'cmd.first']);

    rerender(
      <TooltipProvider>
        <CommandPalette
          commands={[first, second]}
          contextualSuggestions={[]}
          experienceMode="pro"
          hasDocument
          isFreshBlankCanvas={false}
          onOpenChange={vi.fn()}
          open
        />
      </TooltipProvider>,
    );

    const clearRecent = screen.getByRole('button', { name: 'Clear recent commands' });
    fireEvent.click(clearRecent);
    expect(loadRecentCommands()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
  });
});

describe('command search with odd characters, Unicode punctuation, and size boundaries', () => {
  it.fails(
    'matches "Dither (Floyd–Steinberg)" for "dither steinberg" across the en-dash boundary (commandPaletteCore.ts:98)',
    () => {
      // Defect: commandPaletteCore.ts:98 lists ASCII '-' in WORD_BOUNDARY_CHARS, but omits
      // typographic en-dash '–' (U+2013) used by the shipped command title "Dither (Floyd–Steinberg)".
      // Because 's' follows '–', scanFrom does not recognize it as a word boundary and returns null.
      const dither = makeCommand({
        id: 'editor.image.dither-floyd-steinberg',
        group: 'Image',
        title: 'Dither (Floyd–Steinberg)',
      });

      expect(fuzzyMatch('dither steinberg', dither.title)).not.toBeNull();
      expect(rankPaletteCommands([dither], 'dither steinberg').map((m) => m.command.id)).toContain(dither.id);
    },
  );

  it('handles regex metacharacters, emoji, CJK, and very long queries safely without throwing', () => {
    const oddCommands = [
      makeCommand({ id: 'cmd.regex', title: 'Scale [100%] (a+b*c?)' }),
      makeCommand({ id: 'cmd.unicode', title: 'Rotate 90° CW — 日本語 🎨' }),
      makeCommand({ id: 'cmd.spaces', title: '  Leading   And   Trailing  ' }),
    ];

    for (const query of ['[100%]', '(a+b*c?)', '$$$', '^.*\\', '90°', '日本語', '🎨', 'x'.repeat(5_000)]) {
      expect(() => rankPaletteCommands(oddCommands, query)).not.toThrow();
    }

    expect(rankPaletteCommands(oddCommands, '[100%]')[0]?.command.id).toBe('cmd.regex');
    expect(rankPaletteCommands(oddCommands, '90°')[0]?.command.id).toBe('cmd.unicode');
  });

  it('handles empty, zero-limit, exact-boundary, and over-cap recent command lists cleanly', () => {
    const many = Array.from({ length: MAX_RECENT_COMMANDS + 5 }, (_, i) =>
      makeCommand({ id: `cmd.${i}`, title: `Command ${i}` }),
    );
    const ids = many.map((c) => c.id);

    expect(commandPaletteRecentCommandItems([], ids, 4)).toEqual([]);
    expect(commandPaletteRecentCommandItems(many, [], 4)).toEqual([]);
    expect(commandPaletteRecentCommandItems(many, ids, 0)).toEqual([]);
    expect(commandPaletteRecentCommandItems(many, ids, -1)).toEqual([]);
    expect(commandPaletteRecentCommandItems(many, ['missing.id', '  ', 'cmd.1', 'cmd.1'], 4).map((i) => i.command.id)).toEqual([
      'cmd.1',
    ]);

    const stored = recentCommandsWith(ids, 'cmd.new');
    expect(stored).toHaveLength(MAX_RECENT_COMMANDS);
    expect(stored[0]).toBe('cmd.new');
    expect(stored).not.toContain(`cmd.${MAX_RECENT_COMMANDS - 1}`);

    // Pagination boundary around exact page size (60 vs 61).
    expect(commandPalettePaginationMeta(0, 60, 0)).toBeNull();
    expect(commandPalettePaginationMeta(60, 60, 0)).toBeNull();
    expect(commandPalettePaginationMeta(61, 60, 0)).toEqual({ start: 0, end: 60, page: 0, pageCount: 2 });
    expect(commandPalettePaginationMeta(61, 60, 99)).toEqual({ start: 60, end: 61, page: 1, pageCount: 2 });
    expect(commandPalettePaginationMeta(61, 60, -5)).toEqual({ start: 0, end: 60, page: 0, pageCount: 2 });

    // Corrupted JSON or non-string entries in localStorage never throw.
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([null, 42, '', '  cmd.2  ', 'cmd.2']));
    expect(loadRecentCommands()).toEqual(['cmd.2']);
  });
});
