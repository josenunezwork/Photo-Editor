import { describe, expect, it } from 'vitest';

import {
  canActivatePaletteResultByPointer,
  commandPaletteClearQueryMeta,
  commandPaletteCloseMeta,
  commandPaletteDisabledReasonLabel,
  commandPaletteEmptyState,
  commandPaletteFooterMeta,
  commandPaletteLauncherMeta,
  commandPaletteOptionAriaLabel,
  firstActiveResultIndex,
  firstSelectableIndex,
  fuzzyMatch,
  nextActiveResultIndex,
  nextSelectableIndex,
  rankPaletteCommands,
  type PaletteCommand,
} from './commandPalette';

function command(overrides: Partial<PaletteCommand> & Pick<PaletteCommand, 'id' | 'title' | 'group'>): PaletteCommand {
  return { enabled: true, run: () => {}, ...overrides };
}

describe('fuzzyMatch', () => {
  it('returns a neutral match for an empty query', () => {
    expect(fuzzyMatch('', 'Anything')).toEqual({ score: 0, ranges: [] });
    expect(fuzzyMatch('   ', 'Anything')).toEqual({ score: 0, ranges: [] });
  });

  it('matches case-insensitively as a subsequence', () => {
    const match = fuzzyMatch('nl', 'New Layer');
    expect(match).not.toBeNull();
    expect(match?.ranges.length).toBeGreaterThan(0);
  });

  it('returns null when the query is not a subsequence', () => {
    expect(fuzzyMatch('zzz', 'New Layer')).toBeNull();
    expect(fuzzyMatch('layerx', 'New Layer')).toBeNull();
  });

  it('reports contiguous ranges merged together', () => {
    const match = fuzzyMatch('new', 'New Layer');
    expect(match?.ranges).toEqual([[0, 3]]);
  });

  it('scores a contiguous prefix higher than a scattered match', () => {
    const contiguous = fuzzyMatch('lev', 'Levels');
    const scattered = fuzzyMatch('lev', 'Lasso Effects Variant');
    expect(contiguous).not.toBeNull();
    expect(scattered).not.toBeNull();
    expect(contiguous!.score).toBeGreaterThan(scattered!.score);
  });

  it('rewards word-boundary matches over mid-word matches', () => {
    const boundary = fuzzyMatch('s', 'a sun');
    const midWord = fuzzyMatch('s', 'ash');
    expect(boundary).not.toBeNull();
    expect(midWord).not.toBeNull();
    expect(boundary!.score).toBeGreaterThan(midWord!.score);
  });
});

describe('rankPaletteCommands', () => {
  const commands: PaletteCommand[] = [
    command({ id: 'a', title: 'New Layer', group: 'Layer', shortcut: 'Cmd+Shift+N' }),
    command({ id: 'b', title: 'New Document', group: 'File', shortcut: 'Cmd+N' }),
    command({ id: 'c', title: 'Export As', group: 'File', enabled: false }),
    command({ id: 'd', title: 'Gaussian Blur', group: 'Filter', keywords: 'soften smooth' }),
  ];

  it('returns every command in order for an empty query (enabled first)', () => {
    const result = rankPaletteCommands(commands, '');
    expect(result).toHaveLength(4);
    // The disabled "Export As" should be pushed to the end.
    expect(result[result.length - 1]?.command.id).toBe('c');
  });

  it('floats recently used commands while keeping disabled rows last', () => {
    const result = rankPaletteCommands(commands, '', 60, ['c', 'd', 'b']);

    expect(result.map((match) => match.command.id)).toEqual(['d', 'b', 'a', 'c']);
    expect(result[0]?.recent).toBe(true);
    expect(result[0]?.score).toBeGreaterThan(0);
    expect(result[result.length - 1]?.command.enabled).toBe(false);
  });

  it('ranks stronger title matches first', () => {
    const result = rankPaletteCommands(commands, 'new');
    expect(result.map((match) => match.command.id)).toContain('a');
    expect(result.map((match) => match.command.id)).toContain('b');
    expect(result.every((match) => match.command.title.toLowerCase().includes('new'))).toBe(true);
  });

  it('uses recent command history as a small search-ranking nudge', () => {
    const result = rankPaletteCommands(commands, 'new', 60, ['b']);

    expect(result.map((match) => match.command.id)).toEqual(['b', 'a']);
    expect(result[0]?.recent).toBe(true);
  });

  it('matches via group when the title does not match', () => {
    const result = rankPaletteCommands(commands, 'file');
    const ids = result.map((match) => match.command.id);
    expect(ids).toContain('b');
    expect(ids).toContain('c');
    // Group-only matches carry no title highlight ranges.
    expect(result.find((match) => match.command.id === 'b')?.ranges).toEqual([]);
    expect(result.find((match) => match.command.id === 'b')?.matchHint).toBeUndefined();
  });

  it('matches via hidden keywords', () => {
    const result = rankPaletteCommands(commands, 'soften');
    expect(result.map((match) => match.command.id)).toEqual(['d']);
    expect(result[0]?.matchHint).toEqual({ kind: 'keyword', label: 'soften' });
    expect(result[0]?.ranges).toEqual([]);
  });

  it('prefers direct title highlighting over keyword hints', () => {
    const result = rankPaletteCommands(
      [command({ id: 'blur', title: 'Gaussian Blur', group: 'Filter', keywords: 'blur soften smooth' })],
      'blur',
    );

    expect(result[0]?.matchHint).toBeUndefined();
    expect(result[0]?.ranges).toEqual([[9, 13]]);
  });

  it('respects the result limit', () => {
    const many = Array.from({ length: 100 }, (_, index) =>
      command({ id: String(index), title: `Command ${index}`, group: 'Bulk' }),
    );
    expect(rankPaletteCommands(many, '', 10)).toHaveLength(10);
  });
});

