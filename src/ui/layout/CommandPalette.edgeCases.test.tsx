// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  COMMAND_PALETTE_AGENT_OFFER_ROW_ID,
  rankPaletteCommands,
  type PaletteCommand,
} from '@/lib/command/commandPalette';
import { fuzzyMatch } from '@/lib/command/commandPaletteCore';
import {
  loadRecentCommands,
  RECENT_COMMANDS_STORAGE_KEY,
} from '@/lib/recent/recentCommands';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import {
  publishAskWorkspaceDraft,
  setAskWorkspaceComposerOccupied,
  useAskWorkspaceDraftStore,
} from '@/lib/shell/askWorkspaceDraft';
import { TooltipProvider } from '@/ui/primitives';

import { CommandPalette } from './CommandPalette';
import { initialCommandPaletteNavigation, inspectedCommandPaletteNavigation, reconcileCommandPaletteNavigation } from './commandPaletteNavigation';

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

  it(
    'clears the stale Ask draft failure banner when clicking the Clear Search button (CommandPalette.tsx:609-614)',
    () => {
      // Defect: CommandPalette.tsx:609-614 clears query/group/navigation on Clear Search click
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

  it(
    'clears the stale Ask draft failure banner when clicking a group filter chip (CommandPalette.tsx:886-890)',
    () => {
      // Defect: CommandPalette.tsx:886-890 updates groupFilter and resets navigation without
      // calling setAskDraftFailure(null), so switching to a specific command group keeps the
      // unrelated Ask failure notice pinned at the top of the dialog.
      publishAskWorkspaceDraft('existing request');
      render(
        <TooltipProvider>
          <CommandPalette
            commands={[
              makeCommand({ id: 'filter.warm', group: 'Filter', title: 'Warm Tone', keywords: 'make sky warmer' }),
              makeCommand({ id: 'filter.warm-glow', group: 'Filter', title: 'Warm Glow', keywords: 'make sky warmer' }),
              makeCommand({ id: 'image.warm', group: 'Image', title: 'Color Temperature', keywords: 'make sky warmer' }),
              makeCommand({ id: 'image.warm-balance', group: 'Image', title: 'Warm Balance', keywords: 'make sky warmer' }),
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

      fireEvent.click(screen.getByRole('button', { name: /Show 2 results in Filter/ }));

      expect(askFailureStatus()).toBeUndefined();
    },
  );
});

describe('CommandPalette execution and recent-command hygiene', () => {
  it(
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
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify(['cmd.first', 'cmd.second']));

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

    // Run second command via its recent row -> moves ahead of first in MRU order.
    fireEvent.click(screen.getByRole('option', { name: /Beta Command/ }));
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
    act(() => clearRecent.focus());
    expect(document.activeElement).toBe(clearRecent);
    fireEvent.click(clearRecent);
    expect(loadRecentCommands()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
  });
});

describe('command search with odd characters, Unicode punctuation, and size boundaries', () => {
  it(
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
});

describe('CommandPalette keys that open it and page it', () => {
  const renderPalette = (commands: PaletteCommand[], onOpenChange = vi.fn()) => {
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
    return onOpenChange;
  };

  it('closes on Cmd/Ctrl+K from the search field or a button and keeps the key from the browser', () => {
    const commands = [makeCommand({ id: 'filter.blur', group: 'Filter', title: 'Gaussian Blur' })];
    for (const [modifier, focusButton] of [['metaKey', false], ['ctrlKey', false], ['metaKey', true]] as const) {
      const onOpenChange = renderPalette(commands);
      const input = screen.getByRole('combobox');
      fireEvent.change(input, { target: { value: 'blur' } });
      const target = focusButton ? screen.getByRole('button', { name: /clear/i }) : input;
      const notCancelled = fireEvent.keyDown(target, { key: 'k', [modifier]: true });
      expect(notCancelled).toBe(false);
      expect(onOpenChange).toHaveBeenCalledWith(false);
      cleanup();
    }
  });

  it('leaves Cmd+Shift+K, Cmd+Alt+K and IME composition alone', () => {
    const onOpenChange = renderPalette([makeCommand()]);
    const input = screen.getByRole('combobox');
    fireEvent.keyDown(input, { key: 'K', metaKey: true, shiftKey: true });
    fireEvent.keyDown(input, { key: 'k', metaKey: true, altKey: true });
    fireEvent.keyDown(input, { key: 'k', metaKey: true, isComposing: true });
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('returns focus to the search field after Next and Previous so arrows and Enter keep working', () => {
    const commands = Array.from({ length: 70 }, (_, index) => makeCommand({
      id: `editor.layer.item-${index.toString()}`,
      group: 'Layer',
      title: `Layer Item ${index.toString()}`,
    }));
    renderPalette(commands);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'layer item' } });

    const next = screen.getByRole('button', { name: 'Next command result page' });
    next.focus();
    fireEvent.click(next);
    expect(document.activeElement).toBe(input);
    expect((next as HTMLButtonElement).disabled).toBe(true);

    const activeBefore = input.getAttribute('aria-activedescendant');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-activedescendant')).not.toBe(activeBefore);

    const previous = screen.getByRole('button', { name: 'Previous command result page' });
    previous.focus();
    fireEvent.click(previous);
    expect(document.activeElement).toBe(input);
  });

  it('activates an async served Ask row arriving at row 0 unless the person already navigated', () => {
    const blur = { command: makeCommand({ id: 'editor.filter.gaussian-blur', title: 'Gaussian Blur' }), recent: false, score: 1, ranges: [] as [number, number][], matchClass: 2 as const };
    const served = { command: makeCommand({ id: COMMAND_PALETTE_AGENT_OFFER_ROW_ID, title: 'Blurred, 12 px' }), recent: false, score: 0, ranges: [] as [number, number][], matchClass: 2 as const };

    const initial = reconcileCommandPaletteNavigation(initialCommandPaletteNavigation(), [blur], 1, 60);
    expect(initial.activeIndex).toBe(0);

    const afterProbe = reconcileCommandPaletteNavigation(initial.navigation, [served, blur], 1, 60);
    expect(afterProbe.activeIndex).toBe(0);
    expect(afterProbe.navigation.commandId).toBe(COMMAND_PALETTE_AGENT_OFFER_ROW_ID);

    const inspected = inspectedCommandPaletteNavigation(blur.command.id, 0);
    const kept = reconcileCommandPaletteNavigation(inspected, [served, blur], 1, 60);
    expect(kept.activeIndex).toBe(1);
    expect(kept.navigation.commandId).toBe(blur.command.id);
  });
});
