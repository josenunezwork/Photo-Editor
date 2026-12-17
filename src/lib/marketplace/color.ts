/**
 * Colour conversions for sRGB and its D65 reference white.
 *
 * Decoding goes through a 256-entry table so every caller sees the same
 * doubles; encoding rounds to the nearest code. `encodeLinear(SRGB8_TO_LINEAR[v])`
 * returns `v` for every byte, which is what lets an opaque pixel survive a
 * unit-scale resample byte-identically.
 */

import { linearLuma709, linearToSrgb, srgbLuma709, srgbToLinear } from '@/lib/color/color';

export { linearLuma709, linearToSrgb, srgbLuma709, srgbToLinear };

export const SRGB8_TO_LINEAR: Float64Array = (() => {
  const table = new Float64Array(256);
  for (let code = 0; code < 256; code += 1) {
    const srgb = code / 255;
    table[code] = srgbToLinear(srgb);
  }
  return table;
})();

const ENCODE_BUCKETS = 65_536;
let encodeBytes: Uint8Array | undefined;

function encodeLinearExact(linear: number): number {
  const srgb = linearToSrgb(linear);
  return Math.min(255, Math.max(0, Math.round(srgb * 255)));
}

/**
 * Bracket table over [0, 1): a bucket answers only when both endpoint bytes agree.
 * The rounded sRGB byte map is monotonic, so every value inside such a bucket has
 * that byte; boundary buckets fall back to the exact encoder, so output is identical.
 */
export function encodeLinear(linear: number): number {
  if (!(linear > 0)) return 0;
  if (linear >= 1) return 255;
  let table = encodeBytes;
  if (!table) {
    table = new Uint8Array(ENCODE_BUCKETS + 1);
    for (let index = 0; index <= ENCODE_BUCKETS; index += 1) table[index] = encodeLinearExact(Math.min(1, index / ENCODE_BUCKETS));
    encodeBytes = table;
  }
  const bucket = (linear * ENCODE_BUCKETS) >>> 0;
  const lower = table[bucket]!;
  return lower === table[bucket + 1] ? lower : encodeLinearExact(linear);
}

export interface CieLab {
  readonly l: number;
  readonly a: number;
  readonly b: number;
}

const DEG = Math.PI / 180;
const POW25_7 = 6_103_515_625; // 25^7

const LAB_EPSILON = 216 / 24389;
const LAB_KAPPA = 24389 / 27;

/** CIE f(t), where t is XYZ divided by the corresponding reference-white component. */
export function labCurve(t: number): number {
  return t > LAB_EPSILON ? Math.cbrt(t) : (LAB_KAPPA * t + 16) / 116;
}

function inverseLabCurve(f: number): number {
  return f > 6 / 29 ? f ** 3 : (116 * f - 16) / LAB_KAPPA;
}

/**
 * sRGB code values (0–255) to CIELAB under the native D65 reference white.
 */
export function srgb8ToLab(r: number, g: number, b: number): CieLab {
  const output = { l: 0, a: 0, b: 0 };
  writeSrgb8Lab(r, g, b, output);
  return output;
}

/** Same D65 conversion into reusable L*, a*, b* slots for allocation-free sampling. */
export function srgb8ToLabInto(r: number, g: number, b: number, output: Float64Array): void {
  if (output.length < 3) throw new RangeError('Lab output requires three slots.');
  writeSrgb8Lab(r, g, b, output);
}

function writeSrgb8Lab(r: number, g: number, b: number, output: Float64Array | { l: number; a: number; b: number }): void {
  writeLinearRgbLab(srgbToLinear(r / 255), srgbToLinear(g / 255), srgbToLinear(b / 255), output);
}

/** D65 CIELAB from linear-light sRGB. */
export function linearRgbToLab(r: number, g: number, b: number): CieLab {
  const output = { l: 0, a: 0, b: 0 };
  writeLinearRgbLab(r, g, b, output);
  return output;
}

/** D65 CIELAB to linear-light sRGB. Out-of-gamut components are preserved. */
export function labToLinearRgb({ l, a, b }: CieLab): readonly [number, number, number] {
  const fy = (l + 16) / 116;
  const x = 0.95047 * inverseLabCurve(fy + a / 500);
  const y = inverseLabCurve(fy);
  const z = 1.08883 * inverseLabCurve(fy - b / 200);
  return [
    3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.969266 * x + 1.8760108 * y + 0.041556 * z,
    0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
  ];
}

