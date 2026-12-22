import { commandSearchLauncherCopy, commandSearchCloseCopy, commandSearchClearCopy } from '@/lib/shell/askEntryCopy';
import { describe, expect, it } from 'vitest';

import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { COMMAND_PALETTE_SHORTCUT_MATCH_COPY } from './commandPaletteCopy';

import { commandAliasKeywords } from './commandAliases';
import { resolvePaletteActionIds, uniquePaletteActions, joinCommandKeywords } from './commandPaletteCore';
import {
  COMMAND_PALETTE_AGENT_OFFER_GROUP,
  COMMAND_PALETTE_AGENT_OFFER_ROW_ID,
  COMMAND_PALETTE_AGENT_OFFER_TITLE,
  canActivatePaletteResultByPointer,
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
  commandPaletteKeywordCue,
  commandPaletteOptionAriaLabel,
  commandPalettePaginationMeta,
  commandPaletteQueryInsight,
  commandPaletteRecentCommandItems,
  commandPaletteSuggestedQueryItems,
  commandPaletteSuggestedQueries,
  firstActiveResultIndex,
  firstSelectableIndex,
  fuzzyMatch,
  nextActiveResultIndex,
  rankPaletteCommands,
  type PaletteCommand,
} from './commandPalette';

/** The composition the palette performs: curated aliases joined onto a command's base keywords. */
const mergeCommandKeywords = (title: string, base?: string) => joinCommandKeywords(base, commandAliasKeywords(title));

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

  // G14 — the cohesive-subsequence rule. Every character after the first must be
  // contiguous with the previous one or at a word boundary, so the scattered
  // mid-word hits that used to crowd real results are no longer matches at all.
  it.each([
    ['hue', 'Hide Rulers'],
    ['hue', 'Hide Guides'],
    ['hue', 'Merge Selected as HDR (Exposure Fusion)'],
    ['hue', 'Pinch / Bulge'],
    ['undo', 'Add Layer Bounds to Selection'],
    ['undo', 'Copy Background CSS Token'],
    ['crop', 'Copy LLM Automation Prompt'],
    ['crop', 'Collapse All Groups'],
    ['crop', 'Apply Clarity Pop Look'],
    ['sharp', 'Edge-Preserving Smooth (Anisotropic)'],
    ['sharp', 'Focus Channels Panel in Pro Workspace'],
  ])('drops the scattered mid-word match of %s in %s', (query, label) => {
    expect(fuzzyMatch(query, label)).toBeNull();
  });

  it.each([
    ['nl', 'New Layer'],
    ['nl', 'New Levels Adjustment Layer'],
    ['lay', 'Clear Layer'],
    ['hue', 'Hue-Saturation'],
    ['hue', 'Sort Saved Palette by Hue'],
    ['undo', 'Undo'],
    ['crop', 'Crop Layer to Selection'],
    ['sharp', 'Unsharp Mask'],
    ['map', 'Roadmap 2026'],
    ['blue sky', 'Blue Sky Studio'],
  ])('keeps the word-boundary or substring match of %s in %s', (query, label) => {
    expect(fuzzyMatch(query, label)).not.toBeNull();
  });

  it('scans from every occurrence of the first character rather than stranding on the first', () => {
    // A left-to-right greedy scan would consume the "l" of "Clear" and fail.
    expect(fuzzyMatch('lay', 'Clear Layer')?.ranges).toEqual([[6, 9]]);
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

  it.each(['Undo', 'Redo', 'Save Project'])('keeps unavailable exact %s first and active ahead of runnable aliases', (title) => {
    const exact = command({ id: 'exact', title, group: 'Edit', enabled: false, disabledReason: 'Unavailable here' });
    const alias = command({ id: 'alias', title: 'Copy Summary', group: 'Edit', keywords: title });
    const matches = rankPaletteCommands([alias, exact], title.toLowerCase(), 60, ['alias']);
    expect(matches[0]?.command).toBe(exact);
    expect(firstActiveResultIndex(matches)).toBe(0);
    expect(matches[firstActiveResultIndex(matches)]?.command.enabled).toBe(false);
    expect(matches[0]?.command.disabledReason).toBe(exact.disabledReason);
    expect(firstSelectableIndex(matches)).toBe(1);
    expect(commandPaletteQueryInsight(matches, title)?.primaryTitle).toBe(title);
  });

  it('ranks an unavailable title word above a runnable alias and keeps it active with its reason (class before availability)', () => {
    const titled = command({ id: 'disabled', title: 'Undo Something', group: 'Edit', enabled: false, disabledReason: 'Open or create a document first' });
    const alias = command({ id: 'alias', title: 'Copy Summary', group: 'Edit', keywords: 'undo' });
    const matches = rankPaletteCommands([alias, titled], 'undo');
    expect(matches.map((match) => [match.command.id, match.matchClass])).toEqual([['disabled', 0], ['alias', 1]]);
    expect(firstActiveResultIndex(matches)).toBe(0);
    expect(firstSelectableIndex(matches)).toBe(1);
    expect(commandPaletteQueryInsight(matches, 'undo')?.primaryTitle).toBe(titled.title);
  });

  it('keeps runnable matches first within one match class', () => {
    const dead = command({ id: 'dead', title: 'Undo', group: 'Edit', enabled: false });
    const live = command({ id: 'live', title: 'Undo History Panel', group: 'Window' });
    const matches = rankPaletteCommands([dead, live], 'und');
    expect(matches.map((match) => [match.command.id, match.matchClass])).toEqual([['live', 0], ['dead', 0]]);
    expect(firstActiveResultIndex(matches)).toBe(0);
  });

  it('ranks a whole-word alias above a mid-word title, the group and a partial alias', () => {
    const midWord = command({ id: 'mid', title: 'Prepare Image Sizes', group: 'File' });
    const aliased = command({ id: 'alias', title: 'Free Transform', group: 'Edit', keywords: 'resize scale' });
    const matches = rankPaletteCommands([midWord, aliased], 'resize');
    expect(matches.map((match) => [match.command.id, match.matchClass])).toEqual([['alias', 1], ['mid', 2]]);
  });

  it('activates the first runnable row when row 0 is not named directly', () => {
    const deadAlias = command({ id: 'dead', title: 'Copy Summary', group: 'Edit', enabled: false, keywords: 'undo history' });
    const liveAlias = command({ id: 'live', title: 'Copy Report', group: 'Edit', keywords: 'undo' });
    const matches = rankPaletteCommands([deadAlias, liveAlias], 'undo');
    expect(matches.map((match) => match.matchClass)).toEqual([1, 1]);
    expect(firstActiveResultIndex(matches)).toBe(matches.findIndex((match) => match.command.id === 'live'));
  });

  it('runs the partial-word alias fallback only when no title matches at all', () => {
    const exposure = command({ id: 'exposure', title: 'Exposure', group: 'Image', enabled: false });
    const workspace = command({ id: 'workspace', title: 'Use Pro Workspace', group: 'Window', keywords: 'experienced' });
    expect(rankPaletteCommands([exposure, workspace], 'exp').map((match) => match.command.id)).toEqual(['exposure']);
    // With no title to name, the partial alias still finds the command.
    expect(rankPaletteCommands([workspace], 'exp').map((match) => [match.command.id, match.matchClass])).toEqual([['workspace', 2]]);
  });

  it('ranks the shown words as the title when the palette prints a display title, and keeps the catalogue words as a keyword', () => {
    const clahe = command({ id: 'editor.image.adaptive-equalize-clahe', title: 'Adaptive Equalize (CLAHE)', group: 'Image' });
    const display = (entry: PaletteCommand) => entry.id === clahe.id ? 'Local Contrast' : entry.title;
    const local = rankPaletteCommands([clahe], 'local', 60, [], display);
    expect(local[0]).toMatchObject({ command: clahe, matchClass: 0, ranges: [[0, 5]] });
    const old = rankPaletteCommands([clahe], 'clahe', 60, [], display);
    expect(old[0]).toMatchObject({ command: clahe, matchClass: 1, matchHint: { kind: 'keyword', label: 'clahe' } });
    expect(rankPaletteCommands([clahe], 'adaptive equalize (clahe)', 60, [], display)[0]?.exactTitle).toBe(true);
    // Ask passes no display title and still ranks the catalogue title.
    expect(rankPaletteCommands([clahe], 'clahe')[0]).toMatchObject({ matchClass: 0, ranges: [[19, 24]] });
  });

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

  it.each([['text', 'texture'], ['grid', 'gridiron'], ['tone', 'stone']])('keeps explicit %s words ahead of incidental %s aliases', (query, incidental) => {
    const explicit = command({ id: 'explicit', title: 'Intended Command', group: 'Edit', keywords: query });
    const fallback = command({ id: 'fallback', title: 'Other Command', group: 'Filter', keywords: incidental });
    expect(rankPaletteCommands([fallback, explicit], query).map(match => match.command.id)).toEqual(['explicit']);
    expect(rankPaletteCommands([fallback], query).map(match => match.command.id)).toEqual(['fallback']);
  });

  it('uses an explicit title to exclude partial alias words but keeps title-prefix search', () => {
    const text = command({ id: 'text', title: 'Text', group: 'Tools' });
    const texture = command({ id: 'texture', title: 'Other Command', group: 'Filter', keywords: 'texture' });
    expect(rankPaletteCommands([texture, text], 'text').map(match => match.command.id)).toEqual(['text']);
    expect(rankPaletteCommands([text], 'tex').map(match => match.command.id)).toEqual(['text']);
  });

  it('matches whole alias words across punctuation and preserves fuzzy fallback without explicit words', () => {
    const words = command({ id: 'words', title: 'Typography', group: 'Tools', keywords: 'editable text-poster' });
    expect(rankPaletteCommands([words], 'text').map(match => match.command.id)).toEqual(['words']);
    expect(rankPaletteCommands([words], 'typogr').map(match => match.command.id)).toEqual(['words']);
    const fuzzy = command({ id: 'fuzzy', title: 'Other Command', group: 'Filter', keywords: 'texture map-maker' });
    expect(rankPaletteCommands([fuzzy], 'mm').map(match => match.command.id)).toEqual(['fuzzy']);
  });

  it('matches a displayed shortcut through its glyph and full modifier name', () => {
    const save = command({ id: 'save', title: 'Save Project', group: 'File', shortcut: '⌘S' });

    for (const query of ['⌘S', 'Cmd+S', 'Command+S']) {
      const matches = rankPaletteCommands([save], query);
      expect(matches.map((match) => match.command.id)).toEqual(['save']);
      expect(matches[0]?.matchHint).toEqual({ kind: 'shortcut' });
      expect(matches[0]?.ranges).toEqual([]);
      expect(commandPaletteQueryInsight(matches, query)?.matchSource).toBe(COMMAND_PALETTE_SHORTCUT_MATCH_COPY);
    }

    expect(rankPaletteCommands([save], 'Alt+S')).toEqual([]);
    const ordinary = rankPaletteCommands([save], 'save');
    expect(ordinary[0]?.ranges).toEqual([[0, 4]]);
    expect(ordinary[0]?.matchHint).toBeUndefined();
  });

  it('treats Cmd and Ctrl as the same key in shortcut search, as the keymap does', () => {
    // The keymap runs every Cmd chord on Ctrl too (metaKey || ctrlKey), so a person
    // typing the other platform's modifier still means the same shortcut.
    const macUndo = command({ id: 'undo', title: 'Undo', group: 'Edit', shortcut: 'Cmd+Z' });
    const pcUndo = command({ id: 'undo', title: 'Undo', group: 'Edit', shortcut: 'Ctrl+Z' });

    for (const undo of [macUndo, pcUndo]) {
      for (const query of ['cmd z', 'ctrl z', 'Cmd+Z', 'Ctrl+Z', '⌘Z', '⌃Z']) {
        const matches = rankPaletteCommands([undo], query);
        expect(matches.map((match) => match.command.id), `${undo.shortcut ?? ''} / ${query}`).toEqual(['undo']);
        expect(matches[0]?.matchHint).toEqual({ kind: 'shortcut' });
      }
      expect(rankPaletteCommands([undo], 'Shift+Ctrl+Z')).toEqual([]);
      expect(rankPaletteCommands([undo], 'Alt+Z')).toEqual([]);
    }

    const pcSave = command({ id: 'save', title: 'Save Project', group: 'File', shortcut: 'Ctrl+S' });
    expect(rankPaletteCommands([pcSave], 'Cmd+S').map((match) => match.command.id)).toEqual(['save']);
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
      [command({ id: 'blur', title: 'Box Blur', group: 'Filter', keywords: 'blur soften smooth' })],
      'blur',
    );

    expect(result[0]?.matchHint).toBeUndefined();
    expect(result[0]?.ranges).toEqual([[4, 8]]);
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

  it('returns -1 when there is nothing selectable', () => {
    const allDisabled = rankPaletteCommands(
      [command({ id: 'x', title: 'X', group: 'G', enabled: false })],
      '',
    );
    expect(firstSelectableIndex(allDisabled)).toBe(-1);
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

  it('names the failed query using commands wording', () => {
    const state = commandPaletteEmptyState('zzz');
    expect(state?.title).toBe('No commands match “zzz”.');
    expect(state?.body).toBe('Try a shorter word, such as “blur” or “export”.');
    expect(state?.body).not.toMatch(/\bactions?\b/i);
    expect(state?.actionLabel).toBe('Clear Search');
  });

  it('says the same thing in Essentials, without saying actions', () => {
    expect(commandPaletteEmptyState('  mystery edit  ', 'essentials')).toEqual({
      actionLabel: 'Clear Search',
      body: 'Try a shorter word, such as “blur” or “export”.',
      title: 'No commands match “mystery edit”.',
    });
    expect(commandPaletteEmptyState('mystery edit', 'essentials')).toEqual(commandPaletteEmptyState('mystery edit', 'pro'));
    expect(commandPaletteEmptyState('zzz', 'essentials')?.body).not.toContain('actions');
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
    ]);
  });

  it('leads Pro starter searches with photo tasks', () => {
    expect(commandPaletteSuggestedQueries(240, 'pro')).toEqual([
      { ariaLabel: 'Search for adjustment commands', label: 'Adjust', query: 'adjust' },
      { ariaLabel: 'Search for selection commands', label: 'Select', query: 'select' },
      { ariaLabel: 'Search for layer commands', label: 'Layers', query: 'layer' },
      { ariaLabel: 'Search for filter commands', label: 'Filters', query: 'filter' },
      { ariaLabel: 'Search for text commands', label: 'Text', query: 'text' },
      { ariaLabel: 'Search for view commands', label: 'View', query: 'view' },
      { ariaLabel: 'Search for export commands', label: 'Export', query: 'export' },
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
    ]);
  });

  it('returns results for every Pro starter chip', () => {
    const commands: PaletteCommand[] = [
      command({ id: 'image:levels', title: 'Adjust Levels', group: 'Image' }),
      command({ id: 'select:all', title: 'Select All', group: 'Select' }),
      command({ id: 'layer:new', title: 'New Layer', group: 'Layer' }),
      command({ id: 'filter:blur', title: 'Gaussian Blur', group: 'Filters', keywords: 'filter' }),
      command({ id: 'layer:text', title: 'Add Text Layer', group: 'Layer' }),
      command({ id: 'view:zoom', title: 'Zoom In', group: 'View' }),
      command({ id: 'file:export', title: 'Quick Export PNG', group: 'File' }),
    ];
    const items = commandPaletteSuggestedQueryItems(commands, 'pro');

    expect(items.map((item) => item.label)).toEqual(['Adjust', 'Select', 'Layers', 'Filters', 'Text', 'View', 'Export']);
    expect(items.every((item) => item.resultCount > 0)).toBe(true);
  });

  it('hides starter searches whose every result is unavailable', () => {
    const items = commandPaletteSuggestedQueryItems([
      command({ id: 'layer:new', title: 'New Layer', group: 'Layer', enabled: false, disabledReason: 'Open or create a document first' }),
      command({ id: 'file:export', title: 'Quick Export PNG', group: 'File' }),
    ], 'pro');

    expect(items.map((item) => item.label)).toEqual(['Export']);
  });

  it('hides starter searches that would not return any command', () => {
    expect(commandPaletteSuggestedQueryItems([
      command({ id: 'tool:crop', title: 'Crop', group: 'Tools', keywords: 'crop photo' }),
    ], 'essentials')).toEqual([
      {
        ariaLabel: 'Find commands to crop or reframe a photo, 1 command',
        label: 'Crop',
        query: 'crop photo',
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
        // The chip prints the menu's plain words; the stored id and the catalogue title are unchanged.
        ariaLabel: 'Recent command Copy Full Editor Report, Edit, shortcut Shift+Cmd+H',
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
      resultSummary: '2 results · 1 unavailable',
      runHint: 'Enter to run Quick Export PNG',
    });
  });

  it('keeps the full disabled count when the rendered page contains none', () => {
    const page = rankPaletteCommands(
      [
        command({ id: 'a', title: 'Matching Command A', group: 'Layer' }),
        command({ id: 'b', title: 'Matching Command B', group: 'Layer' }),
      ],
      'matching command',
    );

    expect(commandPaletteFooterMeta(page, 62, 'matching command', 0, 62, 2).resultSummary)
      .toBe('62 results · 2 unavailable');
  });

  it('names the selected disabled command instead of offering to run it', () => {
    const matches = rankPaletteCommands(
      [command({ id: 'a', title: 'Export As', group: 'File', enabled: false })],
      'export',
    );

    expect(commandPaletteFooterMeta(matches, 1, 'export', 0)).toEqual({
      resultSummary: '1 result · 1 unavailable',
      runHint: 'Unavailable',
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
      resultSummary: '1 result · 1 unavailable',
      runHint: 'Open or create a document first',
    });
  });

  it('does not promise a runnable command when every match is disabled', () => {
    const matches = rankPaletteCommands(
      [command({ id: 'a', title: 'Export As', group: 'File', enabled: false })],
      'export',
    );

    expect(commandPaletteFooterMeta(matches, 1, 'export', -1)).toEqual({
      resultSummary: '1 result · 1 unavailable',
      runHint: 'Choose a command',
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
      resultSummary: '2 results',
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
      resultSummary: '1 result',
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
      resultSummary: '2 results, 1 unavailable',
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
      '2 results, 1 unavailable',
    );
  });
});

describe('commandPaletteGroupFilterItems', () => {
  it('returns no chips without results', () => {
    expect(commandPaletteGroupFilterItems([], null)).toEqual([]);
  });

  it('builds all and the groups holding two or more results', () => {
    const matches = rankPaletteCommands(
      [
        command({ id: 'look', title: 'Apply Portra Soft Look', group: 'Look Presets' }),
        command({ id: 'look-b', title: 'Apply Vivid Look', group: 'Look Presets' }),
        command({ id: 'style', title: 'Apply Gold Foil FX', group: 'Layer Effects Presets' }),
        command({ id: 'type', title: 'Apply Poster Type Style', group: 'Type Style Presets', enabled: false }),
        command({ id: 'type-b', title: 'Apply Caption Type Style', group: 'Type Style Presets' }),
      ],
      'apply',
    );

    expect(commandPaletteGroupFilterItems(matches, null)).toEqual([
      { active: true, ariaLabel: 'Show all 5 results', count: 5, group: null, label: 'All' },
      {
        active: false,
        ariaLabel: 'Show 2 results in Look Presets',
        count: 2,
        group: 'Look Presets',
        label: 'Look Presets',
      },
      {
        active: false,
        ariaLabel: 'Show 2 results in Type Style Presets',
        count: 2,
        group: 'Type Style Presets',
        label: 'Type Style Presets',
      },
    ]);
  });

  it('returns no chips when fewer than two groups hold two or more results', () => {
    const matches = rankPaletteCommands(
      [
        command({ id: 'look', title: 'Apply Portra Soft Look', group: 'Look Presets' }),
        command({ id: 'look-b', title: 'Apply Vivid Look', group: 'Look Presets' }),
        command({ id: 'style', title: 'Apply Gold Foil FX', group: 'Layer Effects Presets' }),
      ],
      'apply',
    );

    expect(commandPaletteGroupFilterItems(matches, null)).toEqual([]);
  });

  it('marks a requested group chip active and keeps it whatever its count', () => {
    const matches = rankPaletteCommands(
      [
        command({ id: 'look', title: 'Apply Portra Soft Look', group: 'Look Presets' }),
        command({ id: 'type', title: 'Apply Poster Type Style', group: 'Type Style Presets' }),
      ],
      'apply',
    );

    expect(commandPaletteGroupFilterItems(matches, 'Type Style Presets').map((item) => [item.label, item.active])).toEqual([
      ['All', false],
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
    ]);
  });

  it('retains an empty active group so the operator can clear the category filter', () => {
    const matches = rankPaletteCommands([command({ id: 'look', title: 'Apply Portra Soft Look', group: 'Look Presets' })], 'apply');

    expect(commandPaletteGroupFilterItems(matches, 'Missing').map((item) => [item.label, item.active, item.count])).toEqual([
      ['All', false, 1],
      ['Missing', true, 0],
    ]);
  });

  it('offers at most the four largest groups, plus the active one', () => {
    const groups = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
    const matches = rankPaletteCommands(
      groups.flatMap((group, index) => Array.from({ length: index < 5 ? 2 + (index === 4 ? 1 : 0) : 1 }, (_, n) => command({
        id: group.toLowerCase() + n,
        title: 'Match ' + group + ' ' + n.toString(),
        group,
      }))),
      'match',
    );

    expect(commandPaletteGroupFilterItems(matches, null).map((item) => item.label)).toEqual(['All', 'Echo', 'Alpha', 'Bravo', 'Charlie']);
    expect(commandPaletteGroupFilterItems(matches, 'Foxtrot').map((item) => [item.label, item.count])).toEqual([
      ['All', 12], ['Echo', 3], ['Alpha', 2], ['Bravo', 2], ['Charlie', 2], ['Foxtrot', 1],
    ]);
  });
});

describe('commandPalettePaginationMeta', () => {
  it('keeps a row cap presentational and exposes the continuation page', () => {
    expect(commandPalettePaginationMeta(61, 60, 0)).toEqual({
      end: 60,
      page: 0,
      pageCount: 2,
      start: 0,
    });
    expect(commandPalettePaginationMeta(61, 60, 1)).toEqual({
      end: 61,
      page: 1,
      pageCount: 2,
      start: 60,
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

    expect(match ? commandPaletteOptionAriaLabel(match) : '').toBe('Color Picker, Tools, matches eyedropper');
  });

  it('names the whole alias word, never the typed fragment', () => {
    const [match] = rankPaletteCommands(
      [command({ id: 'a', title: 'Handoff Sample', group: 'File', keywords: 'demo export handoff' })],
      'exp',
    );

    expect(match?.matchHint).toEqual({ kind: 'keyword', label: 'exp' });
    expect(match ? commandPaletteKeywordCue(match) : null).toBe('export');
    expect(match ? commandPaletteOptionAriaLabel(match) : '').toBe('Handoff Sample, File, matches export');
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
  it.each(['essentials', 'pro'] as const)('names command search consistently in %s', mode => {
    expect(commandPaletteLauncherMeta(128, 'Cmd+K', mode)).toEqual({
      ...commandSearchLauncherCopy('128 commands', 'Cmd+K'), shortcut: 'Cmd+K',
    });
  });

  it('keeps the count safe when command availability is unknown', () => {
    expect(commandPaletteLauncherMeta(Number.NaN, 'Ctrl+K', 'essentials')).toEqual({
      ...commandSearchLauncherCopy('commands', 'Ctrl+K'), shortcut: 'Ctrl+K',
    });
  });
});

describe('commandPaletteCloseMeta', () => {
  it.each(['essentials', 'pro'] as const)('keeps close copy consistent in %s', mode => {
    expect(commandPaletteCloseMeta(mode)).toEqual(commandSearchCloseCopy('Esc'));
    expect(commandPaletteCloseMeta(mode, 'Escape')).toEqual(commandSearchCloseCopy('Escape'));
  });
});

describe('commandPaletteClearQueryMeta', () => {
  it.each(['essentials', 'pro'] as const)('names the query consistently in %s', mode => {
    expect(commandPaletteClearQueryMeta('   ', mode)).toEqual(commandSearchClearCopy(''));
    expect(commandPaletteClearQueryMeta('  blur  ', mode)).toEqual(commandSearchClearCopy('blur'));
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

  it('retains a focus-owning source command’s close behavior', () => {
    const match = commandPaletteAgentOfferMatch('brighten the photo a little', () => {}, true);

    expect(match.command.managesFocusOnClose).toBe(true);
  });

  it('names the goal verbatim in the subtitle', () => {
    expect(commandPaletteAgentOfferSubtitle('brighten the photo a little')).toBe('“brighten the photo a little”');
  });
});

/**
 * Five of the product's commands are named with a slash, an ampersand or a
 * hyphen, and every one of them is spoken with "and". The palette could not hear
 * it: the keyword arm is all-or-nothing — one query token matching no keyword
 * token drops the command outright — and the title arm is a strict in-order
 * subsequence over the WHOLE query, which no such title can satisfy for a word
 * the title does not contain. So "black and white" returned Set Readable
 * Background first (its title subsequence-matches b-a-ckgrou-n-d) and never
 * surfaced Black & White at all.
 *
 * The fix is curated data, not ranking code, so the contract is asserted on the
 * keywords the palette is actually handed — the curated aliases after
 * `joinCommandKeywords` has de-duplicated them — rather than on the raw table.
 */
describe('plain-English joiner queries', () => {
  const ADJUSTMENTS = ['Black & White', 'Brightness-Contrast', 'Desaturate', 'Hue-Saturation'];
  const FILTERS = ['Pinch / Bulge', 'Gaussian Blur', 'Unsharp Mask'];
  const TOOLS = ['Dodge / Burn', 'Blur / Sharpen', 'Sponge', 'Brush'];
  const COLOR = ['Set Readable Background', 'Set Readable Foreground'];

  const catalog: PaletteCommand[] = [
    ...ADJUSTMENTS.map((title) => command({
      id: `image:${title}`, title, group: 'Image', keywords: mergeCommandKeywords(title),
    })),
    ...FILTERS.map((title) => command({
      id: `filter:${title}`, title, group: 'Filter', keywords: mergeCommandKeywords(title),
    })),
    ...TOOLS.map((title) => command({
      id: `tool:${title}`, title, group: 'Tools', keywords: mergeCommandKeywords(title, 'tool select'),
    })),
    ...COLOR.map((title) => command({
      id: `color:${title}`, title, group: 'Color', keywords: mergeCommandKeywords(title),
    })),
  ];

  const topTitle = (query: string) => rankPaletteCommands(catalog, query)[0]?.command.title;

  it.each([
    ['black and white', 'Black & White'],
    ['brightness and contrast', 'Brightness-Contrast'],
    ['hue and saturation', 'Hue-Saturation'],
    ['pinch and bulge', 'Pinch / Bulge'],
    ['dodge and burn', 'Dodge / Burn'],
    ['blur and sharpen', 'Blur / Sharpen'],
  ])('ranks %s first for the command it names', (query, title) => {
    expect(rankPaletteCommands(catalog, query).length).toBeGreaterThan(0);
    expect(topTitle(query)).toBe(title);
  });

  it('keeps the ampersand and slash spellings working', () => {
    expect(topTitle('black & white')).toBe('Black & White');
    expect(topTitle('dodge / burn')).toBe('Dodge / Burn');
  });

  it('leaves the contrast-accessibility commands to their own words', () => {
    expect(topTitle('readable background color')).toBe('Set Readable Background');
    expect(topTitle('readable text color')).toBe('Set Readable Foreground');
  });
});


/**
 * G14 — the ten queries the matcher was re-measured on, run over the real
 * registered catalog rather than a fixture. These pin the top result, which is
 * what a user sees first and presses Enter on.
 */
describe('rankPaletteCommands over the registered catalog', () => {
  const catalog: PaletteCommand[] = PINNED_EDITOR_COMMANDS.map((pinned) => command({
    id: pinned.id,
    title: pinned.title,
    group: pinned.group,
    keywords: mergeCommandKeywords(pinned.title),
  }));

  it.each([
    ['blur', 'Gaussian Blur'],
    ['crop', 'Crop'],
    ['exp', 'Exposure'],
    ['hue', 'Hue-Saturation'],
    ['curves', 'Curves'],
    ['nl', 'New Layer'],
    ['sharp', 'Sharpen'],
    ['undo', 'Undo'],
    ['text', 'Text'],
  ])('ranks %s first for the query %s', (query, title) => {
    expect(rankPaletteCommands(catalog, query)[0]?.command.title).toBe(title);
  });

  it('keeps New Layer in reach of the prefix "lay"', () => {
    const titles = rankPaletteCommands(catalog, 'lay').slice(0, 8).map((match) => match.command.title);
    expect(titles).toContain('New Layer');
  });

  it.each([
    ['hue', 'Hide Rulers'],
    ['undo', 'Copy Background CSS Token'],
    ['crop', 'Copy LLM Automation Prompt'],
    ['sharp', 'Focus Channels Panel in Pro Workspace'],
  ])('no longer returns %s\'s scattered result %s at all', (query, title) => {
    const titles = rankPaletteCommands(catalog, query, catalog.length).map((match) => match.command.title);
    expect(titles).not.toContain(title);
  });
});


describe('unique command destinations', () => {
  it('combines menu and tool aliases, retaining the first action and both locations', () => {
    const edit = command({ id: 'editor.edit.free-transform', actionKey: 'tool:transform', title: 'Free Transform', group: 'Edit' });
    const tool = command({ id: 'tool:transform', actionKey: 'tool:transform', title: 'Free Transform', group: 'Tools' });
    const source = [edit, tool, command({ id: 'other', title: 'Other', group: 'Tools' })];
    const results = uniquePaletteActions(source);
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ id: edit.id, run: edit.run, menuLocation: 'Edit · Tools' });
    expect(results[0]!.keywords).toContain('Tools');
    expect(resolvePaletteActionIds(results, [tool.id, edit.id])).toEqual([edit.id]);
    expect(commandPaletteRecentCommandItems(results, resolvePaletteActionIds(results, [tool.id]))[0]?.command.id).toBe(edit.id);
    expect(source).toHaveLength(3);
  });
  it('does not combine unrelated actions that happen to have the same title', () => {
    expect(uniquePaletteActions([command({ id: 'a', title: 'Same', group: 'Edit' }), command({ id: 'b', title: 'Same', group: 'Tools' })])).toHaveLength(2);
  });
});

describe('rankPaletteCommands whitespace', () => {
  const layer = [command({ id: 'a', title: 'New Layer', group: 'Layer' })];
  it('treats repeated spaces and tabs in the query as one space', () => {
    for (const query of ['new  layer', 'new\tlayer', '  new \t layer  ']) {
      const top = rankPaletteCommands(layer, query)[0];
      expect(top?.command.id).toBe('a');
      expect(top?.exactTitle).toBe(true);
    }
  });
});
