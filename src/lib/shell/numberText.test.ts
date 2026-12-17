import { describe, expect, it } from 'vitest';
import { numberText, percentText, roundForDisplay } from '@/lib/shell/copyFormat';

describe('numberText', () => {
  it('removes float noise and trailing zeros', () => {
    expect(numberText(56.99999999999999)).toBe('57');
    expect(numberText(7.000000000000001)).toBe('7');
    expect(numberText(0.1 + 0.2)).toBe('0.3');
    expect(numberText(4608)).toBe('4608');
  });
  it('honours the caller precision', () => {
    expect(numberText(134.33333333333334)).toBe('134.33');
    expect(numberText(134.33333333333334, 1)).toBe('134.3');
  });
  it('never returns -0', () => {
    expect(numberText(-0.0001)).toBe('0');
  });
  it('spells non-finite values as a dash', () => {
    expect(numberText(NaN)).toBe('—');
    expect(numberText(Infinity)).toBe('—');
  });
});

describe('percentText', () => {
  it('formats a fraction as a percent', () => {
    expect(percentText(0.57)).toBe('57%');
    expect(percentText(0.125, 1)).toBe('12.5%');
  });
});

describe('roundForDisplay', () => {
  it('rounds to the requested places', () => {
    expect(roundForDisplay(0.57 * 100, 1)).toBe(57);
    expect(Object.is(roundForDisplay(-0.0001), 0)).toBe(true);
    expect(Number.isNaN(roundForDisplay(NaN))).toBe(true);
  });
});
