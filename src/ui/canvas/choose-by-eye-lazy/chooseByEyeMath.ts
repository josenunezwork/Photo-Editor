import { bakeCurve } from '@/engine/ops/curveMath';
import { defaultCurveMap } from '@/engine/ops/registry';
import { analysePhotoStatistics, type PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { newNodeForPhoto } from '@/lib/effect/patternSize';
import { linearToSrgb, srgb8ToLabInto, srgbToLinear } from '@/lib/marketplace/color';
import type { AdjustmentNode, AdjustmentOpType, CurveControlPoint } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, type BlendIf } from '@/model/Layer';
import { insertLayer } from '@/state/layerStateHelpers';
import { downsamplePreviewRgba } from '@/ui/dialogs/filterDialogPreviewParams';

export type ChooseByEyeDirection =
  | 'lighter'
  | 'darker'
  | 'warmer'
  | 'cooler'
  | 'more-color'
  | 'less-color'
  | 'more-contrast'
  | 'softer';

export interface ChooseByEyeStep {
  readonly direction: ChooseByEyeDirection;
  readonly fine: boolean;
}

/** Algebraic sum of all choices along the four orthogonal visual axes. */
export interface ChooseByEyeState {
  readonly light: number;
  readonly contrast: number;
  readonly warmth: number;
  readonly color: number;
}

export const ZERO_CHOOSE_BY_EYE_STATE: ChooseByEyeState = Object.freeze({
  light: 0,
  contrast: 0,
  warmth: 0,
  color: 0,
});

export const FINE_STEP_WEIGHT = 0.5;

/**
 * 3x3 ring with opposites diametrically across the center:
 * Lighter <-> Darker (vertical), Cooler <-> Warmer (horizontal),
 * More contrast <-> Softer and More color <-> Less color (diagonals).
 */
export const CHOOSE_BY_EYE_GRID: readonly (ChooseByEyeDirection | 'center')[] = Object.freeze([
  'more-contrast', 'lighter', 'more-color',
  'cooler', 'center', 'warmer',
  'less-color', 'darker', 'softer',
]);

