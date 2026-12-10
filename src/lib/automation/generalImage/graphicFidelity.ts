/**
 * Fidelity gate for a paid "add a graphic" result: may the model's version replace the on-device one?
 *
 * The local placement pastes the asset exactly (shape, letters, colours) with the surface's shading. A paid
 * model integrates the print with the scene's light, but may warp, misspell, recolour or move it. This gate
 * accepts the paid result only when it agrees with the local projection up to a small similarity transform:
 *
 * 1. Alignment: translation ±3% of the frame's long side, scale 0.9–1.13, rotation ±3° around the local ink,
 *    maximising the agreement of Sobel gradients over the ink footprint (byte luma, 3x3 Sobel, footprint plus a
 *    1 px border, as `measurePlacedArtworkGradientCorrelation` in logoPlacement.ts samples them). The agreement
 *    ignores which side of an edge is lighter: the on-device render can paint an ink lighter than a mid-dark
 *    surface where the real print is darker, and a signed correlation then locks onto the wrong place. A best fit
 *    on a search bound means the model warped or moved the graphic. A similarity absorbs a one-axis stretch as a
 *    uniform scale, so a separate fit with an x/y aspect measures it.
 * 2. Ink: `before` is the clean plate (nothing was on the surface), so paid ink is where the aligned paid
 *    result differs from it by more than `inkDelta`; reference ink is where the local projection does. Paid ink
 *    outside the dilated reference is invented (extra glyphs); reference ink with no paid ink nearby is dropped.
 * 3. Edges: thin Sobel edges of both, F1 at 2 px tolerance measured at 1024 px on the long side.
 * 4. Colour: per ink, hue angle and chroma after scaling the reference ink (the asset's, else the local one) to
 *    the paid colour's luminance (so scene lighting is ignored), plus an L* band against the local projection
 *    that catches a repaint the luminance scaling would hide. Dark, low-chroma inks use a lightness-free ΔE00.
 *    A real print also takes its surface's cast: green reads olive on terracotta, crimson reads red, every ink
 *    greys a little on steel. So a print whose inks miss those bands still passes when ONE tint toward the
 *    surface's own colour and ONE share of surface showing through explain every ink at once
 *    (`GRAPHIC_SURFACE_TINT`). A recolour of one ink, or a shift away from the surface colour, has no such
 *    explanation and is still rejected; the L* band applies either way. An asset ink under a tenth of the
 *    graphic (a small accent) is not judged, and its pixels are kept out of the inks that are.
 *
 * Pure: no I/O. Work happens on a window around the ink, downsampled so the frame's long side is ≤ 1024 px.
 */
import { deltaE2000Lab, encodeLinear, linearRgbToLab, SRGB8_TO_LINEAR, srgb8ToLab, type CieLab } from '@/lib/marketplace/color';
import { dilate, erode, labelComponents, squaredDistanceTransform } from '@/lib/marketplace/morphology';
import type { Rect, RgbaImage } from '@/lib/marketplace/types';
import { clusterInkColours, type InkColour } from './graphicSubstrate';

export interface GraphicFidelityInput {
  /** The clean plate the graphic was placed on; same size as the other images. */
  readonly before: RgbaImage;
  /** The paid model's result, already at the source size. */
  readonly paid: RgbaImage;
  /** The on-device placement (asset projected onto `before` with surface shading). */
  readonly localProjection: RgbaImage;
  /** The local placement's ink coverage, 0..255, one byte per pixel. */
  readonly inkAlpha: Uint8Array;
  /** The person-marked placement region; analysis does not look outside it. */
  readonly region: Rect;
  /**
   * The asset's inks (`assetInkColours`). When given they are the hue and chroma reference; otherwise the
   * local projection's own ink colours are, which carry its shading clamps (on dark fabric the local navy
   * clamps to pure blue, a colour the paid print should not be asked to match).
   */
  readonly inkColours?: readonly InkColour[];
}

export type GraphicFidelityFailure =
  | 'size-mismatch'
  | 'no-reference-ink'
  | 'no-paid-ink'
  | 'transform-at-bound'
  | 'stretched'
  | 'missing-ink'
  | 'extra-ink'
  | 'low-edge-agreement'
  | 'colour-shift'
  | 'lightness-shift';

export interface GraphicInkColourMeasure {
  readonly hex: string;
  readonly share: number;
  /** Paid minus local hue angle (degrees), after matching luminance; null for a near-neutral ink. */
  readonly hueDiffDeg: number | null;
  readonly chromaRatio: number;
  /** Paid minus local CIE L*. */
  readonly lightnessShift: number;
  readonly deltaE: number;
  readonly failed: boolean;
  /** Mean paid colour over this ink, and the clean plate under it. */
  readonly paidHex: string;
  readonly surfaceHex: string;
  /** a*b* distance this ink keeps under the print's best shared surface tint; null under the `absolute` rule. */
  readonly tintResidual: number | null;
}

export interface GraphicFidelityMeasures {
  readonly workScale: number;
  /** Best similarity, local → paid, in source pixels and degrees. */
  readonly transform: { readonly dx: number; readonly dy: number; readonly scale: number; readonly rotationDeg: number };
  readonly atBound: readonly ('dx' | 'dy' | 'scale' | 'rotation')[];
  readonly gradientCorrelation: number;
  /** x/y aspect (≥ 1) of the best one-axis stretch, and how much gradient correlation it gains over the similarity. */
  readonly anisotropy: number;
  readonly warpGain: number;
  readonly edgeF1: number;
  readonly edgePrecision: number;
  readonly edgeRecall: number;
  /** Paid ink outside the dilated reference, as a share of the reference ink. */
  readonly extraInk: number;
  /** Reference ink core with no paid ink within tolerance, as a share of the core. */
  readonly missingInk: number;
  readonly referenceInkPixels: number;
  readonly paidInkPixels: number;
  readonly colours: readonly GraphicInkColourMeasure[];
  /** The shared surface tint and soak that best explain the paid inks; null under the `absolute` rule or with no ink. */
  readonly surfaceTint: { readonly tint: number; readonly soak: number; readonly residual: number } | null;
}

