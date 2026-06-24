import { describe, expect, it } from 'vitest';

import {
  colorContrastRating,
  colorContrastRatio,
  colorContrastReadoutMeta,
  colorContrastSummary,
  formatContrastRatio,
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