export interface SmallRgba {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface CompiledChooseByEyeLayer {
  readonly kind: 'tone' | 'warmth' | 'color';
  readonly name: string;
  readonly type: Extract<AdjustmentOpType, 'curves' | 'color-balance' | 'vibrance'>;
  readonly params: AdjustmentNode['params'];
  readonly blendIf?: BlendIf;
}

export interface ChooseByEyePhotoProfile {
  readonly stats: PhotoStatistics;
  readonly isStudioHighKey: boolean;
  readonly hasTransparency: boolean;
  readonly medianSrgb: number;
  readonly lowSrgb: number;
  readonly shadowEmphasis: number;
  readonly highlightRoom: number;
  readonly shadowRoom: number;
  readonly whitePresence: number;
  readonly paleness: number;
  readonly isMonochrome: boolean;
  readonly skinWeight: number;
  readonly skinSafeMaxVibrance: number;
  readonly skinSafeMaxWarmth: number;
  /** Highlight roll-off attached to `Warmer`/`Cooler` on high-key studio backdrops so pure white stays neutral. */
  readonly warmthHighlightBlendIf?: BlendIf;
  /** Highlight roll-off attached to `More Color` when bright sky/white highlights sit near 254. */
  readonly colorHighlightBlendIf?: BlendIf;
  /** Maximum positive vibrance (and combined vibrance+saturation) safe from channel clipping under `colorHighlightBlendIf`. */
  readonly safeColorRoom: number;
  readonly safeSatRoom: number;
  readonly lightUpStep: number;
  readonly lightDownStep: number;
  readonly contrastUpStep: number;
  readonly contrastDownStep: number;
  readonly warmthUpStep: number;
  readonly warmthDownStep: number;
  readonly colorUpStep: number;
  readonly colorDownStep: number;
}

const EPSILON = 1e-6;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Linear up to 78% of `max` so rounds 1–2 keep full, consistent visible steps,
 * then C1-smoothly eases toward `max` without ever exceeding the safe ceiling.
 */
function softCap(raw: number, max: number): number {
  if (max <= EPSILON) return 0;
  const sign = raw < 0 ? -1 : 1;
  const u = Math.abs(raw) / max;
  const knee = 0.78;
  if (u <= knee) return raw;
  const tail = 1 - knee;
  return sign * max * (knee + tail * Math.tanh((u - knee) / tail));
}

function asUint8(data: Uint8Array | Uint8ClampedArray): Uint8Array {
  return data instanceof Uint8Array
    ? data
    : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/** Linear-light, alpha-weighted box downsample shared with the editor's filter preview path. */
export function downsampleChooseByEyeSample(source: SmallRgba, maxEdge: number): SmallRgba {
  return downsamplePreviewRgba(
    { width: source.width, height: source.height, data: asUint8(source.data) },
    maxEdge,
  );
}

function highlightRollOffBlendIf(whiteFade: number, whiteFull: number): BlendIf {
  return {
    channel: 'gray',
    thisLayer: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
    underlying: { blackFull: 0, blackFade: 0, whiteFade, whiteFull },
  };
}

function underlyingHighlightCoverage(luma01: number, blendIf: BlendIf | undefined): number {
  if (!blendIf) return 1;
  const wf = blendIf.underlying.whiteFade / 255;
  const wfull = blendIf.underlying.whiteFull / 255;
  if (luma01 >= wfull) return 0;
  if (luma01 <= wf) return 1;
  const span = wfull - wf;
  return span > EPSILON ? (wfull - luma01) / span : 0;
}

/** Sum of step choices along the four axes; opposing clicks at the same weight cancel to zero. */
export function sumChooseByEyeSteps(steps: readonly ChooseByEyeStep[]): ChooseByEyeState {
  let light = 0;
  let contrast = 0;
  let warmth = 0;
  let color = 0;
  for (const step of steps) {
    const weight = step.fine ? FINE_STEP_WEIGHT : 1;
    switch (step.direction) {
      case 'lighter': light += weight; break;
      case 'darker': light -= weight; break;
      case 'more-contrast': contrast += weight; break;
      case 'softer': contrast -= weight; break;
      case 'warmer': warmth += weight; break;
      case 'cooler': warmth -= weight; break;
      case 'more-color': color += weight; break;
      case 'less-color': color -= weight; break;
    }
  }
  const clean = (n: number) => (Math.abs(n) < 1e-6 ? 0 : Math.round(n * 1000) / 1000);
  return {
    light: clean(light),
    contrast: clean(contrast),
    warmth: clean(warmth),
    color: clean(color),
  };
}

export function stepChooseByEyeState(
  current: ChooseByEyeState,
  direction: ChooseByEyeDirection,
  fine: boolean,
): ChooseByEyeState {
  const w = fine ? FINE_STEP_WEIGHT : 1;
  const clean = (n: number) => (Math.abs(n) < 1e-6 ? 0 : Math.round(n * 1000) / 1000);
  return {
    light: clean(current.light + (direction === 'lighter' ? w : direction === 'darker' ? -w : 0)),
    contrast: clean(current.contrast + (direction === 'more-contrast' ? w : direction === 'softer' ? -w : 0)),
    warmth: clean(current.warmth + (direction === 'warmer' ? w : direction === 'cooler' ? -w : 0)),
    color: clean(current.color + (direction === 'more-color' ? w : direction === 'less-color' ? -w : 0)),
  };
}

export function isZeroChooseByEyeState(state: ChooseByEyeState): boolean {
  return state.light === 0 && state.contrast === 0 && state.warmth === 0 && state.color === 0;
}

// ── Exact GPU-shader parity helpers (curves, color-balance, vibrance + Blend If) ──

function rgb2hsl(r: number, g: number, b: number): [number, number, number] {
  const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
  const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
  const l = (mx + mn) * 0.5;
  const d = mx - mn;
  if (d <= EPSILON) return [0, 0, l];
  const sum = mx + mn;
  const s = l > 0.5 ? d / (2 - sum) : d / sum;
  let h: number;
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hue2cpn(p: number, q: number, hIn: number): number {
  let h = hIn;
  if (h < 0) h += 1;
  if (h > 1) h -= 1;
  if (h < 1 / 6) return p + (q - p) * 6 * h;
  if (h < 0.5) return q;
  if (h < 2 / 3) return p + (q - p) * (2 / 3 - h) * 6;
  return p;
}

function hsl2rgb(h: number, s: number, l: number): [number, number, number] {
  const hf = h - Math.floor(h);
  if (s < 1e-7) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue2cpn(p, q, hf + 1 / 3), hue2cpn(p, q, hf), hue2cpn(p, q, hf - 1 / 3)];
}

function sampleCurveLut(lut: Float32Array, v: number): number {
  const x = clamp01(v) * 255;
  const i = Math.min(254, Math.floor(x));
  const f = x - i;
  const a = lut[i]!;
  return a + (lut[i + 1]! - a) * f;
}

/**
 * Evaluates our compiled adjustment layers on `source` using the exact equations
 * of the editor's WebGL2 shaders (`curves`, `color-balance`, `vibrance`, and linear-light `blendIf`).
 */
export function renderChooseByEyePreview(
  source: SmallRgba,
  layers: readonly CompiledChooseByEyeLayer[],
  target?: Uint8ClampedArray,
): Uint8ClampedArray {
  const src = source.data;
  const len = src.length;
  const out = target && target.length === len ? target : new Uint8ClampedArray(len);
  if (layers.length === 0) {
    out.set(src);
    return out;
  }

  let curveLut: Float32Array | null = null;
  let hasBalance = false;
  let cr0 = 0, cr1 = 0, cr2 = 0;
  let mg0 = 0, mg1 = 0, mg2 = 0;
  let yb0 = 0, yb1 = 0, yb2 = 0;
  let preserveLum = true;
  let balanceBlendIf: BlendIf | undefined;
  let hasVibrance = false;
  let vib = 0;
  let sat = 0;
  let colorBlendIf: BlendIf | undefined;

  for (const layer of layers) {
    if (layer.type === 'curves') {
      const map = layer.params.curves as ReturnType<typeof defaultCurveMap>;
      curveLut = bakeCurve(map.value);
    } else if (layer.type === 'color-balance') {
      const cr = layer.params.cyanRed as readonly number[];
      const mg = layer.params.magentaGreen as readonly number[];
      const yb = layer.params.yellowBlue as readonly number[];
      cr0 = cr[0] ?? 0; cr1 = cr[1] ?? 0; cr2 = cr[2] ?? 0;
      mg0 = mg[0] ?? 0; mg1 = mg[1] ?? 0; mg2 = mg[2] ?? 0;
      yb0 = yb[0] ?? 0; yb1 = yb[1] ?? 0; yb2 = yb[2] ?? 0;
      preserveLum = layer.params.preserveLuminosity !== false;
      balanceBlendIf = layer.blendIf;
      hasBalance = true;
    } else if (layer.type === 'vibrance') {
      vib = typeof layer.params.vibrance === 'number' ? layer.params.vibrance : 0;
      sat = typeof layer.params.saturation === 'number' ? layer.params.saturation : 0;
      hasVibrance = vib !== 0 || sat !== 0;
      colorBlendIf = layer.blendIf;
    }
  }

  const inv255 = 1 / 255;
  for (let i = 0; i < len; i += 4) {
    const a = src[i + 3]!;
    if (a === 0) {
      out[i] = src[i]!;
      out[i + 1] = src[i + 1]!;
      out[i + 2] = src[i + 2]!;
      out[i + 3] = 0;
      continue;
    }
    let r = src[i]! * inv255;
    let g = src[i + 1]! * inv255;
    let b = src[i + 2]! * inv255;

    if (curveLut) {
      r = clamp01(sampleCurveLut(curveLut, r));
      g = clamp01(sampleCurveLut(curveLut, g));
      b = clamp01(sampleCurveLut(curveLut, b));
    }

    if (hasBalance) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const cov = underlyingHighlightCoverage(luma, balanceBlendIf);
      if (cov > 0) {
        const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
        const L = (mx + mn) * 0.5;
        const shW = clamp01((L - 0.333) / -0.25 + 0.5) * 0.7;
        const midW = clamp01((L - 0.333) / 0.25 + 0.5) * clamp01((L + 0.333 - 1) / -0.25 + 0.5) * 0.7;
        const hiW = clamp01((L + 0.333 - 1) / 0.25 + 0.5) * 0.7;
        let nr = clamp01(r + cr0 * shW + cr1 * midW + cr2 * hiW);
        let ng = clamp01(g + mg0 * shW + mg1 * midW + mg2 * hiW);
        let nb = clamp01(b + yb0 * shW + yb1 * midW + yb2 * hiW);
        if (preserveLum) {
          const [ah, as] = rgb2hsl(nr, ng, nb);
          const [pr, pg, pb] = hsl2rgb(ah, as, L);
          nr = clamp01(pr);
          ng = clamp01(pg);
          nb = clamp01(pb);
        }
        if (cov >= 1) {
          r = nr;
          g = ng;
          b = nb;
        } else {
          const brL = srgbToLinear(r);
          const bgL = srgbToLinear(g);
          const bbL = srgbToLinear(b);
          r = clamp01(linearToSrgb(brL + (srgbToLinear(nr) - brL) * cov));
          g = clamp01(linearToSrgb(bgL + (srgbToLinear(ng) - bgL) * cov));
          b = clamp01(linearToSrgb(bbL + (srgbToLinear(nb) - bbL) * cov));
        }
      }
    }

    if (hasVibrance) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const cov = underlyingHighlightCoverage(luma, colorBlendIf);
      if (cov > 0) {
        const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
        const chroma = mx - mn;
        const amt = sat + vib * (1 - clamp01(chroma));
        const factor = amt > -1 ? 1 + amt : 0;
        const ar = clamp01(luma + (r - luma) * factor);
        const ag = clamp01(luma + (g - luma) * factor);
        const ab = clamp01(luma + (b - luma) * factor);
        if (cov >= 1) {
          r = ar;
          g = ag;
          b = ab;
        } else {
          // Match the adjustment compositor's linear-light Blend If mix.
          const brL = srgbToLinear(r);
          const bgL = srgbToLinear(g);
          const bbL = srgbToLinear(b);
          r = clamp01(linearToSrgb(brL + (srgbToLinear(ar) - brL) * cov));
          g = clamp01(linearToSrgb(bgL + (srgbToLinear(ag) - bgL) * cov));
          b = clamp01(linearToSrgb(bbL + (srgbToLinear(ab) - bbL) * cov));
        }
      }
    }

    out[i] = Math.round(r * 255);
    out[i + 1] = Math.round(g * 255);
    out[i + 2] = Math.round(b * 255);
    out[i + 3] = a;
  }

