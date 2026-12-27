import { describe, expect, it } from 'vitest';
import { isCleanOnPaper, readPaper, standsWithoutModel, sureProduct } from './plainPaper';

const W = 240, H = 200, INK = [40, 90, 160], WHITE = [255, 255, 255] as const;
const inThing = (x: number, y: number) => x >= 80 && x < 140 && y >= 60 && y < 150;
/** A blue block on pink paper that grows darker downwards, with a soft shadow to its right; `busy` draws tiles all over it. */
const photo = ({ paper = [226, 186, 172], busy = false } = {}) => {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const shadow = x >= 100 && x < 200 ? 0.5 * Math.max(0, 1 - Math.abs(y - 140) / 20) * Math.max(0, 1 - Math.max(0, x - 140) / 60) : 0;
    const light = (1 - 0.15 * y / H) * (1 - shadow), dark = busy && (x >> 4) + (y >> 4) & 1 ? 0.6 : 1;
    // Light is taken off in linear light, which is close to a power of the level.
    for (let c = 0; c < 3; c += 1) data[(y * W + x) * 4 + c] = inThing(x, y) ? INK[c]! : 255 * ((paper[c]! / 255) ** 2.2 * light * dark) ** (1 / 2.2);
    data[(y * W + x) * 4 + 3] = 255;
  }
  return { width: W, height: H, data };
};
const outline = (holds: (x: number, y: number) => boolean) => Uint8Array.from({ length: W * H }, (_, i) => (holds(i % W, Math.floor(i / W)) ? 255 : 0));

describe('a product on plain colored paper', () => {
  const reading = readPaper(photo(), WHITE)!;

  it('takes the outline of the product, whatever shadow lies beside it', () => {
    expect(isCleanOnPaper(reading, outline(inThing))).toBe(true);
  });

  it.each([
    ['takes the shadow in', (x: number, y: number) => inThing(x, y) || (x >= 140 && x < 175 && y >= 125 && y < 150)],
    ['leaves a part of the product out', (x: number, y: number) => inThing(x, y) && y < 135],
    ['takes a hard-edged piece of paper in', (x: number, y: number) => inThing(x, y) || (x >= 30 && x < 80 && y >= 60 && y < 100)],
  ])('refuses an outline that %s', (_, holds) => {
    expect(isCleanOnPaper(reading, outline(holds))).toBe(false);
  });

  it('reads no paper where the border is no smooth surface, or where the paper has the color of the new background', () => {
    expect(readPaper(photo({ busy: true }), WHITE)).toBeNull();
    expect(readPaper(photo({ paper: [250, 249, 247] }), WHITE)).toBeNull();
  });

  it('leaves a clean outline by color alone on gray paper, and asks for a model on tinted paper', () => {
    const gray = readPaper(photo({ paper: [190, 190, 190] }), WHITE)!;
    expect(standsWithoutModel(gray, outline(inThing))).toBe(true);
    expect(standsWithoutModel(gray, outline((x, y) => inThing(x, y) && y < 135))).toBe(false);
    expect(standsWithoutModel(reading, outline(inThing))).toBe(false);
  });

  it('makes solid what a narrow outline leaves of the product at its edge, and no paper', () => {
    const solid = sureProduct(reading, outline((x, y) => inThing(x, y) && x >= 82));
    const at = (x: number, y: number) => solid[y * W + x];
    expect([at(81, 100), at(110, 100)]).toEqual([255, 255]);
    expect(solid.some((value, i) => value > 0 && !inThing(i % W, Math.floor(i / W)))).toBe(false);
  });
});
