import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { commandAliasKeywords } from './commandAliases';
import type { PaletteCommand } from './commandPalette';
import { commandPaletteDisplayTitle } from './commandPaletteCopy';
import { commandPaletteHomeSection, searchPaletteCommands } from './commandPaletteSearch';

interface PinnedItem { label: string; commandId?: string; menuOnly?: boolean; children?: PinnedItem[] }
interface PinnedSurface { surface: string; menus: Array<{ label: string; items: PinnedItem[]; paletteOnly?: PinnedItem[] }> }

/** The real Pro menu tree plus a few tools, with their aliases, as MenuBar hands them to the palette. */
function corpus(): PaletteCommand[] {
  const pin = JSON.parse(readFileSync(resolve(process.cwd(), 'src/ui/layout/MenuBar.menuTreePin.json'), 'utf8')) as PinnedSurface[];
  const commands = new Map<string, PaletteCommand>();
  const add = (id: string, title: string, group: string, base = '') => {
    if (!commands.has(id)) commands.set(id, { id, title, group, keywords: `${base} ${commandAliasKeywords(title) ?? ''}`.trim(), enabled: true, run: () => {} });
  };
  const visit = (group: string, items: readonly PinnedItem[]) => {
    for (const item of items) {
      if (item.label === '-' || item.menuOnly) continue;
      if (item.children) { visit(group, item.children); continue; }
      const title = item.label.replace(/^✓\s*/u, '').replace(/…$/u, '').trim();
      add(item.commandId ?? `human:${group}:${title}`, title, group);
    }
  };
  for (const menu of pin.find((entry) => entry.surface === 'pro-with-document')!.menus) {
    visit(menu.label, menu.items);
    visit(menu.label, menu.paletteOnly ?? []);
  }
  for (const title of ['Text', 'Brush', 'Healing Brush', 'Crop', 'Hand']) add('tool:' + title, title, 'Tools', 'tool select');
  return [...commands.values()];
}

const commands = corpus();
const search = (query: string) => searchPaletteCommands(commands, query, [], commandPaletteDisplayTitle);
const titles = (query: string) => search(query).matches.map((match) => `${match.command.group} > ${commandPaletteDisplayTitle(match.command)}`);