  return out;
}

/**
 * Fast perceptual RMS difference (0..255 scale, redmean-weighted sRGB) between two equal-sized
 * RGBA buffers. When `ignoreStaticWhite` is set (high-key studio backdrops), pixels that stay
 * pure white (>= 253 across RGB) in both buffers are excluded so subject changes measure cleanly.
 */
export function measurePerceptualDelta(
  a: Uint8Array | Uint8ClampedArray,
  b: Uint8Array | Uint8ClampedArray,
  stridePixels = 1,
  ignoreStaticWhite = false,
): number {
  const step = Math.max(1, stridePixels) * 4;
  let sumSq = 0;
  let count = 0;
  for (let i = 0; i < a.length; i += step) {
    if ((a[i + 3] ?? 0) < 16 && (b[i + 3] ?? 0) < 16) continue;
    const ar = a[i]!, ag = a[i + 1]!, ab = a[i + 2]!;
    const br = b[i]!, bg = b[i + 1]!, bb = b[i + 2]!;
    if (ignoreStaticWhite && ar >= 253 && ag >= 253 && ab >= 253 && br >= 253 && bg >= 253 && bb >= 253) {
      continue;
    }
    const dr = ar - br;
    const dg = ag - bg;
    const db = ab - bb;
    const rMean = (ar + br) * 0.5;
    const distSq = (((2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db) / 9);
    sumSq += distSq;
    count += 1;
  }
  return count > 0 ? Math.sqrt(sumSq / count) : 0;
}

// ── Adaptive layer compilation ─────────────────────────────────────────

const MAX_LIGHT_UP = 0.30;
const MAX_LIGHT_DOWN = 0.30;
const MAX_CONTRAST_UP = 0.24;
const MAX_SOFTEN = 0.22;

function toneLayerName(light: number, contrast: number): string {
  const l = light > 0 ? 'Lighter' : light < 0 ? 'Darker' : '';
  const c = contrast > 0 ? 'More Contrast' : contrast < 0 ? 'Softer' : '';
  if (l && c) return `${l} & ${c}`;
  return l || c || 'Tone';
}

function enforceMonotonicPoints(points: CurveControlPoint[]): CurveControlPoint[] {
  const out = points.map((p) => ({ x: round3(clamp01(p.x)), y: round3(clamp01(p.y)) }));
  // Keep endpoints ordered and interior slopes smooth so GIMP's cubic spline never overshoots or inverts.
  for (let i = 1; i < out.length - 1; i += 1) {
    const prev = out[i - 1]!;
    const curr = out[i]!;
    const minNextY = prev.y + Math.max(0.03, (curr.x - prev.x) * 0.2);
    if (curr.y < minNextY) curr.y = round3(Math.min(0.97, minNextY));
  }
  for (let i = out.length - 2; i >= 1; i -= 1) {
    const next = out[i + 1]!;
    const curr = out[i]!;
    const maxPrevY = next.y - Math.max(0.03, (next.x - curr.x) * 0.2);
    if (curr.y > maxPrevY) curr.y = round3(Math.max(0.03, maxPrevY));
  }
  return out;
}

function buildToneCurvePoints(state: ChooseByEyeState, profile: ChooseByEyePhotoProfile): CurveControlPoint[] {
  const { isStudioHighKey, medianSrgb, lowSrgb, shadowEmphasis, highlightRoom, shadowRoom, whitePresence, stats } = profile;
  // On high-key studio shots with a bright subject (e.g. cream product on pure white), anchor
  // the interior control points across the subject's actual range instead of empty dark shadows.
  const highSubject = isStudioHighKey && medianSrgb > 0.64;
  const x2 = round3(highSubject ? clamp(medianSrgb, 0.64, 0.76) : clamp(medianSrgb, 0.36, 0.64));
  const x1 = round3(highSubject
    ? clamp(lerp(lowSrgb, x2, 0.25), 0.34, x2 - 0.18)
    : clamp(x2 * 0.46, 0.16, 0.24));
  const x3 = round3(clamp(x2 + (1 - x2) * 0.54, 0.72, 0.89));

  let d0 = 0;
  let d1 = 0;
  let d2 = 0;
  let d3 = 0;
  let d4 = 0;

  if (state.light > 0) {
    const L = softCap(state.light * profile.lightUpStep, MAX_LIGHT_UP);
    // In a dark photo with bright sky, open the shadows strongly and leave the sky alone.
    const w1 = lerp(0.76, 1.38, shadowEmphasis);
    const w2 = lerp(1.0, 0.80, shadowEmphasis);
    const w3 = lerp(0.46, 0.05, shadowEmphasis) * (0.2 + 0.8 * highlightRoom);
    d1 += w1 * L;
    d2 += w2 * L;
    d3 += w3 * L;
  } else if (state.light < 0) {
    const D = softCap(-state.light * profile.lightDownStep, MAX_LIGHT_DOWN);
    const w1 = 0.48 + 0.42 * shadowRoom;
    d1 -= w1 * D;
    d2 -= 1.0 * D;
    d3 -= 0.82 * D;
  }

  if (state.contrast > 0) {
    const C = softCap(state.contrast * profile.contrastUpStep, MAX_CONTRAST_UP);
    if (highSubject) {
      // Pure white is already pinned near 255, so build crisp contrast by deepening the
      // lower-midtone slope around `subjectMedianLuminance` while keeping bright tones intact.
      d1 -= 1.38 * C;
      d2 -= 0.34 * C;
      d3 += 0.18 * C * highlightRoom;
    } else {
      const toeWeight = lerp(1.04, 0.68, highlightRoom) * (0.64 + 0.36 * shadowRoom);
      const shoulderWeight = 0.45 + 0.55 * highlightRoom;
      d1 -= toeWeight * C;
      d3 += shoulderWeight * C;
    }
  } else if (state.contrast < 0) {
    const S = softCap(-state.contrast * profile.contrastDownStep, MAX_SOFTEN);
    // Keep pure-white studio backdrops and bright white surfaces pinned at 255.
    const whiteDropWeight = isStudioHighKey ? 0 : 1 - clamp01(whitePresence / 0.25);
    d0 += Math.min(0.08, 0.26 * S) * (isStudioHighKey ? 0.5 : 1);
    d1 += (highSubject ? 1.15 : 0.92) * S;
    if (highSubject) d2 -= 0.22 * S;
    d3 -= (highSubject ? 0.65 : 0.86) * S;
    d4 -= Math.min(0.04, 0.14 * S) * whiteDropWeight;
  }

  const makePoints = (upperScale: number, midScale = 1): CurveControlPoint[] =>
    enforceMonotonicPoints([
      { x: 0, y: clamp(d0, 0, 0.1) },
      { x: x1, y: clamp(x1 + d1, 0.03, 0.9) },
      { x: x2, y: clamp(x2 + (d2 > 0 ? d2 * midScale : d2), 0.08, 0.94) },
      { x: x3, y: clamp(x3 + (d3 > 0 ? d3 * upperScale : d3), 0.14, 0.96) },
      { x: 1, y: clamp(1 + d4, 0.92, 1) },
    ]);

  // White never burns out: keep unclipped highlights (including byte 254) below 255 in the baked curve.
  const safeHi = stats.safeHighlightByte ?? 255;
  let points = makePoints(1, 1);
  if ((state.light > 0 || state.contrast > 0) && safeHi >= 180 && safeHi <= 254) {
    const ceiling = 254.0 / 255;
    if (bakeCurve(points)[safeHi]! > ceiling) {
      let lo = 0;
      let hi = 1;
      for (let iter = 0; iter < 10; iter += 1) {
        const mid = (lo + hi) * 0.5;
        if (bakeCurve(makePoints(mid, 1))[safeHi]! <= ceiling) lo = mid;
        else hi = mid;
      }
      points = makePoints(lo, 1);
      if (bakeCurve(points)[safeHi]! > ceiling) {
        let mLo = 0;
        let mHi = 1;
        for (let iter = 0; iter < 10; iter += 1) {
          const mid = (mLo + mHi) * 0.5;
          if (bakeCurve(makePoints(0, mid))[safeHi]! <= ceiling) mLo = mid;
          else mHi = mid;
        }
        points = makePoints(0, mLo);
      }
    }
  }

  return points;
}

function buildWarmthParams(state: ChooseByEyeState, profile: ChooseByEyePhotoProfile): AdjustmentNode['params'] {
  const { isStudioHighKey, skinWeight, whitePresence, skinSafeMaxWarmth, stats } = profile;
  const maxWarm = lerp(0.46, skinSafeMaxWarmth, skinWeight);
  const maxCool = lerp(0.46, 0.36, skinWeight);
  const W = state.warmth > 0
    ? softCap(state.warmth * profile.warmthUpStep, maxWarm)
    : -softCap(-state.warmth * profile.warmthDownStep, maxCool);

  // Warmth balances Red lift with Blue drop and minimal Green so fair, medium and dark skin stays sunlit
  // rather than turning jaundiced yellow-ochre; Cooling lifts Green gently with Blue to avoid magenta casts.
  const isWarm = W > 0;
  const redRatio = isWarm ? lerp(0.56, 0.44, skinWeight) : 0.62;
  const greenRatio = isWarm ? lerp(0.05, 0.03, skinWeight) : -0.14;
  const blueRatio = isWarm ? lerp(-0.76, -0.58, skinWeight) : -0.80;

  let sh: number;
  let mid: number;
  let hi: number;
  if (isStudioHighKey) {
    // High-key subjects (e.g. cream products) span midtones and highlights; keep highlights proportional
    // so shadows and crevices never split-tone blue/mustard while blendIf keeps pure white paper neutral.
    sh = 0.52;
    mid = 0.85;
    hi = 0.68;
  } else {
    sh = isWarm ? 0.58 : 0.60;
    mid = 1.0;
    const safeChanHi = isWarm
      ? (stats.safeRedHighlightByte ?? stats.safeHighlightByte ?? 255)
      : Math.max(stats.safeBlueHighlightByte ?? 0, stats.safeHighlightByte ?? 255);
    const hiRoom = clamp01((246 - safeChanHi) / 34);
    hi = hiRoom * lerp(0.36, 0.0, whitePresence);
  }

  const r = W * redRatio;
  const g = W * greenRatio;
  const b = W * blueRatio;

  return {
    cyanRed: [round2(clamp(r * sh, -1, 1)), round2(clamp(r * mid, -1, 1)), round2(clamp(r * hi, -1, 1))],
    magentaGreen: [round2(clamp(g * sh, -1, 1)), round2(clamp(g * mid, -1, 1)), round2(clamp(g * hi, -1, 1))],
    yellowBlue: [round2(clamp(b * sh, -1, 1)), round2(clamp(b * mid, -1, 1)), round2(clamp(b * hi, -1, 1))],
    preserveLuminosity: true,
  };
}

function buildColorParams(state: ChooseByEyeState, profile: ChooseByEyePhotoProfile): AdjustmentNode['params'] {
  const { paleness, skinWeight, skinSafeMaxVibrance, safeColorRoom, safeSatRoom } = profile;
  if (state.color > 0) {
    const skinCap = lerp(1.0, skinSafeMaxVibrance, skinWeight);
    const maxVib = clamp(Math.min(safeColorRoom, skinCap), 0, 1.0);
    const rawTotal = state.color * profile.colorUpStep;
    const isPaleNonSkin = skinWeight < 0.2 && paleness > 0.2;
    // Pale non-skin photos pair vibrance with a clean saturation lift; since saturation is not
    // attenuated by (1 - chroma), bound combined vibrance + saturation against safeSatRoom.
    const maxExtraSat = isPaleNonSkin
      ? Math.min(0.62 * paleness, Math.max(0, safeSatRoom - maxVib * 0.65))
      : 0;
    const maxTotal = isPaleNonSkin ? Math.min(safeSatRoom, maxVib + maxExtraSat) : maxVib;
    const cappedTotal = softCap(rawTotal, maxTotal);
    const satShare = isPaleNonSkin && maxTotal > EPSILON ? clamp(maxExtraSat / maxTotal, 0, 0.42) : 0;
    let saturation = cappedTotal * satShare;
    let vibrance = Math.min(maxVib, cappedTotal - saturation);
    if (saturation > 0 && vibrance + saturation > safeSatRoom) {
      const scale = safeSatRoom / (vibrance + saturation);
      vibrance *= scale;
      saturation *= scale;
    } else if (vibrance > safeColorRoom) {
      vibrance = safeColorRoom;
    }
    return {
      vibrance: round2(clamp(vibrance, 0, 1)),
      saturation: round2(clamp(saturation, 0, 1)),
    };
  }
  const maxDrop = 0.96;
  const drop = softCap(-state.color * profile.colorDownStep, maxDrop);
  return {
    vibrance: 0,
    saturation: round2(clamp(-drop, -1, 0)),
  };
}

/**
 * Compiles the cumulative clicks into at most three ordinary adjustment layers,
 * named after what they do, with editable parameters matching the preview.
 */
export function compileChooseByEyeLayers(
  state: ChooseByEyeState,
  profile: ChooseByEyePhotoProfile,
): readonly CompiledChooseByEyeLayer[] {
  const layers: CompiledChooseByEyeLayer[] = [];

  if (state.light !== 0 || state.contrast !== 0) {
    const curves = defaultCurveMap();
    curves.value = buildToneCurvePoints(state, profile);
    layers.push({
      kind: 'tone',
      name: toneLayerName(state.light, state.contrast),
      type: 'curves',
      params: { space: 'perceptual', curves },
    });
  }

  if (state.warmth !== 0) {
    layers.push({
      kind: 'warmth',
      name: state.warmth > 0 ? 'Warmer' : 'Cooler',
      type: 'color-balance',
      params: buildWarmthParams(state, profile),
      ...(profile.warmthHighlightBlendIf ? { blendIf: profile.warmthHighlightBlendIf } : {}),
    });
  }

  if (state.color !== 0 && !profile.isMonochrome) {
    const params = buildColorParams(state, profile);
    const hasEffect = (params.vibrance as number) !== 0 || (params.saturation as number) !== 0;
    if (hasEffect) {
      layers.push({
        kind: 'color',
        name: state.color > 0 ? 'More Color' : 'Less Color',
        type: 'vibrance',
        params,
        ...(state.color > 0 && profile.colorHighlightBlendIf ? { blendIf: profile.colorHighlightBlendIf } : {}),
      });
    }
  }

  return layers;
}

// ── Photo measurement & per-photo step calibration ─────────────────────

function percentileOfSorted(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * fraction)));
  return sorted[idx]!;
}