export interface GraphicFidelityResult {
  readonly accepted: boolean;
  readonly reason: GraphicFidelityFailure | 'accepted';
  readonly failures: readonly GraphicFidelityFailure[];
  readonly measures: GraphicFidelityMeasures | null;
}

export const GRAPHIC_FIDELITY_THRESHOLDS = Object.freeze({
  /**
   * Design start 0.6. On the 12 probe replies the prints that look right scored 0.88-0.96 and the broken ones
   * (curved candle, clipped bottle) 0.62-0.67; 0.6 let a synthetic hatched print (0.70) through.
   */
  minEdgeF1: 0.75,
  /**
   * x/y aspect of a one-axis stretch; an 8% stretch reads 1.08. Was 1.05: on the graded replies eight prints that
   * look right (edge agreement 0.90 to 1.00, no missing or extra ink) read 1.05 to 1.11, and the oversize prints
   * of a box mask read 1.15 or more.
   */
  maxAnisotropy: 1.12,
  maxExtraInk: 0.03,
  maxMissingInk: 0.05,
  maxHueDeg: 8,
  minChromaRatio: 0.75,
  maxChromaRatio: 1.25,
  /**
   * L* band, paid minus local. Hue and chroma are read after matching luminance, so they cannot see a navy
   * reprinted as mid blue (the probe's backpack); this band does. Lighter is held tighter than darker: a print
   * soaking into kraft or steel reads darker (probe: down to -23 on accepted-looking prints), while a model
   * "keeping the mark visible" lightens it.
   */
  maxLighter: 15,
  maxDarker: 30,
  /** Max channel difference (8-bit) from the clean plate that counts as ink. */
  inkDelta: 32,
});

export type GraphicFidelityThresholds = typeof GRAPHIC_FIDELITY_THRESHOLDS;

export type GraphicFidelitySearch = { readonly translation: number; readonly minScale: number; readonly maxScale: number; readonly rotationDeg: number };

export interface GraphicFidelityOptions extends Partial<GraphicFidelityThresholds> {
  /** Calibration only: the product route keeps the default search window. */
  readonly search?: Partial<GraphicFidelitySearch>;
  /** Calibration only: `absolute` replays the colour rule that compared each ink with the asset colour alone. */
  readonly colourRule?: 'lit' | 'absolute';
}

export const GRAPHIC_FIDELITY_SEARCH: GraphicFidelitySearch = Object.freeze({
  /** Share of the frame's long side. */
  translation: 0.03,
  minScale: 0.9,
  /**
   * Was 1.10, which is where right prints land (seven graded replies fitted 1.10 to 1.13). Not above 1.15: at 1.20
   * the gate accepts a graded-wrong print (an orange mark printed red-orange) that only its size holds back.
   */
  maxScale: 1.13,
  rotationDeg: 3,
});

const WORK_LONG_SIDE = 1024;
const EDGE_TOLERANCE_AT_1024 = 2;
const EXTRA_DILATION_AT_1024 = 3;
/** Byte-luma 3x3 Sobel magnitude: a sharp 24-level step. */
const EDGE_MAGNITUDE = 96;
const MAX_SEARCH_POINTS = 4000;
const MAX_COARSE_POINTS = 1500;
const REFINE_SEEDS = 4;
/** A stretch must explain the print this much better than the similarity before it counts. */
const MIN_WARP_GAIN = 0.02;
const MIN_SPECK = 4;
/**
 * Below this chroma, or this L*, an ink's hue angle is numerically unstable (the probe's navy, C* ≈ 22 at
 * L* ≈ 18, swung 50-100° between prints that look alike) and CIEDE2000 itself weights it little; such inks
 * are judged by a lightness-free CIEDE2000 (which still sees navy turned green) and the L* band instead.
 */
const WEAK_HUE_CHROMA = 15;
const WEAK_HUE_LIGHTNESS = 25;
/** CIEDE2000 with the lightness term removed (paid a*b* at the reference's L*), for weak-hue inks. */
const MAX_WEAK_HUE_DELTA_E = 10;
/** Ink pixels are clustered at this common luminance, so a shaded and a lit part of one ink stay one colour. */
const CLUSTER_LUMINANCE = 0.18;
const MIN_COLOUR_SHARE = 0.1;
/** Asset inks under `MIN_COLOUR_SHARE` but at least this share are accents; anything smaller is edge blending. */
const MIN_ACCENT_SHARE = 0.005;

/**
 * How far a surface may pull a print's colours. `maxTint` is the exponent on the surface's own chromaticity as a
 * cast over every ink (0 = none, 1 = the ink seen entirely through the surface colour); `maxSoak` is the share of
 * surface showing through the ink. Both are shared by all inks of one print. `tolerance` is the a*b* distance, at a
 * common luminance, that the best shared explanation may leave on any ink.
 *
 * Fitted on 93 saved replies graded by eye before reading verdicts: prints graded right needed a tint up to 0.7
 * and left at most 7.9; a single ink swapped for another hue family left 10.9 or more.
 */
export const GRAPHIC_SURFACE_TINT = Object.freeze({ maxTint: 0.7, maxSoak: 0.35, tintStep: 0.05, soakStep: 0.05, tolerance: 9 });

const fail = (failure: GraphicFidelityFailure): GraphicFidelityResult =>
  ({ accepted: false, reason: failure, failures: [failure], measures: null });

