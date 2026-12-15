import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import * as morphology from '@/lib/marketplace/morphology';
import { estimateStudioSweepField, sampleStudioSweepAt, type StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import {
  decontaminateSubjectForeground, ENCLOSED_GAP_MIN_SHARE, encodeLinearFrameFast, frameRenderHelpersForTest, setFrameFastPathsForTest,
} from './subjectBackgroundFill';
import { measureRefractiveRimProfiles, withinRefractiveRim } from './subjectMattePreparation';

// `decontaminateSubjectForeground` holds fewer planes at its peak: the enclosed-backdrop search runs before the output
// planes exist and reuses its colour-difference plane for its result, the Float32 glass factor exists only when the
// tone curves or the refractive rim read it, and both distance planes are Int32. Every output must stay the same byte:
// 200 seeded synthetic frames are compared with a private copy of the function as it was (`referenceDecontaminate`,
// below the tests), which follows later rule changes. Synthetic pixels only.

vi.mock('@/lib/marketplace/morphology', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/marketplace/morphology')>();
  return {
    ...original,
    squaredDistanceTransform: vi.fn(original.squaredDistanceTransform),
    squaredDistanceTransformInto: vi.fn(original.squaredDistanceTransformInto),
  };
});

const encodeLinear = encodeLinearFrameFast;
const squaredDistanceTransform = morphology.squaredDistanceTransform;
type Input = Parameters<typeof decontaminateSubjectForeground>[0];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A studio sweep with one product: soft or hard edge, pale (near the sweep, ribbed) or coloured body, an optional
 * backdrop-coloured gap inside it, an optional floor shade under it, optionally running off a frame edge.
 */
function frame(seed: number): { input: Input; features: string[] } {
  const rnd = mulberry32(seed * 7919 + 13);
  const pick = (p: number) => rnd() < p;
  const width = 160 + Math.floor(rnd() * 70), height = 160 + Math.floor(rnd() * 70);
  const tint = [Math.floor(rnd() * 8), Math.floor(rnd() * 8), Math.floor(rnd() * 8)];
  const base = 205 + Math.floor(rnd() * 35);
  const edgeContact = pick(0.25), pale = pick(0.4), gap = pick(0.4), shade = pick(0.5);
  const soft = pick(0.3) ? 0 : 0.5 + rnd() * 4;
  const cx = edgeContact ? width * (pick(0.5) ? 0.12 : 0.88) : width * (0.4 + rnd() * 0.2);
  const cy = height * (0.4 + rnd() * 0.15), rx = width * (0.2 + rnd() * 0.15), ry = height * (0.22 + rnd() * 0.15);
  const col = [Math.floor(rnd() * 200), Math.floor(rnd() * 200), Math.floor(rnd() * 200)];
  const rgba = new Uint8Array(width * height * 4), subjectAlpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      let bg = base + Math.round(12 * (y / height));
      const footY = cy + ry;
      if (shade && y > footY && y < footY + height * 0.08 && Math.abs(x - cx) < rx) bg -= Math.round(30 * (1 - (y - footY) / (height * 0.08)));
      const dx = (x - cx) / rx, dy = (y - cy) / ry, r = Math.sqrt(dx * dx + dy * dy);
      const a = soft === 0 ? (r <= 1 ? 1 : 0) : Math.max(0, Math.min(1, (1 - r) * Math.min(rx, ry) / soft + 0.5));
      const inGap = gap && Math.abs(dx) < 0.3 && Math.abs(dy) < 0.3;
      for (let c = 0; c < 3; c += 1) {
        const b = Math.min(255, bg + tint[c]!);
        const fg = inGap ? b : pale ? b - (Math.floor(x / 6) % 2 ? 3 : 26) : col[c]! + ((x * 3 + y) & 15);
        rgba[p + c] = Math.max(0, Math.min(255, Math.round(a * fg + (1 - a) * b + (rnd() - 0.5) * 3)));
      }
      rgba[p + 3] = 255;
      subjectAlpha[i] = Math.round(a * 255);
    }
  }
  const sweep = pick(0.85) ? estimateStudioSweepField({ width, height, data: rgba }) : null;
  const gamma = 0.8 + rnd() * 0.5;
  const lut = new Uint8Array(256).map((_, v) => Math.round(255 * (v / 255) ** gamma));
  const input: Input = {
    width, height, rgba, subjectAlpha, sweep,
    background: pick(0.6) ? [255, 255, 255] : [200 + Math.floor(rnd() * 40), 200 + Math.floor(rnd() * 40), 210],
    glassBodyOnlyWhenRecognised: pick(0.5),
    refractiveTrimap: pick(0.25),
    preserveOpaqueInterior: pick(0.15),
    sourceHasStraightAlpha: pick(0.1),
    toneLuts: pick(0.4) ? [lut, lut, lut] : null,
  };
  const features = [
    sweep ? 'sweep' : 'no-sweep', soft ? 'soft' : 'hard', pale ? 'pale' : 'coloured', gap ? 'gap' : '', shade ? 'shade' : '',
    edgeContact ? 'edge' : '', input.glassBodyOnlyWhenRecognised ? 'glassOnlyRecognised' : 'glassAny',
    input.refractiveTrimap ? 'trimap' : '', input.preserveOpaqueInterior ? 'interior' : '', input.toneLuts ? 'luts' : '',
    sweep && !input.preserveOpaqueInterior ? 'normalizeGlass' : '',
  ].filter(Boolean);
  return { input, features };
}

