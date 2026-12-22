import { describe, expect, it } from 'vitest';

import { TEXT_FONT_OPTIONS } from '@/lib/text/textOptions';
import {
  FALLBACK_FONT_CATALOG,
  buildFontCatalog,
  discoverLocalFonts,
  filterFontCatalog,
  fontBrowserListKeyboardAction,
  groupFontCatalog,
  localFontAccessCapability,
  localFontCssFamily,
  primaryFontFamily,
  type LocalFontAccessHost,
} from './fontCatalog';

describe('fallback font catalog', () => {
  it('keeps every existing text option available with a unique CSS value', () => {
    const values = FALLBACK_FONT_CATALOG.map((entry) => entry.value);

    expect(new Set(values).size).toBe(values.length);
    expect(FALLBACK_FONT_CATALOG.length).toBeGreaterThanOrEqual(12);

    for (const option of TEXT_FONT_OPTIONS) {
      expect(values).toContain(option.value);
    }
  });

  it('uses complete CSS fallback stacks for every curated entry', () => {
    for (const entry of FALLBACK_FONT_CATALOG) {
      expect(entry.value).toContain(',');
      expect(entry.family.trim()).toBe(entry.family);
      expect(entry.label.trim()).toBe(entry.label);
      expect(entry.source).toBe('fallback');
    }
  });
});

describe('font CSS values', () => {
  it('quotes and escapes Local Font Access family names safely', () => {
    expect(localFontCssFamily('Studio "Wide" \\ Pro')).toBe('"Studio \\"Wide\\" \\\\ Pro", sans-serif');
    expect(localFontCssFamily('Courier Prime')).toBe('"Courier Prime", monospace');
    expect(localFontCssFamily('  Georgia Pro  ')).toBe('"Georgia Pro", serif');
    expect(localFontCssFamily('</style><script>alert(1)</script>')).toBe(
      '"\\3c /style>\\3c script>alert(1)\\3c /script>", sans-serif',
    );
    expect(localFontCssFamily('</style><script>alert(1)</script>')).not.toContain('</style>');
  });

  it('extracts primary family names from quoted and unquoted CSS stacks', () => {
    expect(primaryFontFamily('Inter, system-ui, sans-serif')).toBe('Inter');
    expect(primaryFontFamily('"A, Display", fantasy')).toBe('A, Display');
    expect(primaryFontFamily('"Studio \\"Wide\\"", sans-serif')).toBe('Studio "Wide"');
    expect(primaryFontFamily(localFontCssFamily('AC/DC Sans'))).toBe('AC/DC Sans');
    expect(primaryFontFamily('   ')).toBe('Custom font');
  });
});

describe('buildFontCatalog', () => {
  it('collapses local faces by family and exposes style metadata for search', () => {
    const catalog = buildFontCatalog([
      { family: 'Acme Sans', fullName: 'Acme Sans Regular', postscriptName: 'AcmeSans-Regular', style: 'Regular' },
      { family: 'acme sans', fullName: 'Acme Sans Bold Italic', postscriptName: 'AcmeSans-BoldItalic', style: 'Bold Italic' },
      { family: 'Mono Lisa', style: 'Regular' },
    ]);
    const acme = catalog.find((entry) => entry.family === 'Acme Sans');

    expect(acme).toMatchObject({
      availableLocally: true,
      faceCount: 2,
      group: 'local',
      source: 'local',
      styles: ['Regular', 'Bold Italic'],
      value: '"Acme Sans", sans-serif',
    });
    expect(catalog.filter((entry) => entry.family.toLocaleLowerCase() === 'acme sans')).toHaveLength(1);
    expect(filterFontCatalog(catalog, 'bold italic local').map((entry) => entry.family)).toContain('Acme Sans');
    expect(catalog.find((entry) => entry.family === 'Mono Lisa')?.value).toBe('"Mono Lisa", monospace');
  });

  it('marks curated families as locally available instead of duplicating them', () => {
    const catalog = buildFontCatalog([
      { family: 'Inter', style: 'Regular' },
      { family: 'Inter', style: 'Bold' },
    ]);
    const inter = catalog.filter((entry) => entry.family === 'Inter');

    expect(inter).toHaveLength(1);
    expect(inter[0]).toMatchObject({
      availableLocally: true,
      faceCount: 2,
      group: 'recommended',
      source: 'fallback',
      styles: ['Regular', 'Bold'],
    });
  });

  it('preserves an unknown document font value as the selected current entry', () => {
    const value = '"Client Brand", Futura, sans-serif';
    const catalog = buildFontCatalog([], value);

    expect(catalog[0]).toMatchObject({
      family: 'Client Brand',
      group: 'current',
      label: 'Client Brand',
      source: 'current',
      value,
    });
  });

  it('ignores malformed local metadata without losing fallback choices', () => {
    const faces = [
      { family: '' },
      { family: ' \n ' },
      { family: 'Valid Family', fullName: '\u0000Valid\u0007 Regular', style: ' Regular  ' },
    ];
    const catalog = buildFontCatalog(faces);

    expect(catalog).toHaveLength(FALLBACK_FONT_CATALOG.length + 1);
    expect(catalog.find((entry) => entry.family === 'Valid Family')?.keywords).toContain('Valid Regular');
  });
});

