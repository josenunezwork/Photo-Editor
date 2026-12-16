/**
 * Appearance harmonization for pasted or placed objects: match a subject's exposure, contrast, white
 * balance and (optionally) directional lighting to the scene ring around it, in linear light.
 *
 * A pure TypeScript port of the statistics in `scripts/generalImageWorker/harmonizeSubject.py`
 * (CIELAB mean/contrast/cast transfer with clamps, neutral-pixel white balance, IRLS planar plus
 * hemispherical log-linear illumination field from the ring, keeps specular highlights, and
 * skin damping). Hole repair, floor-edge recovery and rim-light wrap are not ported.
 *
 * Three additions over the Python step:
 * - every edited pixel is held within `maxCoreDeltaE` (CIEDE2000, measured on the encoded 8-bit result
 *   against the source pixel), so a product's own colours cannot drift beyond a stated distance;
 * - the solve returns resolution-independent parameters (`HarmonizeAppearanceParams`, plain JSON)
 *   that `replayHarmonizeAppearance` applies per pixel at native resolution without resampling grain;
 * - in `wb-and-tone`, when the Lab terms hit their own exposure or cast clamp (a cast or exposure step
 *   larger than they can express), a per-channel linear-light diagonal gain (von Kries) fitted from the
 *   scene ring runs first, the Lab terms are refitted on the gained subject, and the ΔE hold is measured
 *   against the gained pixel: a uniform illuminant change is not counted as damage, anything beyond it is.
 *
 * A ring that is a flat, neutral backdrop below studio white (a dim or grey sweep) carries no evidence about
 * an object standing on it: its level and cast are the backdrop's own reflectance. The solve returns identity
 * there instead of reading the backdrop's lightness as the scene's exposure.
 *
 * Nothing outside `subject \ protect` is written, alpha is never written, and when the solved change
 * is below one CIEDE2000 unit on the subject core the source bytes are returned unchanged.
 */
import {
  encodeLinear,
  SRGB8_TO_LINEAR,
  type CieLab,
} from '@/lib/marketplace/color';

export const HARMONIZE_APPEARANCE_REVISION = 'harmonize-appearance-v1';

export type HarmonizeMode = 'wb-and-tone' | 'directional-relight';

export interface HarmonizeAppearanceInput {
  readonly width: number;
  readonly height: number;
  /** Straight-alpha sRGB8 RGBA. */
  readonly rgba: Uint8ClampedArray | Uint8Array;
  /** Subject matte on the image grid; >= 128 is subject. */
  readonly subject: Uint8Array;
  /** Pixels never written and never measured (hardware, labels, people); >= 128 is protected. */
  readonly protect?: Uint8Array;
  readonly mode: HarmonizeMode;
  /** 0..1, default 1. */
  readonly strength?: number;
  /** Largest CIEDE2000 any edited pixel may move from its source, 0.5..50, default 12. */
  readonly maxCoreDeltaE?: number;
  /** Scene ring width outside the subject, 4..96 px, default 16. */
  readonly bandPx?: number;
  /** Inward feather of the edit at the subject edge, 0..8 px, default 2. */
  readonly featherPx?: number;
  /** Bound skin-tone chroma and hue drift, default true. */
  readonly protectSkin?: boolean;
}

type Vec3 = [number, number, number];

export interface HarmonizeSpatialParams {
  /** Subject box centre and half extent as fractions of image width / height. */
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  readonly meanU: number;
  readonly meanV: number;
  readonly gx: Vec3;
  readonly gy: Vec3;
  readonly dx: number;
  readonly dy: number;
  readonly hemiShift: Vec3;
  readonly hemiLo: Vec3;
  readonly hemiHi: Vec3;
  readonly r2: number;
  readonly gradMag: number;
}

export interface HarmonizeAppearanceParams {
  readonly revision: typeof HARMONIZE_APPEARANCE_REVISION;
  readonly mode: HarmonizeMode;
  /** True when the solved change is negligible; replay returns the source bytes. */
  readonly identity: boolean;
  readonly strength: number;
  readonly maxCoreDeltaE: number;
  readonly protectSkin: boolean;
  /** Feather in working pixels; replay scales it by native / working width. */
  readonly featherPx: number;
  readonly workingWidth: number;
  readonly workingHeight: number;
  readonly subjectMean: Vec3;
  readonly lShift: number;
  readonly lGain: number;
  readonly aShift: number;
  readonly bShift: number;
  readonly chromaGain: number;
  readonly spatial: HarmonizeSpatialParams | null;
  /**
   * Linear-light per-channel gain applied before the Lab terms (already raised to `strength`). Absent
   * when the Lab terms alone suffice; params without it replay exactly as before the field existed.
   */
  readonly channelGain?: Vec3;
}

export interface HarmonizeReplayMeasurements {
  readonly editedPixels: number;
  readonly clampedPixels: number;
  readonly clampedPct: number;
  readonly changedPixels: number;
  readonly maxChannelDelta: number;
}

export interface HarmonizeAppearanceMeasurements extends HarmonizeReplayMeasurements {
  readonly deltaEBefore: number;
  readonly deltaEAfter: number;
  /** -1 when the subject or ring has no neutral pixels to read a cast from. */
  readonly castDeltaEBefore: number;
  readonly castDeltaEAfter: number;
  readonly clampedGains: number;
  readonly colorFromNeutrals: boolean;
  readonly studioWhiteRing: boolean;
  /** The ring is a flat neutral backdrop below studio white; the solve is identity. */
  readonly flatSweepRing: boolean;
  readonly ringPixels: number;
  readonly corePixels: number;
  readonly directionalR2: number;
  /** Mean CIEDE2000 the solve would move core pixels (identity below 1). */
  readonly meanCoreShift: number;
  /** 'neutral' or 'grey-world' when a channel gain was fitted, otherwise 'none'. */
  readonly channelGainSource: 'none' | 'neutral' | 'grey-world';
  /** Correlation of log luminance across the layer edge (-1 when not measured); gates the channel gain. */
  readonly seamCorrelation: number;
}

export type HarmonizeAppearanceResult =
  | {
      readonly ok: true;
      readonly rgba: Uint8ClampedArray;
      readonly params: HarmonizeAppearanceParams;
      readonly measurements: HarmonizeAppearanceMeasurements;
    }
  | { readonly ok: false; readonly reason: string };

const RIM = 2;
const L_SHIFT = 12;
const L_GAIN: readonly [number, number] = [0.8, 1.25];
const AB_SHIFT = 6;
const C_GAIN: readonly [number, number] = [0.9, 1.1];
const NEUTRAL = 8;
const MIN_NEUTRAL = 200;
const STUDIO_L = 96;
const STUDIO_C = 3;
/**
 * A flat sweep: lightness spread under two L* units with at least 90 % of the ring neutral (chroma under
 * STUDIO_C). Scene rings that carry exposure evidence have texture well above this spread. The sweep is
 * read as a different material only when the subject's own lightness spread is at least twice that bound;
 * a subject as flat as the ring may be the same material pasted back, whose level the ring does evidence.
 */
const SWEEP_L_STD = 2;
const SWEEP_NEUTRAL_SHARE = 0.9;
const SPATIAL_R2 = 0.25;
const SPATIAL_GRAD = 0.1;
const IDENTITY_DE = 1;
const MAX_SOLVE_PIXELS = 4_194_304;
const LUMA: Vec3 = [0.2126, 0.7152, 0.0722];
/** Each channel gain within ±1.5 EV. */
const GAIN_EV = 1.5;
/**
 * Channel ratios of the gain stay within the span of Planckian illuminants 2,500 K..15,000 K seen from
 * 5,500 K (log2 R/G -0.41..+0.88, B/G -1.42..+0.68), widened to a symmetric ±0.9 / ±1.45 EV.
 */
const GAIN_RG_EV = 0.9;
const GAIN_BG_EV = 1.45;
/** Minimum log-luminance correlation across the layer edge for the scene ring to stand in for the layer. */
const SEAM_CONTINUITY = 0.5;
/** Same share as `HARMONIZE_MAX_CLAMPED_SHARE` in sources/opSource.ts, where more clamped pixels refuse the op. */
const GAIN_MAX_CLAMPED_SHARE = 0.02;
const SEAM_STEP = 3;
const SEAM_MIN_PAIRS = 64;

// ---------------------------------------------------------------------------------------------
// Solve
// ---------------------------------------------------------------------------------------------