function expectSame(input: Input, label: string): ReturnType<typeof decontaminateSubjectForeground> {
  const lean = decontaminateSubjectForeground(input), ref = referenceDecontaminate(input);
  expect(Buffer.from(lean.foreground).equals(Buffer.from(ref.foreground)), `${label} foreground`).toBe(true);
  expect(Buffer.from(lean.alpha.buffer).equals(Buffer.from(ref.alpha.buffer)), `${label} alpha`).toBe(true);
  expect(lean.glassModified ? Buffer.from(lean.glassModified) : null, `${label} glassModified`)
    .toEqual(ref.glassModified ? Buffer.from(ref.glassModified) : null);
  expect(lean.bodyAltered, `${label} bodyAltered`).toBe(ref.bodyAltered);
  return lean;
}

/** A column-shaped product exactly 11 px wide: its centre lies at squared depth 36, the body check's reach for small frames. */
function reachEdgeFrame(): Input {
  const width = 40, height = 80, rgba = new Uint8Array(width * height * 4).fill(235), subjectAlpha = new Uint8Array(width * height);
  for (let y = 10; y <= 70; y += 1) {
    for (let x = 15; x <= 25; x += 1) {
      const i = y * width + x;
      rgba[i * 4] = 20; rgba[i * 4 + 1] = 20; rgba[i * 4 + 2] = 20;
      // The centre column is a touch soft (still inside the body check's 250 outline), so the unmix darkens it.
      subjectAlpha[i] = x === 20 ? 252 : 255;
    }
  }
  return { width, height, rgba, subjectAlpha, glassBodyOnlyWhenRecognised: true };
}

