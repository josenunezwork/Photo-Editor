import { encodeLinear, linearLuma709, median, SRGB8_TO_LINEAR } from './color';
import { sampleStudioSweepAt, type StudioSweepField } from './plainBackgroundCutout';
import { measureToneQuantiles, toneLuminanceDiffers, type ToneSamplingPass } from './toneSampling';

type Rgb = readonly [number, number, number];
export type ToneScope = 'product-groups' | 'whole-set';
export const TONE_KEPT_NO_PEERS = 'tone kept: no comparable photos';
export const CLIPPED_BACKDROP = 'backdrop kept: clipped white carries no colour cast';
export const TONE_KEPT_FOLDER_UNVERIFIED =
  'tone kept: folder not confirmed as one product and clipped white backdrops give no exposure evidence; use SKU file names, --comparable-views or --tone-anchors=hardware';

/** A directory is a product label when supplied relative to the catalogue root. */
export function productToneGroup(path: string): string | null {
  const slash = path.lastIndexOf('/');
  const sku = /^([^.]+?)_{1,2}\d{1,3}(?:\.[^.]+)?$/u.exec(path.slice(slash + 1))?.[1]?.toLowerCase();
  if (sku && !/^(?:img|dscn?|pxl|photos?|images?|pictures?|shots?|captures?|scans?|screenshots?|untitled)$/u.test(sku)) {
    return 'sku:' + sku;
  }
  return slash > 0 ? 'folder:' + path.slice(0, slash) : null;
}

export interface ToneCapture {
  readonly id: string;
  readonly captureIdentity?: string;
}

/** Choose from eligible rows so a missing measurement cannot hide another row's vote. */
export function distinctToneCaptures<T extends ToneCapture>(eligible: readonly T[]): T[] {
  const representatives = new Map<string, number>();
  eligible.forEach((row, index) => {
    if (!row.captureIdentity) return;
    const previous = representatives.get(row.captureIdentity);
    if (previous === undefined || row.id < eligible[previous]!.id) representatives.set(row.captureIdentity, index);
  });
  return eligible.filter((row, index) => !row.captureIdentity || representatives.get(row.captureIdentity) === index);
}

export function toneReferenceCounts(rows: readonly ToneCapture[], comparable: readonly ToneCapture[]) {
  return { rowCount: rows.length, captureCount: distinctToneCaptures(rows).length, comparablePeerCount: distinctToneCaptures(comparable).length };
}

export interface ComparableToneSubject {
  readonly productGroup?: string | null;
  /** A trusted view and finish key. Null means the view is unknown in an annotated cohort. */
  readonly comparableView?: string | null;
}

export function mixedToneGroups(samples: readonly ComparableToneSubject[]): ReadonlySet<string> {
  const groups = new Set<string>();
  for (const sample of samples) {
    if (sample.productGroup && sample.comparableView !== undefined) groups.add(sample.productGroup);
  }
  return groups;
}

export function subjectToneGroup(sample: ComparableToneSubject, mixed: ReadonlySet<string>): string | null {
  if (!sample.productGroup) return null;
  if (mixed.has(sample.productGroup)) {
    // Encode a tuple so separators in one component cannot change the boundary between components.
    return sample.comparableView ? 'view:' + JSON.stringify([sample.productGroup, sample.comparableView]) : null;
  }
  return mixed.size && sample.productGroup.startsWith('view:') ? 'view:' + JSON.stringify([sample.productGroup]) : sample.productGroup;
}