export function harmonizeAppearance(input: HarmonizeAppearanceInput): HarmonizeAppearanceResult {
  const { width, height, rgba, mode } = input;
  validateGrid(width, height, rgba, input.subject, input.protect);
  if (width * height > MAX_SOLVE_PIXELS) throw new RangeError('harmonize working image is larger than 4 MP; solve on a working copy and replay at native size.');
  if (mode !== 'wb-and-tone' && mode !== 'directional-relight') throw new RangeError(`Unknown harmonize mode ${String(mode)}.`);
  const strength = boundedNumber(input.strength, 1, 0, 1, 'strength');
  const maxCoreDeltaE = boundedNumber(input.maxCoreDeltaE, 12, 0.5, 50, 'maxCoreDeltaE');
  const band = Math.round(boundedNumber(input.bandPx, 16, 4, 96, 'bandPx'));
  const featherPx = boundedNumber(input.featherPx, 2, 0, 8, 'featherPx');
  const protectSkin = input.protectSkin ?? true;

  const n = width * height;
  const inside = new Uint8Array(n);
  const visible = new Uint8Array(n);
  let insideCount = 0;
  for (let p = 0; p < n; p++) {
    if (input.subject[p]! >= 128) { inside[p] = 1; insideCount++; }
    if (rgba[p * 4 + 3]! > 0 && !(input.protect && input.protect[p]! >= 128)) visible[p] = 1;
  }
  if (insideCount === 0 || insideCount === n) return { ok: false, reason: 'subject matte needs both subject and scene pixels' };

  const depthIn = chamferDistance3(inside, width, height, 1);
  const depthOut = chamferDistance3(inside, width, height, 0);
  const rim3 = RIM * 3;
  const bandRim3 = (band + RIM) * 3;
  let coreIdx: number[] = [];
  for (let p = 0; p < n; p++) if (inside[p] && visible[p] && depthIn[p]! > rim3) coreIdx.push(p);
  if (coreIdx.length < 64) {
    coreIdx = [];
    for (let p = 0; p < n; p++) if (inside[p] && visible[p]) coreIdx.push(p);
  }
  let ringIdx: number[] = [];
  for (let p = 0; p < n; p++) {
    if (!inside[p] && visible[p] && depthOut[p]! > rim3 && depthOut[p]! <= bandRim3) ringIdx.push(p);
  }
  const ringLabAll = ringIdx.map(p => labAt(rgba, p));
  // A neutral studio sweep carries white-balance evidence but no exposure; drop it from the scene
  // statistics when enough real scene remains, otherwise treat the ring as a sweep.
  const fullRingIdx = ringIdx;
  const nonWhite: number[] = [];
  const nonWhiteLab: CieLab[] = [];
  for (let i = 0; i < ringIdx.length; i++) {
    const lab = ringLabAll[i]!;
    if (!isStudioWhite(lab)) {
      nonWhite.push(ringIdx[i]!);
      nonWhiteLab.push(lab);
    }
  }
  const studioWhiteRing = ringIdx.length >= 16 && nonWhite.length < 16;
  if (!studioWhiteRing && nonWhite.length >= 16) ringIdx = nonWhite;
  // A flat neutral ring below studio white is a backdrop sweep whose level and cast are its own
  // reflectance: it holds no exposure or white-balance evidence for a different object on it.
  if (coreIdx.length < 16 || ringIdx.length < 16) return { ok: false, reason: 'subject interior or scene ring has too few visible pixels' };

  const sourceLabS = coreIdx.map(p => labAt(rgba, p));
  const labS = sourceLabS;
  const labR = studioWhiteRing ? ringLabAll : nonWhiteLab;
  const statsS = labStats(labS);
  const statsR = labStats(labR);
  const flatSweepRing = !studioWhiteRing && statsS.lStd >= 2 * SWEEP_L_STD && isFlatNeutralSweep(ringLabAll);
  let neutralS = neutralMask(labS);
  const neutralR = neutralMask(labR);
  const castS = meanAb(labS, neutralS);
  const castR = studioWhiteRing ? ([0, 0] as [number, number]) : meanAb(labR, neutralR);

  const spatial = mode === 'directional-relight' && !studioWhiteRing && !flatSweepRing && strength > 0
    ? fitSpatialField(rgba, width, height, ringIdx, inside, coreIdx)
    : null;

  const build = (terms: LabTerms, pivotMean: Vec3, appliedGain: Vec3 | null) => {
    const solved: HarmonizeAppearanceParams = {
      revision: HARMONIZE_APPEARANCE_REVISION,
      mode,
      identity: false,
      strength,
      maxCoreDeltaE,
      protectSkin,
      featherPx,
      workingWidth: width,
      workingHeight: height,
      subjectMean: [round(pivotMean[0], 6), round(pivotMean[1], 6), round(pivotMean[2], 6)],
      lShift: round(strength * terms.lShift, 6),
      lGain: round(1 + strength * (terms.lGain - 1), 6),
      aShift: round(strength * terms.aShift, 6),
      bShift: round(strength * terms.bShift, 6),
      chromaGain: round(1 + strength * (terms.chromaGain - 1), 6),
      spatial,
      ...(appliedGain ? { channelGain: appliedGain } : {}),
    };
    // Predicted movement of the core under the solved transfer decides identity.
    const meanCoreShift = computeMeanCoreShift(solved, rgba, width, height, coreIdx, sourceLabS);
    const params: HarmonizeAppearanceParams = meanCoreShift < IDENTITY_DE || strength === 0 ? { ...solved, identity: true } : solved;
    return { terms, params, meanCoreShift, replay: applyParams(params, width, height, rgba, inside, 1, input.protect, depthIn) };
  };

  const plainTerms = flatSweepRing
    ? NO_TRANSFER
    : fitLabTerms(statsS, statsR, neutralS, neutralR, castS, castR, studioWhiteRing);
  let chosen = build(plainTerms, statsS.mean, null);
  let channelGainSource: 'none' | 'neutral' | 'grey-world' = 'none';
  let seamCorrelation = -1;
  if (mode === 'wb-and-tone' && !studioWhiteRing && strength > 0 && plainTerms.shortfall) {
    // The Lab terms cannot express the scene's exposure or cast step. The scene ring stands in for the
    // layer's own illuminant only when the layer's content continues across its edge (scene content
    // pasted back), not when a different object sits on the scene.
    seamCorrelation = edgeContinuity(rgba, width, height, inside, visible, depthIn, depthOut);
    const fitted = seamCorrelation >= SEAM_CONTINUITY
      ? fitChannelGain(rgba, coreIdx, fullRingIdx, neutralS, neutralMask(ringLabAll), plainTerms.colorFromNeutrals)
      : null;
    if (fitted) {
      const gainedS = coreIdx.map(p => gainedLab(rgba, p, fitted.gain));
      const gainedStats = labStats(gainedS);
      const gainedNeutral = neutralMask(gainedS);
      const terms = fitLabTerms(gainedStats, statsR, gainedNeutral, neutralR, meanAb(gainedS, gainedNeutral), castR, studioWhiteRing);
      const applied: Vec3 = [round(fitted.gain[0] ** strength, 6), round(fitted.gain[1] ** strength, 6), round(fitted.gain[2] ** strength, 6)];
      // The Lab contrast terms pivot on the subject mean as the gain at `strength` leaves it.
      const pivotMean = strength < 1 ? labStats(coreIdx.map(p => gainedLab(rgba, p, applied))).mean : gainedStats.mean;
      const gained = build(terms, pivotMean, applied);
      // Keep the gain when what is left after it stays within the refusal line of the op, or holds the
      // ΔE cap at least as well as the Lab terms alone.
      const left = gained.replay.measurements.clampedPct;
      if (left <= GAIN_MAX_CLAMPED_SHARE || left <= chosen.replay.measurements.clampedPct) {
        chosen = gained;
        channelGainSource = fitted.source;
        neutralS = gainedNeutral;
      }
    }
  }
  const { params, replay, meanCoreShift } = chosen;
  const { clampedGains, colorFromNeutrals } = chosen.terms;
  const afterLabs = coreIdx.map(p => labAt(replay.rgba, p));
  const after = labStats(afterLabs);
  const castAfter = meanAb(afterLabs, neutralS);
  const castDe = (a: readonly number[] | null, b: readonly number[] | null) =>
    a && b ? round(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!), 3) : -1;

  return {
    ok: true,
    rgba: replay.rgba,
    params,
    measurements: {
      ...replay.measurements,
      deltaEBefore: round(dist3(statsS.mean, statsR.mean), 3),
      deltaEAfter: round(dist3(after.mean, statsR.mean), 3),
      castDeltaEBefore: castDe(castS, castR),
      castDeltaEAfter: castDe(castAfter, castR),
      clampedGains,
      colorFromNeutrals,
      studioWhiteRing,
      flatSweepRing,
      ringPixels: ringIdx.length,
      corePixels: coreIdx.length,
      directionalR2: spatial ? spatial.r2 : 0,
      meanCoreShift: round(meanCoreShift, 4),
      channelGainSource,
      seamCorrelation: round(seamCorrelation, 4),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Replay (any resolution)
// ---------------------------------------------------------------------------------------------

/**
 * Applies solved parameters to an image of any size, typically the native-resolution source with
 * the subject and protect mattes upscaled to it. Per-pixel and deterministic; never resamples.
 */
export function replayHarmonizeAppearance(
  params: HarmonizeAppearanceParams,
  image: { readonly width: number; readonly height: number; readonly rgba: Uint8ClampedArray | Uint8Array },
  subject: Uint8Array,
  protect?: Uint8Array,
): { readonly rgba: Uint8ClampedArray; readonly measurements: HarmonizeReplayMeasurements } {
  const { width, height, rgba } = image;
  validateGrid(width, height, rgba, subject, protect);
  if (params.revision !== HARMONIZE_APPEARANCE_REVISION) throw new RangeError(`Unsupported harmonize revision ${String(params.revision)}.`);
  if (params.identity) {
    return {
      rgba: new Uint8ClampedArray(rgba),
      measurements: { editedPixels: 0, clampedPixels: 0, clampedPct: 0, changedPixels: 0, maxChannelDelta: 0 },
    };
  }
  const feather = params.featherPx * (width / params.workingWidth);
  const depthIn3 = feather > 0 ? chamferDistance3(subject, width, height, 1, 128) : null;
  return applyParams(params, width, height, rgba, subject, 128, protect, depthIn3);
}

const DEG = Math.PI / 180;
const POW25_7 = 6_103_515_625; // 25^7
const LAB_EPSILON = 216 / 24389;
const LAB_KAPPA = 24389 / 27;
const INV_LAB_THRESHOLD = 6 / 29;
const CHAMFER_INF = 0x3fffffff;
const ENCODE_LUT_BUCKETS = 65_536;
const COLOR_CACHE_BITS = 15;
const COLOR_CACHE_SIZE = 1 << COLOR_CACHE_BITS;
const COLOR_CACHE_SHIFT = 32 - COLOR_CACHE_BITS;
const COLOR_CACHE_MIN_PIXELS = 16_384;

let encodeLinearLut = null as Uint8Array | null;

function getEncodeLinearLut(): Uint8Array {
  if (encodeLinearLut !== null) return encodeLinearLut;
  const table = new Uint8Array(ENCODE_LUT_BUCKETS + 1);
  for (let i = 0; i <= ENCODE_LUT_BUCKETS; i++) {
    table[i] = encodeLinear(i / ENCODE_LUT_BUCKETS);
  }
  encodeLinearLut = table;
  return table;
}

/**
 * Exact monotonic bracket LUT for `encodeLinear`. A bucket returns directly only when both endpoints
 * round to the same sRGB byte; boundary buckets fall back to authoritative `encodeLinear`.
 */
function encodeLinearFast(linear: number, lut: Uint8Array): number {
  if (!(linear > 0)) return 0;
  if (linear >= 1) return 255;
  const bucket = (linear * ENCODE_LUT_BUCKETS) >>> 0;
  const lo = lut[bucket]!;
  return lo === lut[bucket + 1]! ? lo : encodeLinear(linear);
}

/** Zero-allocation scalar CIEDE2000 matching `deltaE2000Lab` (kL = kC = kH = 1). */
function deltaE2000Scalar(l1: number, a1: number, b1: number, l2: number, a2: number, b2: number): number {
  const c1 = Math.sqrt(a1 * a1 + b1 * b1);
  const c2 = Math.sqrt(a2 * a2 + b2 * b2);
  const meanC7 = ((c1 + c2) / 2) ** 7;
  const g = 0.5 * (1 - Math.sqrt(meanC7 / (meanC7 + POW25_7)));
  const a1p = (1 + g) * a1;
  const a2p = (1 + g) * a2;
  const c1p = Math.sqrt(a1p * a1p + b1 * b1);
  const c2p = Math.sqrt(a2p * a2p + b2 * b2);
  let h1p = 0;
  if (c1p !== 0) { const d = Math.atan2(b1, a1p) / DEG; h1p = d >= 0 ? d : d + 360; }
  let h2p = 0;
  if (c2p !== 0) { const d = Math.atan2(b2, a2p) / DEG; h2p = d >= 0 ? d : d + 360; }
  const deltaLp = l2 - l1;
  const deltaCp = c2p - c1p;
  const c1p2p = c1p * c2p;
  let deltahp = 0;
  if (c1p2p !== 0) {
    deltahp = h2p - h1p;
    if (deltahp > 180) deltahp -= 360;
    else if (deltahp < -180) deltahp += 360;
  }
  const deltaHp = 2 * Math.sqrt(c1p2p) * Math.sin((deltahp / 2) * DEG);
  const meanLp = (l1 + l2) / 2;
  const meanCp = (c1p + c2p) / 2;
  let meanhp = h1p + h2p;
  if (c1p2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) meanhp += meanhp < 360 ? 360 : -360;
    meanhp /= 2;
  }
  const t = 1
    - 0.17 * Math.cos((meanhp - 30) * DEG)
    + 0.24 * Math.cos(2 * meanhp * DEG)
    + 0.32 * Math.cos((3 * meanhp + 6) * DEG)
    - 0.2 * Math.cos((4 * meanhp - 63) * DEG);
  const deltaTheta = 30 * Math.exp(-(((meanhp - 275) / 25) ** 2));
  const meanCp7 = meanCp ** 7;
  const rc = 2 * Math.sqrt(meanCp7 / (meanCp7 + POW25_7));
  const meanLpSq = (meanLp - 50) ** 2;
  const sl = 1 + (0.015 * meanLpSq) / Math.sqrt(20 + meanLpSq);
  const sc = 1 + 0.045 * meanCp;
  const sh = 1 + 0.015 * meanCp * t;
  const rt = -Math.sin(2 * deltaTheta * DEG) * rc;
  const termL = deltaLp / sl;
  const termC = deltaCp / sc;
  const termH = deltaHp / sh;
  return Math.sqrt(termL * termL + termC * termC + termH * termH + rt * termC * termH);
}

/** Zero-allocation linear-RGB -> D65 CIELAB into a 3-slot scratch buffer. */
function linearToLabInto(rl: number, gl: number, bl: number, outLab: Float64Array): void {
  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175;
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883;
  const fx = x > LAB_EPSILON ? Math.cbrt(x) : (LAB_KAPPA * x + 16) / 116;
  const fy = y > LAB_EPSILON ? Math.cbrt(y) : (LAB_KAPPA * y + 16) / 116;
  const fz = z > LAB_EPSILON ? Math.cbrt(z) : (LAB_KAPPA * z + 16) / 116;
  outLab[0] = 116 * fy - 16;
  outLab[1] = 500 * (fx - fy);
  outLab[2] = 200 * (fy - fz);
}

/** Zero-allocation D65 CIELAB -> clamped [0, 1] linear RGB into a 3-slot scratch buffer. */
function labToLinearClampedInto(l: number, a: number, b: number, outRgb: Float64Array): void {
  const lc = l < 0 ? 0 : (l > 100 ? 100 : l);
  const fy = (lc + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const rx = 0.95047 * (fx > INV_LAB_THRESHOLD ? fx ** 3 : (116 * fx - 16) / LAB_KAPPA);
  const ry = fy > INV_LAB_THRESHOLD ? fy ** 3 : (116 * fy - 16) / LAB_KAPPA;
  const rz = 1.08883 * (fz > INV_LAB_THRESHOLD ? fz ** 3 : (116 * fz - 16) / LAB_KAPPA);
  const nr = 3.2404542 * rx - 1.5371385 * ry - 0.4985314 * rz;
  const ng = -0.969266 * rx + 1.8760108 * ry + 0.041556 * rz;
  const nb = 0.0556434 * rx - 0.2040259 * ry + 1.0572252 * rz;
  outRgb[0] = nr > 0 ? (nr < 1 ? nr : 1) : 0;
  outRgb[1] = ng > 0 ? (ng < 1 ? ng : 1) : 0;
  outRgb[2] = nb > 0 ? (nb < 1 ? nb : 1) : 0;
}

/** Zero-allocation specular highlight preservation weight in [0, 1]. */
function specularWeightScalar(r: number, g: number, b: number): number {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (!(y > 0.72)) return 0;
  const cMax = r > g ? (r > b ? r : b) : (g > b ? g : b);
  const cMin = r < g ? (r < b ? r : b) : (g < b ? g : b);
  const sat = (cMax - cMin) / (cMax > 1e-6 ? cMax : 1e-6);
  let tl = (y - 0.72) / 0.24;
  if (tl > 1) tl = 1;
  tl = tl * tl * (3 - 2 * tl);
  const satNorm = sat / 0.35;
  const ts = 1 - (satNorm > 0 ? (satNorm < 1 ? satNorm : 1) : 0);
  return tl * ts;
}

/** Checks skin-tone membership after Lab bounds and writes bounded a*, b* into `outAb[0..1]`. */
function skinAdjustInto(
  r8: number, g8: number, b8: number, labA: number, labB: number,
  skinAShift: number, skinBShift: number, outAb: Float64Array,
): boolean {
  const cb = 128 - 0.168736 * r8 - 0.331264 * g8 + 0.5 * b8;
  if (cb < 77 || cb > 127) return false;
  const cr = 128 + 0.5 * r8 - 0.418688 * g8 - 0.081312 * b8;
  if (cr < 133 || cr > 173) return false;
  const c0 = Math.hypot(labA, labB);
  if (c0 < 7 || c0 > 52) return false;
  const h0 = Math.atan2(labB, labA);
  const hDeg = (h0 * 180) / Math.PI;
  if (hDeg < 18 || hDeg > 76) return false;
  // Skin keeps luminance matching but bounds the white-balance shift (<= 2 Lab), chroma loss (>= 92 %) and hue (<= 4 deg).
  const sa = labA + skinAShift; const sb = labB + skinBShift;
  const c1 = Math.hypot(sa, sb); const h1 = Math.atan2(sb, sa);
  const wrapped = ((((h1 - h0 + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
  const dh = Math.min(0.0698, Math.max(-0.0698, wrapped));
  const cc = Math.max(c1, c0 * 0.92);
  outAb[0] = cc * Math.cos(h0 + dh); outAb[1] = cc * Math.sin(h0 + dh);
  return true;
}

interface HoistedSpatial {
  readonly cy: number; readonly ry: number; readonly meanV: number; readonly dx: number; readonly dy: number;
  readonly gx0: number; readonly gx1: number; readonly gx2: number;
  readonly gy0: number; readonly gy1: number; readonly gy2: number;
  readonly hemi0: number; readonly hemi1: number; readonly hemi2: number;
  readonly lo0: number; readonly lo1: number; readonly lo2: number;
  readonly hi0: number; readonly hi1: number; readonly hi2: number;
  readonly uTab: Float64Array;
}

function hoistSpatial(spatial: HarmonizeSpatialParams, width: number): HoistedSpatial {
  const { cx, rx, meanU } = spatial;
  const uTab = new Float64Array(width);
  // Keep exact division `(x + 0.5) / width` (multiplying by `1 / width` drifts by 1 ULP on large grids).
  for (let x = 0; x < width; x++) uTab[x] = ((x + 0.5) / width - cx) / rx - meanU;
  return {
    cy: spatial.cy, ry: spatial.ry, meanV: spatial.meanV, dx: spatial.dx, dy: spatial.dy,
    gx0: spatial.gx[0], gx1: spatial.gx[1], gx2: spatial.gx[2],
    gy0: spatial.gy[0], gy1: spatial.gy[1], gy2: spatial.gy[2],
    hemi0: spatial.hemiShift[0], hemi1: spatial.hemiShift[1], hemi2: spatial.hemiShift[2],
    lo0: Math.max(spatial.hemiLo[0], -0.37), lo1: Math.max(spatial.hemiLo[1], -0.37), lo2: Math.max(spatial.hemiLo[2], -0.37),
    hi0: Math.min(spatial.hemiHi[0], 0.37), hi1: Math.min(spatial.hemiHi[1], 0.37), hi2: Math.min(spatial.hemiHi[2], 0.37),
    uTab,
  };
}

function applySpatialToRgb(
  sp: HoistedSpatial, u: number, vDy: number, vGy0: number, vGy1: number, vGy2: number,
  strength: number, skin: boolean, oneMinusKeep: number, rgb: Float64Array,
): void {
  const cosRaw = u * sp.dx + vDy;
  const cosH = cosRaw < -1 ? -1 : (cosRaw > 1 ? 1 : cosRaw);
  const c0 = 0.7 * (u * sp.gx0 + vGy0) + 0.3 * cosH * sp.hemi0;
  const c1 = 0.7 * (u * sp.gx1 + vGy1) + 0.3 * cosH * sp.hemi1;
  const c2 = 0.7 * (u * sp.gx2 + vGy2) + 0.3 * cosH * sp.hemi2;
  const lg0 = c0 < sp.lo0 ? sp.lo0 : (c0 > sp.hi0 ? sp.hi0 : c0);
  const lg1 = c1 < sp.lo1 ? sp.lo1 : (c1 > sp.hi1 ? sp.hi1 : c1);
  const lg2 = c2 < sp.lo2 ? sp.lo2 : (c2 > sp.hi2 ? sp.hi2 : c2);
  let sg0: number; let sg1: number; let sg2: number;
  if (skin) {
    // Skin keeps the luminance gradient without a spatial chromaticity shift.
    sg0 = Math.exp(strength * (lg0 * 0.2126 + lg1 * 0.7152 + lg2 * 0.0722)); sg1 = sg0; sg2 = sg0;
  } else {
    sg0 = Math.exp(strength * lg0); sg1 = Math.exp(strength * lg1); sg2 = Math.exp(strength * lg2);
  }
  const nr = rgb[0]! * (1 + (sg0 - 1) * oneMinusKeep);
  const ng = rgb[1]! * (1 + (sg1 - 1) * oneMinusKeep);
  const nb = rgb[2]! * (1 + (sg2 - 1) * oneMinusKeep);
  rgb[0] = nr > 0 ? (nr < 1 ? nr : 1) : 0; rgb[1] = ng > 0 ? (ng < 1 ? ng : 1) : 0; rgb[2] = nb > 0 ? (nb < 1 ? nb : 1) : 0;
}

/** Zero-allocation mean CIEDE2000 over core pixels under `params` at ramp = 1 (decides identity). */
function computeMeanCoreShift(
  params: HarmonizeAppearanceParams,
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  coreIdx: readonly number[],
  sourceLabS: readonly CieLab[],
): number {
  const srgbToLin = SRGB8_TO_LINEAR;
  const lut = getEncodeLinearLut();
  const [muL, muA, muB] = params.subjectMean;
  const { lGain, lShift, chromaGain, aShift, bShift, protectSkin, strength } = params;
  const skinShiftMag = Math.hypot(aShift, bShift);
  const skinK = skinShiftMag > 1e-6 ? Math.min(1, 2 / skinShiftMag) : 1;
  const skinAShift = aShift * skinK;
  const skinBShift = bShift * skinK;
  const gain = params.channelGain;
  const sp = params.spatial !== null ? hoistSpatial(params.spatial, width) : null;
  const labScratch = new Float64Array(3);
  const rgbScratch = new Float64Array(3);
  const skinAb = new Float64Array(2);

  let shiftSum = 0;
  let lastY = -1;
  let vDy = 0; let vGy0 = 0; let vGy1 = 0; let vGy2 = 0;
  for (let i = 0; i < coreIdx.length; i++) {
    const p = coreIdx[i]!;
    const p4 = p * 4;
    const r8 = rgba[p4]!; const g8 = rgba[p4 + 1]!; const b8 = rgba[p4 + 2]!;
    const sr = srgbToLin[r8]!; const sg = srgbToLin[g8]!; const sb = srgbToLin[b8]!;
    let br = sr; let bg = sg; let bb = sb;
    let labL: number; let labA: number; let labB: number;
    const srcLab = sourceLabS[i]!;
    if (gain !== undefined) {
      br = clamp01(sr * gain[0]); bg = clamp01(sg * gain[1]); bb = clamp01(sb * gain[2]);
      linearToLabInto(br, bg, bb, labScratch);
      labL = labScratch[0]!; labA = labScratch[1]!; labB = labScratch[2]!;
    } else {
      labL = srcLab.l; labA = srcLab.a; labB = srcLab.b;
    }

    const L = (labL - muL) * lGain + muL + lShift;
    let A = (labA - muA) * chromaGain + muA + aShift;
    let B = (labB - muB) * chromaGain + muB + bShift;
    let skin = false;
    if (protectSkin && labL >= 20 && labL <= 92 && labA >= 3 && labA <= 35 && labB >= 4 && labB <= 45) {
      const sr8 = gain !== undefined ? encodeLinearFast(br, lut) : r8;
      const sg8 = gain !== undefined ? encodeLinearFast(bg, lut) : g8;
      const sb8 = gain !== undefined ? encodeLinearFast(bb, lut) : b8;
      if (skinAdjustInto(sr8, sg8, sb8, labA, labB, skinAShift, skinBShift, skinAb)) {
        skin = true; A = skinAb[0]!; B = skinAb[1]!;
      }
    }
    labToLinearClampedInto(L, A, B, rgbScratch);
    const keep = 0.85 * specularWeightScalar(br, bg, bb);
    const oneMinusKeep = 1 - keep;
    if (sp !== null) {
      const x = p % width;
      const y = (p - x) / width;
      if (y !== lastY) {
        lastY = y;
        const vCoord = ((y + 0.5) / height - sp.cy) / sp.ry - sp.meanV;
        vDy = vCoord * sp.dy; vGy0 = vCoord * sp.gy0; vGy1 = vCoord * sp.gy1; vGy2 = vCoord * sp.gy2;
      }
      applySpatialToRgb(sp, sp.uTab[x]!, vDy, vGy0, vGy1, vGy2, strength, skin, oneMinusKeep, rgbScratch);
    }
    linearToLabInto(
      rgbScratch[0]! * oneMinusKeep + br * keep,
      rgbScratch[1]! * oneMinusKeep + bg * keep,
      rgbScratch[2]! * oneMinusKeep + bb * keep,
      labScratch,
    );
    shiftSum += deltaE2000Scalar(srcLab.l, srcLab.a, srcLab.b, labScratch[0]!, labScratch[1]!, labScratch[2]!);
  }
  return shiftSum / coreIdx.length;
}

/**
 * Applies solved parameters per pixel with zero per-pixel object allocations, exact CIEDE2000
 * clamping (measured from the gained reference when `channelGain` is present, else from source),
 * and an exact 65,536-entry bracket LUT for sRGB8 encoding.
 */
function applyParams(
  params: HarmonizeAppearanceParams,
  width: number,
  height: number,
  rgba: Uint8ClampedArray | Uint8Array,
  subjectMask: Uint8Array,
  subjectThreshold: number,
  protect: Uint8Array | undefined,
  depthIn3: Int32Array | null,
): { rgba: Uint8ClampedArray; measurements: HarmonizeReplayMeasurements } {
  const out = new Uint8ClampedArray(rgba);
  let edited = 0; let clamped = 0; let changed = 0; let maxDelta = 0;
  if (params.identity) {
    return {
      rgba: out,
      measurements: { editedPixels: 0, clampedPixels: 0, clampedPct: 0, changedPixels: 0, maxChannelDelta: 0 },
    };
  }

  const srgbToLin = SRGB8_TO_LINEAR;
  const lut = getEncodeLinearLut();
  const feather = params.featherPx * (width / params.workingWidth);
  const useFeather = feather > 0 && depthIn3 !== null;
  const featherFull3 = useFeather ? Math.ceil((feather + 0.5) * 3) + 1 : 0;

  const [muL, muA, muB] = params.subjectMean;
  const { lGain, lShift, chromaGain, aShift, bShift, protectSkin, strength } = params;
  const maxDe = params.maxCoreDeltaE;
  const skinShiftMag = Math.hypot(aShift, bShift);
  const skinK = skinShiftMag > 1e-6 ? Math.min(1, 2 / skinShiftMag) : 1;
  const skinAShift = aShift * skinK;
  const skinBShift = bShift * skinK;

  const gain = params.channelGain;
  const hasGain = gain !== undefined;
  const gainR = hasGain ? gain[0] : 1;
  const gainG = hasGain ? gain[1] : 1;
  const gainB = hasGain ? gain[2] : 1;

  const sp = params.spatial !== null ? hoistSpatial(params.spatial, width) : null;
  const hasSpatial = sp !== null;
  const spCy = hasSpatial ? sp.cy : 0; const spRy = hasSpatial ? sp.ry : 1; const spMeanV = hasSpatial ? sp.meanV : 0;
  const spDx = hasSpatial ? sp.dx : 0; const spDy = hasSpatial ? sp.dy : 0;
  const spGx0 = hasSpatial ? sp.gx0 : 0; const spGx1 = hasSpatial ? sp.gx1 : 0; const spGx2 = hasSpatial ? sp.gx2 : 0;
  const spGy0 = hasSpatial ? sp.gy0 : 0; const spGy1 = hasSpatial ? sp.gy1 : 0; const spGy2 = hasSpatial ? sp.gy2 : 0;
  const spH0 = hasSpatial ? sp.hemi0 : 0; const spH1 = hasSpatial ? sp.hemi1 : 0; const spH2 = hasSpatial ? sp.hemi2 : 0;
  const spLo0 = hasSpatial ? sp.lo0 : 0; const spLo1 = hasSpatial ? sp.lo1 : 0; const spLo2 = hasSpatial ? sp.lo2 : 0;
  const spHi0 = hasSpatial ? sp.hi0 : 0; const spHi1 = hasSpatial ? sp.hi1 : 0; const spHi2 = hasSpatial ? sp.hi2 : 0;
  const uTab = hasSpatial ? sp.uTab : null;
  const skinAb = new Float64Array(2);

  // Interior pixels with no spatial field depend solely on (r8, g8, b8); memoise in a direct-mapped L2-sized table.
  let cacheKeys = null as Int32Array | null;
  let cacheVals = null as Int32Array | null;
  if (!hasSpatial && width * height >= COLOR_CACHE_MIN_PIXELS) {
    cacheKeys = new Int32Array(COLOR_CACHE_SIZE).fill(-1);
    cacheVals = new Int32Array(COLOR_CACHE_SIZE);
  }

  for (let y = 0; y < height; y++) {
    let vDy = 0; let vGy0 = 0; let vGy1 = 0; let vGy2 = 0;
    if (hasSpatial) {
      const vCoord = ((y + 0.5) / height - spCy) / spRy - spMeanV;
      vDy = vCoord * spDy; vGy0 = vCoord * spGy0; vGy1 = vCoord * spGy1; vGy2 = vCoord * spGy2;
    }
    const rowBase = y * width;
    for (let x = 0; x < width; x++) {
      const p = rowBase + x;
      if (subjectMask[p]! < subjectThreshold) continue;
      const p4 = p * 4;
      if (rgba[p4 + 3]! === 0 || (protect !== undefined && protect[p]! >= 128)) continue;

      let ramp = 1;
      if (useFeather) {
        const d3 = depthIn3[p]!;
        if (d3 < featherFull3) {
          const depth = d3 >= CHAMFER_INF ? Number.MAX_VALUE : Math.fround(d3 / 3);
          const t = Math.min(1, Math.max(0, (depth - 0.5) / feather));
          ramp = t * t * (3 - 2 * t);
          if (ramp <= 0) continue;
        }
      }

      edited++;
      const r8 = rgba[p4]!; const g8 = rgba[p4 + 1]!; const b8 = rgba[p4 + 2]!;
      let outR: number; let outG: number; let outB: number;
      let wasClamped = false;

      let cacheKey = -1;
      let cacheSlot = 0;
      if (cacheKeys !== null && ramp === 1) {
        cacheKey = (r8 << 16) | (g8 << 8) | b8;
        cacheSlot = Math.imul(cacheKey, 2654435761) >>> COLOR_CACHE_SHIFT;
        if (cacheKeys[cacheSlot] === cacheKey) {
          const packed = cacheVals![cacheSlot]!;
          outR = (packed >> 16) & 0xff; outG = (packed >> 8) & 0xff; outB = packed & 0xff;
          if ((packed & 0x01000000) !== 0) clamped++;
          out[p4] = outR; out[p4 + 1] = outG; out[p4 + 2] = outB;
          const dr = outR > r8 ? outR - r8 : r8 - outR;
          const dg = outG > g8 ? outG - g8 : g8 - outG;
          const db = outB > b8 ? outB - b8 : b8 - outB;
          const pd = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
          if (pd > 0) changed++;
          if (pd > maxDelta) maxDelta = pd;
          continue;
        }
      }

      const sr = srgbToLin[r8]!; const sg = srgbToLin[g8]!; const sb = srgbToLin[b8]!;
      let br = sr; let bg = sg; let bb = sb;
      if (hasGain) {
        br = sr * gainR; br = br > 0 ? (br < 1 ? br : 1) : 0;
        bg = sg * gainG; bg = bg > 0 ? (bg < 1 ? bg : 1) : 0;
        bb = sb * gainB; bb = bb > 0 ? (bb < 1 ? bb : 1) : 0;
      }

      // Linear RGB -> CIELAB (D65); when `!hasGain` this is also `srcLab` for ΔE clamping.
      const x0 = (br * 0.4124564 + bg * 0.3575761 + bb * 0.1804375) / 0.95047;
      const y0 = br * 0.2126729 + bg * 0.7151522 + bb * 0.072175;
      const z0 = (br * 0.0193339 + bg * 0.119192 + bb * 0.9503041) / 1.08883;
      const fx0 = x0 > LAB_EPSILON ? Math.cbrt(x0) : (LAB_KAPPA * x0 + 16) / 116;
      const fy0 = y0 > LAB_EPSILON ? Math.cbrt(y0) : (LAB_KAPPA * y0 + 16) / 116;
      const fz0 = z0 > LAB_EPSILON ? Math.cbrt(z0) : (LAB_KAPPA * z0 + 16) / 116;
      const labL = 116 * fy0 - 16; const labA = 500 * (fx0 - fy0); const labB = 200 * (fy0 - fz0);

      let L = (labL - muL) * lGain + muL + lShift;
      let A = (labA - muA) * chromaGain + muA + aShift;
      let B = (labB - muB) * chromaGain + muB + bShift;
      let skin = false;
      if (protectSkin && labL >= 20 && labL <= 92 && labA >= 3 && labA <= 35 && labB >= 4 && labB <= 45) {
        const sr8 = hasGain ? encodeLinearFast(br, lut) : r8;
        const sg8 = hasGain ? encodeLinearFast(bg, lut) : g8;
        const sb8 = hasGain ? encodeLinearFast(bb, lut) : b8;
        if (skinAdjustInto(sr8, sg8, sb8, labA, labB, skinAShift, skinBShift, skinAb)) {
          skin = true; A = skinAb[0]!; B = skinAb[1]!;
        }
      }

      L = L < 0 ? 0 : (L > 100 ? 100 : L);
      const fy = (L + 16) / 116; const fx = fy + A / 500; const fz = fy - B / 200;
      const rx = 0.95047 * (fx > INV_LAB_THRESHOLD ? fx ** 3 : (116 * fx - 16) / LAB_KAPPA);
      const ry = fy > INV_LAB_THRESHOLD ? fy ** 3 : (116 * fy - 16) / LAB_KAPPA;
      const rz = 1.08883 * (fz > INV_LAB_THRESHOLD ? fz ** 3 : (116 * fz - 16) / LAB_KAPPA);
      let nr = 3.2404542 * rx - 1.5371385 * ry - 0.4985314 * rz;
      let ng = -0.969266 * rx + 1.8760108 * ry + 0.041556 * rz;
      let nb = 0.0556434 * rx - 0.2040259 * ry + 1.0572252 * rz;
      nr = nr > 0 ? (nr < 1 ? nr : 1) : 0; ng = ng > 0 ? (ng < 1 ? ng : 1) : 0; nb = nb > 0 ? (nb < 1 ? nb : 1) : 0;

      const keep = 0.85 * specularWeightScalar(br, bg, bb);
      const oneMinusKeep = 1 - keep;
      if (hasSpatial) {
        const u = uTab![x]!;
        const cosRaw = u * spDx + vDy;
        const cosH = cosRaw < -1 ? -1 : (cosRaw > 1 ? 1 : cosRaw);
        const c0 = 0.7 * (u * spGx0 + vGy0) + 0.3 * cosH * spH0;
        const c1 = 0.7 * (u * spGx1 + vGy1) + 0.3 * cosH * spH1;
        const c2 = 0.7 * (u * spGx2 + vGy2) + 0.3 * cosH * spH2;
        const lg0 = c0 < spLo0 ? spLo0 : (c0 > spHi0 ? spHi0 : c0);
        const lg1 = c1 < spLo1 ? spLo1 : (c1 > spHi1 ? spHi1 : c1);
        const lg2 = c2 < spLo2 ? spLo2 : (c2 > spHi2 ? spHi2 : c2);
        let sg0: number; let sg1: number; let sg2: number;
        if (skin) {
          sg0 = Math.exp(strength * (lg0 * 0.2126 + lg1 * 0.7152 + lg2 * 0.0722)); sg1 = sg0; sg2 = sg0;
        } else {
          sg0 = Math.exp(strength * lg0); sg1 = Math.exp(strength * lg1); sg2 = Math.exp(strength * lg2);
        }
        nr *= 1 + (sg0 - 1) * oneMinusKeep; ng *= 1 + (sg1 - 1) * oneMinusKeep; nb *= 1 + (sg2 - 1) * oneMinusKeep;
        nr = nr > 0 ? (nr < 1 ? nr : 1) : 0; ng = ng > 0 ? (ng < 1 ? ng : 1) : 0; nb = nb > 0 ? (nb < 1 ? nb : 1) : 0;
      }

      const oneMinusRamp = 1 - ramp;
      nr = sr * oneMinusRamp + (nr * oneMinusKeep + br * keep) * ramp;
      ng = sg * oneMinusRamp + (ng * oneMinusKeep + bg * keep) * ramp;
      nb = sb * oneMinusRamp + (nb * oneMinusKeep + bb * keep) * ramp;

      // Encode and hold within `maxDe` CIEDE2000 of the reference (source, or feathered gained source when `channelGain` is set).
      let refR = sr; let refG = sg; let refB = sb;
      let refR8 = r8; let refG8 = g8; let refB8 = b8;
      let refL = labL; let refA = labA; let refBLab = labB;
      if (hasGain) {
        refR = sr * oneMinusRamp + br * ramp; refG = sg * oneMinusRamp + bg * ramp; refB = sb * oneMinusRamp + bb * ramp;
        refR8 = encodeLinearFast(refR, lut); refG8 = encodeLinearFast(refG, lut); refB8 = encodeLinearFast(refB, lut);
        const rrl = srgbToLin[refR8]!; const rgl = srgbToLin[refG8]!; const rbl = srgbToLin[refB8]!;
        const rxx = (rrl * 0.4124564 + rgl * 0.3575761 + rbl * 0.1804375) / 0.95047;
        const ryy = rrl * 0.2126729 + rgl * 0.7151522 + rbl * 0.072175;
        const rzz = (rrl * 0.0193339 + rgl * 0.119192 + rbl * 0.9503041) / 1.08883;
        const rfx = rxx > LAB_EPSILON ? Math.cbrt(rxx) : (LAB_KAPPA * rxx + 16) / 116;
        const rfy = ryy > LAB_EPSILON ? Math.cbrt(ryy) : (LAB_KAPPA * ryy + 16) / 116;
        const rfz = rzz > LAB_EPSILON ? Math.cbrt(rzz) : (LAB_KAPPA * rzz + 16) / 116;
        refL = 116 * rfy - 16; refA = 500 * (rfx - rfy); refBLab = 200 * (rfy - rfz);
      }

      const fullR = encodeLinearFast(nr, lut);
      const fullG = encodeLinearFast(ng, lut);
      const fullB = encodeLinearFast(nb, lut);
      if (fullR === refR8 && fullG === refG8 && fullB === refB8) {
        outR = fullR; outG = fullG; outB = fullB;
      } else {
        const frl = srgbToLin[fullR]!; const fgl = srgbToLin[fullG]!; const fbl = srgbToLin[fullB]!;
        const fxx = (frl * 0.4124564 + fgl * 0.3575761 + fbl * 0.1804375) / 0.95047;
        const fyy = frl * 0.2126729 + fgl * 0.7151522 + fbl * 0.072175;
        const fzz = (frl * 0.0193339 + fgl * 0.119192 + fbl * 0.9503041) / 1.08883;
        const ffx = fxx > LAB_EPSILON ? Math.cbrt(fxx) : (LAB_KAPPA * fxx + 16) / 116;
        const ffy = fyy > LAB_EPSILON ? Math.cbrt(fyy) : (LAB_KAPPA * fyy + 16) / 116;
        const ffz = fzz > LAB_EPSILON ? Math.cbrt(fzz) : (LAB_KAPPA * fzz + 16) / 116;
        if (deltaE2000Scalar(refL, refA, refBLab, 116 * ffy - 16, 500 * (ffx - ffy), 200 * (ffy - ffz)) <= maxDe) {
          outR = fullR; outG = fullG; outB = fullB;
        } else {
          wasClamped = true;
          let lo = 0; let hi = 1;
          let bestR = refR8; let bestG = refG8; let bestB = refB8;
          let rejR = fullR; let rejG = fullG; let rejB = fullB;
          const dR = nr - refR; const dG = ng - refG; const dB = nb - refB;
          for (let iter = 0; iter < 14; iter++) {
            const t = 0.5 * (lo + hi);
            const cR = encodeLinearFast(refR + t * dR, lut);
            const cG = encodeLinearFast(refG + t * dG, lut);
            const cB = encodeLinearFast(refB + t * dB, lut);
            if (cR === bestR && cG === bestG && cB === bestB) { lo = t; continue; }
            if (cR === rejR && cG === rejG && cB === rejB) { hi = t; continue; }
            const crl = srgbToLin[cR]!; const cgl = srgbToLin[cG]!; const cbl = srgbToLin[cB]!;
            const cxx = (crl * 0.4124564 + cgl * 0.3575761 + cbl * 0.1804375) / 0.95047;
            const cyy = crl * 0.2126729 + cgl * 0.7151522 + cbl * 0.072175;
            const czz = (crl * 0.0193339 + cgl * 0.119192 + cbl * 0.9503041) / 1.08883;
            const cfx = cxx > LAB_EPSILON ? Math.cbrt(cxx) : (LAB_KAPPA * cxx + 16) / 116;
            const cfy = cyy > LAB_EPSILON ? Math.cbrt(cyy) : (LAB_KAPPA * cyy + 16) / 116;
            const cfz = czz > LAB_EPSILON ? Math.cbrt(czz) : (LAB_KAPPA * czz + 16) / 116;
            if (deltaE2000Scalar(refL, refA, refBLab, 116 * cfy - 16, 500 * (cfx - cfy), 200 * (cfy - cfz)) <= maxDe) {
              lo = t; bestR = cR; bestG = cG; bestB = cB;
            } else {
              hi = t; rejR = cR; rejG = cG; rejB = cB;
            }
          }
          outR = bestR; outG = bestG; outB = bestB;
        }
      }

      if (cacheKey >= 0) {
        cacheKeys![cacheSlot] = cacheKey;
        cacheVals![cacheSlot] = (wasClamped ? 0x01000000 : 0) | (outR << 16) | (outG << 8) | outB;
      }

      if (wasClamped) clamped++;
      out[p4] = outR; out[p4 + 1] = outG; out[p4 + 2] = outB;
      const dr = outR > r8 ? outR - r8 : r8 - outR;
      const dg = outG > g8 ? outG - g8 : g8 - outG;
      const db = outB > b8 ? outB - b8 : b8 - outB;
      const pd = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
      if (pd > 0) changed++;
      if (pd > maxDelta) maxDelta = pd;
    }
  }

  return {
    rgba: out,
    measurements: {
      editedPixels: edited,
      clampedPixels: clamped,
      clampedPct: edited ? round(clamped / edited, 6) : 0,
      changedPixels: changed,
      maxChannelDelta: maxDelta,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Directional illumination field (IRLS planar log-linear fit on the scene ring)
// ---------------------------------------------------------------------------------------------

function fitSpatialField(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  ringIdx: readonly number[],
  inside: Uint8Array,
  coreIdx: readonly number[],
): HarmonizeSpatialParams | null {
  let minX = width; let maxX = -1; let minY = height; let maxY = -1; let count = 0;
  for (let p = 0; p < inside.length; p++) {
    if (!inside[p]) continue;
    const x = p % width; const y = Math.floor(p / width);
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    count++;
  }
  if (ringIdx.length < 24 || count < 16) return null;
  const cx = 0.5 * (minX + maxX);
  const cy = 0.5 * (minY + maxY);
  const rx = Math.max(0.5 * (maxX - minX), 1);
  const ry = Math.max(0.5 * (maxY - minY), 1);
  const m = ringIdx.length;
  const u = new Float64Array(m);
  const v = new Float64Array(m);
  const lin: Vec3[] = [];
  const logR: Vec3[] = [];
  let uMin = Infinity; let uMax = -Infinity; let vMin = Infinity; let vMax = -Infinity;
  for (let i = 0; i < m; i++) {
    const p = ringIdx[i]!;
    u[i] = ((p % width) - cx) / rx;
    v[i] = (Math.floor(p / width) - cy) / ry;
    uMin = Math.min(uMin, u[i]!); uMax = Math.max(uMax, u[i]!); vMin = Math.min(vMin, v[i]!); vMax = Math.max(vMax, v[i]!);
    const l: Vec3 = [SRGB8_TO_LINEAR[rgba[p * 4]!]!, SRGB8_TO_LINEAR[rgba[p * 4 + 1]!]!, SRGB8_TO_LINEAR[rgba[p * 4 + 2]!]!];
    lin.push(l);
    logR.push([Math.log(Math.max(l[0], 0.02)), Math.log(Math.max(l[1], 0.02)), Math.log(Math.max(l[2], 0.02))]);
  }
  if (uMax - uMin < 0.8 && vMax - vMin < 0.8) return null;

  const weights = new Float64Array(m).fill(1);
  let beta: [Vec3, Vec3, Vec3] | null = null; // beta[k][c]: k = intercept, u, v
  for (let iter = 0; iter < 2; iter++) {
    const ata = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const atb: [Vec3, Vec3, Vec3] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < m; i++) {
      const d = [1, u[i]!, v[i]!];
      const w = weights[i]!;
      for (let r = 0; r < 3; r++) {
        for (let s = 0; s < 3; s++) ata[r * 3 + s] += w * d[r]! * d[s]!;
        for (let c = 0; c < 3; c++) atb[r]![c] += w * d[r]! * logR[i]![c]!;
      }
    }
    const solved = solve3(ata, atb);
    if (!solved) return null;
    beta = solved;
    const resid = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      let s = 0;
      for (let c = 0; c < 3; c++) {
        const e = logR[i]![c]! - (beta[0][c]! + beta[1][c]! * u[i]! + beta[2][c]! * v[i]!);
        s += e * e;
      }
      resid[i] = Math.sqrt(s);
    }
    const mad = Math.max(medianOf(resid) * 1.4826, 0.05);
    for (let i = 0; i < m; i++) weights[i] = Math.min(1, (2.5 * mad) / Math.max(resid[i]!, 1e-6));
  }
  if (!beta) return null;
  let wSum = 0;
  const meanLog: Vec3 = [0, 0, 0];
  for (let i = 0; i < m; i++) {
    wSum += weights[i]!;
    for (let c = 0; c < 3; c++) meanLog[c] += weights[i]! * logR[i]![c]!;
  }
  if (wSum <= 1e-6) return null;
  for (let c = 0; c < 3; c++) meanLog[c] /= wSum;
  const ssTot: Vec3 = [0, 0, 0];
  const ssRes: Vec3 = [0, 0, 0];
  for (let i = 0; i < m; i++) {
    for (let c = 0; c < 3; c++) {
      const pred = beta[0][c]! + beta[1][c]! * u[i]! + beta[2][c]! * v[i]!;
      ssTot[c] += weights[i]! * (logR[i]![c]! - meanLog[c]!) ** 2;
      ssRes[c] += weights[i]! * (logR[i]![c]! - pred) ** 2;
    }
  }
  const r2 = Math.max(...[0, 1, 2].map(c => (ssTot[c]! > 1e-6 ? 1 - ssRes[c]! / Math.max(ssTot[c]!, 1e-6) : 0)));
  const gx: Vec3 = [beta[1][0], beta[1][1], beta[1][2]];
  const gy: Vec3 = [beta[2][0], beta[2][1], beta[2][2]];
  const gradMags = [0, 1, 2].map(c => Math.hypot(gx[c]!, gy[c]!));
  const gradMag = Math.max(...gradMags);
  if (r2 < SPATIAL_R2 || gradMag < SPATIAL_GRAD) return null;

  let domX = (gx[0] + gx[1] + gx[2]) / 3;
  let domY = (gy[0] + gy[1] + gy[2]) / 3;
  let domN = Math.hypot(domX, domY);
  if (domN < 1e-5) {
    const c = gradMags.indexOf(gradMag);
    domX = gx[c]!; domY = gy[c]!;
    domN = Math.max(Math.hypot(domX, domY), 1e-5);
  }
  const dx = domX / domN;
  const dy = domY / domN;
  let hemiLo: Vec3 = [-0.37, -0.37, -0.37];
  let hemiHi: Vec3 = [0.37, 0.37, 0.37];
  let hemiShift: Vec3 = [0, 0, 0];
  const lit: Vec3[] = [];
  const shad: Vec3[] = [];
  for (let i = 0; i < m; i++) {
    const proj = u[i]! * dx + v[i]! * dy;
    if (proj > 0.25) lit.push(lin[i]!);
    else if (proj < -0.25) shad.push(lin[i]!);
  }
  if (lit.length >= 8 && shad.length >= 8) {
    const medAll = channelMedians(lin);
    const medLit = channelMedians(lit);
    const medShad = channelMedians(shad);
    const logLit: Vec3 = [0, 0, 0];
    const logShad: Vec3 = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      logLit[c] = clampRange(Math.log(medLit[c]! / medAll[c]!), -0.45, 0.45);
      logShad[c] = clampRange(Math.log(medShad[c]! / medAll[c]!), -0.45, 0.45);
    }
    hemiLo = [Math.min(logLit[0], logShad[0]), Math.min(logLit[1], logShad[1]), Math.min(logLit[2], logShad[2])];
    hemiHi = [Math.max(logLit[0], logShad[0]), Math.max(logLit[1], logShad[1]), Math.max(logLit[2], logShad[2])];
    hemiShift = [0.5 * (logLit[0] - logShad[0]), 0.5 * (logLit[1] - logShad[1]), 0.5 * (logLit[2] - logShad[2])];
  }
  let su = 0;
  let sv = 0;
  for (const p of coreIdx) {
    su += ((p % width) - cx) / rx;
    sv += (Math.floor(p / width) - cy) / ry;
  }
  const r6 = (vec: Vec3): Vec3 => [round(vec[0], 6), round(vec[1], 6), round(vec[2], 6)];
  return {
    cx: round((cx + 0.5) / width, 9),
    cy: round((cy + 0.5) / height, 9),
    rx: round(rx / width, 9),
    ry: round(ry / height, 9),
    meanU: round(su / coreIdx.length, 6),
    meanV: round(sv / coreIdx.length, 6),
    gx: r6(gx),
    gy: r6(gy),
    dx: round(dx, 6),
    dy: round(dy, 6),
    hemiShift: r6(hemiShift),
    hemiLo: r6(hemiLo),
    hemiHi: r6(hemiHi),
    r2: round(r2, 4),
    gradMag: round(gradMag, 4),
  };
}

/** Solves A X = B for a symmetric 3x3 A and three right-hand columns; null when ill-conditioned. */
function solve3(a: number[], b: [Vec3, Vec3, Vec3]): [Vec3, Vec3, Vec3] | null {
  const m = [
    [a[0]!, a[1]!, a[2]!, b[0][0], b[0][1], b[0][2]],
    [a[3]!, a[4]!, a[5]!, b[1][0], b[1][1], b[1][2]],
    [a[6]!, a[7]!, a[8]!, b[2][0], b[2][1], b[2][2]],
  ];
  const scale = Math.max(Math.abs(a[0]!), Math.abs(a[4]!), Math.abs(a[8]!), 1e-300);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) pivot = r;
    if (Math.abs(m[pivot]![col]!) < 1e-6 * scale) return null;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = m[r]![col]! / m[col]![col]!;
      for (let k = col; k < 6; k++) m[r]![k] -= f * m[col]![k]!;
    }
  }
  const out: [Vec3, Vec3, Vec3] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r][c] = m[r]![3 + c]! / m[r]![r]!;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Statistics and colour helpers
// ---------------------------------------------------------------------------------------------

interface LabTerms {
  readonly lShift: number;
  readonly lGain: number;
  readonly aShift: number;
  readonly bShift: number;
  readonly chromaGain: number;
  readonly clampedGains: number;
  readonly colorFromNeutrals: boolean;
  /** The exposure or cast step the scene asks for is larger than the L or a/b shift clamp allows. */
  readonly shortfall: boolean;
}

const NO_TRANSFER: LabTerms = {
  lShift: 0, lGain: 1, aShift: 0, bShift: 0, chromaGain: 1, clampedGains: 0, colorFromNeutrals: false, shortfall: false,
};

/** CIELAB mean / contrast / cast transfer with the clamps of `harmonizeSubject.py`. */
function fitLabTerms(
  statsS: ReturnType<typeof labStats>,
  statsR: ReturnType<typeof labStats>,
  neutralS: Uint8Array,
  neutralR: Uint8Array,
  castS: [number, number] | null,
  castR: [number, number] | null,
  studioWhiteRing: boolean,
): LabTerms {
  let clampedGains = 0;
  let shortfall = false;
  const clamp = (value: number, lo: number, hi: number, step = false): number => {
    if (value < lo || value > hi) { clampedGains++; if (step) shortfall = true; }
    return Math.min(hi, Math.max(lo, value));
  };
  let lShift = 0; let lGain = 1; let aShift = 0; let bShift = 0; let chromaGain = 1;
  let colorFromNeutrals: boolean;
  if (studioWhiteRing) {
    colorFromNeutrals = countTrue(neutralS) >= 64;
    if (colorFromNeutrals && castS) {
      aShift = clamp(-castS[0], -AB_SHIFT, AB_SHIFT);
      bShift = clamp(-castS[1], -AB_SHIFT, AB_SHIFT);
    }
  } else {
    lShift = clamp(statsR.mean[0] - statsS.mean[0], -L_SHIFT, L_SHIFT, true);
    lGain = clamp(statsR.lStd / Math.max(statsS.lStd, 1e-6), L_GAIN[0], L_GAIN[1]);
    colorFromNeutrals = countTrue(neutralS) >= MIN_NEUTRAL && countTrue(neutralR) >= MIN_NEUTRAL && !!castS && !!castR;
    const da = colorFromNeutrals ? castR![0] - castS![0] : 0.5 * (statsR.mean[1] - statsS.mean[1]);
    const db = colorFromNeutrals ? castR![1] - castS![1] : 0.5 * (statsR.mean[2] - statsS.mean[2]);
    aShift = clamp(da, -AB_SHIFT, AB_SHIFT, true);
    bShift = clamp(db, -AB_SHIFT, AB_SHIFT, true);
    chromaGain = clamp(statsR.cStd / Math.max(statsS.cStd, 1e-6), C_GAIN[0], C_GAIN[1]);
  }
  return { lShift, lGain, aShift, bShift, chromaGain, clampedGains, colorFromNeutrals, shortfall };
}

/**
 * Von Kries diagonal gain in linear light that maps the subject's illuminant onto the ring's. Colour comes
 * from the mean of neutral pixels on both sides when the Lab fit read its cast from neutrals, otherwise
 * from per-channel medians (robust grey-world); exposure comes from the median luminance ratio. Bounded
 * to ±GAIN_EV per channel and the Planckian channel-ratio span; null when a statistic is unusable.
 */
function fitChannelGain(
  rgba: Uint8ClampedArray | Uint8Array,
  coreIdx: readonly number[],
  ringIdx: readonly number[],
  neutralS: Uint8Array,
  neutralR: Uint8Array,
  fromNeutrals: boolean,
): { gain: Vec3; source: 'neutral' | 'grey-world' } | null {
  const linOf = (idx: readonly number[]): Vec3[] => idx.map(p => [
    SRGB8_TO_LINEAR[rgba[p * 4]!]!, SRGB8_TO_LINEAR[rgba[p * 4 + 1]!]!, SRGB8_TO_LINEAR[rgba[p * 4 + 2]!]!,
  ]);
  const linS = linOf(coreIdx);
  const linR = linOf(ringIdx);
  const chroma = (values: readonly Vec3[], mask: Uint8Array | null): Vec3 | null => {
    let stat: Vec3;
    if (mask) {
      const sum: Vec3 = [0, 0, 0];
      let k = 0;
      values.forEach((v, i) => { if (mask[i]) { sum[0] += v[0]; sum[1] += v[1]; sum[2] += v[2]; k++; } });
      if (!k) return null;
      stat = [sum[0] / k, sum[1] / k, sum[2] / k];
    } else {
      stat = channelMedians(values);
    }
    const y = dot(stat, LUMA);
    return y > 1e-4 ? [stat[0] / y, stat[1] / y, stat[2] / y] : null;
  };
  const cS = chroma(linS, fromNeutrals ? neutralS : null);
  const cR = chroma(linR, fromNeutrals ? neutralR : null);
  const yS = medianOf(Float64Array.from(linS, v => dot(v, LUMA)));
  const yR = medianOf(Float64Array.from(linR, v => dot(v, LUMA)));
  if (!cS || !cR || yS < 1e-4 || yR < 1e-4) return null;
  const log: Vec3 = [0, 0, 0];
  for (let c = 0; c < 3; c++) log[c] = Math.log2(cR[c]! / cS[c]!) + Math.log2(yR / yS);
  // Channel ratios within the Planckian span, then each channel within ±GAIN_EV.
  const rg = clampRange(log[0] - log[1], -GAIN_RG_EV, GAIN_RG_EV);
  const bg = clampRange(log[2] - log[1], -GAIN_BG_EV, GAIN_BG_EV);
  const g = log[1];
  const gain: Vec3 = [
    2 ** clampRange(g + rg, -GAIN_EV, GAIN_EV),
    2 ** clampRange(g, -GAIN_EV, GAIN_EV),
    2 ** clampRange(g + bg, -GAIN_EV, GAIN_EV),
  ];
  return { gain, source: fromNeutrals ? 'neutral' : 'grey-world' };
}

/**
 * Pearson correlation of log luminance between pixels SEAM_STEP px inside and outside the subject edge,
 * paired along the edge normal. Scene content that continues under a pasted layer correlates; an object
 * placed on a scene (or a flat backdrop) does not. -1 with fewer than SEAM_MIN_PAIRS pairs.
 */
function edgeContinuity(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  inside: Uint8Array,
  visible: Uint8Array,
  depthIn3: Int32Array,
  depthOut3: Int32Array,
): number {
  const sd = (x: number, y: number): number => {
    const p = y * width + x;
    if (inside[p]) {
      const d = depthIn3[p]!;
      return d >= CHAMFER_INF ? Number.MAX_VALUE : Math.fround(d / 3);
    }
    const d = depthOut3[p]!;
    return -(d >= CHAMFER_INF ? Number.MAX_VALUE : Math.fround(d / 3));
  };
  const logY = (p: number): number => Math.log(Math.max(1e-3,
    LUMA[0] * SRGB8_TO_LINEAR[rgba[p * 4]!]! + LUMA[1] * SRGB8_TO_LINEAR[rgba[p * 4 + 1]!]! + LUMA[2] * SRGB8_TO_LINEAR[rgba[p * 4 + 2]!]!));
  let n = 0; let sa = 0; let sb = 0; let saa = 0; let sbb = 0; let sab = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      if (!inside[p] || depthIn3[p]! > 3) continue;
      const gx = sd(x + 1, y) - sd(x - 1, y);
      const gy = sd(x, y + 1) - sd(x, y - 1);
      const norm = Math.hypot(gx, gy);
      if (!(norm > 1e-6) || !Number.isFinite(norm)) continue;
      const ix = Math.round(x + (SEAM_STEP * gx) / norm); const iy = Math.round(y + (SEAM_STEP * gy) / norm);
      const ox = Math.round(x - (SEAM_STEP * gx) / norm); const oy = Math.round(y - (SEAM_STEP * gy) / norm);
      if (ix < 0 || iy < 0 || ox < 0 || oy < 0 || ix >= width || ox >= width || iy >= height || oy >= height) continue;
      const pi = iy * width + ix; const po = oy * width + ox;
      if (!inside[pi] || inside[po] || !visible[pi] || !visible[po] || !visible[p]) continue;
      const a = logY(pi); const b = logY(po);
      n++; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b;
    }
  }
  if (n < SEAM_MIN_PAIRS) return -1;
  const va = saa / n - (sa / n) ** 2;
  const vb = sbb / n - (sb / n) ** 2;
  if (va < 1e-6 || vb < 1e-6) return 0;
  return (sab / n - (sa / n) * (sb / n)) / Math.sqrt(va * vb);
}

function linearRgbToLabFast(rl: number, gl: number, bl: number): CieLab {
  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175;
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883;
  const fx = x > LAB_EPSILON ? Math.cbrt(x) : (LAB_KAPPA * x + 16) / 116;
  const fy = y > LAB_EPSILON ? Math.cbrt(y) : (LAB_KAPPA * y + 16) / 116;
  const fz = z > LAB_EPSILON ? Math.cbrt(z) : (LAB_KAPPA * z + 16) / 116;
  return { l: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

function gainedLab(rgba: Uint8ClampedArray | Uint8Array, p: number, gain: Vec3): CieLab {
  return linearRgbToLabFast(
    clamp01(SRGB8_TO_LINEAR[rgba[p * 4]!]! * gain[0]),
    clamp01(SRGB8_TO_LINEAR[rgba[p * 4 + 1]!]! * gain[1]),
    clamp01(SRGB8_TO_LINEAR[rgba[p * 4 + 2]!]! * gain[2]),
  );
}

function labAt(rgba: Uint8ClampedArray | Uint8Array, p: number): CieLab {
  const p4 = p * 4;
  return linearRgbToLabFast(SRGB8_TO_LINEAR[rgba[p4]!]!, SRGB8_TO_LINEAR[rgba[p4 + 1]!]!, SRGB8_TO_LINEAR[rgba[p4 + 2]!]!);
}

function labStats(labs: readonly CieLab[]): { mean: Vec3; lStd: number; cStd: number } {
  const n = Math.max(labs.length, 1);
  let sl = 0; let sa = 0; let sb = 0; let sc = 0;
  for (const lab of labs) { sl += lab.l; sa += lab.a; sb += lab.b; sc += Math.hypot(lab.a, lab.b); }
  const mean: Vec3 = [sl / n, sa / n, sb / n];
  const mc = sc / n;
  let vl = 0; let vc = 0;
  for (const lab of labs) { vl += (lab.l - mean[0]) ** 2; vc += (Math.hypot(lab.a, lab.b) - mc) ** 2; }
  return { mean, lStd: Math.sqrt(vl / n), cStd: Math.sqrt(vc / n) };
}

/**
 * Pixels that show the illuminant cast. The Python step takes chroma < 8 directly, which misses every
 * grey once a strong cast pushes it past 8; here neutrality is read relative to the median a* and b* of the
 * low-chroma population (chroma < 8 + 2 x the largest allowed cast shift), so a cast grey still counts.
 */
function neutralMask(labs: readonly CieLab[]): Uint8Array {
  const mask = new Uint8Array(labs.length);
  const limit = NEUTRAL + 2 * AB_SHIFT;
  const as: number[] = [];
  const bs: number[] = [];
  for (const lab of labs) {
    if (lab.l > 15 && lab.l < 97 && Math.hypot(lab.a, lab.b) < limit) { as.push(lab.a); bs.push(lab.b); }
  }
  if (as.length === 0) return mask;
  const ma = medianOf(Float64Array.from(as));
  const mb = medianOf(Float64Array.from(bs));
  labs.forEach((lab, i) => {
    if (lab.l > 15 && lab.l < 97 && Math.hypot(lab.a, lab.b) < limit && Math.hypot(lab.a - ma, lab.b - mb) < NEUTRAL) mask[i] = 1;
  });
  return mask;
}

function meanAb(labs: readonly CieLab[], mask: Uint8Array): [number, number] | null {
  let sa = 0; let sb = 0; let k = 0;
  for (let i = 0; i < labs.length; i++) {
    if (!mask[i]) continue;
    sa += labs[i]!.a; sb += labs[i]!.b; k++;
  }
  return k ? [sa / k, sb / k] : null;
}

function isStudioWhite(lab: CieLab): boolean {
  return lab.l > STUDIO_L && Math.hypot(lab.a, lab.b) < STUDIO_C;
}

function isFlatNeutralSweep(labs: readonly CieLab[]): boolean {
  let neutral = 0;
  for (const lab of labs) if (Math.hypot(lab.a, lab.b) < STUDIO_C) neutral++;
  return neutral >= SWEEP_NEUTRAL_SHARE * labs.length && labStats(labs).lStd < SWEEP_L_STD;
}

/**
 * 3-4 chamfer distance scaled by 3 (in integer units) from each pixel whose mask matches `target`
 * to the nearest pixel that does not. The image border is not a boundary, matching SciPy's
 * `distance_transform_edt`. Divide by 3 on read (`Math.fround(d / 3)` where float32 parity matters).
 */
function chamferDistance3(mask: Uint8Array, width: number, height: number, target: 0 | 1, threshold?: number): Int32Array {
  const n = width * height;
  const d = new Int32Array(n);
  if (threshold !== undefined) {
    if (target === 1) for (let p = 0; p < n; p++) d[p] = mask[p]! >= threshold ? CHAMFER_INF : 0;
    else for (let p = 0; p < n; p++) d[p] = mask[p]! < threshold ? CHAMFER_INF : 0;
  } else {
    for (let p = 0; p < n; p++) d[p] = mask[p] === target ? CHAMFER_INF : 0;
  }
  for (let x = 1; x < width; x++) {
    const v = d[x]!;
    if (v !== 0 && d[x - 1]! + 3 < v) d[x] = d[x - 1]! + 3;
  }
  for (let y = 1; y < height; y++) {
    const row = y * width;
    const rowLast = row + width - 1;
    let v = d[row]!;
    if (v !== 0) {
      let t = d[row - width]! + 3; if (t < v) v = t;
      if (width > 1) { t = d[row - width + 1]! + 4; if (t < v) v = t; }
      d[row] = v;
    }
    for (let p = row + 1; p < rowLast; p++) {
      v = d[p]!;
      if (v === 0) continue;
      let t = d[p - 1]! + 3; if (t < v) v = t;
      const up = p - width;
      t = d[up]! + 3; if (t < v) v = t;
      t = d[up - 1]! + 4; if (t < v) v = t;
      t = d[up + 1]! + 4; if (t < v) v = t;
      d[p] = v;
    }
    if (width > 1 && (v = d[rowLast]!) !== 0) {
      let t = d[rowLast - 1]! + 3; if (t < v) v = t;
      const up = rowLast - width;
      t = d[up]! + 3; if (t < v) v = t;
      t = d[up - 1]! + 4; if (t < v) v = t;
      d[rowLast] = v;
    }
  }
  const lastRow = (height - 1) * width;
  for (let x = width - 2; x >= 0; x--) {
    const p = lastRow + x;
    const v = d[p]!;
    if (v !== 0 && d[p + 1]! + 3 < v) d[p] = d[p + 1]! + 3;
  }
  for (let y = height - 2; y >= 0; y--) {
    const row = y * width;
    const rowLast = row + width - 1;
    let v = d[rowLast]!;
    if (v !== 0) {
      let t = d[rowLast + width]! + 3; if (t < v) v = t;
      if (width > 1) { t = d[rowLast + width - 1]! + 4; if (t < v) v = t; }
      d[rowLast] = v;
    }
    for (let p = rowLast - 1; p > row; p--) {
      v = d[p]!;
      if (v === 0) continue;
      let t = d[p + 1]! + 3; if (t < v) v = t;
      const dn = p + width;
      t = d[dn]! + 3; if (t < v) v = t;
      t = d[dn + 1]! + 4; if (t < v) v = t;
      t = d[dn - 1]! + 4; if (t < v) v = t;
      d[p] = v;
    }
    if (width > 1 && (v = d[row]!) !== 0) {
      let t = d[row + 1]! + 3; if (t < v) v = t;
      const dn = row + width;
      t = d[dn]! + 3; if (t < v) v = t;
      t = d[dn + 1]! + 4; if (t < v) v = t;
      d[row] = v;
    }
  }
  return d;
}

function channelMedians(values: readonly Vec3[]): Vec3 {
  const out: Vec3 = [0, 0, 0];
  for (let c = 0; c < 3; c++) out[c] = Math.max(medianOf(Float64Array.from(values, v => v[c]!)), 0.02);
  return out;
}

function medianOf(values: Float64Array): number {
  if (values.length === 0) return 0;
  const sorted = Float64Array.from(values).sort();
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : 0.5 * (sorted[mid - 1]! + sorted[mid]!);
}

function validateGrid(width: number, height: number, rgba: ArrayLike<number>, subject: Uint8Array, protect: Uint8Array | undefined): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 8 || height < 8) throw new RangeError('harmonize image must be at least 8 pixels on each side.');
  if (rgba.length !== width * height * 4) throw new RangeError('harmonize rgba length does not match the grid.');
  if (subject.length !== width * height) throw new RangeError('subject matte must be on the image grid.');
  if (protect && protect.length !== width * height) throw new RangeError('protect matte must be on the image grid.');
}

function boundedNumber(value: number | undefined, fallback: number, lo: number, hi: number, name: string): number {
  const v = value ?? fallback;
  if (!Number.isFinite(v) || v < lo || v > hi) throw new RangeError(`${name} must be within ${lo}..${hi}.`);
  return v;
}

function countTrue(mask: Uint8Array): number {
  let k = 0;
  for (let i = 0; i < mask.length; i++) k += mask[i]!;
  return k;
}

const clamp01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);
const clampRange = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dist3 = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const round = (v: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
