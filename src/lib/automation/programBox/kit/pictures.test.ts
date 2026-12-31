import { describe, expect, it } from 'vitest';

import { blankPicture, checkedPicture, resize, type Picture } from './pictures';

const of = (width: number, height: number, bytes: number): Picture => ({ width, height, left: 0, top: 0, data: new Uint8ClampedArray(bytes) });

describe('what is taken for a picture', () => {
  it('has whole sides of 0 or more', () => {
    expect(checkedPicture(of(0, 5, 0))).toMatchObject({ width: 0, height: 5 });
    for (const [width, height, bytes] of [[-2, -2, 16], [2.5, 2, 20], [-1, 0, 0]] as const) expect(() => checkedPicture(of(width, height, bytes)), `${width.toString()} by ${height.toString()}`).toThrow('This is no picture');
  });
});

describe('how large a picture may be made', () => {
  it('has the pixels that a result may have, and the refusal names the size and the limit', () => {
    const said = (width: number, height: number, pixels: number): string => `A picture of ${width.toString()} by ${height.toString()} would have ${pixels.toString()} million pixels, and a program makes 120 million at most. Make it smaller.`;
    expect(() => blankPicture(30_000, 4001)).toThrow(said(30_000, 4001, 121));
    expect(() => resize(of(100, 100, 40_000), { width: 20_000, height: 20_000 })).toThrow(said(20_000, 20_000, 400));
  });
});