export interface ProductToneSample extends ComparableToneSubject, ToneCapture {
  /** Median linear-light Rec.709 luminance of confident opaque foreground pixels, or `null` when unavailable. */
  readonly subjectLuminance: number | null;
  /** Estimated scene illuminant ratios `[r, g, b]` normalized to mean `1`. */
  readonly neutralPoint: readonly [number, number, number];
  readonly neutralSource: 'backdrop' | 'subject-neutral' | 'identity';
  readonly subjectNeutralPoint?: Rgb | null;
  readonly subjectMeasured?: boolean;
  readonly backdropRgb?: Rgb | null;
  readonly clippedBackdrop?: boolean;
  readonly excludeFromTargets?: boolean;
  readonly p99ChannelLinear: number;
  readonly sampledPixels: number;
  /** False when segmentation is uncertain so cluttered rejects never skew the set target. */
  readonly includeInSetMedian?: boolean;
}

export interface ToneCorrection {
  readonly exposureEv: number;
  readonly wbGains: Rgb;
  readonly identity: boolean;
}

export interface ImageToneAdjustment extends ToneCorrection {
  readonly id: string;
  readonly regional?: true;
  readonly hardwareAnchors?: true;
  readonly backdrop?: ToneCorrection;
  readonly notes?: readonly string[];
}

export interface ToneTarget {
  readonly targetLuminance: number | null;
  readonly targetNeutralPoint: Rgb;
  readonly referenceCount: number;
}

export interface SetTonePlan extends ToneTarget {
  readonly groups: ReadonlyMap<string, ToneTarget>;
  readonly backdropTarget: ToneTarget | null;
  readonly adjustments: ReadonlyMap<string, ImageToneAdjustment>;
  readonly toneReferences: ReturnType<typeof toneReferenceCounts>;
}

type ToneBounds = {
  readonly maxExposureEv?: number;
  readonly maxWbGainDelta?: number;
  readonly matchWhiteBalance?: boolean;
  readonly scope?: ToneScope;
  readonly onFolderAbstain?: (groupId: string) => void;
};

export interface ToneShaderControls {
  readonly exposureMilliEv: number;
  readonly temperaturePermille: number;
  readonly tintPermille: number;
}

const HIGHLIGHT_KNEE_Y = 0.68;
const HIGHLIGHT_CEILING_Y = 0.995;

function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value));
}