/**
 * Computes highlight-safe positive vibrance and combined saturation ceilings after `colorBlendIf`,
 * measuring only upper-channel headroom toward 254 so dark shadows in night scenes never disable `More color`
 * while bright skies and white surfaces stay unclipped.
 */
function measureSafeColorRooms(
  sample: SmallRgba,
  colorBlendIf: BlendIf | undefined,
): { readonly safeColorRoom: number; readonly safeSatRoom: number } {
  const data = sample.data;
  const totalPixels = sample.width * sample.height;
  const vibHiCeilings: number[] = [];
  const satHiCeilings: number[] = [];
  let activeCount = 0;

  for (let i = 0; i < totalPixels; i += 1) {
    const off = i * 4;
    if (data[off + 3]! < 16) continue;
    const r = data[off]!;
    const g = data[off + 1]!;
    const b = data[off + 2]!;
    const pr = r / 255;
    const pg = g / 255;
    const pb = b / 255;
    const srgbLuma = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
    const cov = underlyingHighlightCoverage(srgbLuma, colorBlendIf);
    if (cov <= 0.02) continue;
    activeCount += 1;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const srgbSat = (max - min) / 255;
    if (1 - srgbSat <= 1e-6) continue;
    if (max < 255 && max / 255 > srgbLuma + 1e-5) {
      const amtHi = ((254.0 / 255 - srgbLuma) / (max / 255 - srgbLuma) - 1) / cov;
      const vibHi = amtHi / (1 - srgbSat);
      if (amtHi < 5) satHiCeilings.push(Math.max(0, amtHi));
      if (vibHi < 5) vibHiCeilings.push(Math.max(0, vibHi));
    }
  }

  vibHiCeilings.sort((a, b) => a - b);
  satHiCeilings.sort((a, b) => a - b);
  // Strict highlight tail (0.4% of active pixels) protects bright skies and highlights from burning out
  // without letting a tiny speck of neon lights choke color boost on an entire night scene.
  const hiTail = Math.floor(activeCount * 0.004);
  const vibHi = vibHiCeilings.length > hiTail ? vibHiCeilings[hiTail]! : 2.0;
  const satHi = satHiCeilings.length > hiTail ? satHiCeilings[hiTail]! : 2.0;
  const safeColorRoom = clamp(vibHi, 0, 2.0);
  const safeSatRoom = clamp(Math.min(safeColorRoom, satHi), 0, 2.0);
  return { safeColorRoom, safeSatRoom };
}

