import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { DRIVE_LIMITS, lowerLimits, type DriveLimit } from './faults';

describe('lowerLimits', () => {
  it.each(Object.keys(DRIVE_LIMITS) as DriveLimit[])('finds %s in the module that declares it, and changes only that line', (name) => {
    const { module, constant } = DRIVE_LIMITS[name];
    const source = readFileSync(join(__dirname, '../../..', module), 'utf8');
    const lowered = lowerLimits(source, module, { [name]: 321 });
    expect(lowered).toContain(`export const ${constant} = 321;`);
    const before = source.split('\n');
    expect(lowered.split('\n').filter((line, index) => line !== before[index])).toHaveLength(1);
  });

  it('leaves other modules alone and refuses a constant that is gone', () => {
    expect(lowerLimits('export const A = 1;', 'src/other.ts', { 'psd-memory': 5 })).toBe('export const A = 1;');
    expect(() => lowerLimits('export const A = 1;', DRIVE_LIMITS['psd-memory'].module, { 'psd-memory': 5 })).toThrow(/not declared/);
  });
});
