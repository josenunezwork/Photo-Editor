import { describe, expect, it } from 'vitest';
import { maskBoxIn } from './keptMaskBounds';

/** A mask sample, one number for each pixel, as the four equal bytes the compositor hands back. */
function sample(rows: readonly (readonly number[])[]) {
  return { data: new Uint8Array(rows.flat().flatMap((value) => [value, value, value, 255])), height: rows.length, width: rows[0]!.length };
}

describe('the box of what a mask leaves', () => {
  it('ends at the thing, not at the breath of shadow below it', () => {
    expect(maskBoxIn(sample([
      [0, 0, 0, 0],
      [0, 255, 200, 0],
      [0, 0, 255, 0],
      [0, 12, 12, 12],
    ]))).toEqual({ x: 1, y: 1, w: 2, h: 2 });
  });

  it('is nothing for a mask that hides everything', () => {
    expect(maskBoxIn(sample([[0, 0], [0, 3]]))).toBeNull();
  });
});
