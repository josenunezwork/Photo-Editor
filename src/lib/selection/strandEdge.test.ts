import { describe, expect, it } from 'vitest';
import { settleStrands } from './strandEdge';

const size = 240;

/** A dark thing on a pale wall, drawn where `is` says; the found outline is a plain box round it. */
function photoOf(is: (x: number, y: number) => boolean, thing: readonly number[]) {
  const data = new Uint8Array(size * size * 4), mask = new Uint8Array(size * size);
  for (let y = 0, i = 0; y < size; y += 1) for (let x = 0; x < size; x += 1, i += 1) {
    data.set([...(is(x, y) ? thing : [214, 206, 196]), 255], i * 4);
    if (x >= 50 && x < 190 && y >= 60 && y < 200) mask[i] = 255;
  }
  return { mask, photo: { width: size, height: size, data } };
}

describe('settleStrands', () => {
  it('opens the wall between strands and keeps the strands', async () => {
    // A comb: a solid part below, strands 4 wide with gaps of 8 above.
    const inComb = (x: number, y: number) => x >= 50 && x < 190 && y < 200 && (y >= 120 || (y >= 60 && x % 12 < 4));
    const { mask, photo } = photoOf(inComb, [52, 34, 24]), out = await settleStrands(mask, photo);
    const at = (x: number, y: number) => out[y * size + x]!;
    expect(at(120 + 8, 80)).toBe(0);
    expect(at(120 + 1, 80)).toBeGreaterThan(240);
    expect(at(120, 160)).toBe(255);
  });

  it('leaves a hard thing as it was found, and one with nearly the wall\'s color', async () => {
    const inBox = (x: number, y: number) => x >= 50 && x < 190 && y >= 60 && y < 200;
    for (const thing of [[52, 34, 24], [205, 198, 189]]) {
      const { mask, photo } = photoOf(inBox, thing);
      expect(await settleStrands(mask, photo)).toEqual(mask);
    }
  });
});
