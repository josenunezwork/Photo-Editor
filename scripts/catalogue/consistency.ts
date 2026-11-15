import { srgbToLinearChannel, linearToSrgbChannel } from '@/lib/color/color';
import { alphaBoundingBox, planLayout, type LayoutTransform } from '@/lib/marketplace/layout';
import { productBackground, separatePlainProduct } from '@/lib/marketplace/productSeparation';
import { cutoutBorderStatistics, removeEnclosedBackground, preserveAttachedCutoutParts } from '@/lib/marketplace/cutoutDetails';
import { resampleComposite } from '@/lib/marketplace/resample';
import type { DecodedSource } from '../marketplaceBatch/decode';

export interface ConsistencyPolicy { width: number; height: number; margin: number }
export interface Measurement {
  width: number; height: number; aspect: number; megapixels: number;
  background: { rgb: number[]; rms: number; uniformFraction: number; samples: number };
  subject: { box: { x: number; y: number; width: number; height: number }; fill: number; centre: number[]; margins: number[] } | null;
  neutralReference: boolean; whiteBalance: number[] | null; exposure: number | null;
  separation: string; reasons: string[];
  exposureBasis?: 'subject' | 'frame';
}
export interface SetTarget { exposure: number | null; whiteBalance: number[] | null; images: number; frameExposure?: number | null; frameImages?: number }
export interface Finding { metric: string; measured: number | number[] | null; target: number | number[] | null; tolerance: number; reason?: string }
const linear = Float64Array.from({ length: 256 }, (_, i) => srgbToLinearChannel(i / 255));
export const median = (values: number[]): number => { const s = [...values].sort((a, b) => a - b); return s.length ? (s[Math.floor((s.length - 1) / 2)]! + s[Math.floor(s.length / 2)]!) / 2 : 0; };
export function validatePolicy(policy: ConsistencyPolicy): void {
  if (!Number.isSafeInteger(policy.width) || !Number.isSafeInteger(policy.height) || policy.width < 16 || policy.height < 16 || policy.width > 4000 || policy.height > 4000 || policy.width * policy.height > 8_000_000 || !Number.isFinite(policy.margin) || policy.margin < 0.025 || policy.margin > 0.4) throw new Error('Target must be 16–4000 px, at most 8 MP, with margin 0.025–0.4');
}
export function cutout(source: DecodedSource) {
  if (source.alphaInput) return { alpha: Uint8Array.from({ length: source.width * source.height }, (_, i) => source.rgba[i * 4 + 3]!), foreground: source.rgba, reasons: [] as string[], route: 'source-alpha', usable: true };
  const separated = separatePlainProduct(source, 'auto', 'preserve');
  if (!separated) return { alpha: new Uint8Array(source.width * source.height).fill(255), foreground: source.rgba, reasons: ['textured-background'], route: 'unavailable', usable: false, boundsUsable: false };
  const usable = !separated.evidence.framePreserved && separated.evidence.retainedComponents === 1 && !separated.evidence.reasons.some(reason => ['thin-parts', 'shadow-or-reflective-subject', 'edge-colour-not-a-background-mixture'].includes(reason));
  let alpha = separated.alpha;
  if (usable) {
    const raster = { width: source.width, height: source.height, data: source.rgba };
    alpha = preserveAttachedCutoutParts(raster, alpha);
    const statistics = cutoutBorderStatistics(raster);
    if (statistics) {
      const detailed = Float32Array.from(alpha, value => value / 255);
      removeEnclosedBackground(raster, detailed, statistics);
      alpha = Uint8Array.from(detailed, value => Math.round(value * 255));
    }
  }
  return { ...separated, alpha, reasons: [...separated.evidence.reasons], route: 'marketplace-plain-background-details', usable, boundsUsable: !separated.evidence.framePreserved };
}
export function measure(source: DecodedSource, matte = cutout(source)): Measurement {
  const bg = productBackground(source);
  const box = (matte.usable || ('boundsUsable' in matte && matte.boundsUsable)) ? alphaBoundingBox(matte.alpha, source, 128) : null;
  const neutralReference = !source.alphaInput && bg.plain && Math.min(...bg.rgb) >= 160 && Math.max(...bg.rgb) - Math.min(...bg.rgb) <= 30;
  const neutral = bg.rgb.map(v => linear[v]!);
  const grey = neutral.reduce((s, v) => s + v, 0) / 3;
  const gains = neutral.map(v => grey / Math.max(v, 0.001));
  let squared = 0, count = 0;
  const luminance: number[] = [];
  const stride = Math.max(1, Math.ceil(source.width * source.height / 65536));
  for (let i = 0; i < source.width * source.height; i += stride) {
    if (!source.alphaInput && (box ? matte.alpha[i]! < 8 : (i < source.width || i >= source.width * (source.height - 1) || i % source.width === 0 || i % source.width === source.width - 1))) {
      for (let c = 0; c < 3; c++) squared += (source.rgba[i * 4 + c]! - bg.rgb[c]!) ** 2;
      count++;
    }
    if (box ? matte.alpha[i]! >= 250 : source.rgba[i * 4 + 3]! >= 250) {
      const l = 0.2126 * linear[source.rgba[i * 4]!]! * (neutralReference ? gains[0]! : 1) + 0.7152 * linear[source.rgba[i * 4 + 1]!]! * (neutralReference ? gains[1]! : 1) + 0.0722 * linear[source.rgba[i * 4 + 2]!]! * (neutralReference ? gains[2]! : 1);
      if (l > 0.001 && l < 0.98) luminance.push(l);
    }
  }
  return { width: source.width, height: source.height, aspect: source.width / source.height, megapixels: source.width * source.height / 1e6,
    background: { rgb: bg.rgb, rms: count ? Math.sqrt(squared / (count * 3)) : 0, uniformFraction: bg.uniformFraction, samples: count },
    subject: box ? { box, fill: Math.max(box.width / source.width, box.height / source.height), centre: [(box.x + box.width / 2) / source.width, (box.y + box.height / 2) / source.height], margins: [box.x / source.width, box.y / source.height, (source.width - box.x - box.width) / source.width, (source.height - box.y - box.height) / source.height] } : null,
    neutralReference, whiteBalance: neutralReference ? [Math.log2(neutral[0]! / neutral[1]!), Math.log2(neutral[2]! / neutral[1]!)] : null,
    exposure: luminance.length >= 16 ? Math.log2(median(luminance)) : null,
    exposureBasis: box ? 'subject' : 'frame',
    separation: matte.usable && box ? matte.route : 'review-required', reasons: matte.reasons };
}
export function setTarget(items: Measurement[]): SetTarget {
  const exposures = items.flatMap(m => m.exposure === null || m.exposureBasis === 'frame' ? [] : [m.exposure]);
  const frame = items.flatMap(m => m.exposureBasis === 'frame' && m.exposure !== null ? [m.exposure] : []);
  const wb = items.flatMap(m => m.whiteBalance ? [m.whiteBalance] : []);
  return { exposure: exposures.length ? median(exposures) : null, whiteBalance: wb.length ? [median(wb.map(v => v[0]!)), median(wb.map(v => v[1]!))] : null, images: exposures.length, frameExposure: frame.length ? median(frame) : null, frameImages: frame.length };
}
export function findings(m: Measurement, target: SetTarget, policy: ConsistencyPolicy): Finding[] {
  const flags: Finding[] = [];
  const add = (metric: string, measured: Finding['measured'], desired: Finding['target'], tolerance: number, bad: boolean) => { if (bad) flags.push({ metric, measured, target: desired, tolerance }); };
  add('background-colour', m.background.rgb, [255, 255, 255], 3, m.background.samples > 0 && m.background.rgb.some(v => Math.abs(v - 255) > 3));
  add('background-evenness', m.background.rms, 0, 4, m.background.samples > 0 && m.background.rms > 4);
  add('aspect', m.aspect, policy.width / policy.height, 0.01, Math.abs(m.aspect / (policy.width / policy.height) - 1) > 0.01);
  add('pixel-size', [m.width, m.height], [policy.width, policy.height], 0, m.width !== policy.width || m.height !== policy.height);
  if (m.subject) {
    add('subject-fill', m.subject.fill, 1 - 2 * policy.margin, 0.04, Math.abs(m.subject.fill - (1 - 2 * policy.margin)) > 0.04);
    add('subject-position', m.subject.centre, [0.5, 0.5], 0.025, m.subject.centre.some(v => Math.abs(v - 0.5) > 0.025));
  } else flags.push({ metric: 'subject-unmeasurable', measured: null, target: null, tolerance: 0, reason: m.reasons.join('; ') });
  if (m.whiteBalance && target.whiteBalance) add('white-balance-against-set', m.whiteBalance, target.whiteBalance, 0.04, m.whiteBalance.some((v, i) => Math.abs(v - target.whiteBalance![i]!) > 0.04));
  else flags.push({ metric: 'white-balance-unmeasurable', measured: null, target: null, tolerance: 0, reason: 'No near-neutral pale background reference; product colour is not a grey card' });
  if (m.whiteBalance) add('neutral-cast', m.whiteBalance, [0, 0], 0.04, m.whiteBalance.some(v => Math.abs(v) > 0.04));
  const exposureTarget = m.exposureBasis === 'frame' ? target.frameExposure ?? null : target.exposure;
  if (m.exposure !== null && exposureTarget !== null) add('exposure-against-set', m.exposure, exposureTarget, 0.2, Math.abs(m.exposure - exposureTarget) > 0.2);
  else flags.push({ metric: 'exposure-unmeasurable', measured: null, target: null, tolerance: 0 });
  return flags;
}
export interface CorrectionGrade {
  confidence: 'high' | 'medium' | 'low' | 'unavailable';
  applied: boolean;
  reason: string;
}
export function correct(source: DecodedSource, target: SetTarget, policy: ConsistencyPolicy, matte = cutout(source), measurement = measure(source, matte)) {
  validatePolicy(policy);
  const full = matte.usable && measurement.subject !== null;
  const frame = measurement.exposureBasis === 'frame';
  const exposureTarget = frame ? target.frameExposure ?? null : target.exposure;
  const exposureImages = frame ? target.frameImages ?? 0 : target.images;
  const balance = measurement.neutralReference && target.whiteBalance !== null;
  const bg = measurement.background.rgb.map(v => linear[v]!);
  const desired = balance ? [2 ** target.whiteBalance![0]!, 1, 2 ** target.whiteBalance![1]!] : [1, 1, 1];
  const normalizer = bg.reduce((sum, v) => sum + v, 0) / desired.reduce((sum, v) => sum + v, 0);
  const gains = balance ? bg.map((v, c) => desired[c]! * normalizer / v) : [1, 1, 1];
  const exposureAvailable = exposureImages >= 2 && measurement.exposure !== null && exposureTarget !== null;
  const requestedEv = exposureAvailable ? exposureTarget - measurement.exposure! : 0;
  const limit = frame ? 0.25 : 0.5;
  const exposureEv = Math.max(-limit, Math.min(limit, requestedEv));
  const alpha = full ? matte.alpha : Uint8Array.from({ length: source.width * source.height }, (_, i) => source.rgba[i * 4 + 3]!);
  const foreground = (full ? matte.foreground : source.rgba).slice();
  const protectBackground = !full && measurement.neutralReference;
  const exposureFactor = 2 ** exposureEv;
  let clippedChannels = 0;
  for (let i = 0; i < source.width * source.height; i++) {
    if (!alpha[i]) continue;
    // Partial tone matching preserves the measured backdrop without depending on an uncertain edge mask.
    let distance = 0;
    if (protectBackground) for (let c = 0; c < 3; c++) distance = Math.max(distance, Math.abs(source.rgba[i * 4 + c]! - measurement.background.rgb[c]!));
    const weight = protectBackground ? Math.max(0, Math.min(1, (distance - 12) / 36)) : 1;
    let smoothWeight = weight * weight * (3 - 2 * weight);
    if (!full) {
      // Even a textured frame can contain a white sweep; preserve neutral highlights when no backdrop is admitted.
      const minimum = Math.min(linear[source.rgba[i * 4]!]!, linear[source.rgba[i * 4 + 1]!]!, linear[source.rgba[i * 4 + 2]!]!);
      const highlight = Math.max(0, Math.min(1, (minimum - 0.75) / 0.25));
      smoothWeight *= 1 - highlight * highlight * (3 - 2 * highlight);
    }
    const factor = 1 + (exposureFactor - 1) * smoothWeight;
    for (let c = 0; c < 3; c++) {
      const value = linear[foreground[i * 4 + c]!]! * gains[c]! * factor;
      if (value > 1) clippedChannels++;
      foreground[i * 4 + c] = Math.round(linearToSrgbChannel(Math.min(1, value)) * 255);
    }
  }
  const box = measurement.subject?.box ?? { x: 0, y: 0, width: source.width, height: source.height };
  let transform = planLayout(box, source, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: measurement.subject ? 1 - 2 * policy.margin : 1 }, exportCanvas: { width: policy.width, height: policy.height } });
  let cropped = full;
  if (!full) {
    // A retained photograph can crop only when the entire measured box and margin fit inside its frame.
    const cover = Math.max(policy.width / source.width, policy.height / source.height);
    cropped = measurement.subject !== null && transform.scale >= cover;
    if (cropped) {
      const translateX = Math.max(policy.width - source.width * transform.scale, Math.min(0, transform.translateX));
      const translateY = Math.max(policy.height - source.height * transform.scale, Math.min(0, transform.translateY));
      transform = { ...transform, translateX, translateY, placedBox: { left: box.x * transform.scale + translateX, top: box.y * transform.scale + translateY, right: (box.x + box.width) * transform.scale + translateX, bottom: (box.y + box.height) * transform.scale + translateY } };
    } else transform = planLayout({ x: 0, y: 0, width: source.width, height: source.height }, source, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: 1 }, exportCanvas: { width: policy.width, height: policy.height } });
  }
  const grades: Record<'background' | 'framing' | 'whiteBalance' | 'exposure' | 'size', CorrectionGrade> = {
    background: { confidence: full ? 'high' : 'unavailable', applied: full, reason: full ? 'Admitted source alpha or plain-background cutout with local detail recovery' : 'Original background retained: ' + (measurement.reasons.join('; ') || 'cutout not admitted') },
    framing: { confidence: full ? 'high' : measurement.subject ? 'medium' : 'unavailable', applied: cropped, reason: full ? 'Centred cutout at target margin' : cropped ? 'Subject bounds support a crop; original edges and background retained' : 'Full frame fitted without cropping; subject bounds or safe crop unavailable' },
    whiteBalance: { confidence: balance ? 'medium' : 'unavailable', applied: balance, reason: balance ? 'Pale neutral reference matched to product-set median in linear light' : 'White balance unchanged: no neutral source or set reference' },
    exposure: { confidence: exposureAvailable ? frame ? 'low' : full ? 'medium' : 'low' : 'unavailable', applied: exposureAvailable, reason: exposureAvailable ? (frame ? 'Full-frame luminance matched only to other full frames; bounded to 0.25 EV with neutral highlights protected' : 'Subject luminance matched to product-set median; bounded to 0.5 EV' + (protectBackground ? '; pixels near the measured neutral backdrop protected' : '')) : 'Exposure unchanged: fewer than two comparable measured images' },
    size: { confidence: 'high', applied: true, reason: 'Exact target dimensions; aspect preserved with measured plain-background padding, otherwise white padding' },
  };
  const withheld = Object.values(grades).filter(grade => !grade.applied).map(grade => grade.reason);
  if (Math.abs(requestedEv) > limit) withheld.push('Exposure match limited to ' + limit + ' EV');
  const empty = !alpha.some(value => value > 0);
  const status = empty ? 'skipped' : full && withheld.length === 0 ? 'corrected-fully' : 'corrected-partly';
  if (empty) {
    withheld.push('No visible pixels in source alpha');
    for (const grade of Object.values(grades)) { grade.applied = false; grade.confidence = 'unavailable'; grade.reason = 'Skipped: no visible pixels in source alpha'; }
  }
  const image = empty ? null : resampleComposite({ foreground: { ...source, data: foreground }, alpha: Float32Array.from(alpha, v => v / 255), transform });
  const padding = !full && measurement.background.uniformFraction >= 0.85
    ? bg.map((value, c) => Math.round(linearToSrgbChannel(Math.min(1, value * gains[c]!)) * 255)) : [255, 255, 255];
  if (image && !full) {
    for (let i = 0; i < image.alpha.length; i++) if (image.alpha[i] === 0) {
      for (let c = 0; c < 3; c++) image.rgba[i * 4 + c] = padding[c]!;
    }
  }
  return { image, status, grades, operations: { background: full ? '#ffffff' : 'source-preserved', paddingRgb: padding, whiteBalanceLinearGains: gains, requestedExposureEv: requestedEv, exposureEv, exposureHighlightProtection: full ? null : { fromLinear: 0.75, toLinear: 1, criterion: 'minimum-channel', interpolation: 'smoothstep' }, exposureBackgroundProtection: protectBackground ? { unchangedDistance: 12, fullCorrectionDistance: 48, interpolation: 'smoothstep' } : null, clippedChannels, transform, sourceBox: box, separation: measurement.separation, mode: full ? 'cutout' : measurement.subject ? 'bounds-and-tone' : 'tone-and-size-only' }, withheld };
}
export function thumbnail(source: { width: number; height: number; rgba: Uint8Array }): Uint8Array {
  const scale = Math.min(240 / source.width, 180 / source.height, 1);
  const canvas = { width: Math.max(1, Math.round(source.width * scale)), height: Math.max(1, Math.round(source.height * scale)) };
  const transform: LayoutTransform = { scale, translateX: 0, translateY: 0, canvas, mode: 'centre', placedBox: { left: 0, top: 0, right: canvas.width, bottom: canvas.height } };
  return resampleComposite({ foreground: { ...source, data: source.rgba }, alpha: Float32Array.from({ length: source.width * source.height }, (_, i) => source.rgba[i * 4 + 3]! / 255), transform }).rgba;
}

