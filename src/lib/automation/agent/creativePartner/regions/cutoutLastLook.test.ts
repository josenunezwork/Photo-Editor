import { describe, expect, it } from 'vitest';
import { withoutDoubtedPieces, withPaleUpperParts } from './cutoutLastLook';

const W = 200, H = 200;
const inside = (x: number, y: number, [left, top, right, bottom]: readonly number[]) => x >= left! && x < right! && y >= top! && y < bottom!;

/** A dark mug with a closed handle on a pale wall, its rim near the color of the wall and left out of the outline. */
function mug() {
  const data = new Uint8Array(W * H * 4), alpha = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x, gap = inside(x, y, [130, 80, 150, 120]);
    const body = inside(x, y, [60, 60, 120, 160]) || inside(x, y, [120, 70, 160, 130]) && !gap, rim = inside(x, y, [60, 55, 120, 60]);
    data.set([...(body ? [120, 60, 40] : rim ? [222, 222, 222] : gap ? [226, 226, 226] : [240, 240, 240]), 255], i * 4);
    alpha[i] = body ? 255 : 0;
  }
  return { photo: { width: W, height: H, data }, alpha };
}

describe('the last look at a cut-out Ask shows', () => {
  it('takes a pale rim in and leaves the shaded gap of a handle open', () => {
    const { photo, alpha } = mug();
    const out = withPaleUpperParts(photo, alpha);
    expect(out[57 * W + 90]).toBe(255);
    expect(out[100 * W + 140]).toBe(0);
    expect(out[20 * W + 20]).toBe(0);
  });

  it('drops a small piece only a doubting look added, and keeps a large one or a sure one', () => {
    const found = new Uint8Array(1000).fill(255, 0, 500), small = found.slice().fill(255, 500, 520), large = found.slice().fill(255, 500, 700);
    expect(withoutDoubtedPieces(found, small, true)).toBe(found);
    expect(withoutDoubtedPieces(found, small, false)).toBe(small);
    expect(withoutDoubtedPieces(found, large, true)).toBe(large);
  });
});
