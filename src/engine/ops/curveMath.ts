import { clamp01 } from '@/lib/mathUtils';
import type { AdjustmentNode, AdjustmentParamValue, CurveControlPoint, CurveMap, GradientRamp, LevelsMap } from '@/model/AdjustmentNode';

import { defaultCurveMap, defaultGradientRamp, defaultLevelsMap, isCurveMap, isGradientRamp, isLevelsMap } from './registry';

export function colorParam(node: Pick<AdjustmentNode, 'params'>, name: string, fallback: string): [number, number, number] {
  const raw = node.params[name];
  const hex = typeof raw === 'string' ? raw : fallback;
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());

  if (!match) {
    return [0, 0, 0];
  }

  const value = parseInt(match[1], 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

export function orientationCode(value: string): number {
  if (value === 'vertical') {
    return 1;
  }

  if (value === 'both') {
    return 2;
  }

  return 0;
}

export function numberParam(node: AdjustmentNode, name: string, fallback: number): number {
  const value = node.params[name];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function stringParam(node: AdjustmentNode, name: string, fallback: string): string {
  const value = node.params[name];
  return typeof value === 'string' ? value : fallback;
}

export function booleanParam(node: AdjustmentNode, name: string, fallback: boolean): boolean {
  const value = node.params[name];
  return typeof value === 'boolean' ? value : fallback;
}

export function floatArrayParam(node: AdjustmentNode, name: string, length: number): Float32Array {
  const value = node.params[name];
  const result = new Float32Array(length);

  if (Array.isArray(value)) {
    for (let index = 0; index < length; index += 1) {
      const item = value[index];
      result[index] = typeof item === 'number' && Number.isFinite(item) ? item : 0;
    }
  }

  return result;
}

export function tuple3Param(node: AdjustmentNode, name: string): readonly [number, number, number] {
  const value = node.params[name];

  if (!Array.isArray(value)) {
    return [0, 0, 0];
  }

  return [
    typeof value[0] === 'number' ? value[0] : 0,
    typeof value[1] === 'number' ? value[1] : 0,
    typeof value[2] === 'number' ? value[2] : 0,
  ];
}

export function desaturateMode(value: AdjustmentParamValue | undefined): number {
  if (value === 'luma') return 1;
  if (value === 'lightness') return 2;
  if (value === 'average') return 3;
  if (value === 'value') return 4;
  return 0;
}

export function levelsParam(value: AdjustmentParamValue | undefined): LevelsMap {
  return isLevelsMap(value) ? value : defaultLevelsMap();
}

export function curveParam(value: AdjustmentParamValue | undefined): CurveMap {
  return isCurveMap(value) ? value : defaultCurveMap();
}

export function gradientParam(value: AdjustmentParamValue | undefined): GradientRamp {
  return isGradientRamp(value) ? value : defaultGradientRamp();
}

/** GEGL's `ceil(sigma * 6.5)` odd kernel length, as a half-width capped at `maxHalf`. */
function geglGaussianHalf(sigma: number, maxHalf: number): number {
  if (sigma <= 1e-6) {
    return 0;
  }

  let clen = Math.ceil(sigma * 6.5);
  clen += (clen + 1) % 2;
  return Math.min(maxHalf, Math.max(1, Math.floor((clen - 1) / 2)));
}

export function gaussianHalf(sigma: number): number {
  return geglGaussianHalf(sigma, 160);
}

/**
 * Unclamped GEGL `ceil(sigma * 6.5)` half-width for the exact export path,
 * bounded above any registered blur slider range (sigma <= 300 -> half <= 975).
 */
export function gaussianHalfUnbounded(sigma: number): number {
  return geglGaussianHalf(sigma, 1024);
}

export function buildCurveLut(curves: CurveMap): Float32Array {
  const data = new Float32Array(256 * 2 * 4);
  const value = bakeCurve(curves.value);
  const red = bakeCurve(curves.red);
  const green = bakeCurve(curves.green);
  const blue = bakeCurve(curves.blue);
  const alpha = bakeCurve(curves.alpha);

  for (let index = 0; index < 256; index += 1) {
    const row0 = index * 4;
    const row1 = 256 * 4 + index * 4;
    data[row0] = value[index] ?? index / 255;
    data[row0 + 1] = red[index] ?? index / 255;
    data[row0 + 2] = green[index] ?? index / 255;
    data[row0 + 3] = blue[index] ?? index / 255;
    data[row1] = alpha[index] ?? index / 255;
    data[row1 + 1] = 0;
    data[row1 + 2] = 0;
    data[row1 + 3] = 1;
  }

  return data;
}

export function bakeCurve(points: CurveControlPoint[]): Float32Array {
  const sorted = normalizedPoints(points);
  const lut = new Float32Array(256);

  for (let index = 0; index < 256; index += 1) {
    lut[index] = evaluateNormalizedCurve(sorted, index / 255);
  }

  return lut;
}

export function evaluateNormalizedCurve(sorted: readonly CurveControlPoint[], x: number): number {
  let segment = 0;
  while (segment < sorted.length - 2 && x > sorted[segment + 1]!.x) {
    segment += 1;
  }

  const p0 = sorted[segment]!;
  const p3 = sorted[segment + 1]!;
  const dx = Math.max(p3.x - p0.x, 1e-6);
  const t = Math.min(1, Math.max(0, (x - p0.x) / dx));
  const prev = sorted[Math.max(0, segment - 1)]!;
  const next = sorted[Math.min(sorted.length - 1, segment + 2)]!;
  const slope0 = slope(prev, p3);
  const slope3 = slope(p0, next);
  const x1 = p0.x + dx / 3;
  const x2 = p0.x + (2 * dx) / 3;
  let y1 = p0.y + slope0 * (x1 - p0.x);
  let y2 = p3.y - slope3 * (p3.x - x2);
  // GIMP aims the free end tangent at the opposite handle to avoid an inflection.
  if (prev === p0 && next !== p3) {
    y1 = p0.y + (y2 - p0.y) / 2;
  } else if (prev !== p0 && next === p3) {
    y2 = p3.y + (y1 - p3.y) / 2;
  }
  return clamp01(cubic(p0.y, y1, y2, p3.y, t));
}

export function normalizedPoints(points: CurveControlPoint[]): CurveControlPoint[] {
  const usedIds = new Set<string>();
  const uniqueId = (candidate: string): string => {
    let suffix = 0;
    let next = candidate;
    while (usedIds.has(next)) { suffix += 1; next = `${candidate}-${suffix.toString()}`; }
    usedIds.add(next);
    return next;
  };
  const valid = points
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
    .map((point, index) => ({ id: uniqueId(point.id && point.id.length > 0 ? point.id : `curve-point-${index.toString()}`), x: clamp01(point.x), y: clamp01(point.y), sourceIndex: index }))
    // Equal-X points must retain their logical order until a later edit crosses
    // them; source order makes the temporary separation deterministic.
    .sort((a, b) => a.x - b.x || a.sourceIndex - b.sourceIndex);
  // Keep every logical point. Reserve room for every neighbour before moving
  // duplicates: this prevents a later clamp from turning an x=0 or x=1
  // collision back into equal coordinates.
  const minGap = 1e-6 / (valid.length + 1);
  for (let index = 0; index < valid.length; index += 1) {
    const point = valid[index]!;
    const lower = index * minGap;
    const upper = 1 - (valid.length - 1 - index) * minGap;
    point.x = Math.min(upper, Math.max(lower, point.x));
  }
  for (let index = valid.length - 2; index >= 0; index -= 1) {
    const point = valid[index]!;
    const next = valid[index + 1]!;
    if (point.x >= next.x) point.x = next.x - minGap;
  }
  for (let index = 1; index < valid.length; index += 1) {
    const previous = valid[index - 1]!;
    const point = valid[index]!;
    if (point.x <= previous.x) point.x = previous.x + minGap;
  }
  const normalized = valid.map(({ id, x, y }) => ({ id, x, y }));

  if (normalized.length === 0 || normalized[0]!.x > 0) {
    normalized.unshift({ id: uniqueId('curve-endpoint-low'), x: 0, y: normalized[0]?.y ?? 0 });
  }

  if (normalized[normalized.length - 1]!.x < 1) {
    normalized.push({ id: uniqueId('curve-endpoint-high'), x: 1, y: normalized[normalized.length - 1]?.y ?? 1 });
  }

  return normalized.length >= 2 ? normalized : [{ id: 'curve-endpoint-low', x: 0, y: 0 }, { id: 'curve-endpoint-high', x: 1, y: 1 }];
}

export function slope(a: CurveControlPoint, b: CurveControlPoint): number {
  return (b.y - a.y) / Math.max(b.x - a.x, 1e-6);
}

export function cubic(y0: number, y1: number, y2: number, y3: number, t: number): number {
  const omt = 1 - t;
  return y0 * omt * omt * omt + 3 * y1 * omt * omt * t + 3 * y2 * omt * t * t + y3 * t * t * t;
}

/** Skin from light to very dark counts as at most this colorful, which is about what light skin is. */
const SKIN_COLORFULNESS = 0.35;

const smoothstep = (from: number, to: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - from) / (to - from))); return t * t * (3 - 2 * t); };

/**
 * How colorful Vibrance takes a pixel to be, 0 to 1 from sRGB-encoded channels: the more, the less it changes it. With the
 * hidden `evenSkin` setting, hues of skin are measured against their own brightness, so dark skin is guarded like light skin.
 * `vibranceFragmentShader` holds the same rule; change both.
 */
export function vibranceColorfulness(r: number, g: number, b: number, evenSkin: boolean): number {
  const most = Math.max(r, g, b), range = most - Math.min(r, g, b);
  if (!evenSkin || r < most || range <= 0) return range;
  const hue = (60 * (g - b)) / range, skin = smoothstep(-15, 8, hue) * (1 - smoothstep(42, 60, hue));
  return Math.max(range, range + (Math.min(SKIN_COLORFULNESS, range / most) - range) * skin);
}
