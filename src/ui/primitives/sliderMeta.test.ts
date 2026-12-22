import { describe, expect, it } from 'vitest';

import { SLIDER_EASED_TRACK, sliderDetent, sliderDisabledLabel, sliderEasedPosition, sliderEasedValue, sliderFillPercent, sliderFineDragValue, sliderOriginFill, sliderValueText } from './sliderMeta';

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

describe('centre-zero slider maths', () => {
  it('fills from the origin towards the value on either side', () => {
    expect(sliderOriginFill(2, 0, -4, 4)).toEqual({ left: 50, width: 25 });
    expect(sliderOriginFill(-2, 0, -4, 4)).toEqual({ left: 25, width: 25 });
    expect(sliderOriginFill(0, 0, -4, 4)).toEqual({ left: 50, width: 0 });
  });

  it('snaps a dragged value within 1% of the span onto the origin, and nothing else', () => {
    expect(sliderDetent(0.07, 0, -4, 4)).toBe(0);
    expect(sliderDetent(-0.08, 0, -4, 4)).toBe(0);
    expect(sliderDetent(0.1, 0, -4, 4)).toBe(0.1);
    expect(sliderDetent(0.07, undefined, -4, 4)).toBe(0.07);
  });

  it('moves a fine drag at a quarter of the pointer travel, kept on the track', () => {
    expect(sliderFineDragValue(1, 2, false, -4, 4)).toBe(3);
    expect(sliderFineDragValue(1, 2, true, -4, 4)).toBe(1.5);
    expect(sliderFineDragValue(3.9, 2, false, -4, 4)).toBe(4);
  });
});

describe('eased track', () => {
  it('keeps the ends and gives small values most of the track', () => {
    expect(sliderEasedPosition(1, 1, 1000)).toBe(0);
    expect(sliderEasedPosition(1000, 1, 1000)).toBe(SLIDER_EASED_TRACK);
    expect(sliderEasedValue(SLIDER_EASED_TRACK / 2, 1, 1000)).toBeCloseTo(250.75);
    expect(sliderEasedPosition(48, 1, 1000)).toBeGreaterThan(200);
  });

  it('maps every whole pixel size back to itself', () => {
    for (let size = 1; size <= 250; size += 1) {
      expect(Math.round(sliderEasedValue(sliderEasedPosition(size, 1, 1000), 1, 1000))).toBe(size);
    }
  });
});
