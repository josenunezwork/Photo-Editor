import { describe, expect, it } from 'vitest';
import { confidentExclusions } from './methodLocalSam';

const side = 64;
const blob = (x: number, y: number, w: number, h = w) => {
  const mask = new Uint8Array(side * side);
  for (let row = y; row < y + h; row++) mask.fill(255, row * side + x, row * side + x + w);
  return mask;
};

describe('methodLocalSam excluded person/animal detections', () => {
  it('ignores a weak animal blob and a speck (negative control)', () => {
    expect(confidentExclusions([{ mask: blob(10, 10, 20), score: 0.42 }, { mask: blob(50, 50, 1), score: 0.95 }])).toEqual([]);
  });
  it('keeps a confident person at the protection floor and above (positive control)', () => {
    const person = { mask: blob(10, 10, 30), score: 0.72 };
    const exact = { mask: blob(0, 0, 16), score: 0.65 };
    expect(confidentExclusions([person, exact])).toEqual([person, exact]);
  });
});
