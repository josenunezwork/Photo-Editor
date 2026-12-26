import { describe, expect, it } from 'vitest';

import { formatRealLength, isPixelLengthLabel, lineLengthAndAngle, parseRealLength } from './measureUnits';

describe('real lengths as people write them', () => {
  it('reads fractions, decimal commas, feet-and-inches (including zero inches) and unit words', () => {
    expect(parseRealLength('24 1/2 in', 'cm')).toEqual({ value: 24.5, unit: 'in' });
    expect(parseRealLength('24-1/2 in', 'cm')).toEqual({ value: 24.5, unit: 'in' });
    expect(parseRealLength('24½"', 'cm')).toEqual({ value: 24.5, unit: 'in' });
    expect(parseRealLength('61,5 cm', 'in')).toEqual({ value: 61.5, unit: 'cm' });
    expect(parseRealLength('61,5cm', 'in')).toEqual({ value: 61.5, unit: 'cm' });
    expect(parseRealLength('60', 'cm')).toEqual({ value: 60, unit: 'cm' });
    expect(parseRealLength('2 feet', 'cm')).toEqual({ value: 2, unit: 'ft' });
    expect(parseRealLength("2' 6\"", 'cm')).toEqual({ value: 2.5, unit: 'ft' });
    expect(parseRealLength('2 ft 6 1/2 in', 'cm')).toEqual({ value: 2 + 6.5 / 12, unit: 'ft' });
    expect(parseRealLength('2 ft 0 in', 'cm')).toEqual({ value: 2, unit: 'ft' });
    expect(parseRealLength("7' 0\"", 'cm')).toEqual({ value: 7, unit: 'ft' });
    expect(parseRealLength('0 ft 6 in', 'cm')).toEqual({ value: 0.5, unit: 'ft' });
    expect(parseRealLength('3/8', 'in')).toEqual({ value: 0.375, unit: 'in' });
  });

  it('refuses what is not one positive length, including multi-number typos', () => {
    for (const text of [
      '', 'cm', '0', '-3 cm', '1/0 in', 'twelve', '3 parsecs', '1.2.3',
      '0 ft 0 in', '1 200 mm', '24 30 cm', '24.5 1/2 in', '1/2 1/4 in', '24 1/2 1/4 in',
    ]) {
      expect(parseRealLength(text, 'cm'), text).toBeNull();
    }
  });

  it('writes inches in eighths, floors tiny positive feet to 1/8 in, and uses the language decimal mark', () => {
    expect(formatRealLength({ value: 24.49, unit: 'in' })).toBe('24 1/2 in');
    expect(formatRealLength({ value: 9.01, unit: 'in' })).toBe('9 in');
    expect(formatRealLength({ value: 0.001, unit: 'in' })).toBe('1/8 in');
    expect(formatRealLength({ value: 0.001, unit: 'ft' })).toBe('1/8 in');
    expect(formatRealLength({ value: 61.52, unit: 'cm' }, 'de-DE')).toBe('61,5 cm');
    expect(formatRealLength({ value: 61.52, unit: 'cm' }, 'en-US')).toBe('61.5 cm');
    expect(formatRealLength({ value: 2.25, unit: 'ft' })).toBe('2 ft 3 in');
    expect(formatRealLength({ value: 210, unit: 'cm' })).toBe('210 cm');
    expect(formatRealLength({ value: 40, unit: 'cm' })).toBe('40 cm');
    expect(formatRealLength({ value: 1.5, unit: 'm' })).toBe('1.5 m');
    expect(isPixelLengthLabel('614 px')).toBe(true);
    expect(isPixelLengthLabel('24 1/2 in')).toBe(false);
  });

  it('reads a line\'s angle with up as positive', () => {
    expect(lineLengthAndAngle({ x: 0, y: 0 }, { x: 3, y: -4 })).toEqual({ pixels: 5, degrees: 53.1 });
    expect(lineLengthAndAngle({ x: 0, y: 0 }, { x: 10, y: 0 }).degrees).toBe(0);
  });
});
