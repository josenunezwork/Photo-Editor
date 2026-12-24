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
const PAPER: Rgb = [0.79, 0.79, 0.79], GREY: Rgb = [0.4, 0.4, 0.4], PAINTED: Rgb = [0.55, 0.38, 0.24];
const BROWN: Rgb = [0.3, 0.16, 0.1], BLACK: Rgb = [0.035, 0.035, 0.04], PALE: Rgb = [0.62, 0.56, 0.5];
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
/** Median light of the product and of what is around it, and the product's median colour. */
function look(rgba: Uint8Array, inside: Uint8Array) {
  const light: [number[], number[]] = [[], []], colour: number[][] = [[], [], []];
  inside.forEach((on, i) => {
    const [r, g, b] = [rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!];
    light[on]!.push(0.2126 * LINEAR[r]! + 0.7152 * LINEAR[g]! + 0.0722 * LINEAR[b]!);
    if (on) [r, g, b].forEach((byte, c) => colour[c]!.push(byte));
  });
  const [r, g, b] = colour.map(middle) as [number, number, number];
  return { backdrop: middle(light[0]), product: middle(light[1]), hue: (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180 / Math.PI + 360) % 360 };
}
const hueApart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
function fixed(scene: Scene, kind: AutoCorrectionKind = 'all') {
  const { rgba, inside } = draw(scene), dimensions = { width: SIZE, height: SIZE };
  const plain = analysePhotoStatistics(rgba, undefined, dimensions)!;
  const stats = withExposureEvidence(plain, rgba, undefined, dimensions)!;
  const after = (operations: readonly CreativeAssignmentOperationValueV1[]) => look(applyOperationsPreviewRgba(rgba, SIZE, SIZE, operations), inside);
  const operations = autoCorrection(stats, kind);
  const exposure = operations.find(op => op.kind === 'exposure');
  return { plain, stats, operations, exposure: exposure?.kind === 'exposure' ? exposure.exposureMilliEv : 0, before: look(rgba, inside), after: after(operations), rendered: after };
}
/** Removing a yellow cast takes light out of red: a tenth of a stop, which nobody sees as darker. */
const NOT_DARKER = 2 ** -0.1;
const DARK_STOPS = [0, 0.5, 0.75, 1, 1.25, 1.5, 2], SHARES = [0.12, 0.2, 0.35];

