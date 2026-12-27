import { describe, expect, it } from 'vitest';
import { applyOperationsPreviewRgba } from '@/lib/automation/generalImage/methodLocalOperations';
import { linearToSrgbChannel } from '@/lib/color/color';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { measuredEnhancement } from './measuredEnhancement';
import { autoCorrection } from './photoCorrection';
import { analysePhotoStatistics, LINEAR, type AutoCorrectionKind } from './photoStatistics';
import { withExposureEvidence } from './photoStatisticsExposure';

type Rgb = readonly [number, number, number];
type Scene = Readonly<{ stops?: number; light?: Rgb; share?: number; product?: Rgb; backdrop?: Rgb; glints?: number; blownSky?: boolean }>;
const LIGHTS = { neutral: [1, 1, 1], warm: [1, 0.83, 0.55], cool: [0.72, 0.87, 1] } as const;
const PAPER: Rgb = [0.79, 0.79, 0.79], PAINTED: Rgb = [0.55, 0.38, 0.24];
const BROWN: Rgb = [0.3, 0.16, 0.1], BLACK: Rgb = [0.035, 0.035, 0.04], PALE: Rgb = [0.62, 0.56, 0.5], RED: Rgb = [0.5, 0.03, 0.03];
/** What each backdrop reflects, so one stop over is the same surface in twice the light. */
const WALLS = { paper: PAPER, cream: [0.84, 0.76, 0.6], 'light grey': [0.53, 0.53, 0.53], 'mid grey': [0.22, 0.22, 0.22], charcoal: [0.045, 0.045, 0.05], black: [0.008, 0.008, 0.009],
  sand: [0.58, 0.44, 0.29], wood: [0.19, 0.08, 0.026], green: [0.098, 0.342, 0.098], teal: [0.019, 0.292, 0.323], blue: [0.117, 0.292, 0.686], pink: [0.807, 0.392, 0.456] } satisfies Record<string, Rgb>;
const SIZE = 64;

/** A side-lit product with a contact shadow on an even backdrop. Exposure and light act on linear light, as in a camera. */
function draw({ stops = 0, light = LIGHTS.neutral, share = 0.2, product = BROWN, backdrop = PAPER, glints = 0, blownSky = false }: Scene) {
  const rgba = new Uint8Array(SIZE * SIZE * 4), inside = new Uint8Array(SIZE * SIZE);
  const high = Math.sqrt(share / 0.8), wide = 0.8 * high, gain = 2 ** stops;
  let seed = 7;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < inside.length; i++) {
    const u = (i % SIZE + 0.5) / SIZE - 0.5, v = (Math.floor(i / SIZE) + 0.5) / SIZE - 0.5;
    const on = Math.abs(u) <= wide / 2 && Math.abs(v) <= high / 2;
    inside[i] = on ? 1 : 0;
    const shade = on ? 0.45 + 1.1 * (u / wide + 0.5) : v > high / 2 && v < high / 2 + 0.05 && Math.abs(u) < wide / 2 ? 0.6 : 1 - 0.12 * (u * u + v * v);
    const surface = on ? product : blownSky && v < -0.05 ? [0.9, 0.95, 1] : backdrop;
    const glint = on && random() < glints / share;
    for (let c = 0; c < 3; c++) {
      const value = glint ? 1 : surface[c]! * shade * light[c]! * gain * (1 + (random() - 0.5) * 0.04);
      rgba[i * 4 + c] = Math.round(linearToSrgbChannel(Math.min(1, value)) * 255);
    }
    rgba[i * 4 + 3] = 255;
  }
  return { rgba, inside };
}
const middle = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
/** Median light of the product and of what is around it, and the hue of the product's median colour. */
function look(rgba: Uint8Array, inside: Uint8Array) {
  const light: [number[], number[]] = [[], []];
  inside.forEach((on, i) => light[on]!.push(0.2126 * LINEAR[rgba[i * 4]!]! + 0.7152 * LINEAR[rgba[i * 4 + 1]!]! + 0.0722 * LINEAR[rgba[i * 4 + 2]!]!));
  return { backdrop: middle(light[0]), product: middle(light[1]), get hue() {
    const colour: number[][] = [[], [], []];
    inside.forEach((on, i) => { if (on) colour.forEach((bytes, c) => bytes.push(rgba[i * 4 + c]!)); });
    const [r, g, b] = colour.map(middle) as [number, number, number];
    return (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180 / Math.PI + 360) % 360;
  } };
}
const hueApart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
function fixed(scene: Scene, kind: AutoCorrectionKind = 'all') {
  const { rgba, inside } = draw(scene), dimensions = { width: SIZE, height: SIZE };
  const plain = analysePhotoStatistics(rgba, undefined, dimensions)!;
  const stats = withExposureEvidence(plain, rgba, undefined, dimensions)!;
  // Both rules often give the same steps, so each result is drawn once.
  const drawn = new Map<string, ReturnType<typeof look>>();
  const after = (operations: readonly CreativeAssignmentOperationValueV1[]) => {
    const key = JSON.stringify(operations), seen = drawn.get(key) ?? look(operations.length ? applyOperationsPreviewRgba(rgba, SIZE, SIZE, operations) : rgba, inside);
    drawn.set(key, seen);
    return seen;
  };
  const operations = autoCorrection(stats, kind), batchOperations = autoCorrection(plain, kind);
  return { plain, stats, operations, exposure: exposureOf(operations), batch: exposureOf(batchOperations),
    get before() { return after([]); }, get after() { return after(operations); }, get batchAfter() { return after(batchOperations); }, rendered: after };
}
const exposureOf = (operations: readonly CreativeAssignmentOperationValueV1[]) => operations.flatMap(op => op.kind === 'exposure' ? [op.exposureMilliEv] : [])[0] ?? 0;
/** A square product half as wide as the frame, both in the display bytes a review saw. */
function flat(backdrop: Rgb, product: Rgb) {
  const rgba = new Uint8Array(SIZE * SIZE * 4), dimensions = { width: SIZE, height: SIZE }, middleAt = (SIZE - 1) / 2;
  for (let i = 0; i < SIZE * SIZE; i++) rgba.set([...(Math.abs(i % SIZE - middleAt) < SIZE / 4 && Math.abs(Math.floor(i / SIZE) - middleAt) < SIZE / 4 ? product : backdrop), 255], i * 4);
  const plain = analysePhotoStatistics(rgba, undefined, dimensions)!, operations = autoCorrection(withExposureEvidence(plain, rgba, undefined, dimensions)!);
  return { batch: exposureOf(autoCorrection(plain)), exposure: exposureOf(operations), operations };
}
/** Removing a yellow cast takes light out of red: an eighth of a stop, which nobody sees as darker. */
const NOT_DARKER = 2 ** -0.125;
const DARK_STOPS = [0, 0.5, 0.75, 1, 1.25, 1.5, 2], SHARES = [0.12, 0.2, 0.35];