/**
 * Measures the photo using Enhance's `analysePhotoStatistics` plus skin-tone and highlight
 * measurements, then calibrates each direction's step size on a tiny copy so every version
 * is visibly distinct at thumbnail size while keeping skin natural and whites unclipped.
 */
export function measureChooseByEyePhoto(sample: SmallRgba): ChooseByEyePhotoProfile {
  const statsSample = downsampleChooseByEyeSample(sample, 256);
  const stats = analysePhotoStatistics(statsSample.data, undefined, {
    width: statsSample.width,
    height: statsSample.height,
  }) ?? {
    sampleCount: 1,
    medianLuminance: 0.2,
    lowLuminance: 0.02,
    highLuminance: 0.8,
    highlightChannel: 0.9,
    medianSaturation: 0.25,
    colourfulFraction: 0.1,
    neutralCount: 1,
    neutralMean: [0.5, 0.5, 0.5] as const,
  };

  const data = statsSample.data;
  const totalPixels = statsSample.width * statsSample.height;
  let visibleCount = 0;
  let highlightCount = 0;
  let skinCount = 0;
  let hasTransparency = false;
  const skinSrgbChromas: number[] = [];
  const skinLabChromas: number[] = [];
  const lab = new Float64Array(3);

  for (let i = 0; i < totalPixels; i += 1) {
    const off = i * 4;
    const alpha = data[off + 3]!;
    if (alpha < 250) hasTransparency = true;
    if (alpha < 16) continue;
    visibleCount += 1;
    const r = data[off]!;
    const g = data[off + 1]!;
    const b = data[off + 2]!;
    const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    if (luma >= 0.72) highlightCount += 1;
    // Quick RGB pre-filter before CIE Lab skin classification (human skin carries hemoglobin redness a >= 6
    // and avoids yellow-beige walls/wood above hue 66 deg or very dark asphalt below L = 24).
    if (r >= 58 && r > g && g > b && r - b >= 18) {
      srgb8ToLabInto(r, g, b, lab);
      const labL = lab[0]!;
      const labA = lab[1]!;
      const labB = lab[2]!;
      const labChroma = Math.hypot(labA, labB);
      const hueDeg = Math.atan2(labB, labA) * (180 / Math.PI);
      if (
        labL >= 24 && labL <= 86
        && labA >= 6.0 && labA <= 30
        && labB >= 6.5 && labB <= 34
        && labChroma >= 10 && labChroma <= 42
        && hueDeg >= 30 && hueDeg <= 66
      ) {
        skinCount += 1;
        skinSrgbChromas.push((Math.max(r, g, b) - Math.min(r, g, b)) / 255);
        skinLabChromas.push(labChroma);
      }
    }
  }

  const denom = Math.max(1, visibleCount);
  const highlightFraction = highlightCount / denom;
  const skinFraction = skinCount / denom;
  const skinWeight = clamp01((skinFraction - 0.025) / 0.095);

  skinSrgbChromas.sort((a, b) => a - b);
  skinLabChromas.sort((a, b) => a - b);
  const skinChromaP85 = percentileOfSorted(skinSrgbChromas, 0.85);
  const skinLabChromaP85 = percentileOfSorted(skinLabChromas, 0.85);

  // Skin ceilings: keeps fair, medium and dark skin natural (never orange) across multiple clicks
  // while leaving a clearly visible vibrance step on portraits from round 0 onward.
  const allowedSkinBoost = clamp((40 - skinLabChromaP85) / 38, 0.28, 0.40);
  const skinSafeMaxVibrance = skinCount > 0
    ? clamp(allowedSkinBoost / Math.max(0.32, 1 - skinChromaP85), 0.48, 0.64)
    : 1.0;
  const skinSafeMaxWarmth = skinCount > 0
    ? clamp(0.28 + (34 - skinLabChromaP85) * 0.004, 0.26, 0.36)
    : 0.46;

  // Match Enhance's high-key studio backdrop detection so white backdrops stay crisp and steps fit the subject.
  const isStudioHighKey = (stats.borderHighKeyFraction ?? 0) >= 0.6
    || ((stats.nearWhiteNeutralFraction ?? 0) >= 0.45 && stats.lowLuminance < 0.35);
  const effectiveMedianLum = stats.subjectMedianLuminance ?? stats.medianLuminance;
  const medianSrgb = linearToSrgb(clamp01(effectiveMedianLum));
  const lowSrgb = linearToSrgb(clamp01(stats.lowLuminance));
  const highSrgb = linearToSrgb(clamp01(stats.highLuminance));
  const tonalRange = Math.max(0.05, highSrgb - lowSrgb);

  const darkFraction = stats.darkFraction ?? 0;
  const darkness = clamp01((0.24 - effectiveMedianLum) / 0.18);
  const skyPressure = clamp01((highSrgb - 0.65) / 0.25);
  const splitShadowSky = clamp01((darkFraction - 0.26) / 0.28) * clamp01((highlightFraction - 0.05) / 0.18);
  const shadowEmphasis = clamp01(
    darkness * (0.45 + 0.55 * skyPressure) + splitShadowSky * 0.68,
  );

  const safeHi = stats.safeHighlightByte ?? 255;
  const safeLo = stats.safeShadowByte ?? 0;
  const highlightRoom = clamp01((252 - safeHi) / 42);
  const shadowRoom = clamp01((safeLo - 4) / 30);
  const whitePresence = clamp01(
    Math.max(stats.nearWhiteNeutralFraction ?? 0, stats.borderHighKeyFraction ?? 0, highlightFraction * 0.7),
  );

  const meanChroma = stats.meanChroma ?? 0;
  const isMonochrome = meanChroma < 0.004 && stats.medianSaturation < 0.01;
  const paleness = clamp01((0.28 - stats.medianSaturation) / 0.22) * clamp01((0.20 - meanChroma) / 0.15);
  const vividness = clamp01((stats.medianSaturation - 0.36) / 0.28 + stats.colourfulFraction * 0.55);

  const warmthHighlightBlendIf = isStudioHighKey ? highlightRollOffBlendIf(244, 253) : undefined;
  const needsColorHighlightRollOff = safeHi >= 234 || whitePresence >= 0.18;
  const colorHighlightBlendIf = needsColorHighlightRollOff
    ? (isStudioHighKey ? highlightRollOffBlendIf(218, 246) : highlightRollOffBlendIf(192, 230))
    : undefined;
  const { safeColorRoom, safeSatRoom } = measureSafeColorRooms(statsSample, colorHighlightBlendIf);

  // Photo-adapted starting step sizes before perceptual visibility calibration.
  const baseProfile: ChooseByEyePhotoProfile = {
    stats,
    isStudioHighKey,
    hasTransparency,
    medianSrgb,
    lowSrgb,
    shadowEmphasis,
    highlightRoom,
    shadowRoom,
    whitePresence,
    paleness,
    isMonochrome,
    skinWeight,
    skinSafeMaxVibrance,
    skinSafeMaxWarmth,
    warmthHighlightBlendIf,
    colorHighlightBlendIf,
    safeColorRoom,
    safeSatRoom,
    lightUpStep: lerp(0.09, 0.115, darkness),
    lightDownStep: lerp(0.09, 0.105, clamp01((medianSrgb - 0.55) / 0.3)),
    contrastUpStep: lerp(0.064, 0.092, clamp01((0.72 - tonalRange) / 0.42)),
    contrastDownStep: lerp(0.064, 0.088, clamp01((tonalRange - 0.45) / 0.4)),
    warmthUpStep: lerp(0.13, 0.105, skinWeight),
    warmthDownStep: lerp(0.13, 0.11, skinWeight),
    colorUpStep: clamp(
      lerp(0.28, 0.56, paleness) * lerp(1, 0.68, vividness) * lerp(1, 0.58, skinWeight),
      0.14,
      0.72,
    ),
    colorDownStep: clamp(lerp(0.30, 0.62, paleness), 0.22, 0.72),
  };

  return calibrateStepSizes(statsSample, baseProfile);
}

