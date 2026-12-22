import { describe, expect, it } from 'vitest';
import { orient } from './orientation';
import type { Orientation } from './contract';

describe('integer EXIF orientation', () => {
  const source = { width: 3, height: 2, data: Uint8Array.from([1, 2, 3, 4, 5, 6].flatMap(n => [n, n + 10, n + 20, n + 30])) };
  const expected = [
    [1, 2, 3, 4, 5, 6], [3, 2, 1, 6, 5, 4], [6, 5, 4, 3, 2, 1], [4, 5, 6, 1, 2, 3],
    [1, 4, 2, 5, 3, 6], [4, 1, 5, 2, 6, 3], [6, 3, 5, 2, 4, 1], [3, 6, 2, 5, 1, 4],
  ];
  for (let i = 1; i <= 8; i++) it(`copies every asymmetric tuple for orientation ${i}`, () => {
    const before = source.data.slice(), output = orient(source, i as Orientation);
    expect([...output.data]).toEqual(expected[i - 1]!.flatMap(n => [n, n + 10, n + 20, n + 30]));
    expect([output.width, output.height]).toEqual(i >= 5 ? [2, 3] : [3, 2]);
    expect(source.data).toEqual(before);
  });
  it('refuses malformed dimensions and orientations before allocating', () => {
    expect(() => orient({ ...source, width: 0 }, 1)).toThrow();
    expect(() => orient(source, 9 as Orientation)).toThrow();
  });
});