export function measureGraphicFidelity(
  input: GraphicFidelityInput,
  options: GraphicFidelityOptions = {},
): GraphicFidelityResult {
  const { search: searchOverride, colourRule = 'lit', ...overrides } = options;
  const t = { ...GRAPHIC_FIDELITY_THRESHOLDS, ...overrides };
  const search = { ...GRAPHIC_FIDELITY_SEARCH, ...searchOverride };
  const { before, paid, localProjection, inkAlpha, region } = input;
  const { width: W, height: H } = before;
  if (paid.width !== W || paid.height !== H || localProjection.width !== W || localProjection.height !== H
    || inkAlpha.length !== W * H) return fail('size-mismatch');

  // ── Window and work scale ────────────────────────────────────────────────
  const inkBox = alphaBounds(inkAlpha, W, H);
  if (!inkBox) return fail('no-reference-ink');
  const longSide = Math.max(W, H);
  const s = Math.min(1, WORK_LONG_SIDE / longSide);
  const unit = s * longSide / WORK_LONG_SIDE;
  const translationBound = search.translation * longSide;
  const half = Math.max(inkBox.width, inkBox.height) / 2;
  const margin = translationBound + (Math.max(search.maxScale - 1, 1 - search.minScale) + Math.sin(search.rotationDeg * Math.PI / 180)) * half + 4 / s;
  const regionPad = 2 / s;
  const wx0 = Math.max(0, Math.floor(Math.max(inkBox.x - margin, region.x - regionPad)));
  const wy0 = Math.max(0, Math.floor(Math.max(inkBox.y - margin, region.y - regionPad)));
  const wx1 = Math.min(W, Math.ceil(Math.min(inkBox.x + inkBox.width + margin, region.x + region.width + regionPad)));
  const wy1 = Math.min(H, Math.ceil(Math.min(inkBox.y + inkBox.height + margin, region.y + region.height + regionPad)));
  if (wx1 - wx0 < 4 || wy1 - wy0 < 4) return fail('no-reference-ink');
  const w = Math.max(3, Math.round((wx1 - wx0) * s)), h = Math.max(3, Math.round((wy1 - wy0) * s));
  const n = w * h;
  const window = { x0: wx0, y0: wy0, x1: wx1, y1: wy1 };
  const B = downsampleRgb(before, window, w, h);
  const P = downsampleRgb(paid, window, w, h);
  const L = downsampleRgb(localProjection, window, w, h);
  const A = downsamplePlane(inkAlpha, W, window, w, h);

  const lumL = luma(L, n), lumP = luma(P, n);
  const [lgx, lgy] = sobel(lumL, w, h);
  const [pgx, pgy] = sobel(lumP, w, h);

  // ── Alignment search ─────────────────────────────────────────────────────
  const coverage = new Uint8Array(n);
  let cx = 0, cy = 0, aSum = 0;
  for (let i = 0; i < n; i++) {
    if (A[i]! <= 0) continue;
    coverage[i] = 1;
    cx += (i % w) * A[i]!; cy += Math.floor(i / w) * A[i]!; aSum += A[i]!;
  }
  if (aSum <= 0) return fail('no-reference-ink');
  cx /= aSum; cy /= aSum;
  const footprint = dilate(coverage, w, h, 1);
  const pointIndex: number[] = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (footprint[y * w + x]) pointIndex.push(y * w + x);
  if (pointIndex.length < 8) return fail('no-reference-ink');
  const points = samplePoints(pointIndex, w, lgx, lgy, cx, cy, MAX_SEARCH_POINTS);
  const coarsePoints = samplePoints(pointIndex, w, lgx, lgy, cx, cy, MAX_COARSE_POINTS);
  const tB = translationBound * s;
  const { minScale, maxScale, rotationDeg } = search;
  const score = (pts: Float64Array, p: Pose) => gradientScore(pts, p, cx, cy, pgx, pgy, w, h);

  // Coarse grid: ≤ 3 px apart in translation, about 0.05 in scale and 1.5° in rotation; the best few cells
  // are each refined, because thin strokes give gradient correlation narrow basins a single seed can miss.
  const step = Math.max(1, Math.min(tB / 8, 3));
  const scaleSteps = Math.max(2, Math.ceil((maxScale - minScale) / 0.05));
  const rotationSteps = Math.max(2, Math.ceil(2 * rotationDeg / 1.5));
  const seeds: { pose: Pose; value: number }[] = [];
  for (let ty = -tB; ty <= tB + 1e-9; ty += step) for (let tx = -tB; tx <= tB + 1e-9; tx += step) {
    for (let k = 0; k <= scaleSteps; k++) for (let r = 0; r <= rotationSteps; r++) {
      const pose = { tx, ty, scale: minScale + (maxScale - minScale) * k / scaleSteps, rot: -rotationDeg + 2 * rotationDeg * r / rotationSteps };
      const value = score(coarsePoints, pose);
      if (seeds.length < REFINE_SEEDS || value > seeds[seeds.length - 1]!.value) {
        seeds.push({ pose, value });
        seeds.sort((x, y) => y.value - x.value);
        if (seeds.length > REFINE_SEEDS) seeds.pop();
      }
    }
  }
  const startSteps = { dt: step / 2, ds: (maxScale - minScale) / scaleSteps / 2, dr: rotationDeg / rotationSteps, da: 0.01 };
  const limits = { tB, minScale, maxScale, rotationDeg };
  let best: Pose = { tx: 0, ty: 0, scale: 1, rot: 0 };
  let bestScore = -Infinity;
  for (const seed of seeds) {
    const refined = refinePose(seed.pose, startSteps, limits, false, pose => score(points, pose));
    if (refined.value > bestScore) { bestScore = refined.value; best = refined.pose; }
  }
  const atBound: ('dx' | 'dy' | 'scale' | 'rotation')[] = [];
  if (Math.abs(best.tx) >= tB - 0.5) atBound.push('dx');
  if (Math.abs(best.ty) >= tB - 0.5) atBound.push('dy');
  if (best.scale <= minScale + 0.005 || best.scale >= maxScale - 0.005) atBound.push('scale');
  if (Math.abs(best.rot) >= rotationDeg - 0.1) atBound.push('rotation');

  // ── Warp probe: does a one-axis stretch explain the paid print better than the similarity? ──
  // A similarity absorbs an 8% stretch as a 4% scale-up and leaves only a few per cent of ink off on each
  // axis, so the stretch is fitted directly (all five parameters, seeded at a few aspects) and measured.
  let anisotropy = 1, warpGain = 0;
  const warpLimits = { ...limits, minScale: minScale - 0.06, maxScale: maxScale + 0.06 };
  for (const a of [0.96, 0.98, 1.02, 1.04]) for (const scale of [best.scale / a, best.scale * a]) {
    const refined = refinePose({ ...best, scale, aniso: a }, { ...startSteps, dt: 1, ds: 0.01, dr: 0.5 }, warpLimits, true, pose => score(points, pose));
    if (refined.value - bestScore > warpGain) {
      warpGain = refined.value - bestScore;
      const k = refined.pose.aniso ?? 1;
      anisotropy = Math.max(k * k, 1 / (k * k));
    }
  }

  // ── Paid and clean plate resampled into the local frame ─────────────────
  const cos = Math.cos(best.rot * Math.PI / 180), sin = Math.sin(best.rot * Math.PI / 180);
  const Pw = new Float32Array(n * 3), Bw = new Float32Array(n * 3), lumPw = new Float32Array(n);
  const valid = new Uint8Array(n);
  const sample = new Float64Array(3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const qx = cx + best.tx + best.scale * (cos * (x - cx) - sin * (y - cy));
    const qy = cy + best.ty + best.scale * (sin * (x - cx) + cos * (y - cy));
    if (qx < 0 || qy < 0 || qx > w - 1 || qy > h - 1) continue;
    valid[i] = 1;
    bilinear3(P, w, h, qx, qy, sample);
    Pw[i * 3] = sample[0]!; Pw[i * 3 + 1] = sample[1]!; Pw[i * 3 + 2] = sample[2]!;
    lumPw[i] = 0.2126 * sample[0]! + 0.7152 * sample[1]! + 0.0722 * sample[2]!;
    bilinear3(B, w, h, qx, qy, sample);
    Bw[i * 3] = sample[0]!; Bw[i * 3 + 1] = sample[1]!; Bw[i * 3 + 2] = sample[2]!;
  }

  // ── Ink masks ────────────────────────────────────────────────────────────
  const paidInk = new Uint8Array(n), refInk = new Uint8Array(n);
  let refCount = 0;
  for (let i = 0; i < n; i++) {
    if (valid[i] && maxChannelDelta(Pw, Bw, i) > t.inkDelta) paidInk[i] = 1;
    if (A[i]! >= 0.5 && maxChannelDelta(L, B, i) > t.inkDelta) { refInk[i] = 1; refCount++; }
  }
  removeSpecks(paidInk, w, h, MIN_SPECK);
  let paidCount = 0;
  for (let i = 0; i < n; i++) paidCount += paidInk[i]!;
  if (refCount < 8) return fail('no-reference-ink');

  const edgeTolerance = Math.max(1, EDGE_TOLERANCE_AT_1024 * unit);
  const core0 = erode(refInk, w, h, 1);
  let coreCount = 0;
  for (let i = 0; i < n; i++) coreCount += core0[i]!;
  const core = coreCount >= 20 ? core0 : refInk;
  if (coreCount < 20) coreCount = refCount;
  const paidNear = dilate(paidInk, w, h, edgeTolerance);
  let missing = 0;
  for (let i = 0; i < n; i++) if (core[i] && !paidNear[i]) missing++;
  const zone = dilate(orMasks(refInk, coverage), w, h, Math.max(1, EXTRA_DILATION_AT_1024 * unit));
  let extra = 0;
  for (let i = 0; i < n; i++) if (paidInk[i] && !zone[i]) extra++;
  const missingInk = missing / coreCount;
  const extraInk = extra / refCount;

  // ── Edge agreement ───────────────────────────────────────────────────────
  const edgeZone = dilate(coverage, w, h, edgeTolerance + 1);
  // Luma cannot see an ink as light as its surface (green on amber glass): when the reference ink's luma
  // contrast is too weak to make an edge, both edge maps are read from the colour channel that shows it best.
  const edgeChannel = weakLumaEdgeChannel(L, B, lumL, core, n);
  const edgesL = thinEdges(edgeChannel < 0 ? lumL : channelPlane(L, edgeChannel, n), w, h, edgeZone, null);
  const edgesP = thinEdges(edgeChannel < 0 ? lumPw : channelPlane(Pw, edgeChannel, n), w, h, edgeZone, valid);
  const { f1: edgeF1, precision: edgePrecision, recall: edgeRecall } = edgeAgreement(edgesL, edgesP, w, h, edgeTolerance);

  // ── Colour per ink ───────────────────────────────────────────────────────
  const { colours, surfaceTint } = measureInkColours(L, Pw, B, core, paidInk, n, t, input.inkColours, colourRule);

  const failures: GraphicFidelityFailure[] = [];
  if (paidCount < 8) failures.push('no-paid-ink');
  if (atBound.length) failures.push('transform-at-bound');
  if (anisotropy > t.maxAnisotropy && warpGain > MIN_WARP_GAIN) failures.push('stretched');
  if (missingInk > t.maxMissingInk) failures.push('missing-ink');
  if (extraInk > t.maxExtraInk) failures.push('extra-ink');
  if (edgeF1 < t.minEdgeF1) failures.push('low-edge-agreement');
  if (colours.some(c => c.failed)) failures.push('colour-shift');
  if (colours.some(c => c.lightnessShift > t.maxLighter || c.lightnessShift < -t.maxDarker)) failures.push('lightness-shift');

  const measures: GraphicFidelityMeasures = {
    workScale: s,
    transform: { dx: best.tx / s, dy: best.ty / s, scale: best.scale, rotationDeg: best.rot },
    atBound,
    gradientCorrelation: bestScore,
    anisotropy, warpGain,
    edgeF1, edgePrecision, edgeRecall,
    extraInk, missingInk,
    referenceInkPixels: refCount,
    paidInkPixels: paidCount,
    colours,
    surfaceTint,
  };
  return { accepted: failures.length === 0, reason: failures[0] ?? 'accepted', failures, measures };
}

