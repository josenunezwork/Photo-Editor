import { isRecord } from '@/lib/guards';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { autoCorrection, type PhotoStatistics } from './photoStatistics';

const keys = ['exposure', 'contrast', 'whiteBalance', 'shadowsHighlights', 'vibrance'] as const;
export type ToneCorrection = typeof keys[number];
type Triple = readonly [number, number, number];
export interface TonePolicy {
  readonly allowed: Readonly<Record<ToneCorrection, boolean>>;
  /** Maximum absolute adjustment, in milli-EV or permille as appropriate. */
  readonly caps: Readonly<Record<ToneCorrection, number>>;
  readonly target: Readonly<{ exposure: number; whiteBalance: 'neutral' | 'keep-cast'; whitePoint?: Triple; backdrop?: Readonly<{ region: Readonly<{ x: number; y: number; width: number; height: number }>; target: Triple }> }>;
  readonly holdIfUncertain: boolean;
}
export interface ToneReport {
  readonly before: PhotoStatistics;
  readonly backdropBefore: PhotoStatistics | null;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
  readonly skipped: readonly Readonly<{ correction: ToneCorrection; reason: string }>[];
  readonly uncertain: boolean;
  readonly held: boolean;
}
const exact = (x: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean =>
  required.every(k => Object.hasOwn(x, k)) && Object.keys(x).every(k => required.includes(k) || optional.includes(k));
const triple = (x: unknown): x is Triple => Array.isArray(x) && x.length === 3 && x.every(v => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1);

/** Strict JSON admission: every correction and limit must be an explicit choice. */
export function parseTonePolicy(value: unknown): TonePolicy | null {
  if (!isRecord(value) || !exact(value, ['allowed', 'caps', 'target', 'holdIfUncertain']) || !isRecord(value.allowed) || !isRecord(value.caps) || !isRecord(value.target)) return null;
  const { allowed, caps, target } = value;
  if (!exact(allowed, keys) || !exact(caps, keys) || !exact(target, ['exposure', 'whiteBalance'], ['whitePoint', 'backdrop']) ||
    !keys.every(k => typeof allowed[k] === 'boolean' && typeof caps[k] === 'number' && Number.isInteger(caps[k]) && caps[k] >= 0 && caps[k] <= 1000) ||
    typeof value.holdIfUncertain !== 'boolean' || typeof target.exposure !== 'number' || !Number.isFinite(target.exposure) || target.exposure < 0.01 || target.exposure > 1 ||
    (target.whiteBalance !== 'neutral' && target.whiteBalance !== 'keep-cast') ||
    (target.whitePoint !== undefined && !triple(target.whitePoint))) return null;
  if (target.backdrop !== undefined) {
    const b = target.backdrop;
    if (!isRecord(b) || !exact(b, ['region', 'target']) || !triple(b.target) || !isRecord(b.region) || !exact(b.region, ['x', 'y', 'width', 'height'])) return null;
    const { x, y, width, height } = b.region;
    if (![x, y, width, height].every(v => typeof v === 'number' && Number.isFinite(v)) || typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number' || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1 || y + height > 1) return null;
  }
  return value as unknown as TonePolicy;
}
const clamp = (v: number, cap: number): number => Math.max(-cap, Math.min(cap, v));
const linear = (v: number): number => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const srgb = (v: number): number => v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
const normalized = (v: Triple): Triple => { const mean = (v[0] + v[1] + v[2]) / 3; return [v[0] / mean, v[1] / mean, v[2] / mean]; };
const validStats = (s: PhotoStatistics): boolean => Number.isInteger(s.sampleCount) && s.sampleCount > 0 && Number.isInteger(s.neutralCount) && s.neutralCount >= 0 && s.neutralCount <= s.sampleCount &&
  [s.medianLuminance, s.lowLuminance, s.highLuminance, s.highlightChannel, s.medianSaturation, s.colourfulFraction, ...s.neutralMean].every(v => Number.isFinite(v) && v >= 0 && v <= 1);

/** Produces inert native operation values from the same statistics used by Ask. */
export function planToneCorrection(stats: PhotoStatistics, policy: TonePolicy, backdropStatistics?: PhotoStatistics | null): ToneReport {
  if (!parseTonePolicy(policy)) throw new Error('Invalid tone policy');
  const operations: CreativeAssignmentOperationValueV1[] = [];
  const skipped: { correction: ToneCorrection; reason: string }[] = [];
  const valid = validStats(stats);
  const neutralEvidence = stats.neutralCount >= Math.max(8, stats.sampleCount * 0.15);
  const colourful = stats.colourfulFraction >= 0.25 || stats.medianSaturation >= 0.45;
  const clippedWhite = !!backdropStatistics && validStats(backdropStatistics) && backdropStatistics.sampleCount >= 8 && backdropStatistics.lowLuminance >= .9 && backdropStatistics.medianSaturation <= .015;
  const backdropEvidence = !!backdropStatistics && validStats(backdropStatistics) && ((backdropStatistics.neutralCount >= 8 && triple(backdropStatistics.neutralMean)) || clippedWhite);
  const uncertain = !valid || stats.sampleCount < 32 || (policy.allowed.whiteBalance && policy.caps.whiteBalance > 0 && policy.target.whiteBalance === 'neutral' && (policy.target.backdrop ? !backdropEvidence : !neutralEvidence || colourful));
  const base = valid ? autoCorrection(stats) : [];
  const find = (kind: CreativeAssignmentOperationValueV1['kind']) => base.find(op => op.kind === kind);
  const reject = (correction: ToneCorrection, reason: string) => skipped.push({ correction, reason });
  const shadowsApplied = policy.allowed.shadowsHighlights && policy.caps.shadowsHighlights > 0 && !!find('shadows-highlights');
  for (const correction of keys) {
    if (!policy.allowed[correction]) { reject(correction, 'disabled'); continue; }
    if (!policy.caps[correction]) { reject(correction, 'zero-cap'); continue; }
    if (!valid || (uncertain && policy.holdIfUncertain)) { reject(correction, 'uncertain'); continue; }
    if (correction === 'exposure') {
      if (policy.target.backdrop && !backdropEvidence) { reject(correction, 'insufficient-backdrop-evidence'); continue; }
      if (shadowsApplied) { reject(correction, 'shadows-highlights-preferred'); continue; }
      const mid = policy.target.backdrop && backdropEvidence ? backdropStatistics!.medianLuminance : stats.medianLuminance;
      const target = policy.target.backdrop && backdropEvidence ? policy.target.backdrop.target.reduce((sum, value, i) => sum + linear(value) * [0.2126, 0.7152, 0.0722][i]!, 0) : policy.target.exposure;
      if (mid <= 0) { reject(correction, 'no-midtone'); continue; }
      const ceiling = stats.highlightChannel > 0 ? -Math.log2(linear(stats.highlightChannel)) : 1;
      const requested = Math.log2(target / mid);
      const wanted = Math.min(requested, ceiling);
      const amount = Math.trunc(clamp(wanted * 1000, policy.caps.exposure));
      if (Math.abs(amount) >= 80) {
        operations.push({ kind: 'exposure', exposureMilliEv: amount });
        if (Math.abs(requested * 1000 - amount) > 1) reject(correction, 'target-limited');
      } else reject(correction, Math.abs(requested * 1000) >= 80 ? 'target-limited' : 'within-tolerance');
    } else if (correction === 'contrast') {
      const exposure = operations.find(op => op.kind === 'exposure');
      const gain = 2 ** ((exposure?.kind === 'exposure' ? exposure.exposureMilliEv : 0) / 1000);
      const range = srgb(stats.highLuminance * gain) - srgb(stats.lowLuminance * gain);
      const mid = srgb(stats.medianLuminance * gain);
      const head = srgb(linear(stats.highlightChannel) * gain);
      const safeSlope = head > .5 ? .5 / Math.max(.001, head - .5) : 2;
      const slope = Math.min(.7 / range, safeSlope);
      const contrast = Math.floor(Math.max(0, Math.min(.18, 4 * Math.atan(slope) / Math.PI - 1)) * 1000);
      if (!shadowsApplied && range > .04 && range < .6 && mid >= .4 && mid <= .7 && contrast >= 30) operations.push({ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: Math.min(contrast, policy.caps.contrast) });
      else reject(correction, 'not-indicated');
    } else if (correction === 'whiteBalance') {
      if (policy.target.whiteBalance === 'keep-cast') { reject(correction, 'keep-cast'); continue; }
      if (colourful) { reject(correction, 'strong-colour'); continue; }
      if (policy.target.backdrop ? !backdropEvidence : !neutralEvidence) { reject(correction, 'insufficient-neutral-evidence'); continue; }
      const source = policy.target.backdrop ? (clippedWhite ? [1, 1, 1] as const : backdropStatistics!.neutralMean) : stats.neutralMean;
      const target = policy.target.backdrop?.target ?? policy.target.whitePoint ?? [1, 1, 1];
      if (!triple(source)) { reject(correction, 'insufficient-neutral-evidence'); continue; }
      const [r, g, b] = normalized(source), [tr, tg, tb] = normalized(target);
      const dr = r / tr, dg = g / tg, db = b / tb, rb = (dr + db) / 2;
      const temperature = Math.round(clamp((db - dr) / (0.3 * (dr + db)) * 500, Math.min(300, policy.caps.whiteBalance)));
      const tint = Math.round(clamp((dg - rb) / (0.12 * dg + 0.06 * rb) * 500, Math.min(150, policy.caps.whiteBalance)));
      const t = Math.abs(temperature) >= 25 ? temperature : 0, i = Math.abs(tint) >= 25 ? tint : 0;
      if (t || i) operations.push({ kind: 'temperature', temperaturePermille: t, tintPermille: i }); else reject(correction, 'within-tolerance');
    } else {
      const kind = correction === 'shadowsHighlights' ? 'shadows-highlights' : 'vibrance';
      const op = find(kind);
      const cap = policy.caps[correction];
      if (op?.kind === 'shadows-highlights') operations.push({ ...op, shadowsPermille: clamp(op.shadowsPermille, cap), highlightsPermille: clamp(op.highlightsPermille, cap) });
      else if (op?.kind === 'vibrance') operations.push({ ...op, vibrancePermille: clamp(op.vibrancePermille, cap) });
      else reject(correction, 'not-indicated');
    }
  }
  return { before: stats, backdropBefore: backdropStatistics ?? null, operations, skipped, uncertain, held: !valid || (uncertain && policy.holdIfUncertain) };
}

const median = (values: readonly number[]): number => { const s = [...values].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
/** Shared targets are descriptive medians; outliers are flagged and receive no forced correction. */
export function proposeCatalogueTone(statistics: readonly PhotoStatistics[], policy: TonePolicy, backdropStatistics?: readonly (PhotoStatistics | null)[]): { policy: TonePolicy; images: readonly (ToneReport & { outlier: boolean })[]; mixedLighting: boolean } {
  if (!parseTonePolicy(policy)) throw new Error('Invalid tone policy');
  if (!statistics.length || statistics.some(s => !validStats(s))) throw new Error('Catalogue statistics must be nonempty and valid');
  const exposure = median(statistics.map(s => s.medianLuminance));
  const eligible = statistics.filter(s => s.neutralCount >= Math.max(8, s.sampleCount * 0.15) && ! (s.colourfulFraction >= 0.25 || s.medianSaturation >= 0.45) && triple(s.neutralMean));
  const points = eligible.map(s => normalized(s.neutralMean));
  const whitePoint: Triple | undefined = points.length ? [median(points.map(p => p[0])), median(points.map(p => p[1])), median(points.map(p => p[2]))] : undefined;
  const distances = statistics.map(s => Math.abs(Math.log2(Math.max(s.medianLuminance, 0.0001) / Math.max(exposure, 0.0001))));
  const center = median(distances), mad = median(distances.map(x => Math.abs(x - center)));
  const colorDistances = statistics.map(s => whitePoint && triple(s.neutralMean) ? Math.max(...normalized(s.neutralMean).map((v, i) => Math.abs(v - whitePoint[i]!))) : 0);
  const colorCenter = median(colorDistances), colorMad = median(colorDistances.map(x => Math.abs(x - colorCenter)));
  const shared: TonePolicy = { ...policy, target: { ...policy.target, exposure: Math.max(0.01, exposure), ...(whitePoint ? { whitePoint: whitePoint.map(v => v / Math.max(...whitePoint)) as unknown as Triple } : {}) } };
  const images = statistics.map((s, i) => {
    const outlier = distances[i]! > Math.max(0.5, center + 3 * mad) || colorDistances[i]! > Math.max(0.12, colorCenter + 3 * colorMad);
    const report = planToneCorrection(s, shared, backdropStatistics?.[i]);
    return outlier ? { ...report, operations: [], skipped: keys.map(correction => ({ correction, reason: 'catalogue-outlier' })), held: true, outlier } : { ...report, outlier };
  });
  return { policy: shared, images, mixedLighting: distances.filter(v => v > 0.5).length > statistics.length / 3 || colorDistances.filter(v => v > 0.12).length > statistics.length / 3 };
}
