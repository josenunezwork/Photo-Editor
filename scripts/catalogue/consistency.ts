import { srgbToLinearChannel, linearToSrgbChannel } from '@/lib/color/color';
import { alphaBoundingBox, planLayout, type LayoutTransform } from '@/lib/marketplace/layout';
import { productBackground, separatePlainProduct } from '@/lib/marketplace/productSeparation';
import { resampleComposite } from '@/lib/marketplace/resample';
import type { DecodedSource } from '../marketplaceBatch/decode';

export interface ConsistencyPolicy { width: number; height: number; margin: number }
export interface Measurement {
  width: number; height: number; aspect: number; megapixels: number;
  background: { rgb: number[]; rms: number; uniformFraction: number; samples: number };
  subject: { box: { x: number; y: number; width: number; height: number }; fill: number; centre: number[]; margins: number[] } | null;
  neutralReference: boolean; whiteBalance: number[] | null; exposure: number | null;
  separation: string; reasons: string[];
}
export interface SetTarget { exposure: number | null; whiteBalance: number[] | null; images: number }
export interface Finding { metric: string; measured: number | number[] | null; target: number | number[] | null; tolerance: number; reason?: string }
const linear = Float64Array.from({ length: 256 }, (_, i) => srgbToLinearChannel(i / 255));
export const median = (values: number[]): number => { const s = [...values].sort((a, b) => a - b); return s.length ? (s[Math.floor((s.length - 1) / 2)]! + s[Math.floor(s.length / 2)]!) / 2 : 0; };
export function validatePolicy(policy: ConsistencyPolicy): void {
  if (!Number.isSafeInteger(policy.width) || !Number.isSafeInteger(policy.height) || policy.width < 16 || policy.height < 16 || policy.width > 4000 || policy.height > 4000 || policy.width * policy.height > 8_000_000 || !Number.isFinite(policy.margin) || policy.margin < 0.025 || policy.margin > 0.4) throw new Error('Target must be 16–4000 px, at most 8 MP, with margin 0.025–0.4');
}
export function cutout(source: DecodedSource) {
  if (source.alphaInput) return { alpha: Uint8Array.from({ length: source.width * source.height }, (_, i) => source.rgba[i * 4 + 3]!), foreground: source.rgba, reasons: [] as string[], route: 'source-alpha', usable: true };
  // Preserving enclosed pale details avoids treating lettering as background holes.
  const separated = separatePlainProduct(source, 'auto', 'preserve');
  return separated ? { ...separated, reasons: [...separated.evidence.reasons], route: 'marketplace-plain-background', usable: !separated.evidence.framePreserved && separated.evidence.retainedComponents === 1 && !separated.evidence.reasons.some(reason => ['thin-parts', 'shadow-or-reflective-subject', 'edge-colour-not-a-background-mixture'].includes(reason)) }
    : { alpha: new Uint8Array(source.width * source.height).fill(255), foreground: source.rgba, reasons: ['textured-background'], route: 'unavailable', usable: false };
}
export function measure(source: DecodedSource, matte = cutout(source)): Measurement {
  const bg = productBackground(source);
  const box = matte.usable ? alphaBoundingBox(matte.alpha, source, 128) : null;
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
    if (box && matte.alpha[i]! >= 250) {
      const l = 0.2126 * linear[source.rgba[i * 4]!]! * (neutralReference ? gains[0]! : 1) + 0.7152 * linear[source.rgba[i * 4 + 1]!]! * (neutralReference ? gains[1]! : 1) + 0.0722 * linear[source.rgba[i * 4 + 2]!]! * (neutralReference ? gains[2]! : 1);
      if (l > 0.001 && l < 0.98) luminance.push(l);
    }
  }
  return { width: source.width, height: source.height, aspect: source.width / source.height, megapixels: source.width * source.height / 1e6,
    background: { rgb: bg.rgb, rms: count ? Math.sqrt(squared / (count * 3)) : 0, uniformFraction: bg.uniformFraction, samples: count },
    subject: box ? { box, fill: Math.max(box.width / source.width, box.height / source.height), centre: [(box.x + box.width / 2) / source.width, (box.y + box.height / 2) / source.height], margins: [box.x / source.width, box.y / source.height, (source.width - box.x - box.width) / source.width, (source.height - box.y - box.height) / source.height] } : null,
    neutralReference, whiteBalance: neutralReference ? [Math.log2(neutral[0]! / neutral[1]!), Math.log2(neutral[2]! / neutral[1]!)] : null,
    exposure: luminance.length >= 16 ? Math.log2(median(luminance)) : null,
    separation: box ? matte.route : 'review-required', reasons: matte.reasons };
}
export function setTarget(items: Measurement[]): SetTarget {
  const exposures = items.flatMap(m => m.exposure === null ? [] : [m.exposure]);
  const wb = items.flatMap(m => m.whiteBalance ? [m.whiteBalance] : []);
  return { exposure: exposures.length ? median(exposures) : null, whiteBalance: wb.length ? [median(wb.map(v => v[0]!)), median(wb.map(v => v[1]!))] : null, images: exposures.length };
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
  if (m.exposure !== null && target.exposure !== null) add('exposure-against-set', m.exposure, target.exposure, 0.2, Math.abs(m.exposure - target.exposure) > 0.2);
  else flags.push({ metric: 'exposure-unmeasurable', measured: null, target: null, tolerance: 0 });
  return flags;
}
export function correct(source: DecodedSource, target: SetTarget, policy: ConsistencyPolicy, matte = cutout(source), measurement = measure(source, matte)) {
  validatePolicy(policy);
  if (!measurement.subject) return { image: null, operations: null, withheld: ['Uncertain cutout: geometry, background and tone withheld', ...measurement.reasons] };
  const bg = measurement.background.rgb.map(v => linear[v]!);
  const grey = bg.reduce((sum, v) => sum + v, 0) / 3;
  const gains = measurement.neutralReference ? bg.map(v => grey / v) : [1, 1, 1];
  const requestedEv = target.images >= 2 && measurement.exposure !== null && target.exposure !== null ? target.exposure - measurement.exposure : 0;
  const exposureEv = Math.max(-0.5, Math.min(0.5, requestedEv));
  const foreground = matte.foreground.slice();
  let clippedChannels = 0;
  for (let i = 0; i < source.width * source.height; i++) {
    if (!matte.alpha[i]) continue;
    for (let c = 0; c < 3; c++) {
      const value = linear[foreground[i * 4 + c]!]! * gains[c]! * 2 ** exposureEv;
      if (value > 1) clippedChannels++;
      foreground[i * 4 + c] = Math.round(linearToSrgbChannel(Math.min(1, value)) * 255);
    }
  }
  const transform = planLayout(measurement.subject.box, source, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: 1 - 2 * policy.margin }, exportCanvas: { width: policy.width, height: policy.height } });
  const image = resampleComposite({ foreground: { ...source, data: foreground }, alpha: Float32Array.from(matte.alpha, v => v / 255), transform });
  const withheld = measurement.neutralReference ? [] : ['White balance unchanged: no neutral reference'];
  if (Math.abs(requestedEv) > 0.5) withheld.push('Exposure match limited to 0.5 EV');
  if (target.images < 2) withheld.push('Exposure unchanged: fewer than two measured images');
  return { image, operations: { background: '#ffffff', whiteBalanceLinearGains: gains, requestedExposureEv: requestedEv, exposureEv, clippedChannels, transform, sourceBox: measurement.subject.box, separation: measurement.separation }, withheld };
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
