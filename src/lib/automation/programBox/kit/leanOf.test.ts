import { describe, expect, it } from 'vitest';

import { bendOf, slopeOf } from './leanOf';

/** Eleven capitals, 30 tall, on y = 200 + slope · x + bend · x², x from 400; to whole pixels, as they are found. */
const lineOn = (slope: number, bend: number): { left: number; top: number; right: number; bottom: number }[] => Array.from({ length: 11 }, (_, n) => { const left = 250 + n * 28, x = left + 10 - 400, foot = Math.round(200 + slope * x + bend * x * x); return { left, top: foot - 30, right: left + 20, bottom: foot }; });

describe('the lean of a line of letters', () => {
  it('reads how it falls off its tops and feet', () => {
    expect(slopeOf(lineOn(0.08, 0))).toBeCloseTo(4.6, 0);
    expect(slopeOf(lineOn(0, 0))).toBeCloseTo(0, 5);
  });
  it('reads the bow of a line on a jar, and none where there is none', () => {
    const found = bendOf(lineOn(-0.05, 0.0006), 400, true)!;
    expect(found.bend / 0.0006).toBeCloseTo(1, 1);
    expect(found.turn).toBeCloseTo(-2.9, 0);
    expect(bendOf(lineOn(0.05, 0), 400, true)).toBeNull();
  });
  it('is not misled by the tail of one letter', () => {
    const line = lineOn(0, 0.0006), tail = line.map((one, n) => (n === 4 ? { ...one, bottom: one.bottom + 9 } : one));
    expect(bendOf(tail, 400, false)!.bend / 0.0006).toBeCloseTo(1, 1);
  });
});