// ── Helpers ────────────────────────────────────────────────────────────────

/** `aniso` stretches local x by `aniso` and y by 1/`aniso` before rotation; only the warp probe sets it. */
interface Pose { readonly tx: number; readonly ty: number; readonly scale: number; readonly rot: number; readonly aniso?: number }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Per-axis factor the warp probe may reach; the reading is its square, so 1.08 can report up to 1.17. */
const MAX_ANISO = 1.08;

/** Pattern search: try every ±1 step combination around the pose, move to the best, halve steps when stuck. */
function refinePose(
  start: Pose,
  steps: { dt: number; ds: number; dr: number; da: number },
  limits: { tB: number; minScale: number; maxScale: number; rotationDeg: number },
  withAniso: boolean,
  score: (pose: Pose) => number,
): { pose: Pose; value: number } {
  let pose = start, value = score(start);
  let { dt, ds, dr, da } = steps;
  const aRange = withAniso ? 1 : 0;
  for (let iteration = 0; iteration < 80 && dt >= 0.2; iteration++) {
    let moved = false;
    const centre = pose;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (let d = -1; d <= 1; d++) {
      for (let e = -aRange; e <= aRange; e++) {
        if (!a && !b && !c && !d && !e) continue;
        const candidate: Pose = {
          tx: clamp(centre.tx + a * dt, -limits.tB, limits.tB), ty: clamp(centre.ty + b * dt, -limits.tB, limits.tB),
          scale: clamp(centre.scale + c * ds, limits.minScale, limits.maxScale),
          rot: clamp(centre.rot + d * dr, -limits.rotationDeg, limits.rotationDeg),
          ...(withAniso ? { aniso: clamp((centre.aniso ?? 1) + e * da, 1 / MAX_ANISO, MAX_ANISO) } : {}),
        };
        const v = score(candidate);
        if (v > value + 1e-9) { value = v; pose = candidate; moved = true; }
      }
    }
    if (!moved) { dt /= 2; ds /= 2; dr /= 2; da /= 2; }
  }
  return { pose, value };
}