function quantize4(value: number): number {
  const rounded = Math.round(value * 10_000) / 10_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function normalizeMeanOne(rgb: readonly [number, number, number]): [number, number, number] {
  const mean = (rgb[0] + rgb[1] + rgb[2]) / 3;
  if (!(mean > 1e-6)) return [1, 1, 1];
  return [rgb[0] / mean, rgb[1] / mean, rgb[2] / mean];
}

function luminance(rgb: Rgb): number {
  return linearLuma709(...rgb);
}

function medianRgb(rgb: readonly Rgb[]): Rgb {
  return [median(rgb.map(v => v[0])), median(rgb.map(v => v[1])), median(rgb.map(v => v[2]))];
}

const identityGains = (): Rgb => [1, 1, 1];
const neutralDiffers = (a: number, b: number) => Math.abs(a - b) > 0.015;
const backdropAdmission = [155, 250, 252];
const backdropDiffers = (a: number, b: number) => Math.abs(a - b) > 3
  || (Math.abs(a - b) > 0.5 && backdropAdmission.some(limit => (a <= limit) !== (b <= limit)));
const subjectNeutralQuantile = { minimum: 48, max: 3, differs: neutralDiffers };
const subjectQuantiles = [
  { minimum: 32, max: 1, differs: toneLuminanceDiffers },
  { minimum: 1, max: 1, percentile: 0.99, differs: toneLuminanceDiffers, checkCoverage: true },
  subjectNeutralQuantile, subjectNeutralQuantile, subjectNeutralQuantile,
];
const backdropQuantile = { minimum: 32, max: 255, differs: backdropDiffers, checkCoverage: true };
const backdropQuantiles = [backdropQuantile, backdropQuantile, backdropQuantile];

/**
 * Measures foreground (or whole-frame when `subjectAlpha` is absent) median linear luminance and
 * scene illuminant white point, excluding backdrop transmission through clear glass.
 */
export function measureProductToneSample(input: {
  readonly id: string;
  readonly comparableView?: string | null;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly subjectAlpha?: Uint8Array | null;
  readonly sweep?: StudioSweepField | null;
  readonly includeInSetMedian?: boolean;
  readonly onSampling?: (surface: 'subject' | 'backdrop', pass: ToneSamplingPass) => void;
}): ProductToneSample {
  const { id, width, height, rgba, subjectAlpha = null, sweep = null, includeInSetMedian = true } = input;
  const n = width * height;
  const stride = Math.max(1, Math.floor(n / 65_536));
  const bPix = new Float64Array(3);

  const subject = measureToneQuantiles(width, height, stride, subjectQuantiles, (i, values) => {
    const p = i * 4;
    const coverage = subjectAlpha ? subjectAlpha[i]! : rgba[p + 3]!;
    if (coverage < 220) return false;
    if (sweep) {
      const y = Math.floor(i / width), x = i - y * width;
      const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width));
      const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height));
      sampleStudioSweepAt(sweep, wx, wy, bPix);
      const diff = Math.max(
        Math.abs(rgba[p]! - bPix[0]!),
        Math.abs(rgba[p + 1]! - bPix[1]!),
        Math.abs(rgba[p + 2]! - bPix[2]!),
      );
      if (diff <= sweep.sweepThreshold + 12) {
        const rRatio = rgba[p]! / Math.max(1, bPix[0]!);
        const gRatio = rgba[p + 1]! / Math.max(1, bPix[1]!);
        const bRatio = rgba[p + 2]! / Math.max(1, bPix[2]!);
        if (Math.max(rRatio, gRatio, bRatio) - Math.min(rRatio, gRatio, bRatio) <= 0.055) return false;
      }
    }
    const rL = SRGB8_TO_LINEAR[rgba[p]!]!;
    const gL = SRGB8_TO_LINEAR[rgba[p + 1]!]!;
    const bL = SRGB8_TO_LINEAR[rgba[p + 2]!]!;
    const yL = linearLuma709(rL, gL, bL);
    const maxL = Math.max(rL, gL, bL), minL = Math.min(rL, gL, bL);
    values[0] = yL > 0.005 && yL < 0.96 ? yL : NaN;
    values[1] = maxL;
    const avg = (rL + gL + bL) / 3;
    const admitsNeutral = yL >= 0.06 && yL <= 0.88 && maxL - minL <= 0.12 * Math.max(0.05, maxL) && avg > 1e-4;
    values[2] = admitsNeutral ? rL / avg : NaN;
    values[3] = admitsNeutral ? gL / avg : NaN;
    values[4] = admitsNeutral ? bL / avg : NaN;
    return true;
  });
  input.onSampling?.('subject', subject.pass);

  let neutralPoint: [number, number, number] = [1, 1, 1];
  let neutralSource: ProductToneSample['neutralSource'] = 'identity';
  let backdropRgb: Rgb | null = null;
  let clippedBackdrop = false;

  if (sweep) {
    const swN = sweep.width * sweep.height;
    const swStride = Math.max(1, Math.floor(swN / 16_384));
    const backdrop = measureToneQuantiles(sweep.width, sweep.height, swStride, backdropQuantiles, (wi, values) => {
      if (!sweep.cleanSweep[wi]) return false;
      const wy = Math.floor(wi / sweep.width), wx = wi - wy * sweep.width;
      sampleStudioSweepAt(sweep, wx, wy, bPix);
      values.set(bPix);
      return true;
    });
    input.onSampling?.('backdrop', backdrop.pass);
    const [mR, mG, mB] = backdrop.values;
    if (mR != null && mG != null && mB != null) {
      const minCh = Math.min(mR, mG, mB), maxCh = Math.max(mR, mG, mB);
      clippedBackdrop = minCh >= 252;
      // Unclipped pale sweeps carry the studio illuminant directly; pure >=252 digital sweeps clip cast info.
      if (!clippedBackdrop && minCh >= 155 && maxCh <= 250 && maxCh - minCh <= 30) {
        const linR = SRGB8_TO_LINEAR[clamp(Math.round(mR), 1, 254)]!;
        const linG = SRGB8_TO_LINEAR[clamp(Math.round(mG), 1, 254)]!;
        const linB = SRGB8_TO_LINEAR[clamp(Math.round(mB), 1, 254)]!;
        backdropRgb = [linR, linG, linB];
        neutralPoint = normalizeMeanOne(backdropRgb);
        neutralSource = 'backdrop';
      }
    }
  }

  const subjectNeutralPoint = subject.values[2] != null
    ? normalizeMeanOne([subject.values[2], subject.values[3]!, subject.values[4]!])
    : null;
  if (neutralSource === 'identity' && subjectNeutralPoint) {
    // A copy, not the same array: method proofs hash this sample and canonical JSON refuses a shared reference.
    neutralPoint = [...subjectNeutralPoint];
    neutralSource = 'subject-neutral';
  }

  const sampledPixels = subject.counts[1]!;
  const covered = sampledPixels * (subject.pass === 'legacy' ? stride : n / subject.visited);
  return {
    id,
    ...(input.comparableView !== undefined ? { comparableView: input.comparableView } : {}),
    subjectLuminance: subject.values[0] ?? null,
    neutralPoint,
    neutralSource,
    subjectNeutralPoint,
    subjectMeasured: includeInSetMedian && Boolean(subjectAlpha || sweep || covered < n * 0.98),
    backdropRgb,
    clippedBackdrop,
    p99ChannelLinear: subject.values[1] ?? 0,
    sampledPixels,
    includeInSetMedian,
  };
}

