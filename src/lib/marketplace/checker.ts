/**
 * The per-image marketplace checker. It measures the **exported** file
 * (re-decoded by the caller), never the in-memory composite, so JPEG ringing
 * and chroma loss next to the edge show up in the numbers.
 *
 * Inputs on one canvas grid: the exported RGBA, the final matte, the source
 * resampled through the same transform (`resampleSourceOpaque`), and the
 * declared shadow footprint. Metrics are computed once; each requested profile
 * then judges them. A drift failure fails every profile whatever the other
 * rules say: a marketplace image that changes the product is a reject.
 *
 * Text, props and packaging claims are not machine-checked and are always
 * listed under `notChecked`, never reported as passing.
 */
import { deltaE2000Srgb8, srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';

import { encodeLinear, percentileSorted, SRGB8_TO_LINEAR } from './color';
import { alphaBoundingBox, type LayoutMode } from './layout';
import { dilate, erode, labelComponents, nearestSiteIndex, squaredDistanceTransform } from './morphology';
import type { MarketplaceProfile } from './profiles';
import type { SourceSubjectEvidence } from './subject';
import { SHADOW_PRESETS, type ShadowPresetId } from './shadowPresets';
import { assertPlane, assertRgba, type Rect, type RgbaImage, type Verdict, worstVerdict } from './types';

/** Background excludes pixels within this many pixels of any `alpha > 0`. */
export const BACKGROUND_DILATE_PX = 2;
/** Halo ring: squared distance from `alpha ≥ 0.5` in [1, 6²]. */
export const HALO_RING_PX = [1, 6] as const;
/** Drift is measured over `erode(alpha == 1, 2 px)`. */
export const DRIFT_ERODE_PX = 2;
/** ΔE2000 radius around the source background colour for a suspected filled hole. */
export const FILLED_HOLE_DELTA_E = 6;
/** Suspected filled holes and prop-like components below these fractions of the bbox area are ignored. */
export const FILLED_HOLE_MIN_BBOX_FRACTION = 0.0005;
export const COMPONENT_MIN_BBOX_FRACTION = 0.005;
/** Below this alpha, unmixing the edge colour amplifies encoding noise too far to measure fringe. */
export const FRINGE_MIN_ALPHA = 0.25;
/** A shadow darkening field above this counts as footprint. */
export const SHADOW_FOOTPRINT_THRESHOLD = 0.005;
/**
 * An opaque product pixel counts as visible when its darkest channel is more
 * than this below 255: about ΔE2000 3 on white, the just-noticeable step.
 */
export const VISIBLE_DELTA = 8;
const NEAREST_CORE_STEPS = 16;
const MIN_BACKGROUND_SAMPLES = 64;

export const NOT_CHECKED = Object.freeze(['text', 'props', 'packaging-claims'] as const);

export type RuleId =
  | 'background' | 'fill' | 'size' | 'aspect' | 'centre' | 'halo' | 'fringe' | 'holes' | 'components' | 'shadow' | 'drift'
  | 'subjectArea' | 'subjectVisible' | 'sourceFrame' | 'enlargement' | 'segmentation';

/** `empty`: no core pixel to compare (fails). `notMeasured`: the core is too small a part of the product (warns). */
export type DriftStatus = 'measured' | 'notMeasured' | 'empty';

export interface RuleResult {
  readonly rule: RuleId;
  readonly verdict: Verdict;
  readonly value: number | null;
  /** The threshold in words, for the report. */
  readonly limit: string;
}

export interface ProfileVerdict {
  readonly profileId: string;
  readonly overall: Verdict;
  /** True when drift failed and therefore decided `overall`. */
  readonly driftOverride: boolean;
  readonly rules: readonly RuleResult[];
  readonly notChecked: typeof NOT_CHECKED;
}

export interface MarketplaceImageMetrics {
  readonly width: number;
  readonly height: number;
  readonly aspect: number;
  readonly longestSide: number;
  readonly bgCheckedPixels: number;
  readonly bgExact255Fraction: number;
  readonly bgMinChannel: number;
  readonly bgNon255Count: number;
  readonly bbox: Rect | null;
  readonly fillLongest: number;
  readonly fillArea: number;
  readonly centreOffset: { readonly x: number; readonly y: number };
  /** Bbox bottom as a fraction of the canvas height. */
  readonly groundline: number | null;
  readonly haloOuter: {
    readonly ringPixels: number;
    /** ΔE2000 between each ring pixel and what the matte predicts from the nearest core colour. */
    readonly residualMean: number;
    readonly residualP95: number;
    /** (100 − L*) + C*ab of the ring pixels themselves, whatever the matte predicts. */
    readonly darkeningMean: number;
    readonly darkeningP95: number;
  };
  readonly fringeInner: { readonly bandPixels: number; readonly mean: number; readonly p95: number };
  readonly enclosedBackgroundComponents: { readonly count: number; readonly area: number };
  readonly suspectedFilledHoles: {
    readonly count: number;
    readonly area: number;
    /** The source background estimate; `null` when too few source background pixels were visible. */
    readonly sourceBackground: readonly [number, number, number] | null;
  };
  readonly drift: {
    readonly corePixels: number;
    readonly changedPixels: number;
    readonly p99: number;
    readonly max: number;
    /** Opaque (`alpha >= 0.5`) canvas pixels inside the source. */
    readonly productPixels: number;
    /** `corePixels / productPixels` (0 when there is no product). */
    readonly coreCoverage: number;
  };
  /** Subject presence on the canvas: what the product actually looks like, not where the layout put it. */
  readonly subject: {
    /** Canvas pixels with `alpha >= 0.5`. */
    readonly opaquePixels: number;
    /** `opaquePixels` over the canvas area. */
    readonly opaqueShare: number;
    /** Share of the opaque pixels whose darkest channel is more than `VISIBLE_DELTA` below 255. */
    readonly visibleFraction: number;
  };
  /** Source-grid evidence the caller supplied; `null` when none was (every rule built on it then warns). */
  readonly source: SourceSubjectEvidence | null;
  readonly components: number;
  readonly shadow: { readonly footprintPixels: number; readonly footprintFraction: number; readonly maxDarkening: number };
}

export interface MarketplaceImageCheck {
  readonly metrics: MarketplaceImageMetrics;
  readonly verdicts: readonly ProfileVerdict[];
  readonly notChecked: typeof NOT_CHECKED;
}

export interface MarketplaceCheckInput {
  /** The exported file, re-decoded. */
  readonly output: RgbaImage;
  /** The final matte on the output grid. */
  readonly alpha: Float32Array;
  /** `resampleSourceOpaque` output on the same grid (alpha byte 0 outside the source). */
  readonly resampledSource: Uint8Array;
  /** 1 where the declared shadow darkens the background. */
  readonly shadowFootprint?: Uint8Array | null;
  readonly shadowPresetId?: ShadowPresetId;
  readonly profiles: readonly MarketplaceProfile[];
  readonly layoutMode?: LayoutMode;
  /** Overrides the source background estimate used for suspected filled holes. */
  readonly sourceBackground?: readonly [number, number, number] | null;
  /** Source-grid subject evidence (`measureSourceSubject`). Without it the source rules warn as not measured. */
  readonly subject?: SourceSubjectEvidence | null;
}

/** Shadow footprint from the helper's darkening field. */
export function shadowFootprintFromDarkening(shadow: ArrayLike<number>, threshold = SHADOW_FOOTPRINT_THRESHOLD): Uint8Array {
  const out = new Uint8Array(shadow.length);
  for (let i = 0; i < shadow.length; i += 1) out[i] = shadow[i]! > threshold ? 1 : 0;
  return out;
}

function sortedStats(values: number[]): { mean: number; p95: number } {
  if (values.length === 0) return { mean: 0, p95: 0 };
  let sum = 0;
  for (const value of values) sum += value;
  values.sort((a, b) => a - b);
  return { mean: sum / values.length, p95: percentileSorted(values, 0.95) };
}

function histogramMedian(histogram: Uint32Array, total: number): number {
  let seen = 0;
  for (let value = 0; value < 256; value += 1) {
    seen += histogram[value]!;
    if (seen * 2 >= total) return value;
  }
  return 255;
}

function estimateSourceBackground(alpha: Float32Array, source: Uint8Array): readonly [number, number, number] | null {
  const histograms = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let total = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i] !== 0 || source[i * 4 + 3] === 0) continue;
    histograms[0]![source[i * 4]!]! += 1;
    histograms[1]![source[i * 4 + 1]!]! += 1;
    histograms[2]![source[i * 4 + 2]!]! += 1;
    total += 1;
  }
  if (total < MIN_BACKGROUND_SAMPLES) return null;
  return [histogramMedian(histograms[0]!, total), histogramMedian(histograms[1]!, total), histogramMedian(histograms[2]!, total)];
}

