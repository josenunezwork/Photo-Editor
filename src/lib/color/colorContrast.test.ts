import { describe, expect, it } from 'vitest';

import {
  colorContrastCopyMeta,
  colorContrastCopyText,
  colorContrastCssTokensMeta,
  colorContrastCssTokensText,
  colorContrastRating,
  colorContrastRatio,
  colorContrastReadoutMeta,
  colorContrastSavePairMeta,
  colorContrastSummary,
  formatContrastRatio,
  readableBackgroundSuggestionMeta,
  readableForegroundSuggestionMeta,
} from './colorContrast';

describe('colorContrastRatio', () => {
  it('returns the maximum ratio for black on white', () => {
    expect(colorContrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 2);
  });

  it('is symmetric for foreground and background inputs', () => {
    expect(colorContrastRatio('#3b82f6', '#181818')).toBeCloseTo(colorContrastRatio('#181818', '#3b82f6'), 8);
  });

  it('returns the minimum ratio for identical colors or invalid input', () => {
    expect(colorContrastRatio('#808080', '#808080')).toBeCloseTo(1, 6);
    expect(colorContrastRatio('not-a-color', '#ffffff')).toBe(1);
  });
});

describe('colorContrastRating', () => {
  it('maps ratios to Low, AA, and AAA ratings', () => {
    expect(colorContrastRating(4.49)).toBe('Low');
    expect(colorContrastRating(4.5)).toBe('AA');
    expect(colorContrastRating(7)).toBe('AAA');
  });
});

describe('formatContrastRatio', () => {
  it('formats compact contrast labels', () => {
    expect(formatContrastRatio(4.523)).toBe('4.5:1');
    expect(formatContrastRatio(21)).toBe('21:1');
  });
});

describe('colorContrastSummary', () => {
  it('packages ratio text and rating for UI display', () => {
    expect(colorContrastSummary('#000', '#fff')).toEqual({
      rating: 'AAA',
      ratio: 21,
      ratioText: '21:1',
    });
  });
});

describe('colorContrastReadoutMeta', () => {
  it('builds contrast readout copy with normalized foreground and background colors', () => {
    expect(colorContrastReadoutMeta('#000', '#fff', '21:1', 'AAA')).toEqual({
      ariaLabel: 'Foreground #000000 on background #FFFFFF contrast 21:1, AAA',
      tooltip: 'FG #000000 / BG #FFFFFF: contrast 21:1 - passes WCAG AAA for normal text. AA starts at 4.5:1; AAA starts at 7:1.',
    });
  });

  it('explains low contrast ratings', () => {
    expect(colorContrastReadoutMeta('#777777', '#888888', '1.3:1', 'Low')).toEqual({
      ariaLabel: 'Foreground #777777 on background #888888 contrast 1.3:1, Low',
      tooltip: 'FG #777777 / BG #888888: contrast 1.3:1 - below AA contrast for normal text. AA starts at 4.5:1; AAA starts at 7:1.',
    });
  });

  it('keeps contrast readout copy safe for invalid colors', () => {
    expect(colorContrastReadoutMeta('not-a-color', '#fff', '1.0:1', 'Low')).toEqual({
      ariaLabel: 'Foreground invalid foreground color on background #FFFFFF contrast 1.0:1, Low',
      tooltip: 'FG invalid foreground color / BG #FFFFFF: contrast 1.0:1 - below AA contrast for normal text. AA starts at 4.5:1; AAA starts at 7:1.',
    });
  });
});

describe('colorContrastCopyText', () => {
  it('formats a compact foreground/background contrast handoff summary', () => {
    expect(colorContrastCopyText('#000', '#fff', '21:1', 'AAA')).toBe('FG #000000 on BG #FFFFFF - contrast 21:1 (AAA)');
    expect(colorContrastCopyMeta('#000', '#fff', '21:1', 'AAA')).toEqual({
      ariaLabel: 'Copy contrast summary for foreground #000000 on background #FFFFFF',
      tooltip: 'Copy FG #000000 / BG #FFFFFF contrast 21:1 (AAA)',
    });
  });

  it('formats CSS color tokens for prototype handoff', () => {
    expect(colorContrastCssTokensText('#000', '#fff', '21:1', 'AAA')).toBe(
      [
        ':root {',
        '  --gimpshop-fg: #000000;',
        '  --gimpshop-bg: #FFFFFF;',
        '}',
        '',
        '.gimpshop-color-pair {',
        '  color: var(--gimpshop-fg);',
        '  background: var(--gimpshop-bg);',
        '}',
        '',
        '/* Contrast: 21:1 (AAA) */',
      ].join('\n'),
    );
    expect(colorContrastCssTokensMeta('#000', '#fff', '21:1', 'AAA')).toEqual({
      ariaLabel: 'Copy CSS color tokens for foreground #000000 on background #FFFFFF',
      tooltip: 'Copy CSS variables for FG #000000 / BG #FFFFFF with 21:1 AAA contrast',
    });
  });

  it('names the foreground/background pair when saving contrast colors', () => {
    expect(colorContrastSavePairMeta('#000', '#fff')).toEqual({
      ariaLabel: 'Save contrast pair foreground #000000 and background #FFFFFF',
      tooltip: 'Save FG #000000 and BG #FFFFFF to the Saved palette',
    });
  });
});

describe('readableForegroundSuggestionMeta', () => {
  it('chooses the black or white foreground with stronger contrast against the background', () => {
    expect(readableForegroundSuggestionMeta('#17171a')).toEqual({
      ariaLabel: 'Set foreground to readable #FFFFFF for background #17171A',
      color: '#FFFFFF',
      rating: 'AAA',
      ratioText: '18:1',
      tooltip: 'Use #FFFFFF as the foreground on #17171A (18:1, AAA).',
    });
    expect(readableForegroundSuggestionMeta('#f2f2f4')).toEqual({
      ariaLabel: 'Set foreground to readable #000000 for background #F2F2F4',
      color: '#000000',
      rating: 'AAA',
      ratioText: '19:1',
      tooltip: 'Use #000000 as the foreground on #F2F2F4 (19:1, AAA).',
    });
  });
});

describe('readableBackgroundSuggestionMeta', () => {
  it('chooses the black or white background with stronger contrast behind the foreground', () => {
    expect(readableBackgroundSuggestionMeta('#17171a')).toEqual({
      ariaLabel: 'Set background to readable #FFFFFF for foreground #17171A',
      color: '#FFFFFF',
      rating: 'AAA',
      ratioText: '18:1',
      tooltip: 'Use #FFFFFF as the background behind #17171A (18:1, AAA).',
    });
    expect(readableBackgroundSuggestionMeta('#f2f2f4')).toEqual({
      ariaLabel: 'Set background to readable #000000 for foreground #F2F2F4',
      color: '#000000',
      rating: 'AAA',
      ratioText: '19:1',
      tooltip: 'Use #000000 as the background behind #F2F2F4 (19:1, AAA).',
    });
  });
});