/**
 * Plans bounded per-image exposure and white-balance corrections from the set median luminance
 * and neutral-point estimate.
 */
function planWholeSetToneMatch(
  samples: readonly ProductToneSample[],
  bounds: ToneBounds,
): SetTonePlan {
  const maxExposureEv = bounds.maxExposureEv ?? 0.45;
  const maxWbGainDelta = bounds.maxWbGainDelta ?? 0.1;
  const matchWhiteBalance = bounds.matchWhiteBalance ?? true;

  const valid = samples.filter(sample => sample.subjectLuminance !== null && sample.sampledPixels >= 32);
  const clean = valid.filter(sample => sample.includeInSetMedian !== false);
  const reference = distinctToneCaptures(clean.length > 0 ? clean : valid);
  const toneReferences = toneReferenceCounts(samples, reference);

  if (reference.length === 0) {
    const adjustments = new Map<string, ImageToneAdjustment>();
    for (const sample of samples) {
      adjustments.set(sample.id, { id: sample.id, exposureEv: 0, wbGains: [1, 1, 1], identity: true });
    }
    return { targetLuminance: null, targetNeutralPoint: [1, 1, 1], referenceCount: 0, adjustments, groups: new Map(), backdropTarget: null, toneReferences };
  }

  const targetLuminance = clamp(
    median(reference.map(sample => sample.subjectLuminance!)),
    0.08,
    0.68,
  );
  const targetNeutralPoint: [number, number, number] = matchWhiteBalance
    ? normalizeMeanOne([
        median(reference.map(sample => sample.neutralPoint[0])),
        median(reference.map(sample => sample.neutralPoint[1])),
        median(reference.map(sample => sample.neutralPoint[2])),
      ])
    : [1, 1, 1];

  const adjustments = new Map<string, ImageToneAdjustment>();
  for (const sample of samples) {
    if (sample.subjectLuminance === null || sample.sampledPixels < 32) {
      adjustments.set(sample.id, { id: sample.id, exposureEv: 0, wbGains: [1, 1, 1], identity: true });
      continue;
    }
    const rawEv = Math.log2(targetLuminance / Math.max(0.02, sample.subjectLuminance));
    const exposureEv = quantize4(clamp(rawEv, -maxExposureEv, maxExposureEv));

    let wbGains: [number, number, number] = [1, 1, 1];
    if (matchWhiteBalance) {
      const clampedGains: [number, number, number] = [
        clamp(targetNeutralPoint[0] / Math.max(0.5, sample.neutralPoint[0]), 1 - maxWbGainDelta, 1 + maxWbGainDelta),
        clamp(targetNeutralPoint[1] / Math.max(0.5, sample.neutralPoint[1]), 1 - maxWbGainDelta, 1 + maxWbGainDelta),
        clamp(targetNeutralPoint[2] / Math.max(0.5, sample.neutralPoint[2]), 1 - maxWbGainDelta, 1 + maxWbGainDelta),
      ];
      const gainLuma = linearLuma709(...clampedGains);
      wbGains = [
        quantize4(clampedGains[0] / gainLuma),
        quantize4(clampedGains[1] / gainLuma),
        quantize4(clampedGains[2] / gainLuma),
      ];
    }
    const identity = Math.abs(exposureEv) < 1e-4
      && Math.max(Math.abs(wbGains[0] - 1), Math.abs(wbGains[1] - 1), Math.abs(wbGains[2] - 1)) < 1e-4;
    adjustments.set(sample.id, { id: sample.id, exposureEv, wbGains, identity });
  }

  return { targetLuminance, targetNeutralPoint, referenceCount: reference.length, adjustments, groups: new Map(), backdropTarget: null, toneReferences };
}