describe('the measured correction behind “fix this”, on the photo open in Ask', () => {
  it.each(Object.entries(LIGHTS))('never darkens a photo that is not too bright, in %s light', (name, light) => {
    for (const share of SHARES) for (const dark of DARK_STOPS) for (const [product, kind] of [[BROWN, 'all'], [BROWN, 'light'], [BLACK, 'all'], [PALE, 'all']] as const) {
      const { before, after, exposure } = fixed({ stops: -dark, light, share, product }, kind);
      const scene = `${name} light, ${dark} stops dark, ${share} of the frame, product ${product[0]}, ${kind}`;
      expect(exposure, scene).toBeGreaterThanOrEqual(0);
      expect(after.backdrop / before.backdrop, `${scene}: backdrop`).toBeGreaterThan(NOT_DARKER);
      expect(after.product / before.product, `${scene}: product`).toBeGreaterThan(NOT_DARKER);
    }
  });

  it('lifts a dim photo when the product is dark too, until white paper is nearly white', () => {
    for (const light of [LIGHTS.neutral, LIGHTS.warm]) {
      const { exposure, before, after, stats } = fixed({ stops: -1, light });
      expect(exposure).toBeGreaterThanOrEqual(800);
      expect(after.backdrop).toBeGreaterThan(0.6);
      expect(after.backdrop).toBeLessThan(0.95);
      expect(after.product / before.product).toBeGreaterThan(1.7);
      expect(stats.exposureEvidence?.product?.medianLuminance).toBeLessThan(0.12);
    }
  });

  it('leaves the light alone when only the backdrop is dim, or when the product has parts brighter than it', () => {
    expect(fixed({ stops: -1, product: PALE }).exposure).toBe(0);
    expect(fixed({ stops: -0.5 }).exposure).toBe(0);
    // Paper is never darker than what stands on it, so this backdrop is a grey wall and the photo is right.
    const { stats, plain } = fixed({ product: BLACK, backdrop: GREY });
    const labelled = { ...stats, exposureEvidence: { ...stats.exposureEvidence!, product: { medianLuminance: 0.037, highLuminance: 0.7 } } };
    expect(autoCorrection(labelled).some(op => op.kind === 'exposure')).toBe(false);
    expect(autoCorrection(plain).some(op => op.kind === 'exposure')).toBe(true);
  });

  it('leaves a well exposed white backdrop white, for “fix this” and for “make it pop”', () => {
    for (const light of Object.values(LIGHTS)) for (const white of [0.79, 0.88, 0.95]) for (const product of [BROWN, BLACK, PALE]) {
      const { exposure, before, after, stats, rendered } = fixed({ light, product, backdrop: [white, white, white] });
      expect(exposure).toBe(0);
      expect(after.backdrop / before.backdrop).toBeGreaterThan(NOT_DARKER);
      expect(rendered(measuredEnhancement(stats, 'pop').filter(op => op.kind !== 'clarity')).backdrop / before.backdrop).toBeGreaterThan(NOT_DARKER);
    }
  });

  it('still brings a photo down when it is blown out', () => {
    for (const scene of [
      { stops: 1, backdrop: PAINTED }, { stops: 1.5, backdrop: PAINTED }, { stops: 1, light: LIGHTS.warm, backdrop: PAINTED },
      { stops: 0.5, light: LIGHTS.warm, product: PALE }, { stops: 1, backdrop: BROWN, blownSky: true }, { stops: 1.5, backdrop: BROWN, blownSky: true },
    ] satisfies Scene[]) {
      const { exposure, before, after } = fixed(scene);
      expect(exposure, JSON.stringify(scene)).toBeLessThanOrEqual(-300);
      expect(after.product, JSON.stringify(scene)).toBeLessThan(before.product);
    }
  });

  it('does not take glints or a vivid colour at its limit for a blown-out photo', () => {
    const glinting = fixed({ stops: -0.5, glints: 0.02 });
    expect(glinting.stats.highlightChannel).toBe(1);
    expect(glinting.stats.exposureEvidence?.blownFraction).toBeLessThan(0.05);
    expect(glinting.exposure).toBe(0);
    const vivid = fixed({ product: [1.4, 0.02, 0.02], share: 0.35, backdrop: GREY });
    expect(vivid.stats.exposureEvidence?.blownFraction).toBe(0);
    expect(vivid.exposure).toBe(0);
  });

  it('keeps the product close to its own hue', () => {
    for (const dark of DARK_STOPS) for (const share of SHARES) {
      const own = fixed({ share }).before.hue;
      const neutral = fixed({ stops: -dark, share });
      expect(hueApart(neutral.after.hue, neutral.before.hue), `neutral, ${dark} stops dark`).toBeLessThan(4);
      for (const light of [LIGHTS.warm, LIGHTS.cool]) {
        const { before, after } = fixed({ stops: -dark, light, share });
        // Taking out the light's own colour may move the hue, but towards the product's hue in neutral light.
        expect(hueApart(after.hue, own), `light ${light[0]}, ${dark} stops dark`).toBeLessThanOrEqual(hueApart(before.hue, own) + 1);
        expect(hueApart(after.hue, before.hue)).toBeLessThan(16);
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

  it('gives “make it pop”, “make it nicer” and “it looks flat” the same edit with and without it', () => {
    for (const light of Object.values(LIGHTS)) for (const dark of DARK_STOPS) for (const wish of ['pop', 'nicer', 'vitality'] as const) {
      const { plain, stats } = fixed({ stops: -dark, light });
      expect(measuredEnhancement(stats, wish)).toEqual(measuredEnhancement(plain, wish));
    }
  });
});
