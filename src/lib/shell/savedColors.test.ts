import { afterEach, describe, expect, it, vi } from 'vitest';

import { APP_SLUG } from '@/lib/brand';
import {
  loadSavedColors,
  MAX_SAVED_COLORS,
  normalizeSavedColors,
  savedColorsMoved,
  savedColorsWith,
  savedColorsWithMany,
  savedColorsWithout,
  savedPaletteCssTokensText,
  sortSavedColorsByHue,
} from './savedColors';
import { savedPaletteActionMeta, savedPaletteCapacityMeta } from './savedPaletteCopy';

describe('saved colors', () => {

  it('builds saved-palette management action copy with disabled reasons', () => {
    expect(savedPaletteActionMeta('clear', 1, '#abc', false)).toEqual({
      label: 'Clear 1 saved color',
      tooltip: 'Clear 1 saved color from the palette',
    });
    expect(savedPaletteActionMeta('clear', 0, '#abc', false)).toEqual({
      label: 'No saved colors to clear',
      tooltip: 'No saved colors to clear',
    });
    expect(savedPaletteActionMeta('sort', 1, '#abc', false)).toEqual({
      label: 'Need at least 2 saved colors to sort by hue',
      tooltip: 'Need at least 2 saved colors to sort by hue',
    });
    expect(savedPaletteActionMeta('sort', 4, '#abc', false)).toEqual({
      label: 'Sort 4 saved colors by hue',
      tooltip: 'Sort 4 saved colors by hue, then neutrals light to dark',
    });
  });

  it('summarizes saved-palette capacity and full behavior', () => {
    expect(savedPaletteCapacityMeta(0)).toEqual({
      full: false,
      label: '0/24',
      tooltip: 'No saved colors yet. Palette can hold up to 24 colors.',
    });
    expect(savedPaletteCapacityMeta(23)).toEqual({
      full: false,
      label: '23/24',
      tooltip: '1 saved color slot remaining.',
    });
    expect(savedPaletteCapacityMeta(24)).toEqual({
      full: true,
      label: '24/24',
      tooltip: 'Saved palette full. Saving a new color removes the oldest saved color.',
    });
    expect(savedPaletteCapacityMeta(Number.NaN)).toMatchObject({ full: false, label: '0/24' });
  });

  it('normalizes, dedupes, and caps saved colors', () => {
    const colors = ['#ABC', '#aabbcc', '123456', 'not-a-color'];

    expect(normalizeSavedColors(colors)).toEqual(['#aabbcc', '#123456']);
  });

  it('formats saved colors as numbered CSS palette tokens', () => {
    expect(savedPaletteCssTokensText(['#ABC', '#123456', 'not-a-color', '#abc'])).toBe(
      [
        ':root {',
        `  --${APP_SLUG}-palette-01: #AABBCC;`,
        `  --${APP_SLUG}-palette-02: #123456;`,
        '}',
      ].join('\n'),
    );
  });

  it('adds colors newest-first and moves existing colors to the front', () => {
    const colors = savedColorsWith(['#112233', '#445566'], '#445566');

    expect(colors).toEqual(['#445566', '#112233']);
  });

  it('ignores invalid saved-color additions without mutating existing entries', () => {
    const colors = ['#112233'];

    expect(savedColorsWith(colors, 'not-a-color')).toEqual(['#112233']);
  });

  it('imports multiple colors in source order and moves existing matches forward', () => {
    expect(savedColorsWithMany(
      ['#112233', '#445566', '#778899'],
      ['#ABC', '#445566', '#abc', 'not-a-color'],
    )).toEqual(['#aabbcc', '#445566', '#112233', '#778899']);
  });

  it('caps saved colors at the palette limit', () => {
    let colors: string[] = [];

    for (let index = 0; index < MAX_SAVED_COLORS + 2; index += 1) {
      colors = savedColorsWith(colors, '#0000' + index.toString(16).padStart(2, '0'));
    }

    expect(colors).toHaveLength(MAX_SAVED_COLORS);
    expect(colors[0]).toBe('#000019');
    expect(colors[MAX_SAVED_COLORS - 1]).toBe('#000002');
  });

  it('removes saved colors by normalized hex value', () => {
    expect(savedColorsWithout(['#112233', '#aabbcc'], '#ABC')).toEqual(['#112233']);
    expect(savedColorsWithout(['#112233'], 'not-a-color')).toEqual(['#112233']);
  });

  it('sorts chromatic saved colors by hue, then neutrals light to dark', () => {
    expect(sortSavedColorsByHue([
      '#808080',
      '#0000ff',
      '#000000',
      '#00ff00',
      '#ffffff',
      '#ff0000',
      '#ffff00',
      '#0f0',
      'not-a-color',
    ])).toEqual([
      '#ff0000',
      '#ffff00',
      '#00ff00',
      '#0000ff',
      '#ffffff',
      '#808080',
      '#000000',
    ]);
  });
});

