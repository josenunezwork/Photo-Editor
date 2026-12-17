import { describe, expect, it } from 'vitest';
import { colorContrastSummary, formatContrastRatio } from './colorContrast';

describe('contrast readout never rounds across a threshold', () => {
  it('rates #777777 on white as Low and shows 4.4:1', () => {
    const summary = colorContrastSummary('#777777', '#ffffff');
    expect(summary.rating).toBe('Low');
    expect(summary.ratioText).toBe('4.4:1');
  });

  it('floors ratios just under 7 and just under 10', () => {
    expect(formatContrastRatio(6.97)).toBe('6.9:1');
    expect(formatContrastRatio(9.96)).toBe('9.9:1');
    expect(formatContrastRatio(10.9)).toBe('10:1');
  });

  it('keeps ordinary values', () => {
    expect(formatContrastRatio(4.523)).toBe('4.5:1');
    expect(formatContrastRatio(7)).toBe('7.0:1');
    expect(formatContrastRatio(21)).toBe('21:1');
  });
});