/** Computes every metric once; profile-independent. */
export function measureMarketplaceImage(input: Omit<MarketplaceCheckInput, 'profiles'>): MarketplaceImageMetrics {
  const { output, alpha, resampledSource: source } = input;
  assertRgba(output, 'Output');
  assertPlane(alpha, output, 'Alpha');
  if (source.length !== alpha.length * 4) throw new RangeError('Resampled source must be RGBA on the output grid.');
  const { width: W, height: H } = output, N = W * H, out = output.data;
  const footprint = input.shadowFootprint ?? new Uint8Array(N);
  assertPlane(footprint, output, 'Shadow footprint');

  // Background: canvas minus dilate(alpha > 0) minus the shadow footprint.
  const anyAlpha = new Uint8Array(N), half = new Uint8Array(N), opaque = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) {
    const a = alpha[i]!;
    anyAlpha[i] = a > 0 ? 1 : 0;
    half[i] = a >= 0.5 ? 1 : 0;
    opaque[i] = a === 1 ? 1 : 0;
  }
  const near = dilate(anyAlpha, W, H, BACKGROUND_DILATE_PX);
  let bgChecked = 0, bgExact = 0, bgMin = 255;
  let footprintPixels = 0, maxDarkening = 0;
  for (let i = 0; i < N; i += 1) {
    const p = i * 4, low = Math.min(out[p]!, out[p + 1]!, out[p + 2]!);
    if (footprint[i]) {
      footprintPixels += 1;
      maxDarkening = Math.max(maxDarkening, 1 - low / 255);
      continue;
    }
    if (near[i]) continue;
    bgChecked += 1;
    if (low === 255) bgExact += 1;
    if (low < bgMin) bgMin = low;
  }

  // Geometry.
  const bbox = alphaBoundingBox(alpha, output);
  let alphaMass = 0;
  for (let i = 0; i < N; i += 1) alphaMass += alpha[i]!;
  const fillLongest = bbox ? Math.max(bbox.width / W, bbox.height / H) : 0;
  const centreOffset = bbox
    ? { x: (bbox.x + bbox.width / 2) / W - 0.5, y: (bbox.y + bbox.height / 2) / H - 0.5 }
    : { x: 0, y: 0 };
  const bboxArea = bbox ? bbox.width * bbox.height : 0;

  // Edge: outer halo ring and inner fringe band, each against the nearest core colour.
  const distance = squaredDistanceTransform(half, W, H);
  let hasOpaque = false;
  for (let i = 0; i < N && !hasOpaque; i += 1) hasOpaque = opaque[i] === 1;
  const nearest = nearestSiteIndex(hasOpaque ? opaque : half, W, H, NEAREST_CORE_STEPS);
  const ringMin = HALO_RING_PX[0] ** 2, ringMax = HALO_RING_PX[1] ** 2;
  const residuals: number[] = [], darkenings: number[] = [], fringes: number[] = [];
  for (let i = 0; i < N; i += 1) {
    const a = alpha[i]!, p = i * 4;
    const d = distance[i]!;
    if (d >= ringMin && d <= ringMax && !footprint[i]) {
      const lab = srgb8ToLab(out[p]!, out[p + 1]!, out[p + 2]!);
      darkenings.push(Math.max(0, 100 - lab.l) + Math.hypot(lab.a, lab.b));
      const n = nearest[i]!;
      if (n >= 0) {
        const q = n * 4, white = 1 - a;
        residuals.push(deltaE2000Srgb8(
          out[p]!, out[p + 1]!, out[p + 2]!,
          encodeLinear(a * SRGB8_TO_LINEAR[out[q]!]! + white),
          encodeLinear(a * SRGB8_TO_LINEAR[out[q + 1]!]! + white),
          encodeLinear(a * SRGB8_TO_LINEAR[out[q + 2]!]! + white),
        ));
      }
    }
    if (a > 0 && a < 1 && a >= FRINGE_MIN_ALPHA) {
      const n = nearest[i]!;
      if (n < 0 || n === i) continue;
      const q = n * 4, white = 1 - a;
      const unmix = (c: number): number => encodeLinear((SRGB8_TO_LINEAR[out[p + c]!]! - white) / a);
      fringes.push(deltaE2000Srgb8(unmix(0), unmix(1), unmix(2), out[q]!, out[q + 1]!, out[q + 2]!));
    }
  }
  const halo = sortedStats(residuals), dark = sortedStats(darkenings), fringe = sortedStats(fringes);

  // Holes: real ones (enclosed background) and ones the mask may have closed.
  const notHalf = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) notHalf[i] = half[i] ? 0 : 1;
  let enclosedCount = 0, enclosedArea = 0;
  for (const part of labelComponents(notHalf, W, H, 4).components) {
    if (part.touchesFrame) continue;
    enclosedCount += 1; enclosedArea += part.pixels;
  }
  const sourceBackground = input.sourceBackground === undefined ? estimateSourceBackground(alpha, source) : input.sourceBackground;
  let suspectedCount = 0, suspectedArea = 0;
  if (sourceBackground && bbox) {
    const [br, bg, bb] = sourceBackground;
    const cache = new Map<number, boolean>();
    const backgroundLike = new Uint8Array(N);
    for (let i = 0; i < N; i += 1) {
      if (!half[i] || source[i * 4 + 3] === 0) continue;
      const r = source[i * 4]!, g = source[i * 4 + 1]!, b = source[i * 4 + 2]!, key = (r << 16) | (g << 8) | b;
      let like = cache.get(key);
      if (like === undefined) { like = deltaE2000Srgb8(r, g, b, br, bg, bb) <= FILLED_HOLE_DELTA_E; cache.set(key, like); }
      if (like) backgroundLike[i] = 1;
    }
    const subjectEdge = dilate(notHalf, W, H, 1);
    const { labels, components } = labelComponents(backgroundLike, W, H, 8);
    const touchesEdge = new Uint8Array(components.length + 1);
    for (let i = 0; i < N; i += 1) if (labels[i] && subjectEdge[i]) touchesEdge[labels[i]!] = 1;
    const minArea = FILLED_HOLE_MIN_BBOX_FRACTION * bboxArea;
    for (const part of components) {
      if (part.touchesFrame || touchesEdge[part.id] || part.pixels < minArea) continue;
      suspectedCount += 1; suspectedArea += part.pixels;
    }
  }

  // Prop-like separate parts.
  const minPart = COMPONENT_MIN_BBOX_FRACTION * bboxArea;
  const components = bbox ? labelComponents(half, W, H, 8).components.filter((part) => part.pixels >= minPart).length : 0;

  // Subject presence: opaque pixels, and how many of them are visibly not the white canvas.
  let opaquePixels = 0, visiblePixels = 0, productPixels = 0;
  for (let i = 0; i < N; i += 1) {
    if (!half[i]) continue;
    opaquePixels += 1;
    if (source[i * 4 + 3] !== 0) productPixels += 1;
    const p = i * 4;
    if (255 - Math.min(out[p]!, out[p + 1]!, out[p + 2]!) > VISIBLE_DELTA) visiblePixels += 1;
  }

  // Drift over the eroded core.
  const core = erode(opaque, W, H, DRIFT_ERODE_PX);
  let corePixels = 0, changed = 0;
  const nonZero: number[] = [];
  for (let i = 0; i < N; i += 1) {
    if (!core[i]) continue;
    const p = i * 4;
    if (source[p + 3] === 0) continue;
    corePixels += 1;
    if (out[p] === source[p] && out[p + 1] === source[p + 1] && out[p + 2] === source[p + 2]) continue;
    changed += 1;
    nonZero.push(deltaE2000Srgb8(out[p]!, out[p + 1]!, out[p + 2]!, source[p]!, source[p + 1]!, source[p + 2]!));
  }
  nonZero.sort((a, b) => a - b);
  const zeros = corePixels - nonZero.length;
  const driftAt = (q: number): number => {
    if (corePixels === 0) return 0;
    const rank = Math.min(corePixels - 1, Math.max(0, Math.ceil(q * corePixels) - 1));
    return rank < zeros ? 0 : nonZero[rank - zeros]!;
  };

  return {
    width: W,
    height: H,
    aspect: W / H,
    longestSide: Math.max(W, H),
    bgCheckedPixels: bgChecked,
    bgExact255Fraction: bgChecked ? bgExact / bgChecked : 0,
    bgMinChannel: bgChecked ? bgMin : 0,
    bgNon255Count: bgChecked - bgExact,
    bbox,
    fillLongest,
    fillArea: alphaMass / N,
    centreOffset,
    groundline: bbox ? (bbox.y + bbox.height) / H : null,
    haloOuter: { ringPixels: darkenings.length, residualMean: halo.mean, residualP95: halo.p95, darkeningMean: dark.mean, darkeningP95: dark.p95 },
    fringeInner: { bandPixels: fringes.length, mean: fringe.mean, p95: fringe.p95 },
    enclosedBackgroundComponents: { count: enclosedCount, area: enclosedArea },
    suspectedFilledHoles: { count: suspectedCount, area: suspectedArea, sourceBackground },
    drift: {
      corePixels, changedPixels: changed, p99: driftAt(0.99), max: nonZero.length ? nonZero[nonZero.length - 1]! : 0,
      productPixels, coreCoverage: productPixels ? corePixels / productPixels : 0,
    },
    subject: { opaquePixels, opaqueShare: opaquePixels / N, visibleFraction: opaquePixels ? visiblePixels / opaquePixels : 0 },
    source: input.subject ?? null,
    components,
    shadow: { footprintPixels, footprintFraction: footprintPixels / N, maxDarkening },
  };
}

