import { expect, it } from 'vitest';
import { cleanPlateSpendCap } from './generatedCleanPlateSpend';
import { CLASS_CASCADE_DEFAULT_SPEND_CAP_USD, classCascadeSpendCap } from './classCascadePaid';

const off = { classCascade: false, paid: false, noPaid: false, spendCap: undefined };

it('turns clean-plate generation on by default for a class cascade, capped at the ledger maximum', () => {
  expect(classCascadeSpendCap({ ...off, classCascade: true })).toBe('3');
  expect(cleanPlateSpendCap(CLASS_CASCADE_DEFAULT_SPEND_CAP_USD)).toBe(3_000_000);
  expect(classCascadeSpendCap({ ...off, classCascade: true, paid: true })).toBe('3');
  expect(classCascadeSpendCap({ ...off, classCascade: true, spendCap: '0.05' })).toBe('0.05');
});

it('keeps a cascade local with --no-paid and refuses paid options anywhere else', () => {
  expect(classCascadeSpendCap({ ...off, classCascade: true, noPaid: true })).toBeUndefined();
  expect(classCascadeSpendCap(off)).toBeUndefined();
  expect(() => classCascadeSpendCap({ ...off, paid: true })).toThrow('require --class-cascade');
  expect(() => classCascadeSpendCap({ ...off, spendCap: '0.05' })).toThrow('require --class-cascade');
  expect(() => classCascadeSpendCap({ ...off, noPaid: true })).toThrow('require --class-cascade');
  expect(() => classCascadeSpendCap({ ...off, classCascade: true, noPaid: true, spendCap: '0.05' })).toThrow('cannot be combined');
  expect(() => classCascadeSpendCap({ ...off, classCascade: true, noPaid: true, paid: true })).toThrow('cannot be combined');
});
