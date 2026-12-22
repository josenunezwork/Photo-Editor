import { describe, expect, it } from 'vitest';

import { TEXT_FONT_OPTIONS } from './textOptions';
import {
  getTextStylePreset,
  loadCustomTextStylePresets,
  persistCustomTextStylePresets,
  TEXT_STYLE_PRESETS,
  type TextStylePreset,
  textStylePresetButtonMeta,
} from './textStylePresets';
import {
  countTextStylePresets,
  filterTextStylePresets,
  textStylePatchMatchesToolOptions,
  textStylePatchToToolOptions,
  textStylePresetSearchEmptyState,
} from './textStylePicker';

function createStorageMock(getItem: (key: string) => string | null, setItem: (key: string, value: string) => void): Storage {
  return {
    clear: () => undefined,
    getItem,
    key: () => null,
    length: 0,
    removeItem: () => undefined,
    setItem,
  };
}

function withStorageMock(storage: Storage, run: () => void): void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: storage,
  });

  try {
    run();
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, 'localStorage', previous);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
}

describe('TEXT_STYLE_PRESETS', () => {
  it('uses unique ids and valid text style values', () => {
    const ids = new Set(TEXT_STYLE_PRESETS.map((preset) => preset.id));
    const fontFamilies = new Set(TEXT_FONT_OPTIONS.map((option) => option.value));

    expect(ids.size).toBe(TEXT_STYLE_PRESETS.length);
    expect(TEXT_STYLE_PRESETS.length).toBeGreaterThanOrEqual(6);

    for (const preset of TEXT_STYLE_PRESETS) {
      expect(preset.id).toMatch(/^text-/);
      expect(preset.label.trim()).toBe(preset.label);
      expect(fontFamilies.has(preset.patch.fontFamily)).toBe(true);
      expect(['left', 'center', 'right']).toContain(preset.patch.align);
      expect(preset.patch.fontSize).toBeGreaterThanOrEqual(6);
      expect(preset.patch.fontSize).toBeLessThanOrEqual(400);
      expect(preset.patch.letterSpacing).toBeGreaterThanOrEqual(-20);
      expect(preset.patch.letterSpacing).toBeLessThanOrEqual(80);
      expect(preset.patch.lineHeight).toBeGreaterThanOrEqual(0.5);
      expect(preset.patch.lineHeight).toBeLessThanOrEqual(3);
      expect(preset.patch.color).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('finds presets by id', () => {
    expect(getTextStylePreset('text-hero')?.label).toBe('Hero');
    expect(getTextStylePreset('missing')).toBeUndefined();
  });

  it('counts built-in and custom type styles together', () => {
    expect(countTextStylePresets([])).toBe(TEXT_STYLE_PRESETS.length);
    expect(countTextStylePresets([
      {
        id: 'custom-1',
        label: 'Custom',
        patch: TEXT_STYLE_PRESETS[0].patch,
      },
    ])).toBe(TEXT_STYLE_PRESETS.length + 1);
  });

  it('filters Type Styles by label and typography traits', () => {
    expect(filterTextStylePresets(TEXT_STYLE_PRESETS, 'poster').map((preset) => preset.label)).toEqual(['Poster']);
    expect(filterTextStylePresets(TEXT_STYLE_PRESETS, 'display').map((preset) => preset.label)).toEqual(['Poster']);
    expect(filterTextStylePresets(TEXT_STYLE_PRESETS, 'italic').map((preset) => preset.label)).toEqual(['Editorial']);
    expect(filterTextStylePresets(TEXT_STYLE_PRESETS, 'center').map((preset) => preset.label)).toEqual(['Poster']);
    expect(filterTextStylePresets(TEXT_STYLE_PRESETS, 'track 1').map((preset) => preset.label)).toEqual(['Mono Label']);
  });

  it('filters custom Type Styles and returns defensive blank-search lists', () => {
    const custom: TextStylePreset[] = [
      {
        id: 'custom-deck-label',
        label: 'Deck Label',
        patch: {
          align: 'right',
          bold: true,
          color: '#abcdef',
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 28,
          italic: false,
          letterSpacing: 2,
          lineHeight: 1.1,
        },
      },
    ];

    const blank = filterTextStylePresets(custom, '   ');
    expect(blank).toEqual(custom);
    expect(blank).not.toBe(custom);
    expect(filterTextStylePresets(custom, '#ABCDEF').map((preset) => preset.label)).toEqual(['Deck Label']);
    expect(filterTextStylePresets(custom, 'right').map((preset) => preset.label)).toEqual(['Deck Label']);
  });

  it('builds an actionable Type Style empty state for active searches', () => {
    expect(textStylePresetSearchEmptyState('   ')).toBeNull();
    expect(textStylePresetSearchEmptyState('  script  ')).toEqual({
      actionLabel: 'Clear Search',
      body: 'No Type Styles match “script”. Clear Search to show every Type Style.',
      title: 'No matching Type Styles',
    });
  });

  it('describes Type Style buttons with typography summaries', () => {
    const poster = getTextStylePreset('text-poster');
    if (!poster) {
      throw new Error('Expected text-poster preset');
    }

    expect(textStylePresetButtonMeta(poster)).toEqual({
      ariaLabel: 'Apply Poster Type Style - Display, 96 px Bold, Center, Line 0.95, Track 0, #F8FAFC',
      tooltip: 'Apply Poster: Display, 96 px Bold, Center, Line 0.95, Track 0, #F8FAFC',
    });
  });

  it('prefers numeric fontWeight over bold in Type Style labels and search terms', () => {
    const captionPatch = TEXT_STYLE_PRESETS[3]!.patch;

    const heavyMeta = textStylePresetButtonMeta({
      label: 'X',
      patch: { ...captionPatch, bold: false, fontWeight: 800 },
    });
    expect(heavyMeta.tooltip).toContain('24 px 800');
    expect(heavyMeta.tooltip).not.toContain('Regular');
    expect(heavyMeta.ariaLabel).toContain('24 px 800');
    expect(heavyMeta.ariaLabel).not.toContain('Regular');

    const heavyItalicMeta = textStylePresetButtonMeta({
      label: 'X',
      patch: { ...captionPatch, bold: false, fontWeight: 800, italic: true },
    });
    expect(heavyItalicMeta.tooltip).toContain('24 px 800 italic');
    expect(heavyItalicMeta.tooltip).not.toContain('Regular');

    const lightMeta = textStylePresetButtonMeta({
      label: 'X',
      patch: { ...captionPatch, bold: true, fontWeight: 300 },
    });
    expect(lightMeta.tooltip).toContain('24 px 300');
    expect(lightMeta.tooltip).not.toContain('Bold');
    expect(lightMeta.ariaLabel).toContain('24 px 300');
    expect(lightMeta.ariaLabel).not.toContain('Bold');

    const lightItalicMeta = textStylePresetButtonMeta({
      label: 'X',
      patch: { ...captionPatch, bold: true, fontWeight: 300, italic: true },
    });
    expect(lightItalicMeta.tooltip).toContain('24 px 300 italic');
    expect(lightItalicMeta.tooltip).not.toContain('Bold');

    const explicitBoldMeta = textStylePresetButtonMeta({
      label: 'X',
      patch: { ...captionPatch, bold: false, fontWeight: 700 },
    });
    expect(explicitBoldMeta.tooltip).toContain('24 px Bold');
    expect(explicitBoldMeta.tooltip).not.toContain('Regular');
    expect(explicitBoldMeta.tooltip).not.toContain('700');

    const explicitRegularMeta = textStylePresetButtonMeta({
      label: 'X',
      patch: { ...captionPatch, bold: true, fontWeight: 400 },
    });
    expect(explicitRegularMeta.tooltip).toContain('24 px Regular');
    expect(explicitRegularMeta.tooltip).not.toContain('Bold');
    expect(explicitRegularMeta.tooltip).not.toContain('400');

    const explicitItalicMeta = textStylePresetButtonMeta({
      label: 'X',
      patch: { ...captionPatch, bold: true, fontWeight: 400, italic: true },
    });
    expect(explicitItalicMeta.tooltip).toContain('24 px Italic');
    expect(explicitItalicMeta.tooltip).not.toContain('Bold');

    const nonFiniteMeta = textStylePresetButtonMeta({
      label: 'X',
      patch: { ...captionPatch, bold: true, fontWeight: Number.NaN },
    });
    expect(nonFiniteMeta.tooltip).toContain('24 px Bold');

    const roundedClampedMeta = textStylePresetButtonMeta({
      label: 'X',
      patch: { ...captionPatch, bold: false, fontWeight: 650.4 },
    });
    expect(roundedClampedMeta.tooltip).toContain('24 px 650');

    const clampedHighMeta = textStylePresetButtonMeta({
      label: 'X',
      patch: { ...captionPatch, bold: false, fontWeight: 1200 },
    });
    expect(clampedHighMeta.tooltip).toContain('24 px 1000');

    const customPresets: TextStylePreset[] = [
      { id: 'c-heavy', label: 'Heavy', patch: { ...captionPatch, bold: false, fontWeight: 800 } },
      { id: 'c-semi', label: 'Semibold', patch: { ...captionPatch, bold: false, fontWeight: 600, italic: true } },
      { id: 'c-light', label: 'Light', patch: { ...captionPatch, bold: true, fontWeight: 300 } },
      { id: 'c-reg', label: 'Regular Override', patch: { ...captionPatch, bold: true, fontWeight: 400 } },
    ];
    expect(filterTextStylePresets(customPresets, '800').map((preset) => preset.label)).toEqual(['Heavy']);
    expect(filterTextStylePresets(customPresets, '300').map((preset) => preset.label)).toEqual(['Light']);
    expect(filterTextStylePresets(customPresets, 'bold').map((preset) => preset.label)).toEqual(['Heavy', 'Semibold']);
    expect(filterTextStylePresets(customPresets, 'regular').map((preset) => preset.label)).toEqual(['Regular Override']);
  });

  it('maps type style patches to text tool insertion options', () => {
    const preset = getTextStylePreset('text-poster');

    if (!preset) {
      throw new Error('Expected text-poster preset');
    }

    expect(textStylePatchToToolOptions(preset.patch)).toEqual({
      textAlign: 'center',
      textBold: true,
      textFontFamily: preset.patch.fontFamily,
      textFontSize: 96,
      textItalic: false,
      textLetterSpacing: 0,
      textLineHeight: 0.95,
    });

    const heavyPatch = { ...TEXT_STYLE_PRESETS[3]!.patch, bold: false, fontWeight: 800 };
    const heavyOptions = textStylePatchToToolOptions(heavyPatch);
    expect(heavyOptions.textBold).toBe(true);
    expect(textStylePatchMatchesToolOptions(heavyPatch, heavyOptions, heavyPatch.color)).toBe(true);
    expect(textStylePatchMatchesToolOptions(heavyPatch, { ...heavyOptions, textBold: false }, heavyPatch.color)).toBe(false);

    const lightPatch = { ...TEXT_STYLE_PRESETS[3]!.patch, bold: true, fontWeight: 300 };
    const lightOptions = textStylePatchToToolOptions(lightPatch);
    expect(lightOptions.textBold).toBe(false);
    expect(textStylePatchMatchesToolOptions(lightPatch, lightOptions, lightPatch.color)).toBe(true);
    expect(textStylePatchMatchesToolOptions(lightPatch, { ...lightOptions, textBold: true }, lightPatch.color)).toBe(false);
  });

  it('matches text tool insertion options only while typography and color stay aligned', () => {
    const preset = getTextStylePreset('text-poster');

    if (!preset) {
      throw new Error('Expected text-poster preset');
    }

    const options = textStylePatchToToolOptions(preset.patch);
    expect(textStylePatchMatchesToolOptions(preset.patch, options, '#F8FAFC')).toBe(true);
    expect(textStylePatchMatchesToolOptions(preset.patch, { ...options, textFontSize: 95 }, '#f8fafc')).toBe(false);
    expect(textStylePatchMatchesToolOptions(preset.patch, options, '#ffffff')).toBe(false);
  });
});

describe('custom text style presets', () => {
  it('loads valid saved presets and skips malformed entries', () => {
    const stored: unknown[] = [
      {
        id: 'custom-1',
        label: 'Deck Label',
        patch: {
          align: 'right',
          bold: false,
          color: '#abcdef',
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 32,
          italic: true,
          letterSpacing: 1.5,
          lineHeight: 1.2,
        },
      },
      { id: 'broken', label: 'Broken', patch: { align: 'middle' } },
      null,
    ];
    withStorageMock(createStorageMock(() => JSON.stringify(stored), () => undefined), () => {
      expect(loadCustomTextStylePresets()).toEqual([stored[0]]);
    });
  });

  it('persists custom presets when storage is available', () => {
    const writes: string[] = [];
    const preset: TextStylePreset = {
      id: 'custom-1',
      label: 'Deck Label',
      patch: {
        align: 'left',
        bold: true,
        color: '#ffffff',
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 28,
        italic: false,
        letterSpacing: 0,
        lineHeight: 1.1,
      },
    };

    withStorageMock(
      createStorageMock(
        () => null,
        (_key: string, value: string) => {
        writes.push(value);
        },
      ),
      () => persistCustomTextStylePresets([preset]),
    );

    expect(JSON.parse(writes[0] ?? '[]')).toEqual([preset]);
  });
});