export function alphaBounds(alpha: Uint8Array, width: number, height: number): Rect | null {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!alpha[y * width + x]) continue;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

export interface FidelityWindow { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

/** Box-filter average of the window onto a w×h grid (identity when the scale is 1). */
export function downsampleRgb(image: RgbaImage, win: FidelityWindow, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h * 3);
  const fx = (win.x1 - win.x0) / w, fy = (win.y1 - win.y0) / h;
  for (let y = 0; y < h; y++) {
    const sy0 = win.y0 + Math.floor(y * fy), sy1 = Math.max(sy0 + 1, win.y0 + Math.floor((y + 1) * fy));
    for (let x = 0; x < w; x++) {
      const sx0 = win.x0 + Math.floor(x * fx), sx1 = Math.max(sx0 + 1, win.x0 + Math.floor((x + 1) * fx));
      let r = 0, g = 0, b = 0, count = 0;
      for (let yy = sy0; yy < sy1; yy++) for (let xx = sx0; xx < sx1; xx++) {
        const o = (yy * image.width + xx) * 4;
        r += image.data[o]!; g += image.data[o + 1]!; b += image.data[o + 2]!; count++;
      }
      const o = (y * w + x) * 3;
      out[o] = r / count; out[o + 1] = g / count; out[o + 2] = b / count;
    }
  }
  return out;
}

export function downsamplePlane(plane: Uint8Array, width: number, win: FidelityWindow, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  const fx = (win.x1 - win.x0) / w, fy = (win.y1 - win.y0) / h;
  for (let y = 0; y < h; y++) {
    const sy0 = win.y0 + Math.floor(y * fy), sy1 = Math.max(sy0 + 1, win.y0 + Math.floor((y + 1) * fy));
    for (let x = 0; x < w; x++) {
      const sx0 = win.x0 + Math.floor(x * fx), sx1 = Math.max(sx0 + 1, win.x0 + Math.floor((x + 1) * fx));
      let sum = 0, count = 0;
      for (let yy = sy0; yy < sy1; yy++) for (let xx = sx0; xx < sx1; xx++) { sum += plane[yy * width + xx]!; count++; }
      out[y * w + x] = sum / count / 255;
    }
  }
  return out;
}

export function luma(rgb: Float32Array, n: number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = 0.2126 * rgb[i * 3]! + 0.7152 * rgb[i * 3 + 1]! + 0.0722 * rgb[i * 3 + 2]!;
  return out;
}

export function sobel(lum: Float32Array, w: number, h: number): [Float32Array, Float32Array] {
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    gx[i] = -lum[i - w - 1]! + lum[i - w + 1]! - 2 * lum[i - 1]! + 2 * lum[i + 1]! - lum[i + w - 1]! + lum[i + w + 1]!;
    gy[i] = -lum[i - w - 1]! - 2 * lum[i - w]! - lum[i - w + 1]! + lum[i + w - 1]! + 2 * lum[i + w]! + lum[i + w + 1]!;
  }
  return [gx, gy];
}

