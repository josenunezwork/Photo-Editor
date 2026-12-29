import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { takeOver, type SortPlaces } from './takeOver';

const W = 640, H = 480;
type Paint = (x: number, y: number) => readonly [number, number, number];
/** A table with grain, a sheet with lettering at the left and, when it is there, a ball at the right. */
const scene = ({ hasBall = true, hasSticker = false }: { hasBall?: boolean; hasSticker?: boolean } = {}): Paint => (x, y) => {
  if (hasBall && Math.hypot(x - 470, y - 240) < 60) return [190, 40, 40];
  if (hasSticker && x > 60 && x < 130 && y > 380 && y < 440) return [40, 60, 200];
  if (x > 80 && x < 260 && y > 100 && y < 300) return Math.floor((y - 100) / 12) % 2 === 1 && Math.floor((x - 80) / 9 + (y - 100) / 24) % 3 !== 0 && x > 95 && x < 245 ? [40, 40, 45] : [240, 238, 232];
  const grain = 14 * Math.sin(x * 0.21 + 3 * Math.sin(y * 0.017)) + 9 * Math.sin(y * 0.33 + x * 0.05);
  return [150 + grain, 110 + grain, 75 + grain];
};
function picture(paint: Paint, { by = 0, warmer = 0 } = {}): Pixels {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const [r, g, b] = paint(x + by, y - by); data.set([r + warmer, g, b - warmer, 255], (y * W + x) * 4); }
  return { width: W, height: H, data };
}
/** How much of the layer lies at a pixel of the photo, 0 to 255. */
const much = (got: { left: number; top: number; layer: Pixels }, x: number, y: number): number => { const u = x - got.left, v = y - got.top; return u < 0 || v < 0 || u >= got.layer.width || v >= got.layer.height ? 0 : got.layer.data[(v * got.layer.width + u) * 4 + 3]!; };

it('takes over what went and leaves the rest of the photo alone, though all of it was drawn anew', async () => {
  const got = await takeOver({ photo: picture(scene()), drawn: picture(scene({ hasBall: false }), { by: 2, warmer: 6 }), words: 'Take the ball away.' });
  if (!got.ok) throw new Error(got.say);
  expect(much(got, 470, 240)).toBe(255);
  for (const [x, y] of [[100, 120], [170, 200], [250, 290], [320, 60], [40, 400], [600, 440]] as const) expect(much(got, x, y)).toBe(0);
  const p = ((240 - got.top) * got.layer.width + 470 - got.left) * 4, [r, g] = [got.layer.data[p]!, got.layer.data[p + 1]!];
  expect(r - g).toBeLessThan(70);
});

it('leaves out what the small model says nobody asked for', async () => {
  const sort: SortPlaces = ({ words }) => { const numbers = [...words.matchAll(/\d+(?=[,.])/gu)].map(([n]) => Number(n)); return Promise.resolve(JSON.stringify({ places: numbers.map((n) => ({ n, see: '', wanted: n === 1 })) })); };
  const got = await takeOver({ photo: picture(scene()), drawn: picture(scene({ hasBall: false, hasSticker: true })), words: 'Take the ball away.', sort });
  if (!got.ok) throw new Error(got.say);
  expect([much(got, 470, 240), much(got, 95, 410)]).toEqual([255, 0]);
});

it('always draws where the photo is clear, and nothing else', async () => {
  const photo = picture(scene({ hasBall: false }));
  for (let y = 0; y < H; y += 1) for (let x = 540; x < W; x += 1) photo.data[(y * W + x) * 4 + 3] = 0;
  const got = await takeOver({ photo, drawn: picture(scene({ hasBall: false })), words: 'Make it wider.' });
  if (!got.ok) throw new Error(got.say);
  expect([much(got, 541, 10), much(got, 600, 240), much(got, 170, 200)]).toEqual([255, 255, 0]);
});