function planCorrection(
  sourceY: number,
  targetY: number,
  sourceNeutral: Rgb | null,
  targetNeutral: Rgb | null,
  bounds: ToneBounds,
): ToneCorrection {
  const ev = bounds.maxExposureEv ?? 0.45;
  const delta = bounds.maxWbGainDelta ?? 0.1;
  let wbGains = identityGains();
  let correctedY = sourceY;
  if (sourceNeutral && targetNeutral && bounds.matchWhiteBalance !== false) {
    const gains = sourceNeutral.map((v, i) => clamp(targetNeutral[i]! / Math.max(0.5, v), 1 - delta, 1 + delta)) as [number, number, number];
    const gainY = luminance(gains);
    wbGains = [quantize4(gains[0] / gainY), quantize4(gains[1] / gainY), quantize4(gains[2] / gainY)];
    correctedY *= luminance([sourceNeutral[0] * wbGains[0], sourceNeutral[1] * wbGains[1], sourceNeutral[2] * wbGains[2]]) / luminance(sourceNeutral);
  }
  const exposureEv = quantize4(clamp(Math.log2(targetY / correctedY), -ev, ev));
  return { exposureEv, wbGains, identity: exposureEv === 0 && wbGains.every(gain => gain === 1) };
}

export function planBackdropToneCorrection(source: Rgb, target: ToneTarget, bounds: ToneBounds = {}): ToneCorrection | undefined {
  if (target.targetLuminance === null) return undefined;
  return planCorrection(luminance(source), target.targetLuminance, normalizeMeanOne(source), target.targetNeutralPoint, bounds);
}

export function backdropToneTarget(references: readonly Rgb[]): ToneTarget | null {
  if (references.length < 2) return null;
  return {
    targetLuminance: median(references.map(luminance)),
    targetNeutralPoint: normalizeMeanOne(medianRgb(references.map(normalizeMeanOne))),
    referenceCount: references.length,
  };
}