describe('decontaminateSubjectForeground with fewer planes', () => {
  beforeEach(() => { vi.mocked(morphology.squaredDistanceTransformInto).mockClear(); vi.mocked(morphology.squaredDistanceTransform).mockClear(); });
  afterEach(() => setFrameFastPathsForTest(true));

  it('gives the same bytes as the old function on 200 seeded synthetic frames', () => {
    const seen = new Map<string, number>();
    for (let seed = 0; seed < 200; seed += 1) {
      const { input, features } = frame(seed);
      for (const f of features) seen.set(f, (seen.get(f) ?? 0) + 1);
      const out = expectSame(input, `seed ${seed} [${features.join(' ')}]`);
      const glass = out.glassModified?.some((v) => v === 1) ?? false;
      if (glass) seen.set('glassChanged', (seen.get('glassChanged') ?? 0) + 1);
      if (glass && input.glassBodyOnlyWhenRecognised && !input.refractiveTrimap) seen.set('enclosedGlass', (seen.get('enclosedGlass') ?? 0) + 1);
    }
    console.log(`lean-planes coverage: ${[...seen].map(([k, v]) => `${k}=${v}`).join(' ')}; Int32 distance planes ${vi.mocked(morphology.squaredDistanceTransformInto).mock.calls.length}`);
    for (const f of ['sweep', 'no-sweep', 'soft', 'hard', 'pale', 'gap', 'shade', 'edge', 'glassOnlyRecognised', 'glassAny', 'trimap', 'interior', 'luts', 'normalizeGlass']) {
      expect(seen.get(f) ?? 0, f).toBeGreaterThanOrEqual(10);
    }
    expect(seen.get('glassChanged') ?? 0).toBeGreaterThanOrEqual(20);
    expect(seen.get('enclosedGlass') ?? 0).toBeGreaterThanOrEqual(5);
    // The opaque-interior plane is Int32; the look runner's body check stamps discs along the outline instead of a
    // transform on the fast path (subjectBackgroundFill.decontam.test.ts), so only the interior frames count here.
    expect(vi.mocked(morphology.squaredDistanceTransformInto).mock.calls.length).toBeGreaterThan(10);
  });

  it('counts a pixel at exactly the body reach as edge, not body (the Int32 depth plane is compared with <=)', () => {
    const input = reachEdgeFrame();
    expect(expectSame(input, 'reach edge (disc stamps)').bodyAltered).toBeUndefined();
    setFrameFastPathsForTest(false);
    const out = expectSame(input, 'reach edge');
    expect(out.bodyAltered).toBeUndefined();
    expect(vi.mocked(morphology.squaredDistanceTransformInto)).toHaveBeenCalled();
  });

  it('falls back to the Float64 transform when squared distances would not fit Int32, with the same bytes', () => {
    const width = 46342, height = 2;
    expect((width - 1) ** 2 + (height - 1) ** 2).toBeGreaterThanOrEqual(morphology.SQUARED_DISTANCE_NO_SITE);
    const rgba = new Uint8Array(width * height * 4).fill(240), subjectAlpha = new Uint8Array(width * height);
    for (let x = 1000; x < 1400; x += 1) for (let y = 0; y < height; y += 1) {
      const i = y * width + x;
      subjectAlpha[i] = x < 1003 ? 120 : 255;
      rgba[i * 4] = 30; rgba[i * 4 + 1] = 60; rgba[i * 4 + 2] = 90;
    }
    expectSame({ width, height, rgba, subjectAlpha, glassBodyOnlyWhenRecognised: true }, 'wide strip (disc stamps)');
    vi.mocked(morphology.squaredDistanceTransform).mockClear();
    // Without the fast paths the look runner's body check runs the transform, so both planes take the Float64 fallback.
    setFrameFastPathsForTest(false);
    expectSame({ width, height, rgba, subjectAlpha, glassBodyOnlyWhenRecognised: true }, 'wide strip');
    expectSame({ width, height, rgba, subjectAlpha, preserveOpaqueInterior: true }, 'wide strip interior');
    expect(vi.mocked(morphology.squaredDistanceTransformInto)).not.toHaveBeenCalled();
    expect(vi.mocked(morphology.squaredDistanceTransform).mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it('has Int32 room for every squared distance of a 12 MP frame and far beyond', () => {
    for (const [w, h] of [[4243, 2828], [4000, 3000], [16384, 16384]] as const) {
      expect((w - 1) ** 2 + (h - 1) ** 2).toBeLessThan(2 ** 31 - 1);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Private reference: `decontaminateSubjectForeground` and the helpers it reads, copied unchanged from main at 791f7bd479
// (before this change). Only the name of the entry point differs.
// ---------------------------------------------------------------------------------------------------------------------

const ALPHA_SNAP = 1e-6;
/** Squared linear-light distance the local product and backdrop colours must differ by before a rim pixel is re-measured. */
const RIM_MIN_CONTRAST = 0.025;
/** Largest squared linear-light distance from the product-to-backdrop mix line at which a rim pixel still reads as a mix. */
const RIM_MAX_RESIDUAL = 0.004;
/**
 * Squared linear-light distance between the old backdrop and the new background below which leftover
 * backdrop on a rim is invisible: a neutral backdrop of about sRGB 246 or lighter under a white background.
 */
const RIM_MIN_BACKDROP_CHANGE = 0.02;

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}
type Rgb8 = readonly [number, number, number];
const WHITE: Rgb8 = [255, 255, 255];

function linearBackground(background: Rgb8): readonly [number, number, number] {
  return [SRGB8_TO_LINEAR[background[0]]!, SRGB8_TO_LINEAR[background[1]]!, SRGB8_TO_LINEAR[background[2]]!];
}

/**
 * Byte coverage as `0..1`. A plain loop: `Float32Array.from(bytes, fn)` goes through the iterator
 * protocol and measured about 50 times slower on a 12 MP matte.
 */
function unitCoverage(coverage8: Uint8Array): Float32Array {
  const out = new Float32Array(coverage8.length);
  for (let i = 0; i < out.length; i += 1) out[i] = coverage8[i]! / 255;
  return out;
}

/**
 * Depth, in source pixels, of the rim band whose coverage is re-measured from colour. Mattes are
 * made on a working grid of at most 768 px a side and upsampled, so the band is about one and a
 * half working pixels: the matte's positional slack. On eight 1 MP shop photos a band of 2 px left
 * less backdrop and changed fewer product pixels than 3 px.
 */
function subjectRimDepth(width: number, height: number): number {
  return Math.max(2, Math.min(8, Math.min(width, height) / 500));
}

/**
 * Squared distance from each pixel inside the matte's half-coverage outline to the nearest pixel
 * outside it: `0` outside, `255` deeper than `rimDepth`. Only the band is visited, so a 12 MP matte
 * costs a scan and not a full distance transform.
 */
function subjectRimDepthSq(width: number, height: number, subjectAlpha: Uint8Array, rimDepth: number): Uint8Array {
  const depthSq = new Uint8Array(width * height);
  for (let i = 0; i < depthSq.length; i += 1) if (subjectAlpha[i]! >= 128) depthSq[i] = 255;
  const radius = Math.floor(rimDepth), limitSq = rimDepth * rimDepth;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (depthSq[i] !== 0) continue;
      const beside = (x > 0 && subjectAlpha[i - 1]! >= 128) || (x + 1 < width && subjectAlpha[i + 1]! >= 128)
        || (y > 0 && subjectAlpha[i - width]! >= 128) || (y + 1 < height && subjectAlpha[i + width]! >= 128);
      if (!beside) continue;
      const y0 = Math.max(0, y - radius), y1 = Math.min(height - 1, y + radius);
      const x0 = Math.max(0, x - radius), x1 = Math.min(width - 1, x + radius);
      for (let ny = y0; ny <= y1; ny += 1) {
        for (let nx = x0; nx <= x1; nx += 1) {
          const d = (nx - x) * (nx - x) + (ny - y) * (ny - y), j = ny * width + nx;
          if (d <= limitSq && d < depthSq[j]!) depthSq[j] = d;
        }
      }
    }
  }
  return depthSq;
}

/** Largest linear-light gain over the backdrop that still reads as a sharpening halo rather than a highlight. */
const RIM_HALO_MAX_GAIN = 1.35;
/** Largest spread of the per-channel gain: a halo brightens the backdrop's own colour. */
const RIM_HALO_MAX_SPREAD = 0.1;
/**
 * Squared linear-light backdrop-to-background distance from which a halo is visible: an off-white backdrop of
 * about sRGB 239 under white leaves a halo at the new background's own colour, a grey one a pale line.
 */
const RIM_HALO_MIN_BACKDROP_CHANGE = 0.1;

/** True when an sRGB8 pixel is the linear backdrop brightened in its own colour, as a sharpening halo is. */
function isBackdropHalo(rgba: Uint8Array, p: number, bgLin: Float64Array): boolean {
  let gMin = Infinity, gMax = -Infinity;
  for (let c = 0; c < 3; c += 1) {
    const gain = SRGB8_TO_LINEAR[rgba[p + c]!]! / Math.max(0.02, bgLin[c]!);
    gMin = Math.min(gMin, gain); gMax = Math.max(gMax, gain);
  }
  return gMin >= 0.99 && gMax <= RIM_HALO_MAX_GAIN && gMax - gMin <= RIM_HALO_MAX_SPREAD;
}

const COMPASS_DIRS = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
  [-1, -1], [1, -1], [-1, 1], [1, 1],
] as const;

/** A body pixel moved at least this many levels in a channel, over more than this share of the body, was repainted. */
const BODY_ALTERED_LEVELS = 16, BODY_ALTERED_SHARE = 0.005;

/**
 * Unmixes background colour spill across soft cutout edges in linear light and normalizes
 * pure backdrop transmission inside clear glass when a studio-sweep model is available.
 */
function referenceDecontaminate(input: {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly subjectAlpha: Uint8Array;
  readonly background?: readonly [number, number, number];
  readonly sweep?: StudioSweepField | null;
  readonly sourceAlphaCutout?: boolean;
  readonly refractiveTrimap?: boolean;
  readonly toneLuts?: readonly [Uint8Array, Uint8Array, Uint8Array] | null;
  readonly sourceHasStraightAlpha?: boolean;
  readonly preserveOpaqueInterior?: boolean;
  readonly glassBodyOnlyWhenRecognised?: boolean;
}): { foreground: Uint8Array; alpha: Float32Array; glassModified?: Uint8Array | null; bodyAltered?: boolean } {
  const { width, height, rgba, sweep = null, toneLuts = null, refractiveTrimap = false } = input;
  let subjectAlpha = input.subjectAlpha;
  const n = width * height;
  if (rgba.length !== n * 4 || subjectAlpha.length !== n) {
    throw new RangeError('Source RGBA and subjectAlpha dimensions do not match.');
  }
  if (input.sourceAlphaCutout) {
    const foreground = rgba.slice();
    const alpha = unitCoverage(subjectAlpha);
    if (toneLuts) {
      for (let i = 0; i < foreground.length; i += 4) {
        foreground[i] = toneLuts[0][foreground[i]!]!;
        foreground[i + 1] = toneLuts[1][foreground[i + 1]!]!;
        foreground[i + 2] = toneLuts[2][foreground[i + 2]!]!;
      }
    }
    return { foreground, alpha };
  }
  const targetLin = linearBackground(input.background ?? WHITE);
  const foreground = rgba.slice();
  const alpha = new Float32Array(n);
  const normalizeGlass = sweep && !input.preserveOpaqueInterior;
  const glassFactor = normalizeGlass ? new Float32Array(n) : null;
  const glassModified = normalizeGlass ? new Uint8Array(n) : null;
  for (let i = 0; i < n; i += 1) {
    const sa = subjectAlpha[i]!;
    if (sa === 0) {
      foreground[i * 4 + 3] = 255;
      continue;
    }
    const raw = sa / 255;
    alpha[i] = raw < ALPHA_SNAP ? 0 : raw > 1 - ALPHA_SNAP ? 1 : raw;
    foreground[i * 4 + 3] = 255;
  }

  const search = Math.max(3, Math.min(10, Math.round(Math.min(width, height) / 450)));
  const bPix = new Float64Array(3), bgArr = new Float64Array(3);
  let interiorMatte: Float64Array | null = null;
  if (input.preserveOpaqueInterior) {
    const outside = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) if (subjectAlpha[i]! < 128) outside[i] = 1;
    interiorMatte = squaredDistanceTransform(outside, width, height);
  }
  const edgeWidth = Math.max(2, Math.min(10, Math.round(Math.min(width, height) / 400)));
  if (interiorMatte) {
    for (let i = 0; i < n; i++) if (interiorMatte[i]! > edgeWidth * edgeWidth) alpha[i] = 1;
  }

  // Normalize neutral backdrop transmission inside clear-glass containers when a verified sweep exists,
  // while leaving opaque labels, caps, dark refractive rims and coloured surfaces untouched.
  const enclosedBackdrop = sweep && glassFactor && input.glassBodyOnlyWhenRecognised && !refractiveTrimap
    ? findEnclosedBackdrop({ width, height, rgba, subjectAlpha, sweep, reach: Math.max(3, edgeWidth) }) : null;
  if (sweep && glassFactor && glassModified) {
    const sxScale = sweep.width / width, syScale = sweep.height / height;
    const rim = refractiveTrimap ? measureRefractiveRimProfiles(width, height, subjectAlpha) : null;
    const bLin = new Float64Array(3);
    for (let y = 0; y < height; y += 1) {
      const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * syScale));
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        const sa = subjectAlpha[i]!;
        if (!sa) continue;
        const boundary = rim !== null && withinRefractiveRim(rim, x, y);
        if (sa < 200 && !boundary) continue;
        const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sxScale));
        sampleStudioSweepAt(sweep, wx, wy, bPix);
        const p = i * 4;
        let srgbDiff = 0, rMax = 0, rMin = Infinity;
        for (let c = 0; c < 3; c += 1) {
          const bClamped = Math.max(1, Math.min(255, Math.round(bPix[c]!)));
          bLin[c] = Math.max(0.05, SRGB8_TO_LINEAR[bClamped]!);
          const lPix = SRGB8_TO_LINEAR[rgba[p + c]!]!;
          srgbDiff = Math.max(srgbDiff, Math.abs(rgba[p + c]! - bPix[c]!));
          const ratio = lPix / bLin[c]!;
          rMax = Math.max(rMax, ratio);
          rMin = Math.min(rMin, ratio);
        }
        const relChroma = rMax - rMin;
        if (rim && rMax > 1.025) continue;
        if (boundary && srgbDiff <= sweep.sweepThreshold + 12 && relChroma <= 0.075 && rMin >= 1 - 0.45 * alpha[i]!) {
          const a = alpha[i]!;
          // The rim sample already mixes covered glass with uncovered sweep. Solve that mix once
          // before the compositor applies coverage against the new backdrop.
          for (let c = 0; c < 3; c++) {
            const ratio = SRGB8_TO_LINEAR[rgba[p + c]!]! / bLin[c]!;
            const transmission = Math.min(1, 1 + (ratio - 1) / a);
            foreground[p + c] = encodeLinear(transmission * targetLin[c]!);
          }
          glassFactor[i] = 1;
          glassModified[i] = 1;
        } else if ((refractiveTrimap || !input.glassBodyOnlyWhenRecognised || enclosedBackdrop?.[i]) && sa >= 200 && srgbDiff <= sweep.sweepThreshold + 24 && relChroma <= 0.075 && rMin >= 0.62) {
          const glassBlend = (1 - smoothstep(sweep.sweepThreshold, sweep.sweepThreshold + 24, srgbDiff))
            * (1 - smoothstep(0.04, 0.075, relChroma));
          if (glassBlend > 0.015) {
            glassFactor[i] = glassBlend;
            glassModified[i] = 1;
            for (let c = 0; c < 3; c += 1) {
              const lPix = SRGB8_TO_LINEAR[rgba[p + c]!]!;
              const transmitted = Math.min(1, (lPix / bLin[c]!) * targetLin[c]!);
              const mixed = lPix * (1 - glassBlend) + transmitted * glassBlend;
              foreground[p + c] = encodeLinear(mixed);
            }
          }
        }
      }
    }
  }

  // A matte is placed on a coarser grid than the photo, so its outline can sit a pixel or two outside
  // the real edge. Those pixels are opaque in the matte yet hold backdrop: unseen where the new
  // background matches the old one, a pale stepped rim where it does not (a grey backdrop made white).
  // There, coverage in the rim band is re-measured from colour before the unmix. It is only ever
  // lowered, so a shadow or reflection outside the matte cannot be pulled in.
  let reach = search;
  let rimLowered: Uint8Array | null = null;
  if (!interiorMatte && !refractiveTrimap) {
    const rimDepth = subjectRimDepth(width, height), rimLimitSq = rimDepth * rimDepth;
    const flecks = sweep && !input.sourceHasStraightAlpha
      ? frameRenderHelpersForTest.findBackdropFlecks(width, height, rgba, subjectAlpha, sweep, targetLin, rimDepth, { x0: 0, x1: width - 1, y0: 0, y1: height - 1 }) : null;
    if (flecks) {
      subjectAlpha = subjectAlpha.slice();
      for (let i = 0; i < n; i += 1) if (flecks[i]) { alpha[i] = 0; if (flecks[i] === 2) subjectAlpha[i] = 0; }
      rimLowered = flecks;
    }
    if (enclosedBackdrop && sweep) subjectAlpha = frameRenderHelpersForTest.openGaps(width, height, rgba, subjectAlpha, alpha, foreground, enclosedBackdrop, glassFactor as unknown as Uint8Array, sweep, targetLin);
    reach = search + Math.ceil(rimDepth);
    const depthSq = subjectRimDepthSq(width, height, subjectAlpha, rimDepth);
    const rim: number[] = [], measured: number[] = [];
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        if (subjectAlpha[i] === 0 || depthSq[i]! > rimLimitSq) continue;
        if (input.sourceHasStraightAlpha && rgba[i * 4 + 3]! < 255) continue;
        // Clear glass keeps its rim; only a halo, which reads as glass to the sweep normalisation above, is re-measured.
        const glass = glassFactor !== null && glassFactor[i]! > 0;
        const slot = rim.push(i) - 1;
        measured[slot] = alpha[i]!;
        // The product colour comes from behind the band and the backdrop colour from outside the matte.
        let core = -1, bestCore = Infinity, bg = -1, bestBg = Infinity, bgDir = 0, middle = -1, middleDepth = depthSq[i]!;
        for (let dIdx = 0; dIdx < COMPASS_DIRS.length; dIdx += 1) {
          const [ux, uy] = COMPASS_DIRS[dIdx]!;
          const stepSq = ux * ux + uy * uy;
          for (let step = 1; step <= reach; step += 1) {
            const d = step * step * stepSq;
            if (d >= bestCore && d >= bestBg) break;
            const nx = x + ux * step, ny = y + uy * step;
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;
            const j = ny * width + nx, sa = subjectAlpha[j]!;
            if (sa === 255 && depthSq[j]! > rimLimitSq) { if (d < bestCore) { bestCore = d; core = j; } }
            else if (sa === 255 && d <= rimLimitSq && depthSq[j]! > middleDepth) { middleDepth = depthSq[j]!; middle = j; }
            else if (sa === 0 && d < bestBg) { bestBg = d; bg = j; bgDir = dIdx; }
          }
        }
        const thin = core < 0;
        if (thin) core = middle;
        if (core < 0 || (bg < 0 && !sweep)) continue;
        // The first pixel outside a matte is often itself a blend; read the backdrop up to two pixels further out.
        for (let extra = 0; bg >= 0 && extra < 2; extra += 1) {
          const nx = bg % width + COMPASS_DIRS[bgDir]![0], ny = Math.floor(bg / width) + COMPASS_DIRS[bgDir]![1];
          if (nx < 0 || nx >= width || ny < 0 || ny >= height || subjectAlpha[ny * width + nx] !== 0) break;
          bg = ny * width + nx;
        }
        if (sweep) {
          const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width));
          const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height));
          sampleStudioSweepAt(sweep, wx, wy, bPix);
          for (let c = 0; c < 3; c += 1) bgArr[c] = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[c]!)))]!;
        } else {
          for (let c = 0; c < 3; c += 1) bgArr[c] = SRGB8_TO_LINEAR[rgba[bg * 4 + c]!]!;
        }
        let projection = 0, contrast = 0, residual = 0, visible = 0;
        for (let c = 0; c < 3; c += 1) {
          const direction = SRGB8_TO_LINEAR[rgba[core * 4 + c]!]! - bgArr[c]!;
          const observed = SRGB8_TO_LINEAR[rgba[i * 4 + c]!]! - bgArr[c]!;
          contrast += direction * direction;
          projection += observed * direction;
          residual += observed * observed;
          visible += (bgArr[c]! - targetLin[c]!) ** 2;
        }
        // Backdrop left on a rim cannot be seen against a new background of the same colour, and
        // those photos keep the matte's coverage exactly.
        if (visible <= RIM_MIN_BACKDROP_CHANGE || (thin && visible < RIM_HALO_MIN_BACKDROP_CHANGE)) continue;
        // A sharpened photo rings: just outside a dark product the backdrop is brighter than itself.
        // That halo is the backdrop, so it gets no coverage, however far it sits off the mix line.
        if (visible >= RIM_HALO_MIN_BACKDROP_CHANGE && contrast > RIM_MIN_CONTRAST && projection < 0 && isBackdropHalo(rgba, i * 4, bgArr)) {
          measured[slot] = 0;
          continue;
        }
        if (glass) continue;
        // Only a pixel that reads as a mix of the local product and backdrop colours is re-measured;
        // a rim with a colour of its own (a highlight, a label edge) keeps the matte's coverage.
        const limit = visible >= RIM_HALO_MIN_BACKDROP_CHANGE ? Math.max(RIM_MAX_RESIDUAL, (depthSq[i] === 1 ? 0.08 : 0.02) * contrast) : RIM_MAX_RESIDUAL;
        if (contrast <= RIM_MIN_CONTRAST || residual - projection * projection / contrast >= limit) continue;
        measured[slot] = Math.min(measured[slot]!, Math.max(0, Math.min(1, projection / contrast)));
      }
    }
    // From the outside in: a pixel inside the outline may be as clear as its clearest neighbour nearer
    // the backdrop and no clearer, so a light bevel behind an opaque edge is never read as backdrop.
    const order = rim.map((_, slot) => slot).sort((a, b) => depthSq[rim[a]!]! - depthSq[rim[b]!]!);
    for (const slot of order) {
      const i = rim[slot]!, depth = depthSq[i]!;
      let floor = 0;
      if (depth > 0) {
        floor = 1;
        const x = i % width, y = (i - x) / width;
        for (let dIdx = 0; dIdx < COMPASS_DIRS.length; dIdx += 1) {
          const nx = x + COMPASS_DIRS[dIdx]![0], ny = y + COMPASS_DIRS[dIdx]![1];
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const j = ny * width + nx;
          // A neighbour the matte itself drew soft says nothing about backdrop; one outside the outline or re-measured does.
          if (depthSq[j]! < depth && alpha[j]! < floor && (depthSq[j] === 0 || (rimLowered !== null && rimLowered[j] === 1))) floor = alpha[j]!;
        }
      }
      const a = Math.max(measured[slot]!, floor);
      if (a < alpha[i]!) {
        alpha[i] = a < ALPHA_SNAP ? 0 : a;
        (rimLowered ??= new Uint8Array(n))[i] = 1;
      }
    }
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const saCenter = subjectAlpha[i]!;
      const lowered = rimLowered !== null && rimLowered[i] === 1;
      if (saCenter === 0 || (interiorMatte ? interiorMatte[i]! > edgeWidth * edgeWidth : saCenter === 255 && !lowered)) continue;
      if (input.sourceHasStraightAlpha && rgba[i * 4 + 3]! < 255) continue;
      if (refractiveTrimap && glassFactor?.[i] === 1) continue;
      let a = alpha[i]!;
      if (a <= 0) continue;
      let nearestCore = -1, bestCoreDist = Infinity;
      let nearestBg = -1, bestBgDist = Infinity;
      for (let dIdx = 0; dIdx < COMPASS_DIRS.length; dIdx += 1) {
        const [ux, uy] = COMPASS_DIRS[dIdx]!;
        const stepSq = ux * ux + uy * uy;
        // A re-measured rim pixel sits deeper in the matte, so its backdrop sample is further away.
        for (let step = 1, steps = lowered ? reach : search; step <= steps; step += 1) {
          const d = step * step * stepSq;
          if (d >= bestCoreDist && d >= bestBgDist) break;
          const nx = x + ux * step, ny = y + uy * step;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;
          const j = ny * width + nx, sa = subjectAlpha[j]!;
          if ((interiorMatte ? interiorMatte[j]! > edgeWidth * edgeWidth : sa === 255 && !(rimLowered !== null && rimLowered[j] === 1)) && d < bestCoreDist) { bestCoreDist = d; nearestCore = j; }
          else if (sa === 0 && d < bestBgDist) { bestBgDist = d; nearestBg = j; }
        }
      }
      let bgLin0 = targetLin[0], bgLin1 = targetLin[1], bgLin2 = targetLin[2];
      if (sweep) {
        const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width));
        const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height));
        sampleStudioSweepAt(sweep, wx, wy, bPix);
        bgLin0 = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[0]!)))]!;
        bgLin1 = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[1]!)))]!;
        bgLin2 = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[2]!)))]!;
      } else if (nearestBg >= 0) {
        const bp = nearestBg * 4;
        bgLin0 = SRGB8_TO_LINEAR[rgba[bp]!]!;
        bgLin1 = SRGB8_TO_LINEAR[rgba[bp + 1]!]!;
        bgLin2 = SRGB8_TO_LINEAR[rgba[bp + 2]!]!;
      }
      const p = i * 4;
      bgArr[0] = bgLin0; bgArr[1] = bgLin1; bgArr[2] = bgLin2;
      if (interiorMatte && nearestCore >= 0 && nearestBg >= 0) {
        let projection = 0, contrast = 0, residual = 0;
        for (let c = 0; c < 3; c++) {
          const direction = SRGB8_TO_LINEAR[rgba[nearestCore * 4 + c]!]! - bgArr[c]!;
          const observed = SRGB8_TO_LINEAR[rgba[p + c]!]! - bgArr[c]!;
          contrast += direction * direction;
          projection += observed * direction;
          residual += observed * observed;
        }
        const coverage = Math.max(0, Math.min(1, projection / contrast));
        // Infer coverage only when the observed edge resembles a mix of the
        // local foreground and backdrop. Leave independent rim colours alone.
        if (contrast > 0.025 && residual - projection * projection / contrast < 0.004 && coverage < a) {
          a = coverage;
          alpha[i] = a;
        }
      }
      if (a === 0 || a >= 1) continue;
      const denom = Math.max(a, 0.08);
      const lowAlphaWeight = Math.max(0, Math.min(1, a / 0.28));
      for (let c = 0; c < 3; c += 1) {
        const pixLin = SRGB8_TO_LINEAR[rgba[p + c]!]!;
        let fgLin = Math.max(0, Math.min(1, (pixLin - (1 - a) * bgArr[c]!) / denom));
        if (nearestCore >= 0 && lowAlphaWeight < 1) {
          const coreLin = SRGB8_TO_LINEAR[foreground[nearestCore * 4 + c]!]!;
          fgLin = lowAlphaWeight * fgLin + (1 - lowAlphaWeight) * coreLin;
        }
        foreground[p + c] = encodeLinear(fgLin);
      }
    }
  }

  if (toneLuts) {
    const [lutR, lutG, lutB] = toneLuts;
    for (let i = 0; i < n; i += 1) {
      if (alpha[i]! <= 0) continue;
      const p = i * 4;
      const gf = glassFactor ? glassFactor[i]! : 0;
      if (gf <= 0) {
        foreground[p] = lutR[foreground[p]!]!;
        foreground[p + 1] = lutG[foreground[p + 1]!]!;
        foreground[p + 2] = lutB[foreground[p + 2]!]!;
      } else if (gf < 0.999) {
        const w = 1 - gf;
        foreground[p] = Math.round(foreground[p]! * gf + lutR[foreground[p]!]! * w);
        foreground[p + 1] = Math.round(foreground[p + 1]! * gf + lutG[foreground[p + 1]!]! * w);
        foreground[p + 2] = Math.round(foreground[p + 2]! * gf + lutB[foreground[p + 2]!]! * w);
      }
    }
  }

  // Whatever the cause, an opaque product's body must leave this step as it entered: the same pixels, through the
  // tone curves at most. Measured only for the look runner, well inside the matte so edge unmixing does not count.
  let bodyAltered = false;
  if (input.glassBodyOnlyWhenRecognised && !refractiveTrimap) {
    const outside = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) if (subjectAlpha[i]! < 250) outside[i] = 1;
    const depth = squaredDistanceTransform(outside, width, height);
    const reach = Math.max(6, 2 * edgeWidth) ** 2;
    let body = 0, altered = 0;
    for (let i = 0; i < n; i += 1) {
      if (depth[i]! <= reach || enclosedBackdrop?.[i]) continue;
      body += 1;
      for (let c = 0; c < 3; c += 1) {
        const expected = toneLuts ? toneLuts[c]![rgba[i * 4 + c]!]! : rgba[i * 4 + c]!;
        if (Math.abs(foreground[i * 4 + c]! - expected) >= BODY_ALTERED_LEVELS) { altered += 1; break; }
      }
    }
    bodyAltered = body > 0 && altered > body * BODY_ALTERED_SHARE;
  }
  return { foreground, alpha, glassModified, ...(bodyAltered ? { bodyAltered: true } : {}) };
}