/** Evenly strided points as [x − cx, y − cy, gx, gy] quadruples. */
function samplePoints(index: readonly number[], w: number, gx: Float32Array, gy: Float32Array, cx: number, cy: number, cap: number): Float64Array {
  const stride = Math.max(1, Math.ceil(index.length / cap));
  const out = new Float64Array(Math.ceil(index.length / stride) * 4);
  let k = 0;
  for (let j = 0; j < index.length; j += stride) {
    const i = index[j]!;
    out[k++] = i % w - cx; out[k++] = Math.floor(i / w) - cy; out[k++] = gx[i]!; out[k++] = gy[i]!;
  }
  return out.subarray(0, k);
}

/**
 * Agreement of local gradients with paid gradients sampled at the posed points (rotated back): the summed size of
 * their per-point dot products over the product of their norms, 0..1. Polarity-free, so an edge agrees whether the
 * ink is lighter or darker than the surface in either image.
 */
function gradientScore(pts: Float64Array, pose: Pose, cx: number, cy: number, gx: Float32Array, gy: Float32Array, w: number, h: number): number {
  const cos = Math.cos(pose.rot * Math.PI / 180), sin = Math.sin(pose.rot * Math.PI / 180);
  let sab = 0, saa = 0, sbb = 0;
  const a = pose.aniso ?? 1;
  for (let k = 0; k < pts.length; k += 4) {
    const dx = pts[k]! * a, dy = pts[k + 1]! / a;
    const qx = cx + pose.tx + pose.scale * (cos * dx - sin * dy);
    const qy = cy + pose.ty + pose.scale * (sin * dx + cos * dy);
    let bx = 0, by = 0;
    if (qx >= 0 && qy >= 0 && qx <= w - 1 && qy <= h - 1) {
      const x0 = Math.min(w - 2, Math.floor(qx)), y0 = Math.min(h - 2, Math.floor(qy));
      const fx = qx - x0, fy = qy - y0, i = y0 * w + x0;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const px = gx[i]! * w00 + gx[i + 1]! * w10 + gx[i + w]! * w01 + gx[i + w + 1]! * w11;
      const py = gy[i]! * w00 + gy[i + 1]! * w10 + gy[i + w]! * w01 + gy[i + w + 1]! * w11;
      bx = cos * px + sin * py;
      by = -sin * px + cos * py;
    }
    const ax = pts[k + 2]!, ay = pts[k + 3]!;
    sab += Math.abs(ax * bx + ay * by); saa += ax * ax + ay * ay; sbb += bx * bx + by * by;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
}

function bilinear3(rgb: Float32Array, w: number, h: number, x: number, y: number, out: Float64Array): void {
  const x0 = Math.min(w - 2, Math.floor(x)), y0 = Math.min(h - 2, Math.floor(y));
  const fx = x - x0, fy = y - y0;
  const i00 = (y0 * w + x0) * 3, i10 = i00 + 3, i01 = i00 + w * 3, i11 = i01 + 3;
  for (let c = 0; c < 3; c++) {
    out[c] = (rgb[i00 + c]! * (1 - fx) + rgb[i10 + c]! * fx) * (1 - fy) + (rgb[i01 + c]! * (1 - fx) + rgb[i11 + c]! * fx) * fy;
  }
}

function maxChannelDelta(a: Float32Array, b: Float32Array, i: number): number {
  return Math.max(Math.abs(a[i * 3]! - b[i * 3]!), Math.abs(a[i * 3 + 1]! - b[i * 3 + 1]!), Math.abs(a[i * 3 + 2]! - b[i * 3 + 2]!));
}

/** Drops connected specks smaller than `min` pixels (sensor-like noise in a regenerated patch is not ink). */
function removeSpecks(mask: Uint8Array, w: number, h: number, min: number): void {
  const { labels, components } = labelComponents(mask, w, h, 8);
  const small = new Uint8Array(components.length + 1);
  for (const component of components) if (component.pixels < min) small[component.id] = 1;
  for (let i = 0; i < mask.length; i++) if (mask[i] && small[labels[i]!]) mask[i] = 0;
}

function orMasks(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] || b[i] ? 1 : 0;
  return out;
}

/** Mean luma step (8-bit) between reference ink and clean plate below which luma edges are unreliable. */
const WEAK_LUMA_CONTRAST = 48;

/** -1 to keep luma; else the RGB channel (0..2) in which the reference ink stands out most from the clean plate. */
function weakLumaEdgeChannel(L: Float32Array, B: Float32Array, lumL: Float32Array, core: Uint8Array, n: number): number {
  const sum = [0, 0, 0, 0];
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (!core[i]) continue;
    count++;
    sum[3]! += Math.abs(lumL[i]! - (0.2126 * B[i * 3]! + 0.7152 * B[i * 3 + 1]! + 0.0722 * B[i * 3 + 2]!));
    for (let c = 0; c < 3; c++) sum[c]! += Math.abs(L[i * 3 + c]! - B[i * 3 + c]!);
  }
  if (count === 0 || sum[3]! / count >= WEAK_LUMA_CONTRAST) return -1;
  let best = -1, bestSum = sum[3]!;
  for (let c = 0; c < 3; c++) if (sum[c]! > bestSum) { bestSum = sum[c]!; best = c; }
  return best;
}

function channelPlane(rgb: Float32Array, channel: number, n: number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = rgb[i * 3 + channel]!;
  return out;
}

