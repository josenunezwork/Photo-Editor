import { expect, it } from 'vitest';
import { isUnusualReadyRow, unusualReadyOrdinals } from './projectMethodReadyLens';

const row = (ordinal: number, extra: object = {}) => ({ ordinal, state: 'changed' as const, ...extra });

it('flags removed or replaced marks, enlargement, margin changes and left-out margin text', () => {
  expect(isUnusualReadyRow(row(0, { markAction: 'removed' }))).toBe(true);
  expect(isUnusualReadyRow(row(0, { markAction: 'replaced' }))).toBe(true);
  expect(isUnusualReadyRow(row(0, { marginAdjusted: true }))).toBe(true);
  expect(isUnusualReadyRow(row(0, { marginTextLeftOut: true }))).toBe(true);
  expect(isUnusualReadyRow(row(0, { enlargement: 1.2, enlargementLabel: '1.2x' }))).toBe(true);
});

it('leaves ordinary photos, kept or unchecked marks and non-Ready rows out', () => {
  expect(isUnusualReadyRow(row(0))).toBe(false);
  expect(isUnusualReadyRow(row(0, { markAction: 'kept' }))).toBe(false);
  expect(isUnusualReadyRow(row(0, { markAction: 'not-checked' }))).toBe(false);
  expect(isUnusualReadyRow(row(0, { enlargement: 1, enlargementLabel: '1x' }))).toBe(false);
  expect(isUnusualReadyRow({ ordinal: 0, state: 'needs-check', markAction: 'removed' })).toBe(false);
  expect(isUnusualReadyRow({ ordinal: 0, state: 'kept', marginAdjusted: true })).toBe(false);
});

it('collects ordinals of unusual Ready photos only', () => {
  expect([...unusualReadyOrdinals([row(0), row(1, { markAction: 'removed' }), row(2, { marginAdjusted: true })])]).toEqual([1, 2]);
});