/** Uses independent references for the backdrop and each group of comparable product views. */
export function planSetToneMatch(samples: readonly ProductToneSample[], bounds: ToneBounds = {}): SetTonePlan {
  if (bounds.scope === 'whole-set') return planWholeSetToneMatch(samples, bounds);

  const mixed = mixedToneGroups(samples);
  const lightable = (sample: ProductToneSample) => sample.subjectMeasured !== false
    && sample.subjectLuminance !== null && sample.sampledPixels >= 32;
  const eligible = samples.filter(sample => !sample.excludeFromTargets);
  const backdropRefs = distinctToneCaptures(eligible.filter(sample => sample.neutralSource === 'backdrop' && sample.backdropRgb));
  const subjectRefs = new Map<string, ProductToneSample[]>();
  const foldersWithEvidence = new Set<string>();
  for (const sample of samples) {
    const key = subjectToneGroup(sample, mixed);
    if (!key) continue;
    const hasSubject = lightable(sample);
    if (key.startsWith('folder:') && (sample.neutralSource === 'backdrop' || (hasSubject && sample.clippedBackdrop !== true))) {
      foldersWithEvidence.add(key);
    }
    if (sample.excludeFromTargets || sample.includeInSetMedian === false || !hasSubject) continue;
    const group = subjectRefs.get(key) ?? [];
    group.push(sample);
    subjectRefs.set(key, group);
  }

  const groups = new Map<string, ToneTarget>();
  const groupNeutrals = new Map<string, Rgb>();
  const unverifiedFolders = new Set<string>();
  for (const [id, rows] of subjectRefs) {
    const group = distinctToneCaptures(rows);
    if (group.length < 2) continue;
    const neutrals = distinctToneCaptures(rows.filter(sample => sample.subjectNeutralPoint)).map(sample => sample.subjectNeutralPoint!);
    const neutral = bounds.matchWhiteBalance !== false && neutrals.length >= 2 ? normalizeMeanOne(medianRgb(neutrals)) : null;
    if (neutral) groupNeutrals.set(id, neutral);
    groups.set(id, {
      targetLuminance: median(group.map(sample => sample.subjectLuminance!)),
      targetNeutralPoint: neutral ?? identityGains(),
      referenceCount: group.length,
    });
    if (id.startsWith('folder:') && !foldersWithEvidence.has(id)) {
      unverifiedFolders.add(id);
      bounds.onFolderAbstain?.(id);
    }
  }

  const backdropTarget = backdropToneTarget(backdropRefs.map(sample => sample.backdropRgb!));
  const adjustments = new Map<string, ImageToneAdjustment>();
  for (const sample of samples) {
    const key = subjectToneGroup(sample, mixed);
    const group = key ? groups.get(key) : null;
    const hasPeerGroup = group?.targetLuminance != null && lightable(sample);
    const unverifiedFolder = hasPeerGroup && key !== null && unverifiedFolders.has(key);
    const matchSubject = hasPeerGroup && !unverifiedFolder;
    const subject = matchSubject
      ? planCorrection(sample.subjectLuminance!, group.targetLuminance!, sample.subjectNeutralPoint ?? null, groupNeutrals.get(key!) ?? null, bounds)
      : { exposureEv: 0, wbGains: identityGains(), identity: true };
    const backdrop = backdropTarget && sample.neutralSource === 'backdrop' && sample.backdropRgb
      ? planBackdropToneCorrection(sample.backdropRgb, backdropTarget, bounds)
      : undefined;
    const notes: string[] = [];
    if (unverifiedFolder) notes.push(TONE_KEPT_FOLDER_UNVERIFIED);
    else if (!matchSubject) notes.push(TONE_KEPT_NO_PEERS);
    if (sample.clippedBackdrop) notes.push(CLIPPED_BACKDROP);
    adjustments.set(sample.id, { id: sample.id, ...subject, regional: true, ...(backdrop ? { backdrop } : {}), notes });
  }
  const comparable = eligible.filter(sample => sample.neutralSource === 'backdrop' && sample.backdropRgb
    || sample.productGroup && sample.includeInSetMedian !== false && lightable(sample));
  return { targetLuminance: null, targetNeutralPoint: identityGains(), referenceCount: 0, groups, backdropTarget, adjustments,
    toneReferences: toneReferenceCounts(samples, comparable) };
}