describe('keyboard navigation helpers', () => {
  const matches = rankPaletteCommands(
    [
      command({ id: 'a', title: 'Alpha', group: 'G' }),
      command({ id: 'b', title: 'Bravo', group: 'G', enabled: false }),
      command({ id: 'c', title: 'Charlie', group: 'G' }),
    ],
    '',
  );

  it('finds the first enabled match', () => {
    expect(firstSelectableIndex(matches)).toBe(0);
  });

  it('skips disabled rows when moving down and wraps around', () => {
    // matches order after enabled-first sort: a (0), c (1), b disabled (2)
    expect(nextSelectableIndex(matches, 0, 1)).toBe(1);
    expect(nextSelectableIndex(matches, 1, 1)).toBe(0);
  });

  it('skips disabled rows when moving up', () => {
    expect(nextSelectableIndex(matches, 0, -1)).toBe(1);
  });

  it('returns -1 when there is nothing selectable', () => {
    const allDisabled = rankPaletteCommands(
      [command({ id: 'x', title: 'X', group: 'G', enabled: false })],
      '',
    );
    expect(firstSelectableIndex(allDisabled)).toBe(-1);
    expect(nextSelectableIndex(allDisabled, 0, 1)).toBe(-1);
  });

  it('keeps a disabled result active when every match is unavailable', () => {
    const allDisabled = rankPaletteCommands(
      [
        command({ id: 'x', title: 'Export As', group: 'File', enabled: false }),
        command({ id: 'y', title: 'Quick Export PNG', group: 'File', enabled: false }),
      ],
      'export',
    );

    expect(firstActiveResultIndex(allDisabled)).toBe(0);
    expect(nextActiveResultIndex(allDisabled, 0, 1)).toBe(1);
    expect(nextActiveResultIndex(allDisabled, 1, 1)).toBe(0);
    expect(nextActiveResultIndex(allDisabled, 0, -1)).toBe(1);
  });

  it('still skips disabled rows when runnable matches are available', () => {
    expect(firstActiveResultIndex(matches)).toBe(0);
    expect(nextActiveResultIndex(matches, 0, 1)).toBe(1);
    expect(nextActiveResultIndex(matches, 1, 1)).toBe(0);
  });

  it('allows pointer focus on runnable rows but not disabled rows in mixed results', () => {
    expect(canActivatePaletteResultByPointer(matches, 0)).toBe(true);
    expect(canActivatePaletteResultByPointer(matches, 1)).toBe(true);
    expect(canActivatePaletteResultByPointer(matches, 2)).toBe(false);
  });

  it('allows pointer focus on disabled rows when every result is unavailable', () => {
    const allDisabled = rankPaletteCommands(
      [
        command({ id: 'x', title: 'Export As', group: 'File', enabled: false }),
        command({ id: 'y', title: 'Quick Export PNG', group: 'File', enabled: false }),
      ],
      'export',
    );

    expect(canActivatePaletteResultByPointer(allDisabled, 0)).toBe(true);
    expect(canActivatePaletteResultByPointer(allDisabled, 1)).toBe(true);
  });

  it('does not pointer-focus missing rows', () => {
    expect(canActivatePaletteResultByPointer(matches, -1)).toBe(false);
    expect(canActivatePaletteResultByPointer(matches, 99)).toBe(false);
  });
});