function rule(ruleId: RuleId, verdict: Verdict, value: number | null, limit: string): RuleResult {
  return { rule: ruleId, verdict, value, limit };
}

/** Judges measured metrics against one profile. */
export function judgeProfile(
  metrics: MarketplaceImageMetrics,
  profile: MarketplaceProfile,
  context: { readonly shadowPresetId?: ShadowPresetId; readonly layoutMode?: LayoutMode } = {},
): ProfileVerdict {
  if (profile.unresolvedOption) throw new RangeError(`Profile ${profile.id} is unresolved: pass ${profile.unresolvedOption} to resolveProfile.`);
  const rules: RuleResult[] = [];
  const m = metrics;

  const bg = profile.background;
  rules.push(rule('background', m.bgCheckedPixels > 0 && m.bgExact255Fraction >= bg.exact255Min ? 'pass' : bg.severity,
    m.bgExact255Fraction, `exact 255 on >= ${bg.exact255Min.toString()} of checked background`));

  const fill = profile.fill;
  let fillVerdict: Verdict = 'pass';
  if (fill.min !== null && m.fillLongest < fill.min) fillVerdict = 'fail';
  else if (m.fillLongest < fill.targetMin || m.fillLongest > fill.targetMax) fillVerdict = 'warn';
  rules.push(rule('fill', fillVerdict, m.fillLongest,
    `${fill.min === null ? '' : `min ${fill.min.toString()}, `}target ${fill.targetMin.toString()}..${fill.targetMax.toString()}`));

  const size = profile.size;
  let sizeVerdict: Verdict = 'pass';
  if (size.exact && (m.width !== size.exact.width || m.height !== size.exact.height)) sizeVerdict = 'fail';
  else if (size.minLongest !== null && m.longestSide < size.minLongest) sizeVerdict = 'fail';
  else if (size.recommendedLongest !== null && m.longestSide < size.recommendedLongest) sizeVerdict = 'warn';
  rules.push(rule('size', sizeVerdict, m.longestSide, size.exact
    ? `exactly ${size.exact.width.toString()}x${size.exact.height.toString()}`
    : `longest >= ${String(size.minLongest ?? 'any')} (fail), >= ${String(size.recommendedLongest ?? 'any')} (warn)`));

  rules.push(rule('aspect', profile.square !== 'none' && m.width !== m.height ? profile.square : 'pass', m.aspect,
    profile.square === 'none' ? 'any' : `square (${profile.square})`));

  const offset = context.layoutMode === 'groundline' ? Math.abs(m.centreOffset.x) : Math.max(Math.abs(m.centreOffset.x), Math.abs(m.centreOffset.y));
  rules.push(rule('centre', m.bbox && offset <= profile.centreTolerance ? 'pass' : 'warn', offset,
    `bbox centre within ${profile.centreTolerance.toString()} of the canvas centre${context.layoutMode === 'groundline' ? ' (horizontal only)' : ''}`));

  const halo = m.haloOuter.residualP95, edge = profile.edge;
  rules.push(rule('halo', halo > edge.haloP95Max ? edge.haloSeverity : halo > edge.haloWarnP95 ? 'warn' : 'pass', halo,
    `outer-ring residual p95 <= ${edge.haloWarnP95.toString()} (warn above), <= ${edge.haloP95Max.toString()} (${edge.haloSeverity} above) dE2000`));
  rules.push(rule('fringe', m.fringeInner.mean <= profile.edge.fringeMeanMax ? 'pass' : 'warn', m.fringeInner.mean,
    `inner-band mean <= ${profile.edge.fringeMeanMax.toString()} dE2000`));
  rules.push(rule('holes', m.suspectedFilledHoles.count === 0 ? 'pass' : 'warn', m.suspectedFilledHoles.count, 'no suspected filled holes'));
  rules.push(rule('components', m.components <= 1 ? 'pass' : 'warn', m.components, 'one subject component'));

  const kind = context.shadowPresetId ? SHADOW_PRESETS[context.shadowPresetId].kind : 'none';
  let shadowVerdict: Verdict = 'pass';
  if (profile.shadowPolicy === 'none' && m.shadow.footprintPixels > 0) shadowVerdict = 'fail';
  else if (profile.shadowPolicy === 'contact-only' && m.shadow.footprintPixels > 0 && kind !== 'contact') shadowVerdict = 'fail';
  rules.push(rule('shadow', shadowVerdict, m.shadow.footprintFraction, `policy ${profile.shadowPolicy}`));

  const driftStatus = driftStatusOf(m, profile);
  const driftFailed = driftStatus === 'empty' || m.drift.p99 > profile.drift.p99Max || m.drift.max > profile.drift.maxMax;
  const driftLimit = `p99 <= ${profile.drift.p99Max.toString()} and max <= ${profile.drift.maxMax.toString()} dE2000 over the eroded core`;
  rules.push(rule('drift', driftFailed ? 'fail' : driftStatus === 'notMeasured' ? 'warn' : 'pass', m.drift.max,
    driftStatus === 'empty' ? `${driftLimit}; not measured: the core is empty, so no product pixel was compared`
      : driftStatus === 'notMeasured' ? `${driftLimit}; not measured: the core covers ${m.drift.coreCoverage.toFixed(3)} of the product (< ${profile.drift.minCoreCoverage.toString()})`
        : driftLimit));

  judgeSubject(m, profile, rules);

  return {
    profileId: profile.id,
    overall: driftFailed ? 'fail' : worstVerdict(rules.map((entry) => entry.verdict)),
    driftOverride: driftFailed,
    rules,
    notChecked: NOT_CHECKED,
  };
}