/** Share of a patch's surround that must be product, clearly unlike the backdrop, for the patch to be a see-through gap. */
const ENCLOSED_BACKDROP_CONTRAST = 0.75;
/** Share of a patch's surround that may lie outside the outline before it stops counting as enclosed. */
const ENCLOSED_BACKDROP_OPEN = 0.1;

/**
 * Finds backdrop seen through a gap the outline closed over: a mug's handle, the loop of a strap. Such a patch
 * matches the measured backdrop closely and is ringed by product that plainly does not. A pale product on a pale
 * backdrop fails the second test (its surround is nearly the backdrop colour too), so its body is never marked.
 */
function findEnclosedBackdrop(input: {
  readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray;
  readonly subjectAlpha: Uint8Array; readonly sweep: StudioSweepField; readonly reach: number;
}): Uint8Array | null {
  const { width, height, rgba, subjectAlpha, sweep, reach } = input;
  const n = width * height;
  const diff = new Uint8Array(n), label = new Int32Array(n), dist = new Uint8Array(n).fill(255);
  const bPix = new Float64Array(3);
  const sxScale = sweep.width / width, syScale = sweep.height / height;
  const queue = new Int32Array(n);
  let tail = 0;
  for (let y = 0; y < height; y += 1) {
    const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * syScale));
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (subjectAlpha[i]! < 200) { diff[i] = 255; continue; }
      sampleStudioSweepAt(sweep, Math.min(sweep.width - 1, Math.floor((x + 0.5) * sxScale)), wy, bPix);
      let d = 0;
      for (let c = 0; c < 3; c += 1) d = Math.max(d, Math.abs(rgba[i * 4 + c]! - bPix[c]!));
      diff[i] = Math.min(254, Math.round(d));
    }
  }
  // Label each close-matching patch, then walk outward `reach` pixels carrying the label, past the soft edge.
  let labels = 0;
  const stack: number[] = [];
  for (let seed = 0; seed < n; seed += 1) {
    if (label[seed] || diff[seed]! > sweep.sweepThreshold) continue;
    labels += 1;
    label[seed] = labels;
    stack.push(seed);
    while (stack.length) {
      const i = stack.pop()!;
      dist[i] = 0;
      queue[tail++] = i;
      const x = i % width;
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (j < 0 || j >= n || label[j] || diff[j]! > sweep.sweepThreshold) continue;
        label[j] = labels;
        stack.push(j);
      }
    }
  }
  if (!labels) return null;
  const ring = new Uint32Array(labels + 1), open = new Uint32Array(labels + 1), product = new Uint32Array(labels + 1), size = new Uint32Array(labels + 1);
  const productArea = subjectAlpha.reduce((sum, a) => sum + (a >= 200 ? 1 : 0), 0);
  for (let i = 0; i < tail; i += 1) size[label[queue[i]!]!]! += 1;
  for (let head = 0; head < tail; head += 1) {
    const i = queue[head]!, step = dist[i]!;
    if (step === reach) {
      ring[label[i]!]! += 1;
      if (diff[i] === 255) open[label[i]!]! += 1;
      else if (diff[i]! > sweep.sweepThreshold + 24) product[label[i]!]! += 1;
      continue;
    }
    const x = i % width;
    for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
      if (j < 0 || j >= n || dist[j] !== 255) continue;
      dist[j] = step + 1;
      label[j] = label[i]!;
      queue[tail++] = j;
    }
  }
  const gap = new Uint8Array(labels + 1);
  for (let l = 1; l <= labels; l += 1) {
    if (!ring[l] || size[l]! < productArea * ENCLOSED_GAP_MIN_SHARE || open[l]! > ring[l]! * ENCLOSED_BACKDROP_OPEN
      || product[l]! < ring[l]! * ENCLOSED_BACKDROP_CONTRAST) continue;
    const islands = frameRenderHelpersForTest.islandsWithin(width, height, i => label[i] === l && dist[i] === 0);
    if (islands.length > size[l]! * 0.01) continue;
    gap[l] = 1;
    for (const i of islands) { label[i] = l; dist[i] = 0; }
  }
  const enclosed = new Uint8Array(n);
  let any = false;
  for (let i = 0; i < n; i += 1) {
    const l = label[i]!;
    if (!l || dist[i] === 255 || !gap[l]) continue;
    enclosed[i] = dist[i] === 0 ? 2 : 1;
    any = true;
  }
  return any ? enclosed : null;
}

