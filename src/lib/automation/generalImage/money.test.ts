import { describe, expect, it } from 'vitest';
import { formatGeneralImageMoney as generalImageMoney } from './money';

describe('engine money', () => {
  it.each([[0, '$0.00'], [1, '$0.01'], [10_000, '$0.01'], [10_001, '$0.02'], [1_999_000, '$2.00'], [-1, '$0.00']])('rounds request cost %i up to a cent', (value, expected) => {
    expect(generalImageMoney(value)).toBe(expected);
  });
  it.each([[0, '$0.00'], [1, '$0.00'], [9_999, '$0.00'], [10_000, '$0.01'], [1_999_000, '$1.99'], [-1, '$0.00']])('rounds remaining %i down to a cent', (value, expected) => {
    expect(generalImageMoney(value, 'left')).toBe(expected);
  });
  it('never displays more remaining money than is available', () => {
    for (let micros = 0; micros <= 2_000_000; micros += 137) {
      const dollars = Number(generalImageMoney(micros, 'left').replace(/[$,]/g, ''));
      expect(Math.round(dollars * 1_000_000)).toBeLessThanOrEqual(micros);
    }
  });
});