/**
 * Calibrates each direction's step against a tiny 64px copy (~2 ms total) so every version
 * sits in the clean visible-but-natural perceptual band (RMS delta ~5..10 on subject pixels).
 */
function calibrateStepSizes(statsSample: SmallRgba, base: ChooseByEyePhotoProfile): ChooseByEyePhotoProfile {
  const probe = downsampleChooseByEyeSample(statsSample, 64);
  const scratch = new Uint8ClampedArray(probe.data.length);

  type StepKey =
    | 'lightUpStep'
    | 'lightDownStep'
    | 'contrastUpStep'
    | 'contrastDownStep'
    | 'warmthUpStep'
    | 'warmthDownStep'
    | 'colorUpStep'
    | 'colorDownStep';

  const tune = (
    direction: ChooseByEyeDirection,
    key: StepKey,
    minStep: number,
    maxStep: number,
    targetMin: number,
    targetMax: number,
  ): number => {
    if (base.isMonochrome && (direction === 'more-color' || direction === 'less-color')) {
      return base[key];
    }
    let step = clamp(base[key], minStep, maxStep);
    const targetMid = (targetMin + targetMax) * 0.5;
    for (let iter = 0; iter < 5; iter += 1) {
      const candidate: ChooseByEyePhotoProfile = { ...base, [key]: step };
      const state = stepChooseByEyeState(ZERO_CHOOSE_BY_EYE_STATE, direction, false);
      const layers = compileChooseByEyeLayers(state, candidate);
      renderChooseByEyePreview(probe, layers, scratch);
      const delta = measurePerceptualDelta(probe.data, scratch, 1, base.isStudioHighKey);
      if (delta >= targetMin && delta <= targetMax) break;
      if (delta < 0.25) {
        step = maxStep;
        break;
      }
      const ratio = clamp(targetMid / delta, 0.55, 1.85);
      const next = clamp(step * ratio, minStep, maxStep);
      if (Math.abs(next - step) < 0.002) break;
      step = next;
    }
    return round3(step);
  };

  // Cap single-click steps so rounds 1–3 stay cleanly distinct while respecting safe ceilings.
  const maxWarmStep = lerp(0.20, base.skinSafeMaxWarmth * 0.46, base.skinWeight);
  const maxColorRoom = base.skinWeight > 0.25
    ? Math.min(0.40, base.skinSafeMaxVibrance * 0.58)
    : clamp(base.safeColorRoom * 0.56, 0.14, base.paleness > 0.4 ? 0.88 : 0.62);
  const maxColorDown = base.paleness > 0.4 ? 0.72 : 0.56;
  const warmTargetMin = base.isStudioHighKey ? 3.8 : 4.8;
  const warmTargetMax = base.isStudioHighKey ? 6.6 : 9.0;
  const coolTargetMin = base.isStudioHighKey ? 3.8 : 5.2;
  const coolTargetMax = base.isStudioHighKey ? 6.6 : 9.0;

  return {
    ...base,
    lightUpStep: tune('lighter', 'lightUpStep', 0.055, 0.145, 5.2, 10.2),
    lightDownStep: tune('darker', 'lightDownStep', 0.055, 0.145, 5.2, 10.2),
    contrastUpStep: tune('more-contrast', 'contrastUpStep', 0.045, 0.125, 4.8, 9.4),
    contrastDownStep: tune('softer', 'contrastDownStep', 0.045, 0.125, 4.8, 9.4),
    warmthUpStep: tune('warmer', 'warmthUpStep', 0.06, maxWarmStep, warmTargetMin, warmTargetMax),
    warmthDownStep: tune('cooler', 'warmthDownStep', 0.06, 0.18, coolTargetMin, coolTargetMax),
    colorUpStep: tune('more-color', 'colorUpStep', 0.10, maxColorRoom, 4.4, 9.2),
    colorDownStep: tune('less-color', 'colorDownStep', 0.18, maxColorDown, 4.2, 9.2),
  };
}

