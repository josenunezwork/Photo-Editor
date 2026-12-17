import { describe, expect, it } from 'vitest';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

describe('PROJECT_METHODS_COPY percent formatting', () => {
  it('rounds floating-point noise and drops trailing .0 in fixSampleMargin', () => {
    expect(COPY.fixSampleMargin(28.999999999999996)).toBe('Use a wider margin (29%)');
    expect(COPY.fixSampleMargin(7.5)).toBe('Use a wider margin (7.5%)');
    expect(COPY.fixSampleMargin(7.000000000000001)).toBe('Use a wider margin (7%)');
    expect(COPY.fixSampleMargin(7.54)).toBe('Use a wider margin (7.5%)');
    expect(COPY.fixSampleMargin(7.55)).toBe('Use a wider margin (7.6%)');
    expect(COPY.fixSampleMargin(7.96)).toBe('Use a wider margin (8%)');
  });

  it('uses the same rounding rule across every percent interpolation in projectMethodsCopy', () => {
    expect(COPY.handName(COPY.white, 28.999999999999996, 1200, 1200)).toBe('White, 29% margin, 1200 px');
    expect(COPY.handName(COPY.white, 7.5, 1500, 1800)).toBe('White, 7.5% margin, 1500 × 1800 px');

    expect(COPY.handSummary(COPY.white, 28.999999999999996, 'keep', false, 1200, 1200)).toContain(
      'product centred with 29% margin',
    );
    expect(COPY.handSummary(COPY.lightGrey, 7.5, 'remove', false, 1200, 1200)).toContain(
      'product centred with 7.5% margin',
    );

    expect(COPY.logoWidthValue(14.000000000000002)).toBe('14% of photo width');
    expect(COPY.logoWidthValue(7.5, true)).toBe('7.5% of the short edge');

    expect(COPY.logoInsetValue(3.5000000000000004, 42)).toBe('3.5% (42 px)');
    expect(COPY.logoInsetValue(4.999999999999999, 60)).toBe('5% (60 px)');

    expect(COPY.marginValue(28.999999999999996)).toBe('29%');
    expect(COPY.marginValue(7.5)).toBe('7.5%');
  });

  it('normalizes zero, negative zero, and non-finite inputs cleanly', () => {
    expect(COPY.marginValue(0)).toBe('0%');
    expect(COPY.marginValue(-0.01)).toBe('0%');
    expect(COPY.marginValue(Number.NaN)).toBe('0%');
    expect(COPY.marginValue(Number.POSITIVE_INFINITY)).toBe('0%');
  });
});
