import { describe, expect, it } from 'vitest';

import { colorToneSwatches } from './colorTones';

describe('colorToneSwatches', () => {
  it('generates a tint and shade ramp from a vivid color', () => {
    expect(colorToneSwatches('#ff0000')).toEqual([
      { id: 'tint-75', label: 'Tint 75', color: '#ffbfbf' },
      { id: 'tint-50', label: 'Tint 50', color: '#ff8080' },
      { id: 'tint-25', label: 'Tint 25', color: '#ff4040' },
      { id: 'shade-20', label: 'Shade 20', color: '#cc0000' },
      { id: 'shade-45', label: 'Shade 45', color: '#8c0000' },
      { id: 'shade-70', label: 'Shade 70', color: '#4d0000' },
    ]);
  });

  it('normalizes shorthand input before generating tones', () => {
    expect(colorToneSwatches('#0f0')[1]).toEqual({
      id: 'tint-50',
      label: 'Tint 50',
      color: '#80ff80',
    });
  });

  it('returns no tones for invalid color input', () => {
    expect(colorToneSwatches('not-a-color')).toEqual([]);
  });
});
