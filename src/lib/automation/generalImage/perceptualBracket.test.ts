import { describe, expect, it } from 'vitest';
import { bracketDiamond, bracketSlotOrder, midpointBracket, renderPerceptualBracket, resolveBracketPick } from './perceptualBracket';

const raster = (byte: number) => ({
  width: 2, height: 2,
  data: Uint8Array.of(byte, 0, 0, 255, byte, 0, 0, 128, byte, 0, 0, 1, byte, 0, 0, 0),
});

describe('perceptual bracket', () => {
  it('renders one reference and five shuffled native tiles, including an exact straight-alpha 4× rim loupe', () => {
    const points = bracketDiamond(2, 1);
    const bracket = renderPerceptualBracket({
      reference: raster(200), points, seed: 12, rim: { x: 1, y: 0, width: 1, height: 1 },
      render: ([a, b]) => raster(90 + 3 * a + b),
    });
    expect([bracket.sheet.width, bracket.sheet.height]).toEqual([12, 12]);
    expect(bracket.tiles).toHaveLength(5);
    expect(bracket.tiles.map(tile => tile.parameters)).not.toEqual(points);
    const cell = (x: number, y: number) => [...bracket.sheet.data.subarray((y * 12 + x) * 4, (y * 12 + x) * 4 + 4)];
    expect(cell(0, 0)).toEqual([200, 0, 0, 255]);
    expect(cell(3, 5)).toEqual([200, 0, 0, 128]);
    for (const tile of bracket.tiles) {
      const [a, b] = resolveBracketPick(bracket, tile.slot)!;
      expect(cell(tile.slot % 3 * 4, Math.floor(tile.slot / 3) * 6)).toEqual([90 + 3 * a + b, 0, 0, 255]);
    }
    expect(resolveBracketPick(bracket, 0)).toBeNull();
    expect(resolveBracketPick(bracket, 6)).toBeNull();
    console.info('sheet/pick: reached=5 triggered=5 adversarialRejected=2');
  });

  it('keeps the first parameter vector for pixel-identical renders and keeps the reference separate', () => {
    const bracket = renderPerceptualBracket({
      reference: raster(7), points: [[0], [0], [1], [2]], seed: 0, render: ([n]) => raster(n < 2 ? 7 : 8),
    });
    expect(bracket.tiles.map(tile => tile.parameters[0]).sort()).toEqual([0, 2]);
    expect(midpointBracket([2, 4], [2, -4])).toEqual([[1, 6], [2, 4], [3, 2]]);
  });

  it('gives every parameter one turn in each slot, including across different seeded permutations', () => {
    const counts = Array.from({ length: 5 }, () => Array<number>(5).fill(0));
    for (const seed of [0, 1, 21, 99, 65535]) {
      for (let round = 0; round < 5; round++) {
        bracketSlotOrder(5, seed, round).forEach((point, slot) => { counts[point]![slot]! += 1; });
      }
    }
    expect(counts.flat()).toEqual(Array<number>(25).fill(5));
    console.info('balanced slots: reached=125 triggered=125 adversarialRejected=0');
  });
});
