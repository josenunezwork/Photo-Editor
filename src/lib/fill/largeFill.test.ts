import { expect, it } from 'vitest';
import { mulberry32 } from '@/lib/patchMatch';
import { VIEW_SIZE } from './holeView';
import { fillLarge } from './largeFill';
import { FILL_HOLE, FILL_KNOWN } from './textureFill';

/** An even gray with grain, and a white bar over it that has to go. */
function barOver(width: number, height: number, bar: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }) {
  const random = mulberry32(5), data = new Uint8ClampedArray(width * height * 4), roles = new Uint8Array(width * height).fill(FILL_KNOWN);
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    const inside = x >= bar.x0 && x < bar.x1 && y >= bar.y0 && y < bar.y1;
    if (inside) roles[p] = FILL_HOLE;
    data.fill(inside ? 255 : 120 + 24 * (random() - 0.5), p * 4, p * 4 + 3);
    data[p * 4 + 3] = 255;
  }
  return { image: { width, height, data }, roles };
}
/** A model that draws an even gray wherever it may. */
const gray = async (view: Uint8ClampedArray<ArrayBuffer>) => new Uint8ClampedArray(view.length).fill(120);

it('writes only into the hole, and lays the photo’s grain over what was enlarged', async () => {
  const { image, roles } = barOver(1100, 1000, { x0: 300, y0: 300, x1: 760, y1: 620 }), before = image.data.slice();
  const filled = (await fillLarge(image, roles, gray))!;
  expect(image.data).toEqual(before);
  let outside = 0, sum = 0, squares = 0, n = 0;
  for (let p = 0; p < roles.length; p += 1) {
    const value = filled[p * 4]!;
    if (roles[p] === FILL_KNOWN) { if (value !== before[p * 4]) outside += 1; continue; }
    sum += value; squares += value * value; n += 1;
  }
  expect(outside).toBe(0);
  expect(Math.abs(sum / n - 120)).toBeLessThan(2);
  // The grain around it is 7 strong; without its own the fill would be 0.
  expect(Math.sqrt(squares / n - (sum / n) ** 2)).toBeGreaterThan(4);
});

it('walks along a long thin hole, each view seeing what the last one filled', async () => {
  const { image, roles } = barOver(2000, 600, { x0: 40, y0: 290, x1: 1960, y1: 310 });
  let views = 0;
  const filled = (await fillLarge(image, roles, (view) => {
    views += 1;
    expect(view).toHaveLength(VIEW_SIZE * VIEW_SIZE * 4);
    return gray(view);
  }))!;
  expect(views).toBeGreaterThan(3);
  expect(Math.max(...Array.from({ length: 1900 }, (_, x) => filled[(300 * 2000 + 50 + x) * 4]!))).toBeLessThan(140);
});

it('gives nothing when the model does, so that the usual fill takes over', async () => {
  const { image, roles } = barOver(600, 600, { x0: 200, y0: 200, x1: 300, y1: 300 }), before = image.data.slice();
  expect(await fillLarge(image, roles, () => Promise.resolve(null))).toBeNull();
  expect(image.data).toEqual(before);
});

it('asks again without what the mark left of the thing, when the model drew it on into the hole', async () => {
  // A white cup whose handle lies outside the mark.
  const { image, roles } = barOver(700, 600, { x0: 200, y0: 200, x1: 360, y1: 360 });
  for (let y = 250; y < 310; y += 1) for (let x = 360; x < 385; x += 1) image.data.fill(255, (y * 700 + x) * 4, (y * 700 + x) * 4 + 3);
  // A model that carries on whatever white it is shown, 60 pixels to the left.
  const carriesOn = async (view: Uint8ClampedArray<ArrayBuffer>) => {
    const out = await gray(view);
    for (let k = 0; k < view.length; k += 4) if (view[k + 3] === 255 && view[k]! > 200) for (let back = 0; back < 60; back += 1) out.fill(255, k - back * 4, k - back * 4 + 3);
    return out;
  };
  const filled = (await fillLarge(image, roles, carriesOn))!;
  const brightest = (x0: number, x1: number): number => { let most = 0; for (let y = 200; y < 360; y += 1) for (let x = x0; x < x1; x += 1) most = Math.max(most, filled[(y * 700 + x) * 4]!); return most; };
  expect(brightest(200, 360)).toBeLessThan(180);
  // What was not marked stays.
  expect(brightest(362, 383)).toBe(255);
});
