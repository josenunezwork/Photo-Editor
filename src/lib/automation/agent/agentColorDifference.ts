/**
 * Pure CIEDE2000 color difference (ΔE00) over sRGB8 samples.
 *
 * Implements the CIE 2000 color-difference formula exactly as specified in
 * Sharma, Wu & Dalal, "The CIEDE2000 Color-Difference Formula: Implementation
 * Notes, Supplementary Test Data, and Mathematical Observations" (Color Res.
 * Appl. 30, 2005). `agentColorDifference.test.ts` validates `deltaE2000Lab`
 * against the paper's published test vectors, including the hue-boundary
 * pairs that catch naive h′ averaging.
 *
 * This module is deliberately dependency-free and side-effect-free: no DOM,
 * no GL, no I/O, no allocation in the per-sample hot path beyond local
 * numbers. Callers own sampling bounds (`agentCheckpointDiff` feeds it the
 * already-bounded ≤65,536-sample checkpoint rasters).
 */

export interface CieLab {
  readonly l: number;
  readonly a: number;
  readonly b: number;
}

const DEG = Math.PI / 180;
const POW25_7 = 6_103_515_625; // 25^7

function srgb8ToLinear(encoded: number): number {
  const srgb = encoded / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

const LAB_EPSILON = 216 / 24389;
const LAB_KAPPA = 24389 / 27;

function labF(t: number): number {
  return t > LAB_EPSILON ? Math.cbrt(t) : (LAB_KAPPA * t + 16) / 116;
}

/**
 * sRGB8 (D65) → CIELAB under the D65 reference white. The agent samplers are
 * display-referred sRGB, so the sRGB native white point is the honest choice.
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
  const rl = srgb8ToLinear(r);
  const gl = srgb8ToLinear(g);
  const bl = srgb8ToLinear(b);
  // sRGB → XYZ (D65), IEC 61966-2-1 primaries.
  const x = rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375;
  const y = rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175;
  const z = rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041;
  // D65 reference white.
  const fx = labF(x / 0.95047);
  const fy = labF(y / 1.0);
  const fz = labF(z / 1.08883);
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

/** CIEDE2000 ΔE00 between two Lab colors (kL = kC = kH = 1). */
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