export function summarizeMeasurements(items: Measurement[]) {
  const background = items.filter(m => m.background.samples > 0), subject = items.flatMap(m => m.subject ? [m.subject] : []);
  const range = (values: number[]) => values.length ? [Math.min(...values), Math.max(...values)] : null;
  const vector = (values: number[][], count: number) => values.length ? Array.from({ length: count }, (_, c) => median(values.map(v => v[c]!))) : null;
  return {
    measuredImages: items.length,
    backgroundRgbMedian: vector(background.map(m => m.background.rgb), 3),
    backgroundRmsMedian: background.length ? median(background.map(m => m.background.rms)) : null,
    backgroundRmsRange: range(background.map(m => m.background.rms)),
    subjectFillMedian: subject.length ? median(subject.map(s => s.fill)) : null,
    subjectFillRange: range(subject.map(s => s.fill)),
    subjectCentreMedian: vector(subject.map(s => s.centre), 2),
    subjectMarginsMedian: vector(subject.map(s => s.margins), 4),
    aspectMedian: items.length ? median(items.map(m => m.aspect)) : null,
    aspectRange: range(items.map(m => m.aspect)),
    pixelSizes: [...new Set(items.map(m => m.width + 'x' + m.height))].sort(),
    exposureRange: range(items.flatMap(m => m.exposure === null ? [] : [m.exposure])),
    whiteBalanceMedian: setTarget(items).whiteBalance,
  };
}