describe('commandPaletteEmptyState', () => {
  it('is null without a query', () => {
    expect(commandPaletteEmptyState('')).toBeNull();
    expect(commandPaletteEmptyState('   ')).toBeNull();
  });

  it('names the failed query', () => {
    const state = commandPaletteEmptyState('zzz');
    expect(state?.title).toBe('No matching commands');
    expect(state?.body).toContain('zzz');
    expect(state?.actionLabel).toBe('Clear search');
  });
});

describe('commandPaletteFooterMeta', () => {
  it('summarizes the full command list while browsing', () => {
    const matches = rankPaletteCommands(
      [
        command({ id: 'a', title: 'New Layer', group: 'Layer' }),
        command({ id: 'b', title: 'Export As', group: 'File' }),
      ],
      '',
    );

    expect(commandPaletteFooterMeta(matches, 2, '', 0)).toEqual({
      resultSummary: '2 commands',
      runHint: 'Enter to run New Layer',
    });
  });

  it('summarizes limited command lists', () => {
    const matches = rankPaletteCommands(
      [
        command({ id: 'a', title: 'Command 1', group: 'G' }),
        command({ id: 'b', title: 'Command 2', group: 'G' }),
      ],
      '',
      1,
    );

    expect(commandPaletteFooterMeta(matches, 2, '', 0).resultSummary).toBe('1 of 2 commands');
  });

  it('summarizes filtered results and disabled rows', () => {
    const matches = rankPaletteCommands(
      [
        command({ id: 'a', title: 'Export As', group: 'File', enabled: false }),
        command({ id: 'b', title: 'Quick Export PNG', group: 'File' }),
      ],
      'export',
    );

    expect(commandPaletteFooterMeta(matches, 2, 'export', 0)).toEqual({
      resultSummary: '2 results - 1 disabled',
      runHint: 'Enter to run Quick Export PNG',
    });
  });

  it('names the selected disabled command instead of offering to run it', () => {
    const matches = rankPaletteCommands(
      [command({ id: 'a', title: 'Export As', group: 'File', enabled: false })],
      'export',
    );

    expect(commandPaletteFooterMeta(matches, 1, 'export', 0)).toEqual({
      resultSummary: '1 result - 1 disabled',
      runHint: 'Export As unavailable',
    });
  });

  it('includes the selected disabled command reason when one is known', () => {
    const matches = rankPaletteCommands(
      [
        command({
          id: 'a',
          title: 'Export As',
          group: 'File',
          enabled: false,
          disabledReason: 'Open or create a document first',
        }),
      ],
      'export',
    );

    expect(commandPaletteFooterMeta(matches, 1, 'export', 0)).toEqual({
      resultSummary: '1 result - 1 disabled',
      runHint: 'Export As unavailable - Open or create a document first',
    });
  });

  it('does not promise a runnable command when every match is disabled', () => {
    const matches = rankPaletteCommands(
      [command({ id: 'a', title: 'Export As', group: 'File', enabled: false })],
      'export',
    );

    expect(commandPaletteFooterMeta(matches, 1, 'export', -1)).toEqual({
      resultSummary: '1 result - 1 disabled',
      runHint: 'No runnable command',
    });
  });
});