describe('font search and grouping', () => {
  it('matches multiple normalized tokens across label, group, and metadata', () => {
    const catalog = buildFontCatalog([
      { family: 'Élan Studio', fullName: 'Élan Studio Condensed', style: 'Semi Bold' },
    ]);

    expect(filterFontCatalog(catalog, 'elan condensed').map((entry) => entry.family)).toEqual(['Élan Studio']);
    expect(filterFontCatalog(catalog, 'serif book').every((entry) => entry.group === 'serif')).toBe(true);
    expect(filterFontCatalog(catalog, 'no-font-like-this')).toEqual([]);
  });

  it('returns defensive blank-search entries and stable non-empty groups', () => {
    const catalog = buildFontCatalog([{ family: 'Zeta Local', style: 'Regular' }]);
    const blank = filterFontCatalog(catalog, '  ');
    const groups = groupFontCatalog(blank);

    expect(blank).toEqual(catalog);
    expect(blank).not.toBe(catalog);
    expect(blank[0]).not.toBe(catalog[0]);
    expect(groups.map((group) => group.id)).toEqual([
      'recommended',
      'sans-serif',
      'serif',
      'monospace',
      'display',
      'local',
    ]);
    expect(groups[groups.length - 1]?.entries.map((entry) => entry.family)).toEqual(['Zeta Local']);
  });
});

describe('Local Font Access discovery', () => {
  it('reports unsupported and insecure hosts without querying', async () => {
    expect(localFontAccessCapability(null).status).toBe('unsupported');

    let calls = 0;
    const insecureHost: LocalFontAccessHost = {
      isSecureContext: false,
      queryLocalFonts: async () => {
        calls += 1;
        return [];
      },
    };

    await expect(discoverLocalFonts(insecureHost)).resolves.toMatchObject({ status: 'insecure', faces: [] });
    expect(calls).toBe(0);
  });

  it('normalizes valid API results and skips malformed records', async () => {
    const host: LocalFontAccessHost = {
      isSecureContext: true,
      queryLocalFonts: async () => [
        { family: 'Acme Sans', fullName: 'Acme Sans Regular', style: 'Regular' },
        { family: '  Acme Sans  ', postscriptName: 'AcmeSans-Bold', style: ' Bold ' },
        { family: '' },
        null,
      ],
    };
    const result = await discoverLocalFonts(host);

    expect(result).toMatchObject({ status: 'loaded', message: 'Loaded 1 installed font family.' });
    expect(result.faces).toEqual([
      { family: 'Acme Sans', fullName: 'Acme Sans Regular', style: 'Regular' },
      { family: 'Acme Sans', postscriptName: 'AcmeSans-Bold', style: 'Bold' },
    ]);
  });

  it('turns permission and unexpected failures into safe fallback states', async () => {
    const denied: LocalFontAccessHost = {
      queryLocalFonts: async () => {
        throw { name: 'NotAllowedError' };
      },
    };
    const failed: LocalFontAccessHost = {
      queryLocalFonts: async () => {
        throw new Error('device enumeration failed');
      },
    };

    await expect(discoverLocalFonts(denied)).resolves.toMatchObject({ status: 'denied', faces: [] });
    await expect(discoverLocalFonts(failed)).resolves.toMatchObject({ status: 'error', faces: [] });
    const ending = 'Built-in fonts are still available.';
    expect((await discoverLocalFonts(denied)).message).toMatch(new RegExp(ending.replace(/\./g, '\\.') + '$'));
    expect((await discoverLocalFonts(failed)).message).toMatch(new RegExp(ending.replace(/\./g, '\\.') + '$'));
    expect((await discoverLocalFonts({ queryLocalFonts: undefined })).message).toMatch(new RegExp(ending.replace(/\./g, '\\.') + '$'));
    expect((await discoverLocalFonts({ queryLocalFonts: undefined })).message).not.toContain('CSS');
  });
});

