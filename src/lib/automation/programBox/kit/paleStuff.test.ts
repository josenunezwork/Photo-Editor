import { describe, expect, it } from 'vitest';

import { recolor } from './recolor';
import type { Picture } from './pictures';

const WIDTH = 120, HEIGHT = 90, PINK = [177, 132, 163] as const, LABEL = { left: 40, top: 30, right: 80, bottom: 54 };
const isLetter = (x: number, y: number): boolean => y >= 38 && y < 46 && x >= 46 && x < 74 && x % 6 < 2;
/** A pink knit with something pale on it; `share`: how much of the pink its blocks of 8 took on, as a JPEG spreads color. */
function knit(paleAt: (x: number, y: number) => number | null, share: (x: number, y: number) => number): Picture {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
    const at = (y * WIDTH + x) * 4, pale = paleAt(x, y), thread = ((x * 7 + y * 13) % 5) - 2, much = share(x >> 3, y >> 3), middle = (PINK[0] + PINK[1] + PINK[2]) / 3;
    for (let c = 0; c < 3; c += 1) data[at + c] = pale === null ? PINK[c]! + thread : pale + (PINK[c]! - middle) * much;
    data[at + 3] = 255;
  }
  return { width: WIDTH, height: HEIGHT, left: 0, top: 0, data } as Picture;
}
const lightAt = ({ data }: { readonly data: ArrayLike<number> }, x: number, y: number): number => { const at = (y * WIDTH + x) * 4; return (data[at]! + data[at + 1]! + data[at + 2]!) / 3; };
const blocks = (x: number, y: number): number => ((x + y) % 2 ? 0.28 : 0.1);

describe('a label on a thing that gets a new color', () => {
  const inLabel = (x: number, y: number): boolean => x >= LABEL.left && x < LABEL.right && y >= LABEL.top && y < LABEL.bottom, photo = knit((x, y) => (inLabel(x, y) ? (isLetter(x, y) ? 172 : 200) : null), blocks);

  it.each(['#a9cde8', '#7a1024', '#1f2f57'])('keeps its light and its letters in %s, though it took on some of the old color', (color) => {
    const made = recolor(photo, color);
    for (let y = LABEL.top + 1; y < LABEL.bottom - 1; y += 1) for (let x = LABEL.left + 1; x < LABEL.right - 1; x += 1) expect(Math.abs(lightAt(made, x, y) - lightAt(photo, x, y))).toBeLessThan(7);
    // The knit itself is all in the new color.
    const at = (70 * WIDTH + 20) * 4, want = [1, 3, 5].map((c) => parseInt(color.slice(c, c + 2), 16));
    want.forEach((value, c) => { expect(Math.abs(made.data[at + c]! - value)).toBeLessThan(16); });
  });

  it('has nothing of the old pink left beside light blue', () => {
    const made = recolor(photo, '#a9cde8'), at = (34 * WIDTH + 44) * 4;
    expect(made.data[at]! - made.data[at + 1]!).toBeLessThan(3);
  });

  it('is told from a place where the cloth is worn: that has no sharp edge and goes along', () => {
    const worn = knit((x, y) => { const far = Math.hypot(x - 60, y - 42); return far < 34 ? 200 - (far / 34) * 43 : null; }, (x, y) => Math.min(1, 0.2 + Math.hypot(x * 8 - 60, y * 8 - 42) / 42)), made = recolor(worn, '#1f2f57');
    expect(lightAt(made, 60, 42)).toBeLessThan(lightAt(worn, 60, 42) - 20);
  });
});

it('leaves a gray wall in the opening of a pink collar alone, where the cut took it along and the photo spread some pink over it', () => {
  const photo = knit((x, y) => (Math.hypot(x - 60, y - 40) < 22 ? 150 : null), (x, y) => ((x + y) % 2 ? 0.1 : 0.02)), made = recolor(photo, '#a9cde8');
  for (let y = 24; y < 56; y += 1) for (let x = 48; x < 72; x += 1) { const at = (y * WIDTH + x) * 4; for (let c = 0; c < 3; c += 1) expect(made.data[at + c]).toBe(photo.data[at + c]); }
});
