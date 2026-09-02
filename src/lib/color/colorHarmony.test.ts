import { describe, expect, it } from 'vitest';

import { colorHarmonySwatches } from './colorHarmony';

describe('colorHarmonySwatches', () => {
  it('generates complementary, analogous, and triadic swatches from a vivid color', () => {
    expect(colorHarmonySwatches('#ff0000')).toEqual([
      { id: 'complement', label: 'Complement', color: '#00ffff' },
      { id: 'analog-left', label: 'Analog -30', color: '#ff0080' },
      { id: 'analog-right', label: 'Analog +30', color: '#ff8000' },
      { id: 'triad-left', label: 'Triad +120', color: '#00ff00' },
      { id: 'triad-right', label: 'Triad +240', color: '#0000ff' },
    ]);
  });

  it('normalizes shorthand input before generating harmonies', () => {
    expect(colorHarmonySwatches('#0f0')[0]).toEqual({
      id: 'complement',
      label: 'Complement',
      color: '#ff00ff',
    });
  });

  it('returns no suggestions for invalid color input', () => {
    expect(colorHarmonySwatches('not-a-color')).toEqual([]);
  });
});
