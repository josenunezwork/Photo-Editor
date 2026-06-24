import { describe, expect, it } from 'vitest';

import { sliderDisabledLabel, sliderFillPercent, sliderValueText } from './sliderMeta';

describe('sliderFillPercent', () => {
  it('maps values into track percentages', () => {
    expect(sliderFillPercent(50, 0, 100)).toBe(50);
    expect(sliderFillPercent(15, 10, 20)).toBe(50);
  });

  it('clamps values outside the slider range', () => {
    expect(sliderFillPercent(-10, 0, 100)).toBe(0);
    expect(sliderFillPercent(120, 0, 100)).toBe(100);
  });

  it('handles invalid ranges without dividing by zero', () => {
    expect(sliderFillPercent(10, 10, 10)).toBe(0);
  });
});

describe('sliderValueText', () => {
  it('formats integer and decimal values', () => {
    expect(sliderValueText(42)).toBe('42');
    expect(sliderValueText(42.345)).toBe('42.35');
  });

  it('appends a suffix when provided', () => {
    expect(sliderValueText(80, '%')).toBe('80%');
  });
});

describe('sliderDisabledLabel', () => {
  it('combines the accessible label and value text', () => {
    expect(sliderDisabledLabel('Opacity', 'Select a layer to edit opacity', '100%')).toBe('Select a layer to edit opacity: 100%');
  });

  it('falls back to the visible label', () => {
    expect(sliderDisabledLabel('Opacity', undefined, '75')).toBe('Opacity: 75');
  });

  it('falls back when labels and value text are empty', () => {
    expect(sliderDisabledLabel('   ', '   ', '')).toBe('Slider');
  });
});
