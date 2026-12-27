import { describe, expect, it } from 'vitest';
import { outlinePaleOnPaper } from './paleOnPaper';

const W = 512, H = 384;
/** A pale cup with an open handle on lit paper, its shadow beside it; `tone` is the cup's, 0 to 255. */
function cup(tone: number) {
  const data = new Uint8Array(W * H * 4), truth = new Uint8Array(W * H), found = new Uint8Array(W * H);
  let seed = 3;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x, ring = Math.hypot(x - 330, y - 200), inside = x >= 170 && x < 310 && y >= 110 && y < 300 || x >= 310 && ring > 34 && ring < 54;
    const shade = Math.exp(-(((x - 150) / 60) ** 2) - ((y - 296) / 9) ** 2);
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const value = (inside ? tone - (x - 170) / 20 : (236 + 8 * x / W) * (1 - 0.35 * shade)) + seed / 4294967296 * 3 - 1.5;
    data.fill(Math.round(value), i * 4, i * 4 + 3); data[i * 4 + 3] = 255;
    truth[i] = Number(inside);
    // The earlier answer lost the upper left of the cup and kept the shadow.
    if (inside && x + y > 340 || !inside && shade > 0.4) found[i] = 255;
  }
  return { photo: { width: W, height: H, data }, truth, found };
}

describe('outlinePaleOnPaper', () => {
  it('gives a pale product back what color lost, opens its handle, and leaves its shadow', () => {
    const { photo, truth, found } = cup(228), outline = outlinePaleOnPaper(photo, found, W, H)!;
    let area = 0, off = 0;
    truth.forEach((inside, i) => { area += inside; off += Number(outline.seed[i]! > 0 !== inside > 0); });
    expect(off / area).toBeLessThan(0.05);
    expect(outline.seed[200 * W + 330]).toBe(0);
  });

  it('has no word on a dark product, nor where the earlier answer was right', () => {
    const dark = cup(90), right = cup(228);
    expect(outlinePaleOnPaper(dark.photo, dark.found, W, H)).toBeNull();
    expect(outlinePaleOnPaper(right.photo, right.truth.map(v => v * 255), W, H)).toBeNull();
  });
});
