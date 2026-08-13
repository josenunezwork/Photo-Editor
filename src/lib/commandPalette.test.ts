import { describe, expect, it } from 'vitest';

import {
  COMMAND_PALETTE_AGENT_OFFER_GROUP,
  COMMAND_PALETTE_AGENT_OFFER_ROW_ID,
  COMMAND_PALETTE_AGENT_OFFER_TITLE,
  canActivatePaletteResultByPointer,
  commandPaletteAgentOfferAriaLabel,
  commandPaletteAgentOfferCandidateGoal,
  commandPaletteAgentOfferMatch,
  commandPaletteAgentOfferSubtitle,
  commandPaletteClearQueryMeta,
  commandPaletteCloseMeta,
  commandPaletteDisabledReasonLabel,
  commandPaletteEmptyState,
  commandPaletteFooterMeta,
  commandPaletteGroupFilterItems,
  commandPaletteLauncherMeta,
  commandPaletteOptionAriaLabel,
  commandPaletteQueryInsight,
  commandPaletteRecentCommandItems,
  commandPaletteSuggestedQueryItems,
  commandPaletteSuggestedQueries,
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

  it('matches multi-word hidden keyword phrases when the terms are present', () => {
    const result = rankPaletteCommands(
      [
        command({ id: 'white-balance', title: 'Neutralize Color Cast', group: 'Image', keywords: 'enhance automatic correct white balance cast' }),
      ],
      'white balance',
    );

    expect(result.map((match) => match.command.id)).toEqual(['white-balance']);
    expect(result[0]?.matchHint).toEqual({ kind: 'keyword', label: 'white balance' });
  });

  it('does not match unrelated long hidden keyword strings by scattered subsequence alone', () => {
    const result = rankPaletteCommands(
      [
        command({
          id: 'poster-type',
          title: 'Apply Poster Type Style',
          group: 'Type Style Presets',
          keywords: 'Poster text-poster type style typography Apply Poster Type Style Display 96 px Bold Center Line 0.95 Track 0 #F8FAFC',
        }),
        command({
          id: 'portra-look',
          title: 'Apply Portra Soft Look',
          group: 'Look Presets',
          keywords: 'Portra Soft look preset effect stack adjustment 6 nodes Exposure Film Grain Vignette',
        }),
      ],
      'portra soft look',
    );

    expect(result.map((match) => match.command.id)).toEqual(['portra-look']);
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

  it('lets keyboard users inspect disabled reasons in mixed results', () => {
    expect(firstActiveResultIndex(matches)).toBe(0);
    expect(nextActiveResultIndex(matches, 0, 1)).toBe(1);
    expect(nextActiveResultIndex(matches, 1, 1)).toBe(2);
    expect(nextActiveResultIndex(matches, 2, 1)).toBe(0);
  });

  it('allows pointer inspection of runnable and disabled rows', () => {
    expect(canActivatePaletteResultByPointer(matches, 0)).toBe(true);
    expect(canActivatePaletteResultByPointer(matches, 1)).toBe(true);
    expect(canActivatePaletteResultByPointer(matches, 2)).toBe(true);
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

  it('uses outcome-oriented no-result guidance in Essentials', () => {
    expect(commandPaletteEmptyState('  mystery edit  ', 'essentials')).toEqual({
      actionLabel: 'Clear search',
      body: 'No actions match “mystery edit”. Try “remove object”, “brighten photo”, or “export for web”.',
      title: 'No matching commands',
    });
  });
});

describe('commandPaletteSuggestedQueries', () => {
  it('hides starter chips when there are no commands', () => {
    expect(commandPaletteSuggestedQueries(0)).toEqual([]);
  });

  it('returns outcome-oriented starter searches in Essentials', () => {
    expect(commandPaletteSuggestedQueries(240, 'essentials')).toEqual([
      { ariaLabel: 'Find commands to enhance a photo', label: 'Enhance', query: 'enhance photo' },
      { ariaLabel: 'Find commands to remove a selected object', label: 'Remove object', query: 'remove object' },
      { ariaLabel: 'Find commands to crop or reframe a photo', label: 'Crop', query: 'crop photo' },
      { ariaLabel: 'Find commands to add a headline or text', label: 'Add text', query: 'add headline' },
      { ariaLabel: 'Find commands to export for the web', label: 'Export', query: 'export for web' },
      { ariaLabel: 'Find handoff commands', label: 'Handoff', query: 'handoff' },
    ]);
  });

  it('keeps the dense taxonomy starter searches in Pro', () => {
    expect(commandPaletteSuggestedQueries(240, 'pro')).toEqual([
      { ariaLabel: 'Search command palette for handoff commands', label: 'Handoff', query: 'handoff' },
      { ariaLabel: 'Search command palette for text commands', label: 'Text', query: 'text' },
      { ariaLabel: 'Search command palette for layer commands', label: 'Layers', query: 'layer' },
      { ariaLabel: 'Search command palette for panel and workspace commands', label: 'Panels', query: 'panel' },
      { ariaLabel: 'Search command palette for view commands', label: 'View', query: 'view' },
      { ariaLabel: 'Search command palette for color commands', label: 'Color', query: 'color' },
      { ariaLabel: 'Search command palette for effects and presets', label: 'Effects', query: 'effect preset' },
      { ariaLabel: 'Search command palette for benchmark and performance commands', label: 'Benchmark', query: 'benchmark' },
    ]);
  });

  it('returns defensive copies of starter search metadata', () => {
    const first = commandPaletteSuggestedQueries(1);
    const second = commandPaletteSuggestedQueries(1);

    expect(first).not.toBe(second);
    expect(first[0]).not.toBe(second[0]);
  });
});

describe('commandPaletteSuggestedQueryItems', () => {
  it('counts starter search results with the palette ranking logic', () => {
    const commands: PaletteCommand[] = [
      command({ id: 'edit:handoff', title: 'Copy Editor Handoff Pack', group: 'Edit', keywords: 'handoff workspace packet' }),
      command({ id: 'image:auto-contrast', title: 'Auto Contrast', group: 'Image', keywords: 'enhance photo' }),
      command({ id: 'edit:content-aware-fill', title: 'Content-Aware Fill', group: 'Edit', keywords: 'remove selected object' }),
      command({ id: 'tool:lasso', title: 'Lasso', group: 'Tools', keywords: 'remove object select first' }),
      command({ id: 'tool:crop', title: 'Crop', group: 'Tools', keywords: 'crop photo' }),
      command({ id: 'layer:text', title: 'Add Text Layer', group: 'Layer', keywords: 'add headline' }),
      command({ id: 'file:export', title: 'Quick Export PNG', group: 'File', keywords: 'export for web' }),
    ];

    expect(commandPaletteSuggestedQueryItems(commands, 'essentials')).toEqual([
      {
        ariaLabel: 'Find commands to enhance a photo, 1 command',
        label: 'Enhance',
        query: 'enhance photo',
        resultCount: 1,
        resultLabel: '1 command',
      },
      {
        ariaLabel: 'Find commands to remove a selected object, 2 commands',
        label: 'Remove object',
        query: 'remove object',
        resultCount: 2,
        resultLabel: '2 commands',
      },
      {
        ariaLabel: 'Find commands to crop or reframe a photo, 1 command',
        label: 'Crop',
        query: 'crop photo',
        resultCount: 1,
        resultLabel: '1 command',
      },
      {
        ariaLabel: 'Find commands to add a headline or text, 1 command',
        label: 'Add text',
        query: 'add headline',
        resultCount: 1,
        resultLabel: '1 command',
      },
      {
        ariaLabel: 'Find commands to export for the web, 1 command',
        label: 'Export',
        query: 'export for web',
        resultCount: 1,
        resultLabel: '1 command',
      },
      {
        ariaLabel: 'Find handoff commands, 1 command',
        label: 'Handoff',
        query: 'handoff',
        resultCount: 1,
        resultLabel: '1 command',
      },
    ]);
  });

  it('hides starter searches that would not return any command', () => {
    expect(commandPaletteSuggestedQueryItems([
      command({ id: 'edit:handoff', title: 'Copy Editor Handoff Pack', group: 'Edit', keywords: 'handoff workspace packet' }),
    ], 'essentials')).toEqual([
      {
        ariaLabel: 'Find handoff commands, 1 command',
        label: 'Handoff',
        query: 'handoff',
        resultCount: 1,
        resultLabel: '1 command',
      },
    ]);
  });
});

describe('commandPaletteRecentCommandItems', () => {
  const commands: PaletteCommand[] = [
    command({ id: 'file:new', title: 'New Document', group: 'File', shortcut: 'Cmd+N' }),
    command({ id: 'edit:handoff', title: 'Copy Editor Handoff Pack', group: 'Edit', shortcut: 'Shift+Cmd+H' }),
    command({ id: 'file:export', title: 'Export As', group: 'File', enabled: false, disabledReason: 'Open a document first' }),
  ];

  it('returns recent commands in persisted order with accessible labels', () => {
    expect(commandPaletteRecentCommandItems(commands, ['edit:handoff', 'file:new'])).toEqual([
      {
        ariaLabel: 'Recent command Copy Editor Handoff Pack, Edit, shortcut Shift+Cmd+H',
        caption: 'Shift+Cmd+H',
        command: commands[1],
        disabledReason: null,
      },
      {
        ariaLabel: 'Recent command New Document, File, shortcut Cmd+N',
        caption: 'Cmd+N',
        command: commands[0],
        disabledReason: null,
      },
    ]);
  });

  it('dedupes recent ids, skips stale ids, and caps visible actions', () => {
    expect(commandPaletteRecentCommandItems(commands, ['missing', 'file:new', 'file:new', 'edit:handoff'], 1)).toEqual([
      {
        ariaLabel: 'Recent command New Document, File, shortcut Cmd+N',
        caption: 'Cmd+N',
        command: commands[0],
        disabledReason: null,
      },
    ]);
  });

  it('keeps disabled recent commands visible with their reason', () => {
    expect(commandPaletteRecentCommandItems(commands, ['file:export'])).toEqual([
      {
        ariaLabel: 'Recent command Export As, File, unavailable: Open a document first',
        caption: 'File',
        command: commands[2],
        disabledReason: 'Open a document first',
      },
    ]);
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

describe('commandPaletteQueryInsight', () => {
  it('is hidden while browsing or when a query has no matches', () => {
    const matches = rankPaletteCommands([command({ id: 'a', title: 'New Layer', group: 'Layer' })], '');

    expect(commandPaletteQueryInsight(matches, '')).toBeNull();
    expect(commandPaletteQueryInsight([], 'missing')).toBeNull();
  });

  it('summarizes title matches with runnable counts and group buckets', () => {
    const matches = rankPaletteCommands(
      [
        command({ id: 'a', title: 'New Layer', group: 'Layer' }),
        command({ id: 'b', title: 'New Document', group: 'File' }),
      ],
      'new',
    );

    expect(commandPaletteQueryInsight(matches, 'new')).toEqual({
      groupBreakdown: [
        { count: 1, group: 'Layer' },
        { count: 1, group: 'File' },
      ],
      matchSource: 'Title match',
      primaryGroup: 'Layer',
      primaryTitle: 'New Layer',
      resultSummary: '2 runnable results',
    });
  });

  it('names hidden aliases when an alias produced the primary match', () => {
    const matches = rankPaletteCommands(
      [command({ id: 'picker', title: 'Color Picker', group: 'Tools', keywords: 'eyedropper sample pick' })],
      'eyedropper',
    );

    expect(commandPaletteQueryInsight(matches, 'eyedropper')).toEqual({
      groupBreakdown: [{ count: 1, group: 'Tools' }],
      matchSource: 'Alias: eyedropper',
      primaryGroup: 'Tools',
      primaryTitle: 'Color Picker',
      resultSummary: '1 runnable result',
    });
  });

  it('describes group matches when the query matched the command group', () => {
    const matches = rankPaletteCommands(
      [
        command({ id: 'doc', title: 'New Document', group: 'File' }),
        command({ id: 'export', title: 'Export As', group: 'File', enabled: false }),
      ],
      'file',
    );

    expect(commandPaletteQueryInsight(matches, 'file')).toEqual({
      groupBreakdown: [{ count: 2, group: 'File' }],
      matchSource: 'File match',
      primaryGroup: 'File',
      primaryTitle: 'New Document',
      resultSummary: '1 runnable result - 1 unavailable result',
    });
  });

  it('uses the first runnable command as the primary insight when disabled matches rank lower', () => {
    const matches = rankPaletteCommands(
      [
        command({ id: 'export', title: 'Export As', group: 'File', enabled: false }),
        command({ id: 'quick', title: 'Quick Export PNG', group: 'File' }),
      ],
      'export',
    );

    expect(commandPaletteQueryInsight(matches, 'export')?.primaryTitle).toBe('Quick Export PNG');
    expect(commandPaletteQueryInsight(matches, 'export')?.resultSummary).toBe(
      '1 runnable result - 1 unavailable result',
    );
  });
});

describe('commandPaletteGroupFilterItems', () => {
  it('returns no chips without results', () => {
    expect(commandPaletteGroupFilterItems([], null)).toEqual([]);
  });

  it('builds all and leading group chips from current matches', () => {
    const matches = rankPaletteCommands(
      [
        command({ id: 'look', title: 'Apply Portra Soft Look', group: 'Look Presets' }),
        command({ id: 'style', title: 'Apply Gold Foil FX', group: 'Layer Effects Presets' }),
        command({ id: 'type', title: 'Apply Poster Type Style', group: 'Type Style Presets', enabled: false }),
      ],
      'apply',
    );

    expect(commandPaletteGroupFilterItems(matches, null)).toEqual([
      { active: true, ariaLabel: 'Filter command palette to all 3 results', count: 3, group: null, label: 'All' },
      {
        active: false,
        ariaLabel: 'Filter command palette to 1 result in Look Presets',
        count: 1,
        group: 'Look Presets',
        label: 'Look Presets',
      },
      {
        active: false,
        ariaLabel: 'Filter command palette to 1 result in Layer Effects Presets',
        count: 1,
        group: 'Layer Effects Presets',
        label: 'Layer Effects Presets',
      },
      {
        active: false,
        ariaLabel: 'Filter command palette to 1 result in Type Style Presets',
        count: 1,
        group: 'Type Style Presets',
        label: 'Type Style Presets',
      },
    ]);
  });

  it('marks a requested group chip active', () => {
    const matches = rankPaletteCommands(
      [
        command({ id: 'look', title: 'Apply Portra Soft Look', group: 'Look Presets' }),
        command({ id: 'type', title: 'Apply Poster Type Style', group: 'Type Style Presets' }),
      ],
      'apply',
    );

    expect(commandPaletteGroupFilterItems(matches, 'Type Style Presets').map((item) => [item.label, item.active])).toEqual([
      ['All', false],
      ['Look Presets', false],
      ['Type Style Presets', true],
    ]);
  });

  it('prioritizes fuller groups before earlier incidental groups', () => {
    const matches = rankPaletteCommands(
      [
        command({ id: 'image', title: 'Edge-Preserving Smooth', group: 'Image' }),
        command({ id: 'look-a', title: 'Apply Portra Soft Look', group: 'Look Presets' }),
        command({ id: 'look-b', title: 'Apply Vivid Look', group: 'Look Presets' }),
        command({ id: 'look-c', title: 'Apply Dramatic Look', group: 'Look Presets' }),
        command({ id: 'type-a', title: 'Apply Poster Type Style', group: 'Type Style Presets' }),
        command({ id: 'type-b', title: 'Apply Caption Type Style', group: 'Type Style Presets' }),
        command({ id: 'layer', title: 'Apply Gold Foil FX', group: 'Layer Effects Presets' }),
      ],
      '',
    );

    expect(commandPaletteGroupFilterItems(matches, null).map((item) => item.label)).toEqual([
      'All',
      'Look Presets',
      'Type Style Presets',
      'Image',
    ]);
  });

  it('falls back to all results when the active group is stale', () => {
    const matches = rankPaletteCommands([command({ id: 'look', title: 'Apply Portra Soft Look', group: 'Look Presets' })], 'apply');

    expect(commandPaletteGroupFilterItems(matches, 'Missing').map((item) => [item.label, item.active])).toEqual([
      ['All', true],
      ['Look Presets', false],
    ]);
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
    expect(commandPaletteLauncherMeta(128, 'Cmd+K', 'essentials')).toEqual({
      ariaLabel: 'Open command center, 128 commands, shortcut Cmd+K',
      compactLabel: 'Actions',
      label: 'What do you want to do?',
      shortcut: 'Cmd+K',
      tooltip: 'Describe an outcome or search 128 commands, tools, filters, and menus (Cmd+K)',
    });
  });

  it('keeps launcher copy safe when the command count is missing', () => {
    expect(commandPaletteLauncherMeta(Number.NaN, 'Ctrl+K', 'essentials')).toEqual({
      ariaLabel: 'Open command center, commands, shortcut Ctrl+K',
      compactLabel: 'Actions',
      label: 'What do you want to do?',
      shortcut: 'Ctrl+K',
      tooltip: 'Describe an outcome or search commands, tools, filters, and menus (Ctrl+K)',
    });
  });

  it('preserves the dense command-search launcher in Pro', () => {
    expect(commandPaletteLauncherMeta(128, 'Cmd+K', 'pro')).toEqual({
      ariaLabel: 'Open command palette, 128 commands, shortcut Cmd+K',
      compactLabel: 'Commands',
      label: 'Search commands',
      shortcut: 'Cmd+K',
      tooltip: 'Search 128 commands, tools, filters, and menus (Cmd+K)',
    });
  });
});

describe('commandPaletteCloseMeta', () => {
  it('builds shortcut-aware close button copy', () => {
    expect(commandPaletteCloseMeta()).toEqual({
      ariaLabel: 'Close command palette, shortcut Esc',
      tooltip: 'Close command palette (Esc)',
    });
    expect(commandPaletteCloseMeta('pro', 'Escape')).toEqual({
      ariaLabel: 'Close command palette, shortcut Escape',
      tooltip: 'Close command palette (Escape)',
    });
  });

  it('names the Essentials command center consistently', () => {
    expect(commandPaletteCloseMeta('essentials')).toEqual({
      ariaLabel: 'Close command center, shortcut Esc',
      tooltip: 'Close command center (Esc)',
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

  it('names the Essentials command center consistently', () => {
    expect(commandPaletteClearQueryMeta('  blur  ', 'essentials')).toEqual({
      ariaLabel: 'Clear command center search "blur"',
      tooltip: 'Clear search "blur"',
    });
  });
});

describe('commandPaletteAgentOfferCandidateGoal', () => {
  const commands = [
    command({ id: 'filter.gaussian-blur', title: 'Gaussian Blur…', group: 'Filter' }),
    command({ id: 'image.brightness', title: 'Brightness/Contrast…', group: 'Colors', keywords: 'brighten photo' }),
  ];

  it('offers an outcome sentence that matches no command title first', () => {
    const query = 'brighten the photo a little';
    const matches = rankPaletteCommands(commands, query);
    expect(commandPaletteAgentOfferCandidateGoal(query, matches)).toBe(query);
  });

  it('returns the goal trimmed, verbatim otherwise', () => {
    expect(commandPaletteAgentOfferCandidateGoal('  soften the Background  ', [])).toBe('soften the Background');
  });

  it('rejects single-word and empty queries', () => {
    expect(commandPaletteAgentOfferCandidateGoal('brighten', rankPaletteCommands(commands, 'brighten'))).toBeNull();
    expect(commandPaletteAgentOfferCandidateGoal('   ', [])).toBeNull();
    expect(commandPaletteAgentOfferCandidateGoal('', [])).toBeNull();
  });

  it('rejects a query whose top result is an exact title match', () => {
    const query = 'gaussian blur…';
    const matches = rankPaletteCommands(commands, query);
    expect(matches[0]?.command.id).toBe('filter.gaussian-blur');
    expect(commandPaletteAgentOfferCandidateGoal(query, matches)).toBeNull();
  });

  it('rejects a query that is a prefix of the top-ranked command title', () => {
    const query = 'gaussian bl';
    const matches = rankPaletteCommands(commands, query);
    expect(matches[0]?.command.id).toBe('filter.gaussian-blur');
    expect(commandPaletteAgentOfferCandidateGoal(query, matches)).toBeNull();
  });

  it('never mutates the ranked matches and leaves ranking byte-identical', () => {
    const query = 'brighten the photo a little';
    const before = rankPaletteCommands(commands, query);
    const snapshot = JSON.stringify(before, (key, value) => (key === 'run' ? undefined : value));
    const frozen = Object.freeze([...before]);

    commandPaletteAgentOfferCandidateGoal(query, frozen);

    expect(JSON.stringify(before, (key, value) => (key === 'run' ? undefined : value))).toBe(snapshot);
    expect(rankPaletteCommands(commands, query).map((match) => match.command.id)).toEqual(
      before.map((match) => match.command.id),
    );
  });
});

describe('commandPaletteAgentOfferMatch', () => {
  it('builds an enabled, human-only synthetic row that runs the given draft action', () => {
    let ran = 0;
    const match = commandPaletteAgentOfferMatch('brighten the photo a little', () => {
      ran += 1;
    });

    expect(match.command.id).toBe(COMMAND_PALETTE_AGENT_OFFER_ROW_ID);
    expect(match.command.title).toBe(COMMAND_PALETTE_AGENT_OFFER_TITLE);
    expect(match.command.group).toBe(COMMAND_PALETTE_AGENT_OFFER_GROUP);
    expect(match.command.enabled).toBe(true);
    expect(match.command.humanOnly).toBe(true);
    expect(match.command.automation).toBeUndefined();
    expect(match.recent).toBe(false);

    match.command.run();
    expect(ran).toBe(1);
  });

  it('names the goal verbatim in the subtitle and the aria label', () => {
    const goal = 'brighten the photo a little';
    expect(commandPaletteAgentOfferSubtitle(goal)).toBe('“brighten the photo a little”');
    expect(commandPaletteAgentOfferAriaLabel(goal)).toContain('“brighten the photo a little”');
    expect(commandPaletteAgentOfferAriaLabel(goal)).toContain('draft only');
  });
});
