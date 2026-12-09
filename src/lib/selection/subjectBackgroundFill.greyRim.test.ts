import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { replaceSubjectBackground } from './subjectBackgroundFill';

type Rgb = readonly [number, number, number];
const SIZE = 96, CENTRE_X = 48.3, CENTRE_Y = 47.6, RADIUS = 30;
const PRODUCT: Rgb = [40, 60, 90], GREY: Rgb = [128, 128, 128], WHITE: Rgb = [255, 255, 255];

/** Exact coverage of a disc by 8x8 supersampling: the photo's real, sub-pixel edge. */
function discCoverage(radius: number): Float64Array {
  const coverage = new Float64Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    let inside = 0;
    for (let sy = 0; sy < 8; sy += 1) for (let sx = 0; sx < 8; sx += 1) {
      if (Math.hypot(x + (sx + 0.5) / 8 - CENTRE_X, y + (sy + 0.5) / 8 - CENTRE_Y) <= radius) inside += 1;
    }
    coverage[y * SIZE + x] = inside / 64;
  }
  return coverage;
}

const mix = (coverage: number, front: Rgb, back: Rgb, c: number) =>
  encodeLinear(coverage * SRGB8_TO_LINEAR[front[c]!]! + (1 - coverage) * SRGB8_TO_LINEAR[back[c]!]!);