// ── Document mutation (1-3 ordinary adjustment layers at top of root stack, 1 Undo step) ──

export interface AppliedChooseByEyeDocument {
  readonly after: Document;
  readonly addedLayerIds: readonly string[];
  readonly topEffectId: string | null;
}

/**
 * Pure document transform inserting up to three ordinary adjustment layers at the top of the
 * root stack so Apply always matches the full visible composite the person judged by eye.
 */
export function applyChooseByEyeToDocument(
  document: Document,
  compiled: readonly CompiledChooseByEyeLayer[],
): AppliedChooseByEyeDocument {
  if (compiled.length === 0) {
    return { after: document, addedLayerIds: [], topEffectId: null };
  }

  let next = document;
  const addedLayerIds: string[] = [];
  let topEffectId: string | null = null;

  for (const spec of compiled) {
    const baseNode = newNodeForPhoto(spec.type, next);
    const node: AdjustmentNode = {
      ...baseNode,
      params: { ...baseNode.params, ...spec.params },
    };
    const layer = createAdjustmentLayer({
      name: spec.name,
      width: next.width,
      height: next.height,
      effects: [node],
      parentId: null,
      blendIf: spec.blendIf,
    });
    next = insertLayer(next, layer, next.layers.length);
    addedLayerIds.push(layer.id);
    topEffectId = node.id;
  }

  return { after: next, addedLayerIds, topEffectId };
}
