import { expect, it } from 'vitest';

import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

import { drawSteps } from './fitSteps';
import { learnStepsFromPair } from './learnStepsFromPair';

const WIDTH = 360, HEIGHT = 270;
const inThing = (x: number, y: number): boolean => ((x - 180) / 95) ** 2 + ((y - 140) / 85) ** 2 < 1;

/** A drawn scene with every color, light and dark, and enough drawing to lay one over the other. */
function scene(ground: (x: number, y: number) => readonly number[] | null = () => null): RgbaImage {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
    const patch = Math.floor(x / 23) * 7 + Math.floor(y / 19) * 13, light = 0.35 + 0.55 * ((patch * 37) % 11) / 10;
    const own = [0, 2.1, 4.2].map((turn) => 255 * light * (0.62 + 0.3 * Math.sin(patch * 1.7 + turn)) + 8 * Math.sin(x / 3) * Math.cos(y / 4));
    const [r, g, b] = inThing(x, y) ? own : ground(x, y) ?? own;
    data.set([r!, g!, b!, 255], (y * WIDTH + x) * 4);
  }
  return { width: WIDTH, height: HEIGHT, data };
}
type Steps = Parameters<typeof drawSteps>[1];
const withSteps = ({ data, height, width }: RgbaImage, steps: Steps): RgbaImage =>
  ({ width, height, data: new Uint8ClampedArray(drawSteps({ width, height, data: new Uint8Array(data) }, steps).data) });
const edited = (photo: RgbaImage): RgbaImage => withSteps(photo, [
  { type: 'color-temperature', params: { temperature: 0.3, tint: 0 } }, { type: 'exposure', params: { exposure: 0.4, blackLevel: 0 } },
]);

/** How far the found steps are from the true ones on the untouched scene, in levels of 255. */
function apart(found: ReturnType<typeof learnStepsFromPair>): number {
  if (!found.ok) return Infinity;
  const photo = scene(), truth = edited(photo).data;
  const { data } = withSteps(photo, found.nodes.map(({ params, type }) => ({ type, params: params ?? {} })));
  return data.reduce((sum, value, i) => sum + Math.abs(value - truth[i]!), 0) / (WIDTH * HEIGHT * 3);
}

it('finds the steps between a photo and its edit, and none between a photo and itself', () => {
  const photo = scene(), found = learnStepsFromPair(photo, edited(photo));
  expect(apart(found)).toBeLessThan(2.5);
  expect(found.ok && found.nodes.length).toBeLessThanOrEqual(3);
  expect(found.ok && found.places).toEqual([]);
  expect(learnStepsFromPair(photo, photo)).toMatchObject({ ok: true, nodes: [], places: [] });
});

it('says that the background was replaced, and does not bend the steps to it', () => {
  const after = edited(scene());
  const white = scene(() => [250, 250, 250]).data;
  const data = Uint8ClampedArray.from(after.data, (value, i) => (inThing((i >> 2) % WIDTH, Math.floor((i >> 2) / WIDTH)) ? value : white[i]!));
  const found = learnStepsFromPair(scene(), { ...after, data });
  expect(found.ok && found.places.map(({ kind }) => kind)).toContain('ground');
  expect(apart(found)).toBeLessThan(5);
});