describe('fontBrowserListKeyboardAction', () => {
  const ids = ['a', 'b', 'c'] as const;

  it('moves roving focus with arrow keys, wrapping across group boundaries at both ends', () => {
    expect(fontBrowserListKeyboardAction('ArrowDown', 'a', ids)).toEqual({ type: 'focus', optionId: 'b' });
    expect(fontBrowserListKeyboardAction('ArrowUp', 'b', ids)).toEqual({ type: 'focus', optionId: 'a' });
    expect(fontBrowserListKeyboardAction('ArrowDown', 'c', ids)).toEqual({ type: 'focus', optionId: 'a' });
    expect(fontBrowserListKeyboardAction('ArrowUp', 'a', ids)).toEqual({ type: 'focus', optionId: 'c' });
  });

  it('jumps to the ends with Home and End', () => {
    expect(fontBrowserListKeyboardAction('Home', 'c', ids)).toEqual({ type: 'focus', optionId: 'a' });
    expect(fontBrowserListKeyboardAction('End', 'a', ids)).toEqual({ type: 'focus', optionId: 'c' });
  });

  it('ignores unrelated keys and an empty option list', () => {
    expect(fontBrowserListKeyboardAction('Enter', 'a', ids)).toBeNull();
    expect(fontBrowserListKeyboardAction(' ', 'a', ids)).toBeNull();
    expect(fontBrowserListKeyboardAction('ArrowDown', 'a', [])).toBeNull();
  });

  it('falls back to the first option when focus is on an unknown or absent option', () => {
    expect(fontBrowserListKeyboardAction('ArrowDown', 'missing', ids)).toEqual({ type: 'focus', optionId: 'b' });
    expect(fontBrowserListKeyboardAction('ArrowUp', 'missing', ids)).toEqual({ type: 'focus', optionId: 'c' });
    expect(fontBrowserListKeyboardAction('ArrowDown', null, ids)).toEqual({ type: 'focus', optionId: 'b' });
    expect(fontBrowserListKeyboardAction('Home', null, ids)).toEqual({ type: 'focus', optionId: 'a' });
  });
});

describe('brand kit fonts', () => {
  it('come first, once each, and leave their usual group', () => {
    const brand = [{ value: 'Palatino, "Palatino Linotype", "Book Antiqua", serif', note: 'Shop · Heading' }, { value: '"House Sans", sans-serif', note: 'Shop · Body' }];
    const groups = groupFontCatalog(buildFontCatalog([], 'Arial, Helvetica, sans-serif', brand));
    expect(groups[0]).toMatchObject({ id: 'brand', label: 'Brand kits', entries: [{ label: 'Palatino', note: 'Shop · Heading' }, { label: 'House Sans', source: 'brand' }] });
    expect(groups.flatMap(group => group.entries).filter(entry => entry.label === 'Palatino')).toHaveLength(1);
    // The document's own font is not also listed as the document's when a kit has it.
    const current = groupFontCatalog(buildFontCatalog([], brand[1]!.value, brand));
    expect(current.some(group => group.id === 'current')).toBe(false);
  });
});