/** Non-maximum-suppressed Sobel edges above `EDGE_MAGNITUDE`, inside `zone` (and `valid`, when given). */
function thinEdges(lum: Float32Array, w: number, h: number, zone: Uint8Array, valid: Uint8Array | null): Uint8Array {
  const [gx, gy] = sobel(lum, w, h);
  const mag = new Float32Array(w * h);
  for (let i = 0; i < mag.length; i++) mag[i] = Math.hypot(gx[i]!, gy[i]!);
  const out = new Uint8Array(w * h);
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x;
    const m = mag[i]!;
    if (m < EDGE_MAGNITUDE || !zone[i] || (valid && !valid[i])) continue;
    const ax = Math.abs(gx[i]!), ay = Math.abs(gy[i]!);
    let o: number;
    if (ax > 2.414 * ay) o = 1;
    else if (ay > 2.414 * ax) o = w;
    else o = gx[i]! * gy[i]! > 0 ? w + 1 : w - 1;
    if (m >= mag[i - o]! && m >= mag[i + o]!) out[i] = 1;
  }
  return out;
}

function edgeAgreement(ref: Uint8Array, test: Uint8Array, w: number, h: number, tolerance: number): { f1: number; precision: number; recall: number } {
  let refCount = 0, testCount = 0;
  for (let i = 0; i < ref.length; i++) { refCount += ref[i]!; testCount += test[i]!; }
  if (refCount === 0 || testCount === 0) return { f1: 0, precision: 0, recall: 0 };
  const toRef = squaredDistanceTransform(ref, w, h), toTest = squaredDistanceTransform(test, w, h);
  const limit = tolerance * tolerance;
  let hitP = 0, hitR = 0;
  for (let i = 0; i < ref.length; i++) {
    if (test[i] && toRef[i]! <= limit) hitP++;
    if (ref[i] && toTest[i]! <= limit) hitR++;
  }
  const precision = hitP / testCount, recall = hitR / refCount;
  return { f1: precision + recall > 0 ? 2 * precision * recall / (precision + recall) : 0, precision, recall };
}

/**
 * Clusters the local ink core into colours, then compares paid against local per colour. The local
 * mean is scaled in linear light to the paid mean's luminance before hue and chroma are read, so a
 * lit or shaded print does not count as a different colour.
 */
function measureInkColours(
  L: Float32Array, Pw: Float32Array, B: Float32Array, core: Uint8Array, paidInk: Uint8Array, n: number, t: GraphicFidelityThresholds,
  inks: readonly InkColour[] | undefined, rule: 'lit' | 'absolute',
): { colours: GraphicInkColourMeasure[]; surfaceTint: GraphicFidelityMeasures['surfaceTint'] } {
  // Reported hex is the cluster's mean local colour; the clustering itself runs on luminance-normalised colour.
  let picked: number[] = [];
  for (let i = 0; i < n; i++) if (core[i] && paidInk[i]) picked.push(i);
  if (picked.length < 20) {
    picked = [];
    for (let i = 0; i < n; i++) if (core[i]) picked.push(i);
  }
  if (picked.length === 0) return { colours: [], surfaceTint: null };
  const bytes = new Uint8Array(picked.length * 3);
  picked.forEach((i, k) => {
    bytes.set(normalisedBytes(linearOf(L[i * 3]!), linearOf(L[i * 3 + 1]!), linearOf(L[i * 3 + 2]!)), k * 3);
  });
  const brand = inks?.filter(c => c.share >= MIN_COLOUR_SHARE) ?? [];
  // A small accent is not judged, but its pixels must not be averaged into the nearest judged ink: a bright leaf
  // inside a dark wordmark otherwise reads as that wordmark having changed colour.
  const accents = brand.length
    ? (inks ?? []).filter(c => c.share < MIN_COLOUR_SHARE && c.share >= MIN_ACCENT_SHARE)
      .map(ink => srgb8ToLab(...normalisedBytes(linearOf(ink.rgb[0]), linearOf(ink.rgb[1]), linearOf(ink.rgb[2]))))
    : [];
  const clusters = brand.length
    ? brand.map(ink => ({ ...ink, lab: srgb8ToLab(...normalisedBytes(linearOf(ink.rgb[0]), linearOf(ink.rgb[1]), linearOf(ink.rgb[2]))) }))
    : clusterInkColours(bytes, picked.length).filter(c => c.share >= MIN_COLOUR_SHARE);
  const sums = clusters.map(() => ({ l: [0, 0, 0], p: [0, 0, 0], b: [0, 0, 0], count: 0 }));
  picked.forEach((i, k) => {
    const lab = srgb8ToLab(bytes[k * 3]!, bytes[k * 3 + 1]!, bytes[k * 3 + 2]!);
    let bestIndex = -1, bestDistance = Infinity;
    clusters.forEach((cluster, j) => {
      const d = (cluster.lab.l - lab.l) ** 2 + (cluster.lab.a - lab.a) ** 2 + (cluster.lab.b - lab.b) ** 2;
      if (d < bestDistance) { bestDistance = d; bestIndex = j; }
    });
    if (bestIndex < 0) return;
    for (const accent of accents) if ((accent.l - lab.l) ** 2 + (accent.a - lab.a) ** 2 + (accent.b - lab.b) ** 2 < bestDistance) return;
    const sum = sums[bestIndex]!;
    for (let c = 0; c < 3; c++) {
      sum.l[c]! += linearOf(L[i * 3 + c]!);
      sum.p[c]! += linearOf(Pw[i * 3 + c]!);
      sum.b[c]! += linearOf(B[i * 3 + c]!);
    }
    sum.count++;
  });
  const fits: { reference: [number, number, number]; printed: [number, number, number]; under: [number, number, number]; index: number }[] = [];
  const colours: GraphicInkColourMeasure[] = clusters.map((cluster, j) => {
    const sum = sums[j]!;
    if (sum.count === 0) return { hex: cluster.hex, share: cluster.share, hueDiffDeg: null, chromaRatio: 0, lightnessShift: 0, deltaE: 0, failed: true, paidHex: cluster.hex, surfaceHex: cluster.hex, tintResidual: null };
    const local = sum.l.map(v => v / sum.count) as [number, number, number];
    const printed = sum.p.map(v => v / sum.count) as [number, number, number];
    const under = sum.b.map(v => v / sum.count) as [number, number, number];
    const yPaid = 0.2126 * printed[0] + 0.7152 * printed[1] + 0.0722 * printed[2];
    // Hue and chroma reference: the asset ink when known, else the local colour; either relit to the paid luminance.
    const reference = brand.length ? brand[j]!.rgb.map(linearOf) as [number, number, number] : local;
    const yReference = 0.2126 * reference[0] + 0.7152 * reference[1] + 0.0722 * reference[2];
    const kr = yReference > 1e-6 ? yPaid / yReference : 1;
    const relit: CieLab = linearRgbToLab(reference[0] * kr, reference[1] * kr, reference[2] * kr);
    const paidLab = linearRgbToLab(printed[0], printed[1], printed[2]);
    const localLab = linearRgbToLab(local[0], local[1], local[2]);
    fits.push({ reference, printed, under, index: j });
    const cRef = Math.hypot(relit.a, relit.b), cPaid = Math.hypot(paidLab.a, paidLab.b);
    const weakHue = cRef < WEAK_HUE_CHROMA || Math.min(localLab.l, paidLab.l) < WEAK_HUE_LIGHTNESS;
    const hueDiffDeg = weakHue ? null : wrapDegrees(Math.atan2(paidLab.b, paidLab.a) - Math.atan2(relit.b, relit.a));
    const chromaRatio = cRef > 1e-6 ? cPaid / cRef : 0;
    const failed = weakHue
      ? deltaE2000Lab(relit, { l: relit.l, a: paidLab.a, b: paidLab.b }) > MAX_WEAK_HUE_DELTA_E
      : Math.abs(hueDiffDeg!) > t.maxHueDeg || chromaRatio < t.minChromaRatio || chromaRatio > t.maxChromaRatio;
    return {
      hex: toHex(local.map(encodeLinear)), share: cluster.share, hueDiffDeg, chromaRatio,
      lightnessShift: paidLab.l - localLab.l, deltaE: deltaE2000Lab(localLab, paidLab), failed,
      paidHex: toHex(printed.map(encodeLinear)), surfaceHex: toHex(under.map(encodeLinear)), tintResidual: null,
    };
  });
  if (rule === 'absolute' || fits.length === 0) return { colours, surfaceTint: null };
  const surfaceTint = fitSurfaceTint(fits);
  const explained = surfaceTint.residual <= GRAPHIC_SURFACE_TINT.tolerance;
  return {
    colours: colours.map((colour, j) => {
      const k = fits.findIndex(fit => fit.index === j);
      if (k < 0) return colour;
      return { ...colour, tintResidual: surfaceTint.residuals[k]!, failed: colour.failed && !explained };
    }),
    surfaceTint: { tint: surfaceTint.tint, soak: surfaceTint.soak, residual: surfaceTint.residual },
  };
}

