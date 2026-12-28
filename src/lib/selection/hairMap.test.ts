import { describe, expect, it } from 'vitest';

import { hairMapOf } from './hairMap';

describe('where the people model saw hair', () => {
  // The model gives every class a little everywhere: 0.016 hair and 0.063 of all else, on plain ground too.
  const size = 64, map = (hairTo: number) => hairMapOf(
    Float32Array.from({ length: size * size }, (_, i) => i % size < 20 && i < size * hairTo ? 0.95 : 0.016),
    Float32Array.from({ length: size * size }, (_, i) => i % size < 20 && i >= size * hairTo ? 0.95 : 0.063), size, size);

  it('reaches a loose lock well outside the hair, and none beside skin or far from everybody', () => {
    const { data } = map(32)!, at = (x: number, y: number) => data[y * size + x]!;
    expect(at(10, 8)).toBeGreaterThan(240);
    expect(at(27, 8)).toBeGreaterThan(240);
    expect(at(27, 56)).toBeLessThan(15);
    expect(at(60, 8)).toBe(0);
  });

  it('is null where no hair was seen', () => { expect(map(0)).toBeNull(); });
});
