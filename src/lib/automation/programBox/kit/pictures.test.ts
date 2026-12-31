import { describe, expect, it } from 'vitest';

import { checkedPicture, type Picture } from './pictures';

const of = (width: number, height: number, bytes: number): Picture => ({ width, height, left: 0, top: 0, data: new Uint8ClampedArray(bytes) });

describe('what is taken for a picture', () => {
  it('has whole sides of 0 or more', () => {
    expect(checkedPicture(of(0, 5, 0))).toMatchObject({ width: 0, height: 5 });
    for (const [width, height, bytes] of [[-2, -2, 16], [2.5, 2, 20], [-1, 0, 0]] as const) expect(() => checkedPicture(of(width, height, bytes)), `${width.toString()} by ${height.toString()}`).toThrow('This is no picture');
  });
});
