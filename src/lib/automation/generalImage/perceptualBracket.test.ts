import { describe, expect, it } from 'vitest';
import { bracketDiamond, bracketSlotOrder } from './perceptualBracket';

describe('perceptual bracket helpers', () => {
  it('builds a five-point axis diamond around the origin', () => {
    expect(bracketDiamond(2, 1)).toEqual([[0, 0], [2, 0], [-2, 0], [0, 1], [0, -1]]);
  });

  it('gives every parameter one turn in each slot, including across different seeded permutations', () => {
    const counts = Array.from({ length: 5 }, () => Array<number>(5).fill(0));
    for (const seed of [0, 1, 21, 99, 65535]) {
      for (let round = 0; round < 5; round++) {
        bracketSlotOrder(5, seed, round).forEach((point, slot) => { counts[point]![slot]! += 1; });
      }
    }
    expect(counts.flat()).toEqual(Array<number>(25).fill(5));
  });
});