/**
 * Maps linear-light exposure and white-balance gains onto the non-destructive `exposure` and
 * `color-temperature` adjustment parameters (`vec3(1 + 0.30*t + 0.06*ti, 1 - 0.12*ti, 1 - 0.30*t + 0.06*ti)`).
 */
export function toneAdjustmentToShaderControls(
  adjustment: Pick<ImageToneAdjustment, 'exposureEv' | 'wbGains'>,
): ToneShaderControls {
  const exposureMilliEv = Math.round(clamp(adjustment.exposureEv, -2, 2) * 1000) || 0;
  const srgbGains = normalizeMeanOne([
    Math.max(0.25, adjustment.wbGains[0]) ** (1 / 2.2),
    Math.max(0.25, adjustment.wbGains[1]) ** (1 / 2.2),
    Math.max(0.25, adjustment.wbGains[2]) ** (1 / 2.2),
  ]);
  const temperature = clamp((srgbGains[0] - srgbGains[2]) / 0.6, -1, 1);
  const tint = clamp(((srgbGains[0] + srgbGains[2]) / 2 - srgbGains[1]) / 0.18, -1, 1);
  return {
    exposureMilliEv,
    temperaturePermille: Math.round(temperature * 1000) || 0,
    tintPermille: Math.round(tint * 1000) || 0,
  };
}

/**
 * Builds three 256-entry sRGB8 lookup tables with a C1 monotonic rational highlight shoulder
 * above `HIGHLIGHT_KNEE_Y` so unclipped highlights (`0..254`) never clip to `255`.
 */
export function buildToneChannelLuts(
  adjustment: Pick<ImageToneAdjustment, 'exposureEv' | 'wbGains'>,
): [Uint8Array, Uint8Array, Uint8Array] {
  const exposureScale = 2 ** adjustment.exposureEv;
  return [0, 1, 2].map(channel => {
    const lut = new Uint8Array(256);
    const gain = adjustment.wbGains[channel]! * exposureScale;
    if (Math.abs(gain - 1) < 1e-4) {
      for (let code = 0; code < 256; code += 1) lut[code] = code;
      return lut;
    }
    lut[0] = 0;
    lut[255] = gain >= 1 ? 255 : Math.min(255, encodeLinear(gain));
    if (gain <= 1) {
      for (let code = 1; code < 255; code += 1) {
        lut[code] = Math.min(254, encodeLinear(gain * SRGB8_TO_LINEAR[code]!));
      }
      return lut;
    }
    const x0 = HIGHLIGHT_KNEE_Y / gain;
    const spanX = 1 - x0;
    const spanY = HIGHLIGHT_CEILING_Y - HIGHLIGHT_KNEE_Y;
    const slopeRatio = (gain * spanX) / spanY;
    for (let code = 1; code < 255; code += 1) {
      const x = SRGB8_TO_LINEAR[code]!;
      let y: number;
      if (x <= x0) {
        y = gain * x;
      } else {
        const t = (x - x0) / spanX;
        y = HIGHLIGHT_KNEE_Y + spanY * ((slopeRatio * t) / (1 + (slopeRatio - 1) * t));
      }
      const mapped = Math.min(254, encodeLinear(y));
      lut[code] = Math.max(lut[code - 1]!, mapped);
    }
    return lut;
  }) as [Uint8Array, Uint8Array, Uint8Array];
}

export function applyToneChannelLutsInPlace(
  rgba: Uint8Array,
  luts: readonly [Uint8Array, Uint8Array, Uint8Array],
): void {
  const [lutR, lutG, lutB] = luts;
  for (let p = 0; p < rgba.length; p += 4) {
    rgba[p] = lutR[rgba[p]!]!;
    rgba[p + 1] = lutG[rgba[p + 1]!]!;
    rgba[p + 2] = lutB[rgba[p + 2]!]!;
  }
}