describe('the measured correction behind “fix this”, on the photo open in Ask', () => {
  it.each(Object.entries(LIGHTS))('never darkens a photo that is not too bright, in %s light', (name, light) => {
    for (const share of SHARES) for (const dark of DARK_STOPS) for (const [product, kind] of [[BROWN, 'all'], [BROWN, 'light'], [BLACK, 'all'], [PALE, 'all']] as const) {
      const { before, after, batchAfter, exposure } = fixed({ stops: -dark, light, share, product }, kind);
      const scene = `${name} light, ${dark} stops dark, ${share} of the frame, product ${product[0]}, ${kind}`;
      expect(exposure, scene).toBeGreaterThanOrEqual(0);
      // A photo with nothing dark in it may be hazy, so a pale product keeps the contrast the batch rule gives it.
      const floor = (part: 'backdrop' | 'product') => product === PALE ? Math.min(NOT_DARKER, batchAfter[part] / before[part] - 0.001) : NOT_DARKER;
      expect(after.backdrop / before.backdrop, `${scene}: backdrop`).toBeGreaterThan(floor('backdrop'));
      expect(after.product / before.product, `${scene}: product`).toBeGreaterThan(floor('product'));
    }
  });

  it('does with the light what the batch rule does, and only leaves out its darkening of what may be white paper', () => {
    const wall = (name: keyof typeof WALLS) => WALLS[name] as Rgb;
    for (const name of Object.keys(WALLS) as (keyof typeof WALLS)[]) for (const product of [BLACK, BROWN, RED, PALE]) for (const stops of [-1.5, -0.75, 0, 1]) for (const share of [0.12, 0.35]) {
      const { exposure, batch } = fixed({ backdrop: wall(name), product, stops, share });
      const scene = `${name}, ${stops} stops, product ${product[0]}, ${share} of the frame`;
      if (exposure !== batch) expect([exposure, batch < 0], scene).toEqual([0, true]);
      // A product with parts brighter than a grey wall shows that the wall is not white paper.
      if ((/paper|cream/u.test(name) || name === 'light grey' && (product === BLACK || product === BROWN)) && stops <= 0) expect(exposure, scene).toBe(Math.max(0, batch));
      // A coloured or dark wall says nothing about paper: the light there is the batch rule's, whatever stands on it.
      if (/charcoal|black|wood|green|teal|blue|pink/u.test(name)) expect(exposure, scene).toBe(batch);
    }
  });

  it.each<[string, Rgb]>([['green', [88, 158, 88]], ['teal', [38, 147, 154]], ['blue', [96, 147, 216]]])('leaves a well exposed black product on a %s backdrop as it is', (_name, backdrop) => {
    const { batch, exposure } = flat(backdrop, [39, 39, 41]);
    expect([batch, exposure]).toEqual([0, 0]);
  });

  it.each<[string, Rgb, Rgb]>([['red on sand', [255, 241, 201], [255, 69, 69]], ['red on green', [168, 255, 168], [255, 97, 97]], ['navy on teal', [79, 255, 255], [80, 97, 162]]])(
    'brings a blown-out photo down as far as the batch rule does: %s', (_name, backdrop, product) => {
      const { batch, exposure } = flat(backdrop, product);
      expect(batch).toBeLessThanOrEqual(-800);
      expect(exposure).toBe(batch);
    });

  it('is no further from the photo in the right light than the batch rule, except where nothing in the photo can tell', () => {
    const worse = new Set<string>();
    for (const [name, backdrop] of Object.entries(WALLS) as [string, Rgb][]) for (const product of [BLACK, BROWN, PALE]) {
      const truth = fixed({ backdrop, product }).before;
      const off = (seen: typeof truth) => Math.abs(Math.log2(seen.backdrop / truth.backdrop)) + Math.abs(Math.log2(seen.product / truth.product));
      for (const [when, stops] of [['under', -1], ['right', 0], ['over', 1]] as const) for (const light of [LIGHTS.neutral, LIGHTS.warm]) {
        const { after, batchAfter } = fixed({ backdrop, product, stops, light });
        if (off(after) > off(batchAfter) + 0.1) worse.add(`${name}, ${when}`);
      }
    }
    // A grey wall one stop over with nothing clipped is, pixel for pixel, white paper in less light.
    expect([...worse].filter(scene => scene !== 'mid grey, over')).toEqual([]);
  });

  it('leaves a well exposed white backdrop white, for “fix this” and for “make it pop”', () => {
    for (const light of Object.values(LIGHTS)) for (const white of [0.79, 0.88, 0.95]) for (const product of [BROWN, BLACK, PALE]) {
      const { exposure, before, after, stats, rendered } = fixed({ light, product, backdrop: [white, white, white] });
      expect(exposure).toBe(0);
      expect(after.backdrop / before.backdrop).toBeGreaterThan(NOT_DARKER);
      expect(rendered(measuredEnhancement(stats, 'pop').filter(op => op.kind !== 'clarity')).backdrop / before.backdrop).toBeGreaterThan(NOT_DARKER);
    }
  });

  it('still brings a photo down when it is blown out, and not for a glint', () => {
    for (const scene of [
      { stops: 1, backdrop: PAINTED }, { stops: 1.5, backdrop: PAINTED }, { stops: 1, light: LIGHTS.warm, backdrop: PAINTED },
      { stops: 0.5, light: LIGHTS.warm, product: PALE }, { stops: 1, backdrop: BROWN, blownSky: true }, { stops: 1.5, backdrop: BROWN, blownSky: true },
    ] satisfies Scene[]) {
      const { exposure, batch, before, after } = fixed(scene);
      expect(exposure, JSON.stringify(scene)).toBe(batch);
      expect(exposure, JSON.stringify(scene)).toBeLessThanOrEqual(-300);
      expect(after.product, JSON.stringify(scene)).toBeLessThan(before.product);
    }
    const glinting = fixed({ stops: -0.5, glints: 0.01 });
    expect(glinting.stats.highlightChannel).toBe(1);
    expect([glinting.exposure, glinting.batch < 0]).toEqual([0, true]);
  });

  it('still gives a faded photo on white its contrast back', () => {
    const { exposure, operations } = flat([172, 172, 172], [125, 125, 125]);
    expect(exposure).toBe(0);
    expect(operations).toContainEqual(expect.objectContaining({ kind: 'brightness-contrast', brightnessPermille: 0 }));
  });

  it('keeps the product close to its own hue', () => {
    for (const share of SHARES) {
      const own = fixed({ share }).before.hue;
      for (const dark of DARK_STOPS) {
        const neutral = fixed({ stops: -dark, share });
        expect(hueApart(neutral.after.hue, neutral.before.hue), `neutral, ${dark} stops dark`).toBeLessThan(4);
        for (const light of [LIGHTS.warm, LIGHTS.cool]) {
          const { before, after } = fixed({ stops: -dark, light, share });
          // Taking out the light's own colour may move the hue, but towards the product's hue in neutral light.
          expect(hueApart(after.hue, own), `light ${light[0]}, ${dark} stops dark`).toBeLessThanOrEqual(hueApart(before.hue, own) + 1);
          expect(hueApart(after.hue, before.hue)).toBeLessThan(16);
        }
      }
    }
  });
});

describe('the same correction without exposure evidence, as catalogue batches and project sets run it', () => {
  it('keeps the exposure it had', () => {
    // Recorded before the rule above existed. A change here changes every catalogue batch: prove that one on its own.
    const steps = DARK_STOPS.map(dark => autoCorrection(fixed({ stops: -dark }).plain).flatMap(op => op.kind === 'exposure' ? [op.exposureMilliEv] : []));
    expect(steps).toEqual([[], [-1000], [-869], [-617], [-369], [], []]);
    expect(Object.hasOwn(fixed({}).plain, 'exposureEvidence')).toBe(false);
  });

  it('gives “make it pop”, “make it nicer”, “make it look professional” and “it looks flat” the same edit with and without it', () => {
    for (const light of Object.values(LIGHTS)) for (const dark of DARK_STOPS) for (const wish of ['pop', 'nicer', 'professional', 'vitality'] as const) {
      const { plain, stats } = fixed({ stops: -dark, light });
      expect(measuredEnhancement(stats, wish)).toEqual(measuredEnhancement(plain, wish));
    }
  });
});