/** Whether drift was measured over enough of the product to mean anything. */
export function driftStatusOf(m: MarketplaceImageMetrics, profile: Pick<MarketplaceProfile, 'drift'>): DriftStatus {
  if (m.drift.corePixels === 0) return 'empty';
  return m.drift.coreCoverage < profile.drift.minCoreCoverage ? 'notMeasured' : 'measured';
}

function judgeSubject(m: MarketplaceImageMetrics, profile: MarketplaceProfile, rules: RuleResult[]): void {
  const s = profile.subject;
  const target = profile.fill.layoutTarget ** 2;
  const areaRatio = m.subject.opaqueShare / target;
  rules.push(rule('subjectArea', areaRatio >= s.minOpaqueShareOfTarget ? 'pass' : 'fail', areaRatio,
    `opaque product >= ${s.minOpaqueShareOfTarget.toString()} of the fill-target square`));
  rules.push(rule('subjectVisible', m.subject.opaquePixels > 0 && m.subject.visibleFraction >= s.minVisibleFraction ? 'pass' : 'fail', m.subject.visibleFraction,
    `>= ${s.minVisibleFraction.toString()} of the opaque product visibly differs from white`));

  const src = m.source;
  if (!src) {
    const missing = 'not measured: no source-grid subject evidence was supplied';
    rules.push(rule('sourceFrame', 'warn', null, missing));
    rules.push(rule('enlargement', 'warn', null, missing));
    rules.push(rule('segmentation', 'warn', null, missing));
    return;
  }
  const contact = src.borderContact;
  rules.push(rule('sourceFrame', contact === null ? 'pass' : contact > s.borderContactFail ? 'fail' : contact > s.borderContactWarn ? 'warn' : 'pass', contact,
    contact === null ? 'not applicable: the source is an alpha cutout, so its frame is not a photograph edge'
      : `matte touches <= ${s.borderContactWarn.toString()} (warn above), <= ${s.borderContactFail.toString()} (fail above) of the source frame ring`));
  rules.push(rule('enlargement', src.enlargement > s.enlargementFail ? 'fail' : src.enlargement > s.enlargementWarn ? 'warn' : 'pass', src.enlargement,
    `layout scale <= ${s.enlargementWarn.toString()} (warn above), <= ${s.enlargementFail.toString()} (fail above); subject ${Math.round(src.subjectLongestPx).toString()} px in the source`));
  rules.push(rule('segmentation', src.segmentation.status === 'ok' ? 'pass' : 'fail', null,
    src.segmentation.status === 'ok' ? 'segmentation confident' : `segmentation uncertain: ${src.segmentation.reason ?? 'no reason given'}`));
}

export function checkMarketplaceImage(input: MarketplaceCheckInput): MarketplaceImageCheck {
  const metrics = measureMarketplaceImage(input);
  const context = { shadowPresetId: input.shadowPresetId, layoutMode: input.layoutMode };
  return { metrics, verdicts: input.profiles.map((profile) => judgeProfile(metrics, profile, context)), notChecked: NOT_CHECKED };
}