export function toneRegionMasks(
  width: number,
  height: number,
  sweep: StudioSweepField | null,
  adjustment: ImageToneAdjustment,
  subjectAlpha?: Uint8Array | null,
): { subject: Uint8Array | null; backdrop: Uint8Array | null } {
  const subject = adjustment.identity || (!subjectAlpha && !sweep) ? null : new Uint8Array(width * height);
  const backdrop = !sweep || !adjustment.backdrop || adjustment.backdrop.identity ? null : new Uint8Array(width * height);
  if (!subject && !backdrop) return { subject, backdrop };
  const matchedSize = sweep?.width === width && sweep.height === height;
  for (let y = 0; y < height; y += 1) {
    const sy = sweep && !matchedSize ? Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height)) : y;
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const sx = sweep && !matchedSize ? Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width)) : x;
      const si = sweep ? sy * sweep.width + sx : 0;
      const exterior = sweep && (sweep.cleanSweep[si] || (subjectAlpha && sweep.sweepShadow[si]));
      const coverage = subjectAlpha?.[i] ?? (exterior ? 0 : 255);
      if (subject) subject[i] = coverage;
      if (backdrop && exterior) backdrop[i] = 255 - coverage;
    }
  }
  return { subject, backdrop };
}

const BLEND_LUT_STEPS = 16384;
let blendEncodeLut = null as Uint8Array | null;

/** Lazy linear-light to sRGB8 table (16,385 entries); feathered pixels land within 1 LSB of encodeLinear. */
function blendEncodeTable(): Uint8Array {
  if (blendEncodeLut) return blendEncodeLut;
  const lut = new Uint8Array(BLEND_LUT_STEPS + 1);
  for (let i = 0; i <= BLEND_LUT_STEPS; i += 1) lut[i] = encodeLinear(i / BLEND_LUT_STEPS);
  blendEncodeLut = lut;
  return lut;
}

/** Mixes a regional correction with the source using the same linear-light weights as layer masks. */
export function blendToneRegion(
  rgba: Uint8Array,
  mask: Uint8Array,
  corrected: Uint8Array | readonly [Uint8Array, Uint8Array, Uint8Array],
): void {
  const inv255 = 1 / 255;
  const enc = blendEncodeTable();
  const lin = SRGB8_TO_LINEAR;
  const mix = (before: number, after: number, w: number): number => {
    const v = lin[before]! + w * (lin[after]! - lin[before]!);
    return enc[v <= 0 ? 0 : v >= 1 ? BLEND_LUT_STEPS : Math.round(v * BLEND_LUT_STEPS)]!;
  };
  if (corrected instanceof Uint8Array) {
    for (let i = 0; i < mask.length; i += 1) {
      const coverage = mask[i]!;
      if (!coverage) continue;
      const p = i * 4;
      if (coverage === 255) {
        rgba[p] = corrected[p]!;
        rgba[p + 1] = corrected[p + 1]!;
        rgba[p + 2] = corrected[p + 2]!;
        continue;
      }
      const w = coverage * inv255;
      rgba[p] = mix(rgba[p]!, corrected[p]!, w);
      rgba[p + 1] = mix(rgba[p + 1]!, corrected[p + 1]!, w);
      rgba[p + 2] = mix(rgba[p + 2]!, corrected[p + 2]!, w);
    }
    return;
  }
  const lutR = corrected[0];
  const lutG = corrected[1];
  const lutB = corrected[2];
  for (let i = 0; i < mask.length; i += 1) {
    const coverage = mask[i]!;
    if (!coverage) continue;
    const p = i * 4;
    const r = rgba[p]!;
    const g = rgba[p + 1]!;
    const b = rgba[p + 2]!;
    if (coverage === 255) {
      rgba[p] = lutR[r]!;
      rgba[p + 1] = lutG[g]!;
      rgba[p + 2] = lutB[b]!;
      continue;
    }
    const w = coverage * inv255;
    rgba[p] = mix(r, lutR[r]!, w);
    rgba[p + 1] = mix(g, lutG[g]!, w);
    rgba[p + 2] = mix(b, lutB[b]!, w);
  }
}
