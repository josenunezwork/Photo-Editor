import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_SAVED_COLORS,
  generatedPaletteCopyMeta,
  generatedPaletteCssTokensMeta,
  generatedPaletteSaveMeta,
  loadSavedColors,
  normalizeSavedColors,
  savedPaletteActionMeta,
  savedPaletteCapacityMeta,
  savedPaletteEmptyState,
  savedColorsWith,
  savedColorsWithMany,
  savedColorsWithout,
  savedPaletteCssTokensMeta,
  savedPaletteCssTokensText,
  sortSavedColorsByHue,
} from './savedColors';

describe('saved colors', () => {
  it('builds actionable empty-palette copy around the active color', () => {
    expect(savedPaletteEmptyState('#ABC')).toEqual({
      body: 'Save your active color or paste copied HEX/CSS colors to build a reusable set of up to 24 colors.',
      pasteLabel: 'Paste HEX/CSS palette',
      previewColor: '#aabbcc',
      saveLabel: 'Save #AABBCC',
      title: 'No saved colors yet',
    });
  });

  it('falls back to black for invalid empty-palette previews', () => {
    expect(savedPaletteEmptyState('not-a-color').previewColor).toBe('#000000');
  });

  it('builds saved-palette clipboard action copy from the color count', () => {
    expect(savedPaletteActionMeta('paste', 0, '#abc', false)).toEqual({
      label: 'Paste HEX/CSS palette from clipboard',
      tooltip: 'Paste copied HEX colors or CSS color tokens into saved colors; keeps newest 24',
    });
    expect(savedPaletteActionMeta('copy', 3, '#abc', false)).toEqual({
      label: 'Copy 3 saved colors',
      tooltip: 'Copy 3 saved colors as HEX values',
    });
    expect(savedPaletteActionMeta('copy', 0, '#abc', false)).toEqual({
      label: 'No saved colors to copy',
      tooltip: 'No saved colors to copy',
    });
  });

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

  it('builds saved-palette active-color action copy', () => {
    expect(savedPaletteActionMeta('save', 4, '#abc', false)).toEqual({
      label: 'Save active color #AABBCC',
      tooltip: 'Save active color #AABBCC to the palette',
    });
    expect(savedPaletteActionMeta('save', 4, '#abc', true)).toEqual({
      label: 'Active color #AABBCC already saved',
      tooltip: 'Active color #AABBCC already saved',
    });
    expect(savedPaletteActionMeta('save', Number.NaN, 'not-a-color', false)).toEqual({
      label: 'Save active color',
      tooltip: 'Save active color to the palette',
    });
    expect(savedPaletteActionMeta('save', MAX_SAVED_COLORS, '#abc', false)).toEqual({
      label: 'Save active color #AABBCC',
      tooltip: 'Save active color #AABBCC; palette is full, so the oldest saved color will be removed',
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

  it('builds generated-palette save action copy', () => {
    expect(generatedPaletteSaveMeta('harmony', 5)).toEqual({
      label: 'Save 5 colors from harmony',
      tooltip: 'Save all 5 colors from harmony to saved colors; keeps newest 24',
    });
    expect(generatedPaletteSaveMeta('tones', 6)).toEqual({
      label: 'Save 6 colors from tints and shades',
      tooltip: 'Save all 6 colors from tints and shades to saved colors; keeps newest 24',
    });
    expect(generatedPaletteSaveMeta('harmony', 0)).toEqual({
      label: 'No harmony colors to save',
      tooltip: 'No harmony colors to save',
    });
  });

  it('builds generated-palette copy action copy', () => {
    expect(generatedPaletteCopyMeta('harmony', 5)).toEqual({
      label: 'Copy 5 colors from harmony',
      tooltip: 'Copy all 5 colors from harmony as HEX values',
    });
    expect(generatedPaletteCopyMeta('tones', 6)).toEqual({
      label: 'Copy 6 colors from tints and shades',
      tooltip: 'Copy all 6 colors from tints and shades as HEX values',
    });
    expect(generatedPaletteCopyMeta('tones', 0)).toEqual({
      label: 'No tints and shades colors to copy',
      tooltip: 'No tints and shades colors to copy',
    });
  });

  it('builds generated-palette CSS token action copy', () => {
    expect(generatedPaletteCssTokensMeta('harmony', 5)).toEqual({
      label: 'Copy 5 colors from harmony as CSS tokens',
      tooltip: 'Copy all 5 colors from harmony as numbered CSS variables',
    });
    expect(generatedPaletteCssTokensMeta('tones', 1)).toEqual({
      label: 'Copy 1 color from tints and shades as CSS tokens',
      tooltip: 'Copy all 1 color from tints and shades as numbered CSS variables',
    });
    expect(generatedPaletteCssTokensMeta('tones', 0)).toEqual({
      label: 'No tints and shades colors for CSS tokens',
      tooltip: 'No tints and shades colors for CSS tokens',
    });
  });

  it('builds saved-palette CSS token action copy', () => {
    expect(savedPaletteCssTokensMeta(3)).toEqual({
      label: 'Copy 3 saved colors as CSS tokens',
      tooltip: 'Copy 3 saved colors as numbered CSS variables',
    });
    expect(savedPaletteCssTokensMeta(0)).toEqual({
      label: 'No saved colors for CSS tokens',
      tooltip: 'No saved colors for CSS tokens',
    });
  });

  it('normalizes, dedupes, and caps saved colors', () => {
    const colors = ['#ABC', '#aabbcc', '123456', 'not-a-color'];

    expect(normalizeSavedColors(colors)).toEqual(['#aabbcc', '#123456']);
  });

  it('formats saved colors as numbered CSS palette tokens', () => {
    expect(savedPaletteCssTokensText(['#ABC', '#123456', 'not-a-color', '#abc'])).toBe(
      [
        ':root {',
        '  --gimpshop-palette-01: #AABBCC;',
        '  --gimpshop-palette-02: #123456;',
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
