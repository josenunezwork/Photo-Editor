import { describe, expect, it } from 'vitest';
import { formatGeneralImageMoney as generalImageMoney } from './money';

describe('engine money', () => {
  it.each([
    [0, '$0.00'],
    [1, '$0.001'],
    [10_000, '$0.01'],
    [10_001, '$0.011'],
    [12_347, '$0.013'],
    [41_942, '$0.042'],
    [47_000, '$0.047'],
    [47_123, '$0.048'],
    [50_000, '$0.05'],
    [141_000, '$0.141'],
    [795_456, '$0.796'],
    [1_500_000, '$1.50'],
    [1_999_000, '$1.999'],
    [1_999_999, '$2.000'],
    [2_100_000, '$2.10'],
    [2_100_001, '$2.101'],
    [-1, '$0.00'],
  ])('formats %i micros to whole cents when exact, otherwise three decimals rounded up (%s)', (value, expected) => {
    expect(generalImageMoney(value)).toBe(expected);
  });
  it.each([
    [0, '$0.00'],
    [1, '$0.000'],
    [999, '$0.000'],
    [1_000, '$0.001'],
    [9_999, '$0.009'],
    [10_000, '$0.01'],
    [1_999_000, '$1.999'],
    [1_999_999, '$1.999'],
    [2_000_000, '$2.00'],
    [2_100_001, '$2.100'],
    [-1, '$0.00'],
  ])('formats remaining %i without rounding above what is available (%s)', (value, expected) => {
    expect(generalImageMoney(value, 'left')).toBe(expected);
  });
  it('never displays more remaining money than is available', () => {
    for (let micros = 0; micros <= 2_000_000; micros += 137) {
      const dollars = Number(generalImageMoney(micros, 'left').replace(/[$,]/g, ''));
      expect(Math.round(dollars * 1_000_000)).toBeLessThanOrEqual(micros);
    }
  });
});
