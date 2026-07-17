import { describe, expect, it } from 'vitest';

import { isRecord } from './guards';

describe('isRecord', () => {
  it('accepts plain objects', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(Object.create(null) as object)).toBe(true);
  });

  it('rejects arrays', () => {
    expect(isRecord([])).toBe(false);
    expect(isRecord([1, 2, 3])).toBe(false);
  });

  it('rejects null and undefined', () => {
    expect(isRecord(null)).toBe(false);
    expect(isRecord(undefined)).toBe(false);
  });

  it('rejects primitives', () => {
    expect(isRecord(0)).toBe(false);
    expect(isRecord(42)).toBe(false);
    expect(isRecord('')).toBe(false);
    expect(isRecord('str')).toBe(false);
    expect(isRecord(true)).toBe(false);
    expect(isRecord(false)).toBe(false);
    expect(isRecord(Symbol('x'))).toBe(false);
  });

  it('rejects functions', () => {
    expect(isRecord(() => undefined)).toBe(false);
    expect(isRecord(function named() {})).toBe(false);
  });
});
