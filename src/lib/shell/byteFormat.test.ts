import { expect, it } from 'vitest';
import { byteSizeAndLimit, byteSizeText } from './byteFormat';

const KB = 1024, MB = KB * 1024, GB = MB * 1024;

it('counts 1 KB as 1,024 bytes, with one decimal under ten of a unit', () => {
  expect([0, 900, KB, 1.5 * KB, 25 * MB, 512 * MB, 2 * GB, 2048 * GB].map(byteSizeText))
    .toEqual(['0 B', '900 B', '1.0 KB', '1.5 KB', '25 MB', '512 MB', '2.0 GB', '2048 GB']);
});

it('never shows 1024 of a unit, and answers a bad size with a dash', () => {
  expect(byteSizeText(1_048_500)).toBe('1.0 MB');
  expect(byteSizeText(-1)).toBe('0 B');
  expect([Number.NaN, Number.POSITIVE_INFINITY].map(byteSizeText)).toEqual(['—', '—']);
});

it('tells a size from the limit it broke, however close', () => {
  expect(byteSizeAndLimit(600 * MB, 512 * MB)).toEqual(['600 MB', '512 MB']);
  expect(byteSizeAndLimit(GB + 20 * MB, GB)).toEqual(['1.02 GB', '1.00 GB']);
  expect(byteSizeAndLimit(GB + 1, GB)).toEqual(['1,073,741,825 bytes', '1,073,741,824 bytes']);
});
