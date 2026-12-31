import { expect, it } from 'vitest';

import type { Letters } from './lettering/lettering';
import { writeAs } from './lettering/ways';
import { cornersOf, flat, openFlat } from './flat';
import { maskOf } from './maskOf';
import { blankPicture, change, fill, type Picture } from './pictures';

const FACE = [[70, 40], [330, 70], [320, 260], [60, 280]];
/** Paper with grain that lies in light from the left. */
function photoOf(): Picture {
  let seed = 5;
  const next = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  return change(fill(400, 320, '#ffffff'), (_r, _g, _b, _a, x) => { const light = 235 - x * 0.3 + 6 * next(); return [light, light * 0.97, light * 0.9, 255]; });
}
const near = ({ data, width }: Picture, x: number, y: number): number => { let sum = 0; for (let v = -2; v <= 2; v += 1) for (let u = -2; u <= 2; u += 1) sum += data[((y + v) * width + x + u) * 4]! / 25; return sum; };

it('what is drawn on the flat place gets the light of the place, and all the rest stays to the byte', async () => {
  const photo = photoOf(), { isLit, picture } = openFlat(photo, FACE);
  expect(isLit).toBe(true);
  expect(Math.abs(near(picture, 20, 120) - near(picture, picture.width - 20, 120))).toBeLessThan(6);
  const made = await flat(photo, FACE, (front) => change(front, (r, g, b, a, _x, y) => (y > front.height * 0.4 && y < front.height * 0.6 ? [120, 30, 40, a] : [r, g, b, a])));
  expect(near(made, 90, 162)).toBeGreaterThan(near(made, 300, 162) + 20);
  let off = 0;
  for (let y = 0; y < 320; y += 1) for (let x = 0; x < 400; x += 1) if (y < 110 || y > 215) for (let c = 0; c < 4; c += 1) off += Number(made.data[(y * 400 + x) * 4 + c] !== photo.data[(y * 400 + x) * 4 + c]);
  expect(off).toBe(0);
});

it('finds the corners of a face from its mask, and says when there are none or a place reaches past them', async () => {
  const photo = photoOf(), found = cornersOf(maskOf(photo, FACE))!;
  found.forEach(([x, y], n) => { expect(Math.hypot(x - FACE[n]![0]!, y - FACE[n]![1]!)).toBeLessThan(4); });
  const round = Array.from({ length: 40 }, (_, n) => [200 + 90 * Math.cos(n / 20 * Math.PI), 160 + 90 * Math.sin(n / 20 * Math.PI)]);
  await expect(flat(photo, maskOf(photo, round), (front) => front)).rejects.toThrow(/no four corners/u);
  await expect(flat(photo, FACE, (_front, to) => to([20, 100, 200, 140]))).rejects.toThrow(/reaches past the corners/u);
});

it('sets words in the middle of a face, and leaves the face around them as it is', async () => {
  const letters: Letters = (text, { size }) => { const out = blankPicture(Math.ceil(size * (2 + text.length * 0.6)), Math.ceil(size * 2.25)); for (let y = Math.ceil(size * 0.55); y < size * 1.25; y += 1) for (let x = Math.floor(size); x < size * (1 + text.length * 0.6); x += 1) out.data[(y * out.width + x) * 4 + 3] = 255; return out; };
  // Knit of two reds: no place on it is calm.
  const photo = change(fill(400, 320, '#ffffff'), (_r, _g, _b, _a, x, y) => ((x >> 2) + (y >> 2)) % 2 ? [190, 50, 50, 255] : [130, 30, 34, 255]);
  for (const at of ['middle', undefined] as const) {
    const made = await flat(photo, FACE, (front) => writeAs(letters, front, 'GO', { keep: [], ...(at ? { at } : {}) })), all = [...Array(400 * 320).keys()].filter((p) => Math.abs(made.data[p * 4]! - photo.data[p * 4]!) > 8), xs = all.map((p) => p % 400), ys = all.map((p) => Math.floor(p / 400));
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    expect(Math.abs((left + right) / 2 - 195)).toBeLessThan(18); expect(Math.abs((top + bottom) / 2 - 162)).toBeLessThan(18);
    expect(bottom - top).toBeGreaterThan(20); expect(right - left).toBeLessThan(200); expect(bottom - top).toBeLessThan(150);
  }
});
