import { expect, it } from 'vitest';

import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

import { drawSteps } from './fitSteps';
import { learnStepsFromPair } from './learnStepsFromPair';

const WIDTH = 240, HEIGHT = 180;
const inThing = (x: number, y: number): boolean => ((x - 120) / 64) ** 2 + ((y - 93) / 57) ** 2 < 1;

/** A drawn scene with every color, light and dark, and enough drawing to lay one over the other. */
function scene(ground: (x: number, y: number) => readonly number[] | null = () => null): RgbaImage {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
    const patch = Math.floor(x / 16) * 7 + Math.floor(y / 13) * 13, light = 0.35 + 0.55 * ((patch * 37) % 11) / 10;
    const own = [0, 2.1, 4.2].map((turn) => 255 * light * (0.62 + 0.3 * Math.sin(patch * 1.7 + turn)) + 8 * Math.sin(x / 2.2) * Math.cos(y / 2.8));
    const [r, g, b] = inThing(x, y) ? own : ground(x, y) ?? own;
    data.set([r!, g!, b!, 255], (y * WIDTH + x) * 4);
  }
  return { width: WIDTH, height: HEIGHT, data };
}
type Steps = Parameters<typeof drawSteps>[1];
const withSteps = ({ data, height, width }: RgbaImage, steps: Steps): RgbaImage =>
  ({ width, height, data: new Uint8ClampedArray(drawSteps({ width, height, data: new Uint8Array(data) }, steps).data) });
const BASE_STEPS: Steps = [
  { type: 'color-temperature', params: { temperature: 0.3, tint: 0 } }, { type: 'exposure', params: { exposure: 0.4, blackLevel: 0 } },
];
const baseScene = scene();
const baseEdited = withSteps(baseScene, BASE_STEPS);

/** How far the found steps are from the true ones on the given scene, in levels of 255. */
function apartOn(photo: RgbaImage, truthSteps: Steps, found: ReturnType<typeof learnStepsFromPair>, truth?: RgbaImage): number {
  if (!found.ok) return Infinity;
  const expected = (truth ?? withSteps(photo, truthSteps)).data;
  const { data } = withSteps(photo, found.nodes.map(({ params, type }) => ({ type, params: params ?? {} })));
  return data.reduce((sum, value, i) => sum + Math.abs(value - expected[i]!), 0) / (photo.width * photo.height * 3);
}
const apart = (found: ReturnType<typeof learnStepsFromPair>): number => apartOn(baseScene, BASE_STEPS, found, baseEdited);

/** A pale near-white textured object on a shaded off-white studio sweep with a soft shadow under it. */
function paleScene(): RgbaImage {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
    const shade = Math.exp(-(((x - 120) / 67) ** 2 + ((y - 152) / 10) ** 2));
    const ground = 236 - 10 * (y / HEIGHT) - 38 * shade;
    const knit = 222 + 12 * Math.sin(x / 1.8) * Math.cos(y / 1.8) - 18 * ((y - 93) / 60);
    const [r, g, b] = inThing(x, y) ? [knit + 2, knit + 1, knit - 1] : [ground, ground, ground];
    data.set([r, g, b, 255], (y * WIDTH + x) * 4);
  }
  return { width: WIDTH, height: HEIGHT, data };
}

/** A low-color scene across dark and light tones, where a long chain can hide steps behind one another. */
function mutedScene(): RgbaImage {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
    const patch = Math.floor(x / 16) * 7 + Math.floor(y / 13) * 13;
    const tone = 40 + 185 * ((patch * 37) % 11) / 10 + 10 * Math.sin(x / 2.2) * Math.cos(y / 2.8);
    data.set([tone + 6, tone + 2, tone - 5, 255], (y * WIDTH + x) * 4);
  }
  return { width: WIDTH, height: HEIGHT, data };
}

it('finds the steps between a photo and its edit, and none between a photo and itself', () => {
  const found = learnStepsFromPair(baseScene, baseEdited);
  expect(apart(found)).toBeLessThan(2.5);
  expect(found.ok && found.nodes.length).toBeLessThanOrEqual(3);
  expect(found.ok && found.places).toEqual([]);
  expect(learnStepsFromPair(baseScene, baseScene)).toMatchObject({ ok: true, nodes: [], places: [] });
});

it('says that the background was replaced, and does not bend the steps to it', () => {
  const white = scene(() => [250, 250, 250]).data;
  const data = Uint8ClampedArray.from(baseEdited.data, (value, i) => (inThing((i >> 2) % WIDTH, Math.floor((i >> 2) / WIDTH)) ? value : white[i]!));
  const found = learnStepsFromPair(baseScene, { ...baseEdited, data });
  expect(found.ok && found.places.map(({ kind }) => kind)).toContain('ground');
  expect(apart(found)).toBeLessThan(5);
});

it('does not treat clipped bright highlights from an ordinary edit as a replaced background', () => {
  const bright: Steps = [
    { type: 'exposure', params: { exposure: 1.2, blackLevel: 0 } },
    { type: 'color-temperature', params: { temperature: -0.25, tint: 0.1 } },
  ];
  const after = withSteps(baseScene, bright);
  const found = learnStepsFromPair(baseScene, after);
  expect(found.ok && found.places).toEqual([]);
  expect(apartOn(baseScene, bright, found, after)).toBeLessThan(4);
});

it('keeps a pale thing on a pure-white new ground from bending into extra steps', () => {
  const photo = paleScene(), trueSteps: Steps = [{ type: 'color-temperature', params: { temperature: 0.28, tint: 0 } }];
  const after = withSteps(photo, trueSteps);
  const data = Uint8ClampedArray.from(after.data, (value, i) => (inThing((i >> 2) % WIDTH, Math.floor((i >> 2) / WIDTH)) ? value : 255));
  const found = learnStepsFromPair(photo, { ...after, data });
  expect(found.ok && found.places.map(({ kind }) => kind)).toContain('ground');
  expect(found.ok && found.nodes.length).toBeLessThanOrEqual(2);
  expect(apartOn(photo, trueSteps, found, after)).toBeLessThan(4);
});

it('holds onto the accuracy of a longer chain on a low-color scene', () => {
  const photo = mutedScene();
  const chain: Steps = [
    { type: 'brightness-contrast', params: { brightness: -0.14, contrast: 0.22 } },
    { type: 'color-temperature', params: { temperature: 0.38, tint: 0.16 } },
    { type: 'vibrance', params: { vibrance: 0.4, saturation: 0 } },
    { type: 'vignette', params: { amount: -0.35, midpoint: 0.5, feather: 0.6, roundness: 0.5, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 } },
  ];
  const after = withSteps(photo, chain);
  const found = learnStepsFromPair(photo, after);
  expect(found.ok && found.nodes.length).toBeLessThanOrEqual(5);
  expect(found.ok && found.usual).toBeLessThan(1.8);
  expect(apartOn(photo, chain, found, after)).toBeLessThan(3.5);
});
