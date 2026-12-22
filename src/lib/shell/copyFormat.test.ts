import { describe, expect, it } from 'vitest';

import { arrowText, countNoun, countText, dimensionText, gridText, shortenName, signedPercentText } from './copyFormat';

describe('dimensionText', () => {
  it('spells a dimension with the Unicode multiplication sign and the px unit', () => {
    expect(dimensionText(1920, 1080)).toBe('1920 × 1080 px');
  });

  it('omits the unit when asked for a bare size', () => {
    expect(dimensionText(1600, 1000, '')).toBe('1600 × 1000');
  });

  it('never rounds — the caller decides, because each caller rounds differently', () => {
    expect(dimensionText(1920.5, 1080.4)).toBe('1920.5 × 1080.4 px');
    expect(dimensionText(0.25, 0.75, '')).toBe('0.25 × 0.75');
  });

  it('does not clamp: a zero or negative dimension is the caller’s to refuse', () => {
    expect(dimensionText(0, 0)).toBe('0 × 0 px');
    expect(dimensionText(-4, 8, '')).toBe('-4 × 8');
  });

  it('takes two already-formatted sides, for the percent pair imageScaleSummary renders', () => {
    expect(dimensionText('50%', '50%', '')).toBe('50% × 50%');
  });

  it('never emits an ASCII x as the separator (the px unit is the only x it may carry)', () => {
    expect(dimensionText(2, 2, '')).not.toMatch(/x/);
    expect(dimensionText(2, 2)).toBe('2 × 2 px');
  });
});

describe('gridText', () => {
  it('spells a sample grid without spaces', () => {
    expect(gridText(3)).toBe('3×3');
    expect(gridText(101)).toBe('101×101');
  });

  it('leaves the 1-case to the caller rather than inventing a word for it', () => {
    expect(gridText(1)).toBe('1×1');
  });
});

describe('arrowText', () => {
  it('joins a before and an after with the Unicode arrow', () => {
    expect(arrowText('Retouch', 'Cleanup')).toBe('Retouch → Cleanup');
  });

  it('spells a menu path the same way', () => {
    expect(arrowText('File', 'New')).toBe('File → New');
  });

  it('never emits an ASCII arrow', () => {
    expect(arrowText('a', 'b')).not.toContain('->');
  });
});

describe('countNoun', () => {
  it('uses the singular at exactly one and the default plural otherwise', () => {
    expect(countNoun(1, 'layer')).toBe('1 layer');
    expect(countNoun(2, 'layer')).toBe('2 layers');
    expect(countNoun(0, 'layer')).toBe('0 layers');
    expect(countNoun(5_000, 'photo')).toBe('5,000 photos');
  });

  it('takes an explicit plural for a noun that does not take + s', () => {
    expect(countNoun(1, 'entry', 'entries')).toBe('1 entry');
    expect(countNoun(3, 'entry', 'entries')).toBe('3 entries');
  });

  it('clamps a non-finite or negative count to zero, as layerCountText did', () => {
    expect(countNoun(Number.NaN, 'layer')).toBe('0 layers');
    expect(countNoun(Number.POSITIVE_INFINITY, 'layer')).toBe('0 layers');
    expect(countNoun(-3, 'layer')).toBe('0 layers');
  });

  it('floors a fractional count', () => {
    expect(countNoun(1.9, 'layer')).toBe('1 layer');
    expect(countNoun(2.1, 'layer')).toBe('2 layers');
  });
});

describe('shortenName', () => {
  it('leaves a name that already fits byte-identical', () => {
    expect(shortenName('Retouch')).toBe('Retouch');
    expect(shortenName('12345678901234567890')).toBe('12345678901234567890');
  });

  it('bounds a long name to the budget with a single middle ellipsis', () => {
    const shortened = shortenName('Editable headline text layer 2');

    expect(shortened.length).toBeLessThanOrEqual(20);
    expect(shortened.split('…')).toHaveLength(2);
    // Both ends survive: the tail is where layer names differ from each other.
    expect(shortened.startsWith('Editable')).toBe(true);
    expect(shortened.endsWith('layer 2')).toBe(true);
  });

  it('honours a caller-chosen budget', () => {
    expect(shortenName('abcdefghij', 5).length).toBeLessThanOrEqual(5);
  });
});

describe('signedPercentText', () => {
  it('signs a change and joins the percent sign, with nothing on zero', () => {
    expect([26, -12, 0].map(signedPercentText)).toEqual(['+26%', '−12%', '0%']);
  });
});

describe('countText', () => {
  it('groups a count that stands without its noun', () => {
    expect([0, 1, 999, 12_000, 1_234_567].map(countText)).toEqual(['0', '1', '999', '12,000', '1,234,567']);
    expect(countText(-3)).toBe('0');
    expect(countText(Number.NaN)).toBe('0');
  });
});