/** A known product photographed over a known backdrop, blended in linear light as a lens does. */
function photograph(coverage: Float64Array, backdrop: Rgb, paint?: (x: number, y: number) => Rgb | null): Uint8Array {
  const rgba = new Uint8Array(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i += 1) {
    const front = paint?.(i % SIZE, Math.floor(i / SIZE)) ?? PRODUCT;
    for (let c = 0; c < 3; c += 1) rgba[i * 4 + c] = mix(coverage[i]!, front, backdrop, c);
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

/** A matte as the finder hands it over: the right shape, `grow` pixels too wide, with a one-pixel soft edge. */
function coarseMatte(grow: number): Uint8Array {
  const matte = new Uint8Array(SIZE * SIZE);
  for (let i = 0; i < matte.length; i += 1) {
    const r = Math.hypot(i % SIZE + 0.5 - CENTRE_X, Math.floor(i / SIZE) + 0.5 - CENTRE_Y);
    matte[i] = Math.round(255 * Math.max(0, Math.min(1, RADIUS + grow + 0.5 - r)));
  }
  return matte;
}

describe('grey-backdrop rim', () => {
  it('clears backdrop a too-wide matte left on the rim and unmixes the real edge to the product colour', () => {
    const truth = discCoverage(RADIUS), subjectAlpha = coarseMatte(1);
    const rgba = photograph(truth, GREY);
    const result = replaceSubjectBackground({ width: SIZE, height: SIZE, rgba, subjectAlpha, background: WHITE, shadow: 'none' });
    let backdropInMatte = 0, edge = 0, lowered = 0, worstBackdrop = 255, worstEdge = 0, worstCoverage = 0;
    for (let i = 0; i < truth.length; i += 1) {
      if (subjectAlpha[i] === 0) continue;
      if (result.alpha[i]! < subjectAlpha[i]! / 255 - 1e-6) lowered += 1;
      const r = Math.hypot(i % SIZE + 0.5 - CENTRE_X, Math.floor(i / SIZE) + 0.5 - CENTRE_Y);
      if (truth[i] === 0 && subjectAlpha[i]! >= 128) {
        // Pure grey backdrop that the matte calls product: it must come out as the new white background.
        backdropInMatte += 1;
        worstBackdrop = Math.min(worstBackdrop, result.rgba[i * 4]!, result.rgba[i * 4 + 1]!, result.rgba[i * 4 + 2]!);
      } else if (truth[i]! > 0 && truth[i]! < 1) {
        // A real edge pixel: the product colour over white at its true coverage, compared in linear light.
        edge += 1;
        for (let c = 0; c < 3; c += 1) {
          const ideal = truth[i]! * SRGB8_TO_LINEAR[PRODUCT[c]!]! + 1 - truth[i]!;
          worstEdge = Math.max(worstEdge, Math.abs(SRGB8_TO_LINEAR[result.rgba[i * 4 + c]!]! - ideal));
        }
        worstCoverage = Math.max(worstCoverage, Math.abs(result.alpha[i]! - truth[i]!));
      } else if (r < RADIUS - 3) {
        expect([result.rgba[i * 4], result.rgba[i * 4 + 1], result.rgba[i * 4 + 2]]).toEqual([...PRODUCT]);
      }
    }
    // The scene reaches the changed code: the matte holds backdrop, and the rim pass lowered it.
    expect(backdropInMatte).toBeGreaterThan(60);
    expect(edge).toBeGreaterThan(150);
    expect(lowered).toBeGreaterThan(backdropInMatte);
    expect(worstBackdrop).toBeGreaterThanOrEqual(250);
    // Before the rim pass these read 135 (grey left in place), 0.78 and 1.
    expect(worstEdge).toBeLessThanOrEqual(0.06);
    expect(worstCoverage).toBeLessThanOrEqual(0.08);
  });

  it('only ever lowers coverage, so a soft shadow beside the product is never pulled into it', () => {
    const truth = discCoverage(RADIUS), subjectAlpha = coarseMatte(1);
    const rgba = photograph(truth, GREY);
    // A neutral contact shadow on the backdrop under the product, darkest where it touches.
    for (let i = 0; i < truth.length; i += 1) {
      const x = i % SIZE, y = Math.floor(i / SIZE), r = Math.hypot(x + 0.5 - CENTRE_X, y + 0.5 - CENTRE_Y);
      if (y <= CENTRE_Y || r > RADIUS + 9) continue;
      const shade = 1 - 0.55 * Math.max(0, 1 - Math.max(0, r - RADIUS) / 9);
      for (let c = 0; c < 3; c += 1) rgba[i * 4 + c] = mix(truth[i]!, PRODUCT, [GREY[0] * shade, GREY[1] * shade, GREY[2] * shade].map(Math.round) as unknown as Rgb, c);
    }
    const result = replaceSubjectBackground({ width: SIZE, height: SIZE, rgba, subjectAlpha, background: WHITE, shadow: 'none' });
    for (let i = 0; i < truth.length; i += 1) {
      expect(result.alpha[i]!).toBeLessThanOrEqual(subjectAlpha[i]! / 255 + 1e-6);
      if (subjectAlpha[i] === 0) expect([result.rgba[i * 4], result.rgba[i * 4 + 1], result.rgba[i * 4 + 2]]).toEqual([...WHITE]);
    }
  });

  it('keeps a backdrop-coloured bevel that sits behind an opaque product edge', () => {
    // An exact matte; the product has a dark outline with a ring the colour of the backdrop just inside it.
    const truth = discCoverage(RADIUS), subjectAlpha = coarseMatte(0);
    const ring = (x: number, y: number) => {
      const r = Math.hypot(x + 0.5 - CENTRE_X, y + 0.5 - CENTRE_Y);
      return r > RADIUS - 1.6 ? [12, 14, 18] as const : r > RADIUS - 3.2 ? GREY : null;
    };
    const rgba = photograph(truth, GREY, ring);
    const result = replaceSubjectBackground({ width: SIZE, height: SIZE, rgba, subjectAlpha, background: WHITE, shadow: 'none' });
    let bevel = 0;
    for (let i = 0; i < truth.length; i += 1) {
      const r = Math.hypot(i % SIZE + 0.5 - CENTRE_X, Math.floor(i / SIZE) + 0.5 - CENTRE_Y);
      if (r <= RADIUS - 3.2 || r > RADIUS - 2.3) continue;
      bevel += 1;
      expect([result.rgba[i * 4], result.rgba[i * 4 + 1], result.rgba[i * 4 + 2]]).toEqual([...GREY]);
    }
    expect(bevel).toBeGreaterThan(100);
  });

  it('leaves the matte coverage alone when the new background is the colour of the old backdrop', () => {
    const subjectAlpha = coarseMatte(1);
    const rgba = photograph(discCoverage(RADIUS), WHITE);
    const result = replaceSubjectBackground({ width: SIZE, height: SIZE, rgba, subjectAlpha, background: WHITE, shadow: 'none' });
    for (let i = 0; i < subjectAlpha.length; i += 1) expect(result.alpha[i]!).toBeCloseTo(subjectAlpha[i]! / 255, 6);
  });
});