describe('searchPaletteCommands', () => {
  it.each([
    ['blur gaussian', 'Filter > Gaussian Blur'],
    ['filter blur', 'Filter > Gaussian Blur'],
    ['text tool', 'Tools > Text'],
    ['brush tool', 'Tools > Brush'],
    ['crop tool', 'Tools > Crop'],
    ['layer new', 'Layer > New Layer'],
    ['red eye', 'Edit > Remove Red-eye'],
    ['invert selection', 'Select > Invert'],
    ['select sky', 'Select > Sky'],
    ['resize canvas', 'Image > Canvas Size'],
    ['colour balance', 'Image > Color Balance'],
  ])('finds "%s" whatever the word order, menu word or spelling: %s first', (query, first) => {
    expect(titles(query)[0]).toBe(first);
  });

  it('lights every typed word in the title it found', () => {
    const [match] = search('blur gaussian').matches;
    expect(match!.ranges).toEqual([[0, 8], [9, 13]]);
  });

  it('lights the typed word in the title instead of citing it as an alias', () => {
    const [first] = search('blur').matches;
    expect(first!.command.title).toBe('Gaussian Blur');
    expect(first!.ranges).toEqual([[9, 13]]);
    expect(first!.matchHint).toBeUndefined();
    expect(search('resize').matches[0]!.matchHint).toEqual({ kind: 'keyword', label: 'resize' });
  });

  it('keeps the curated order for "mask"', () => {
    expect(titles('mask').slice(0, 5)).toEqual(['Layer > Add Mask', 'Layer > Hide All', 'Layer > Reveal Selection', 'Layer > Hide Selection', 'Layer > Show Mask Alone']);
  });

  it('puts a whole-word title before one the word only starts', () => {
    // The menu lists only the dialog row of Select Object, so the pair is written out here.
    const pair = ['Selective Color', 'Select Object'].map((title): PaletteCommand => ({ id: title, title, group: 'Select', keywords: '', enabled: true, run: () => {} }));
    const found = searchPaletteCommands(pair, 'select', [], commandPaletteDisplayTitle).matches;
    expect(found.map((match) => match.command.title)).toEqual(['Select Object', 'Selective Color']);
  });

  it.each([
    ['gausian blur', 'gaussian blur', 'Filter > Gaussian Blur'],
    ['brigtness', 'brightness', 'Image > Brightness-Contrast'],
    ['levles', 'levels', 'Image > Levels'],
    ['duplciate layer', 'duplicate layer', 'Layer > Duplicate Layer'],
  ])('reads the slip "%s" as "%s"', (query, corrected, first) => {
    expect(search(query).correctedQuery).toBe(corrected);
    expect(titles(query)[0]).toBe(first);
  });

  it('corrects nothing that already matches, is too short to guess, or is another form of a word', () => {
    for (const query of ['blur', 'gaus', 'zzz', 'darker', 'sharper', 'zzzz qqqq']) expect(search(query).correctedQuery, query).toBeNull();
    expect(titles('darker')).toEqual([]);
  });

  it('needs every word: a request no command spells still finds nothing, so Ask can take it', () => {
    expect(titles('make it warmer')).toEqual([]);
    expect(titles('gaussian elephant')).toEqual([]);
  });

  it('keeps an exact title first and finds each command by its own title', () => {
    const missed = commands.filter((command) => (
      commandPaletteDisplayTitle(search(command.title).matches[0]!.command).toLowerCase() !== commandPaletteDisplayTitle(command).toLowerCase()
    ));
    expect(missed.map((command) => command.title)).toEqual([]);
  });

  it('lists each menu once with nothing typed, recents first and unavailable commands last', () => {
    const row = (id: string, group: string, enabled = true): PaletteCommand => ({ id, title: id, group, enabled, run: () => {} });
    const home = searchPaletteCommands([row('a', 'File'), row('dead', 'File', false), row('b', 'View'), row('c', 'File'), row('d', 'Help')], '', ['d'], commandPaletteDisplayTitle);
    expect(home.matches.map((match) => [match.command.id, commandPaletteHomeSection(match)])).toEqual([
      ['d', null], ['a', 'File'], ['c', 'File'], ['b', 'View'], ['dead', 'Unavailable'],
    ]);
  });

  it('returns every command, runnable first, when nothing is typed', () => {
    const list = [{ ...commands[0]!, enabled: false }, commands[1]!];
    expect(searchPaletteCommands(list, '  ', [], commandPaletteDisplayTitle).matches.map((match) => match.command.id)).toEqual([list[1]!.id, list[0]!.id]);
  });

  describe('order', () => {
    const row = (title: string, over: Partial<PaletteCommand> = {}): PaletteCommand => ({ id: title, title, group: 'Edit', keywords: '', enabled: true, run: () => {}, ...over });
    const order = (list: readonly PaletteCommand[], query: string, recent: readonly string[] = []) => (
      searchPaletteCommands(list, query, recent, (command) => command.title).matches.map((match) => match.command.title));

    it('puts label and alias before prefix, word start, substring and scattered letters, whatever the menu order', () => {
      const list = [
        row('Go Raise Integer Ditto'), row('Overgrids'), row('Show Gridiron'), row('Show Grid'), row('Gridiron'), row('Grid Color'),
        row('Snap Lines', { shortcut: 'G' }), row('Hide Pixel Grid', { group: 'View' }), row('Grid'),
      ];
      expect(order(list, 'grid')).toEqual([
        'Grid', 'Hide Pixel Grid', 'Grid Color', 'Gridiron', 'Show Grid', 'Show Gridiron', 'Overgrids', 'Go Raise Integer Ditto',
      ]);
    });

    it('puts a command that runs now before an unavailable one that matches the same way, and no further', () => {
      expect(order([row('Blur Edges', { enabled: false }), row('Blur Whole Photo')], 'blur')).toEqual(['Blur Whole Photo', 'Blur Edges']);
      expect(order([row('Soft Sepia'), row('Sepia', { enabled: false })], 'sepia')).toEqual(['Sepia', 'Soft Sepia']);
    });

    it('lets recent use break a tie and never lift a weaker match', () => {
      const list = [row('Paste Photo'), row('Paste Mask'), row('Auto Paste')];
      expect(order(list, 'paste')).toEqual(['Paste Photo', 'Paste Mask', 'Auto Paste']);
      expect(order(list, 'paste', ['Auto Paste', 'Paste Mask'])).toEqual(['Paste Mask', 'Paste Photo', 'Auto Paste']);
    });

    it('reads half of a paired label as its name, and only a true pair', () => {
      expect(order([row('Auto Contrast'), row('Brightness-Contrast')], 'contrast')[0]).toBe('Brightness-Contrast');
      expect(order([row('Edge-Preserving Smooth'), row('Edge Map')], 'edge')[0]).toBe('Edge Map');
    });

    it('sees a new list of commands at once', () => {
      expect(order([row('First Grid')], 'grid')).toEqual(['First Grid']);
      expect(order([row('Second Grid')], 'grid')).toEqual(['Second Grid']);
    });
  });
});