describe('commandPaletteOptionAriaLabel', () => {
  it('describes a runnable command with group and shortcut context', () => {
    const [match] = rankPaletteCommands(
      [command({ id: 'a', title: 'New Layer', group: 'Layer', shortcut: 'Cmd+Shift+N' })],
      'new',
    );

    expect(match ? commandPaletteOptionAriaLabel(match) : '').toBe('New Layer, Layer, shortcut Cmd+Shift+N');
  });

  it('describes recently used commands for assistive tech', () => {
    const [match] = rankPaletteCommands(
      [command({ id: 'a', title: 'New Layer', group: 'Layer', shortcut: 'Cmd+Shift+N' })],
      'new',
      60,
      ['a'],
    );

    expect(match ? commandPaletteOptionAriaLabel(match) : '').toBe(
      'New Layer, Layer, recently used, shortcut Cmd+Shift+N',
    );
  });

  it('includes alias context for hidden keyword matches', () => {
    const [match] = rankPaletteCommands(
      [command({ id: 'a', title: 'Color Picker', group: 'Tools', keywords: 'eyedropper sample pick' })],
      'eyedropper',
    );

    expect(match ? commandPaletteOptionAriaLabel(match) : '').toBe('Color Picker, Tools, matched alias eyedropper');
  });

  it('marks disabled commands as unavailable', () => {
    const [match] = rankPaletteCommands(
      [command({ id: 'a', title: 'Export As', group: 'File', enabled: false })],
      'export',
    );

    expect(match ? commandPaletteOptionAriaLabel(match) : '').toBe('Export As, File, unavailable');
  });

  it('includes disabled reasons in unavailable command labels', () => {
    const [match] = rankPaletteCommands(
      [
        command({
          id: 'a',
          title: 'Export As',
          group: 'File',
          enabled: false,
          disabledReason: 'Open or create a document first',
        }),
      ],
      'export',
    );

    expect(match ? commandPaletteOptionAriaLabel(match) : '').toBe(
      'Export As, File, unavailable: Open or create a document first',
    );
  });
});

describe('commandPaletteDisabledReasonLabel', () => {
  it('returns null for runnable commands', () => {
    expect(commandPaletteDisabledReasonLabel(command({ id: 'a', title: 'New Layer', group: 'Layer' }))).toBeNull();
  });

  it('prefers a trimmed disabled reason over the fallback label', () => {
    expect(commandPaletteDisabledReasonLabel(command({
      id: 'a',
      title: 'Export As',
      group: 'File',
      enabled: false,
      disabledReason: '  Open or create a document first  ',
    }))).toBe('Open or create a document first');
  });

  it('falls back when disabled commands have no reason', () => {
    expect(commandPaletteDisabledReasonLabel(command({
      id: 'a',
      title: 'Export As',
      group: 'File',
      enabled: false,
    }))).toBe('Unavailable');
  });
});

describe('commandPaletteLauncherMeta', () => {
  it('builds a visible launcher label with command count and shortcut context', () => {
    expect(commandPaletteLauncherMeta(128, 'Cmd+K')).toEqual({
      ariaLabel: 'Open command palette, 128 commands, shortcut Cmd+K',
      compactLabel: 'Commands',
      label: 'Search commands',
      shortcut: 'Cmd+K',
      tooltip: 'Search 128 commands, tools, filters, and menus (Cmd+K)',
    });
  });

  it('keeps launcher copy safe when the command count is missing', () => {
    expect(commandPaletteLauncherMeta(Number.NaN, 'Ctrl+K')).toEqual({
      ariaLabel: 'Open command palette, commands, shortcut Ctrl+K',
      compactLabel: 'Commands',
      label: 'Search commands',
      shortcut: 'Ctrl+K',
      tooltip: 'Search commands, tools, filters, and menus (Ctrl+K)',
    });
  });
});

describe('commandPaletteCloseMeta', () => {
  it('builds shortcut-aware close button copy', () => {
    expect(commandPaletteCloseMeta()).toEqual({
      ariaLabel: 'Close command palette, shortcut Esc',
      tooltip: 'Close command palette (Esc)',
    });
    expect(commandPaletteCloseMeta('Escape')).toEqual({
      ariaLabel: 'Close command palette, shortcut Escape',
      tooltip: 'Close command palette (Escape)',
    });
  });
});

describe('commandPaletteClearQueryMeta', () => {
  it('builds generic copy without a query', () => {
    expect(commandPaletteClearQueryMeta('   ')).toEqual({
      ariaLabel: 'Clear command palette search',
      tooltip: 'Clear search',
    });
  });

  it('names the current query when clearing search text', () => {
    expect(commandPaletteClearQueryMeta('  blur  ')).toEqual({
      ariaLabel: 'Clear command palette search "blur"',
      tooltip: 'Clear search "blur"',
    });
  });
});