describe('saved colors storage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads an empty palette when the browser blocks storage access', () => {
    // A sandboxed frame or blocked site data throws from the `localStorage` getter itself; the
    // palette loads while the editor store is created, so a throw here stops the editor opening.
    const blocked = {};
    Object.defineProperty(blocked, 'localStorage', { get: () => { throw new DOMException('denied', 'SecurityError'); } });
    vi.stubGlobal('window', blocked);

    expect(loadSavedColors()).toEqual([]);
  });
});

describe('savedColorsMoved', () => {
  it('moves one color and keeps the rest in order', () => {
    const colors = ['#111111', '#222222', '#333333'];
    expect(savedColorsMoved(colors, '#111111', 2)).toEqual(['#222222', '#333333', '#111111']);
    expect(savedColorsMoved(colors, '#333333', 0)).toEqual(['#333333', '#111111', '#222222']);
    expect(savedColorsMoved(colors, '#222222', 99)).toEqual(['#111111', '#333333', '#222222']);
    expect(savedColorsMoved(colors, '#444444', 0)).toEqual(colors);
  });

  it.each([
    { list: 'saved colors', key: 'gimpshop.savedColors.v1', rows: ['#111111', '#222222', '#333333'], open: async () => {
      const { loadSavedColors: load, persistSavedColors: persist } = await import('./savedColors');
      return { load, persist };
    } },
    { list: 'pinned commands', key: 'gimpshop.favoriteCommands.v1', rows: ['editor.a', 'editor.b', 'editor.c'], open: async () => {
      const { loadFavoriteCommands: load, persistFavoriteCommands: persist } = await import('./favoriteCommands');
      return { load, persist };
    } },
  ])('keeps $list only a newer version can read, and those another window stored meanwhile', async ({ key, rows, open }) => {
    const stored = new Map<string, string>();
    vi.stubGlobal('window', { localStorage: { getItem: (name: string) => stored.get(name) ?? null, setItem: (name: string, value: string) => stored.set(name, value) } });
    const [first, second, third] = rows as [string, string, string];
    const newer = { future: [1, 2] };
    stored.set(key, JSON.stringify([newer, first]));
    vi.resetModules();
    const here = await open();
    vi.resetModules();
    const otherWindow = await open();
    expect([here.load(), otherWindow.load()]).toEqual([[first], [first]]);

    otherWindow.persist([second, first]);
    here.persist([third, first]);
    expect(JSON.parse(stored.get(key)!)).toEqual([second, third, first, newer]);
    here.persist([third]);
    expect(JSON.parse(stored.get(key)!)).toEqual([second, third, newer]);

    const envelope = JSON.stringify({ version: 2, items: [first] });
    stored.set(key, envelope);
    try { here.persist([first]); } catch { /* Saved colors report the refused save; pins are best effort. */ }
    expect(stored.get(key)).toBe(envelope);
  });
});