function writeLinearRgbLab(
  rl: number, gl: number, bl: number, output: Float64Array | { l: number; a: number; b: number },
): void {
  // sRGB → XYZ (D65), IEC 61966-2-1 primaries.
  const x = rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375;
  const y = rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175;
  const z = rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041;
  // D65 reference white.
  const fx = labCurve(x / 0.95047);
  const fy = labCurve(y / 1.0);
  const fz = labCurve(z / 1.08883);
  if (output instanceof Float64Array) {
    output[0] = 116 * fy - 16;
    output[1] = 500 * (fx - fy);
    output[2] = 200 * (fy - fz);
  } else {
    output.l = 116 * fy - 16;
    output.a = 500 * (fx - fy);
    output.b = 200 * (fy - fz);
  }
}

/** Sharma, Wu and Dalal’s CIEDE2000 trigonometric and hue-wrap rules (kL = kC = kH = 1). */
export function deltaE2000Lab(reference: CieLab, sample: CieLab): number {
  const l1 = reference.l; const a1 = reference.a; const b1 = reference.b;
  const l2 = sample.l; const a2 = sample.a; const b2 = sample.b;

  const c1 = Math.sqrt(a1 * a1 + b1 * b1);
  const c2 = Math.sqrt(a2 * a2 + b2 * b2);
  const meanC = (c1 + c2) / 2;
  const meanC7 = meanC ** 7;
  const g = 0.5 * (1 - Math.sqrt(meanC7 / (meanC7 + POW25_7)));

  const a1p = (1 + g) * a1;
  const a2p = (1 + g) * a2;
  const c1p = Math.sqrt(a1p * a1p + b1 * b1);
  const c2p = Math.sqrt(a2p * a2p + b2 * b2);

  const h1p = c1p === 0 ? 0 : positiveDegrees(Math.atan2(b1, a1p));
  const h2p = c2p === 0 ? 0 : positiveDegrees(Math.atan2(b2, a2p));

  const deltaLp = l2 - l1;
  const deltaCp = c2p - c1p;

  let deltahp = 0;
  if (c1p * c2p !== 0) {
    deltahp = h2p - h1p;
    if (deltahp > 180) deltahp -= 360;
    else if (deltahp < -180) deltahp += 360;
  }
  const deltaHp = 2 * Math.sqrt(c1p * c2p) * Math.sin((deltahp / 2) * DEG);

  const meanLp = (l1 + l2) / 2;
  const meanCp = (c1p + c2p) / 2;

  let meanhp = h1p + h2p;
  if (c1p * c2p !== 0) {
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

function positiveDegrees(radians: number): number {
  const degrees = radians / DEG;
  return degrees >= 0 ? degrees : degrees + 360;
}

/** CIEDE2000 between two sRGB8 pixels; convenience over the two primitives. */
export function deltaE2000Srgb8(
  r1: number, g1: number, b1: number,
  r2: number, g2: number, b2: number,
): number {
  return deltaE2000Lab(srgb8ToLab(r1, g1, b1), srgb8ToLab(r2, g2, b2));
}

export interface Oklab {
  readonly l: number;
  readonly a: number;
  readonly b: number;
}

export interface Oklch {
  readonly l: number;
  readonly c: number;
  readonly h: number;
}

/** Ottosson's linear-sRGB Oklab matrices. Oklab lightness uses a 0–1 scale. */
export function linearRgbToOklab(r: number, g: number, b: number): Oklab {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function oklabToLinearRgb({ l, a, b }: Oklab): readonly [number, number, number] {
  const lm = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const sm = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * lm - 3.3077115913 * mm + 0.2309699292 * sm,
    -1.2684380046 * lm + 2.6097574011 * mm - 0.3413193965 * sm,
    -0.0041960863 * lm - 0.7034186147 * mm + 1.707614701 * sm,
  ];
}

/** Hue is in degrees in [0, 360), and zero at zero chroma. */
export function oklabToOklch({ l, a, b }: Oklab): Oklch {
  const c = Math.hypot(a, b);
  return { l, c, h: c === 0 ? 0 : positiveDegrees(Math.atan2(b, a)) };
}

export function oklchToOklab({ l, c, h }: Oklch): Oklab {
  return { l, a: c * Math.cos(h * DEG), b: c * Math.sin(h * DEG) };
}

/** Encoded-space luma using BT.601 weights and the input channels' scale. */
export function srgbLuma601(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** Nearest-rank percentile of an ascending array (`q` in [0, 1]). */
export function percentileSorted(sorted: ArrayLike<number>, q: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[rank]!;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
