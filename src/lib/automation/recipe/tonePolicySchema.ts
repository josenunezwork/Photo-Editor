import { isRecord } from '@/lib/guards';

export const TONE_CORRECTION_KEYS = ['exposure', 'contrast', 'whiteBalance', 'shadowsHighlights', 'vibrance'] as const;
export type ToneCorrection = typeof TONE_CORRECTION_KEYS[number];
export type ToneTriple = readonly [number, number, number];

export interface TonePolicy {
  readonly allowed: Readonly<Record<ToneCorrection, boolean>>;
  /** Maximum absolute adjustment, in milli-EV or permille as appropriate. */
  readonly caps: Readonly<Record<ToneCorrection, number>>;
  readonly target: Readonly<{
    exposure: number;
    whiteBalance: 'neutral' | 'keep-cast';
    whitePoint?: ToneTriple;
    backdrop?: Readonly<{
      region: Readonly<{ x: number; y: number; width: number; height: number }>;
      target: ToneTriple;
    }>;
  }>;
  readonly holdIfUncertain: boolean;
}

const exact = (x: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean =>
  required.every((k) => Object.hasOwn(x, k)) && Object.keys(x).every((k) => required.includes(k) || optional.includes(k));

export const isToneTriple = (x: unknown): x is ToneTriple =>
  Array.isArray(x) && x.length === 3 && x.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1);

/** Strict JSON admission: every correction and limit must be an explicit choice. */
export function parseTonePolicy(value: unknown): TonePolicy | null {
  if (!isRecord(value) || !exact(value, ['allowed', 'caps', 'target', 'holdIfUncertain']) || !isRecord(value.allowed) || !isRecord(value.caps) || !isRecord(value.target)) return null;
  const { allowed, caps, target } = value;
  if (!exact(allowed, TONE_CORRECTION_KEYS) || !exact(caps, TONE_CORRECTION_KEYS) || !exact(target, ['exposure', 'whiteBalance'], ['whitePoint', 'backdrop']) ||
    !TONE_CORRECTION_KEYS.every((k) => typeof allowed[k] === 'boolean' && typeof caps[k] === 'number' && Number.isInteger(caps[k]) && caps[k] >= 0 && caps[k] <= 1000) ||
    typeof value.holdIfUncertain !== 'boolean' || typeof target.exposure !== 'number' || !Number.isFinite(target.exposure) || target.exposure < 0.01 || target.exposure > 1 ||
    (target.whiteBalance !== 'neutral' && target.whiteBalance !== 'keep-cast') ||
    (target.whitePoint !== undefined && !isToneTriple(target.whitePoint))) return null;
  if (target.backdrop !== undefined) {
    const b = target.backdrop;
    if (!isRecord(b) || !exact(b, ['region', 'target']) || !isToneTriple(b.target) || !isRecord(b.region) || !exact(b.region, ['x', 'y', 'width', 'height'])) return null;
    const { x, y, width, height } = b.region;
    if (![x, y, width, height].every((v) => typeof v === 'number' && Number.isFinite(v)) || typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number' || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1 || y + height > 1) return null;
  }
  return value as unknown as TonePolicy;
}