/** One ink as the print's surface would show it: tinted by the surface's chromaticity, with some surface showing through. */
function tintedInk(reference: readonly number[], under: readonly number[], tint: number, soak: number): CieLab {
  const yUnder = Math.max(1e-6, 0.2126 * under[0]! + 0.7152 * under[1]! + 0.0722 * under[2]!);
  const mixed = [0, 1, 2].map(c => reference[c]! * Math.max(1e-3, under[c]! / yUnder) ** tint * (1 - soak) + under[c]! * soak);
  return atClusterLuminance(mixed);
}

function atClusterLuminance(rgb: readonly number[]): CieLab {
  const gain = CLUSTER_LUMINANCE / Math.max(1e-6, 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!);
  return linearRgbToLab(rgb[0]! * gain, rgb[1]! * gain, rgb[2]! * gain);
}

/** The shared tint and soak that leave the smallest worst-ink a*b* distance. */
function fitSurfaceTint(fits: readonly { reference: readonly number[]; printed: readonly number[]; under: readonly number[] }[]): { tint: number; soak: number; residual: number; residuals: number[] } {
  const g = GRAPHIC_SURFACE_TINT;
  const paid = fits.map(fit => atClusterLuminance(fit.printed));
  let best = { tint: 0, soak: 0, residual: Infinity, residuals: fits.map(() => Infinity) };
  for (let i = 0; i <= Math.round(g.maxTint / g.tintStep); i++) for (let j = 0; j <= Math.round(g.maxSoak / g.soakStep); j++) {
    const tint = i * g.tintStep, soak = j * g.soakStep;
    const residuals = fits.map((fit, k) => {
      const lab = tintedInk(fit.reference, fit.under, tint, soak);
      return Math.hypot(lab.a - paid[k]!.a, lab.b - paid[k]!.b);
    });
    const residual = Math.max(...residuals);
    if (residual < best.residual - 1e-9) best = { tint, soak, residual, residuals };
  }
  return best;
}

function linearOf(byte: number): number {
  const lo = Math.max(0, Math.min(255, Math.floor(byte))), hi = Math.min(255, lo + 1), f = byte - lo;
  return SRGB8_TO_LINEAR[lo]! * (1 - f) + SRGB8_TO_LINEAR[hi]! * f;
}

function normalisedBytes(r: number, g: number, b: number): [number, number, number] {
  const gain = CLUSTER_LUMINANCE / Math.max(1e-4, 0.2126 * r + 0.7152 * g + 0.0722 * b);
  return [encodeLinear(Math.min(1, r * gain)), encodeLinear(Math.min(1, g * gain)), encodeLinear(Math.min(1, b * gain))];
}

function toHex(rgb: readonly number[]): string {
  return `#${rgb.map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

function wrapDegrees(radians: number): number {
  let d = radians * 180 / Math.PI;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}
