import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { alphaBoundingBox, planLayout, type LayoutTransform } from '@/lib/marketplace/layout';
import { labelComponents, nearestSiteIndex, squaredDistanceTransform } from '@/lib/marketplace/morphology';
import { sampleStudioSweepAt, type StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { resampleSourceOpaque } from '@/lib/marketplace/resample';
import type { Rect, Size } from '@/lib/marketplace/types';

export { nearestBackgroundColourLabel, resolveBackgroundColourName, type NamedBackgroundColour } from './subjectBackgroundColours';

export type ContactShadowPolicy = 'keep' | 'rebuild' | 'none';

export interface SubjectBackgroundFillOptions {
  readonly width: number;
  readonly height: number;
  /** Straight-alpha sRGB8 source pixels (`width * height * 4`). */
  readonly rgba: Uint8Array;
  /** Subject matte on the source grid (`0..255`, `width * height`). */
  readonly subjectAlpha: Uint8Array;
  /** Target sRGB8 background colour; defaults to pure white `[255, 255, 255]`. */
  readonly background?: readonly [number, number, number];
  /** Contact-shadow handling; defaults to `'keep'`. */
  readonly shadow?: ContactShadowPolicy;
  /** Optional smooth studio-sweep illumination model (working or source resolution). */
  readonly sweep?: StudioSweepField | null;
  /** Optional per-channel 256-entry sRGB8 tone LUTs applied to foreground product pixels only. */
  readonly toneLuts?: readonly [Uint8Array, Uint8Array, Uint8Array] | null;
}

export interface SubjectBackgroundFillResult {
  readonly width: number;
  readonly height: number;
  /** Opaque sRGB8 composite over the target background colour. */
  readonly rgba: Uint8Array;
  /** Effective product matte (`0..1`) on the output grid. */
  readonly alpha: Float32Array;
  /** Decontaminated straight-alpha sRGB8 foreground on the output grid. */
  readonly foreground: Uint8Array;
  /** `1` where a kept or rebuilt contact shadow darkens the background. */
  readonly shadowFootprint: Uint8Array;
}

export interface FramedSubjectInput extends SubjectBackgroundFillOptions {
  readonly targetSize: Size;
  /** Fraction of the output frame filled by the longest product axis; defaults to `0.85`. */
  readonly targetFill?: number;
}

export interface FramedSubjectResult {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly alpha: Float32Array;
  readonly shadowFootprint: Uint8Array;
  readonly resampledSource: Uint8Array;
  readonly transform: LayoutTransform;
  /** Full source-grid product bounds including thin/translucent parts (`alpha >= 0.12`). */
  readonly sourceBbox: Rect;
}

const ALPHA_SNAP = 1e-6;
const SHADOW_FOOTPRINT_MIN = 0.005;

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function parseHexBackgroundColor(hex: string): [number, number, number] {
  const trimmed = hex.trim();
  if (!/^#[0-9a-fA-F]{6}$/u.test(trimmed)) {
    throw new RangeError(`Expected a 6-digit hex colour (#rrggbb), received ${JSON.stringify(hex)}.`);
  }
  return [
    Number.parseInt(trimmed.slice(1, 3), 16),
    Number.parseInt(trimmed.slice(3, 5), 16),
    Number.parseInt(trimmed.slice(5, 7), 16),
  ];
}

/**
 * Unmixes background colour spill across soft cutout edges in linear light and normalizes
 * pure backdrop transmission inside clear glass when a studio-sweep model is available.
 */
const COMPASS_DIRS = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
  [-1, -1], [1, -1], [-1, 1], [1, 1],
] as const;

export function decontaminateSubjectForeground(input: {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly subjectAlpha: Uint8Array;
  readonly background?: readonly [number, number, number];
  readonly sweep?: StudioSweepField | null;
  readonly toneLuts?: readonly [Uint8Array, Uint8Array, Uint8Array] | null;
}): { foreground: Uint8Array; alpha: Float32Array; glassModified?: Uint8Array | null } {
  const { width, height, rgba, subjectAlpha, sweep = null, toneLuts = null } = input;
  const bg = input.background ?? [255, 255, 255];
  const n = width * height;
  if (rgba.length !== n * 4 || subjectAlpha.length !== n) {
    throw new RangeError('Source RGBA and subjectAlpha dimensions do not match.');
  }
  const targetLin = [SRGB8_TO_LINEAR[bg[0]]!, SRGB8_TO_LINEAR[bg[1]]!, SRGB8_TO_LINEAR[bg[2]]!] as const;
  const foreground = rgba.slice();
  const alpha = new Float32Array(n);
  const glassFactor = sweep ? new Float32Array(n) : null;
  const glassModified = sweep ? new Uint8Array(n) : null;
  for (let i = 0; i < n; i += 1) {
    const sa = subjectAlpha[i]!;
    if (sa === 0) {
      foreground[i * 4 + 3] = 255;
      continue;
    }
    const raw = sa / 255;
    alpha[i] = raw < ALPHA_SNAP ? 0 : raw > 1 - ALPHA_SNAP ? 1 : raw;
    foreground[i * 4 + 3] = 255;
  }

  const search = Math.max(3, Math.min(10, Math.round(Math.min(width, height) / 450)));
  const bPix = new Float64Array(3);

  // Normalize neutral backdrop transmission inside clear-glass containers when a verified sweep exists,
  // while leaving opaque labels, caps, dark refractive rims and coloured surfaces untouched.
  if (sweep && glassFactor && glassModified) {
    const sxScale = sweep.width / width, syScale = sweep.height / height;
    for (let y = 0; y < height; y += 1) {
      const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * syScale));
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        if (subjectAlpha[i]! < 200) continue;
        const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sxScale));
        sampleStudioSweepAt(sweep, wx, wy, bPix);
        const p = i * 4;
        let srgbDiff = 0, rMax = 0, rMin = Infinity;
        const bLin = [0, 0, 0];
        for (let c = 0; c < 3; c += 1) {
          const bClamped = Math.max(1, Math.min(255, Math.round(bPix[c]!)));
          bLin[c] = Math.max(0.05, SRGB8_TO_LINEAR[bClamped]!);
          const lPix = SRGB8_TO_LINEAR[rgba[p + c]!]!;
          srgbDiff = Math.max(srgbDiff, Math.abs(rgba[p + c]! - bPix[c]!));
          const ratio = lPix / bLin[c]!;
          rMax = Math.max(rMax, ratio);
          rMin = Math.min(rMin, ratio);
        }
        const relChroma = rMax - rMin;
        if (srgbDiff <= sweep.sweepThreshold + 24 && relChroma <= 0.075 && rMin >= 0.62) {
          const glassBlend = (1 - smoothstep(sweep.sweepThreshold, sweep.sweepThreshold + 24, srgbDiff))
            * (1 - smoothstep(0.04, 0.075, relChroma));
          if (glassBlend > 0.015) {
            glassFactor[i] = glassBlend;
            glassModified[i] = 1;
            for (let c = 0; c < 3; c += 1) {
              const lPix = SRGB8_TO_LINEAR[rgba[p + c]!]!;
              const transmitted = Math.min(1, (lPix / bLin[c]!) * targetLin[c]!);
              const mixed = lPix * (1 - glassBlend) + transmitted * glassBlend;
              foreground[p + c] = encodeLinear(mixed);
            }
          }
        }
      }
    }
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const saCenter = subjectAlpha[i]!;
      if (saCenter === 0 || saCenter === 255) continue;
      const a = alpha[i]!;
      if (a <= 0 || a >= 1) continue;
      let nearestCore = -1, bestCoreDist = Infinity;
      let nearestBg = -1, bestBgDist = Infinity;
      for (let dIdx = 0; dIdx < COMPASS_DIRS.length; dIdx += 1) {
        const [ux, uy] = COMPASS_DIRS[dIdx]!;
        const stepSq = ux * ux + uy * uy;
        for (let step = 1; step <= search; step += 1) {
          const d = step * step * stepSq;
          if (d >= bestCoreDist && d >= bestBgDist) break;
          const nx = x + ux * step, ny = y + uy * step;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;
          const j = ny * width + nx, sa = subjectAlpha[j]!;
          if (sa === 255 && d < bestCoreDist) { bestCoreDist = d; nearestCore = j; }
          else if (sa === 0 && d < bestBgDist) { bestBgDist = d; nearestBg = j; }
        }
      }
      let bgLin0 = targetLin[0], bgLin1 = targetLin[1], bgLin2 = targetLin[2];
      if (sweep) {
        const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width));
        const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height));
        sampleStudioSweepAt(sweep, wx, wy, bPix);
        bgLin0 = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[0]!)))]!;
        bgLin1 = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[1]!)))]!;
        bgLin2 = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[2]!)))]!;
      } else if (nearestBg >= 0) {
        const bp = nearestBg * 4;
        bgLin0 = SRGB8_TO_LINEAR[rgba[bp]!]!;
        bgLin1 = SRGB8_TO_LINEAR[rgba[bp + 1]!]!;
        bgLin2 = SRGB8_TO_LINEAR[rgba[bp + 2]!]!;
      }
      const p = i * 4;
      const bgArr = [bgLin0, bgLin1, bgLin2];
      const denom = Math.max(a, 0.08);
      const lowAlphaWeight = Math.max(0, Math.min(1, a / 0.28));
      for (let c = 0; c < 3; c += 1) {
        const pixLin = SRGB8_TO_LINEAR[rgba[p + c]!]!;
        let fgLin = Math.max(0, Math.min(1, (pixLin - (1 - a) * bgArr[c]!) / denom));
        if (nearestCore >= 0 && lowAlphaWeight < 1) {
          const coreLin = SRGB8_TO_LINEAR[foreground[nearestCore * 4 + c]!]!;
          fgLin = lowAlphaWeight * fgLin + (1 - lowAlphaWeight) * coreLin;
        }
        foreground[p + c] = encodeLinear(fgLin);
      }
    }
  }

  if (toneLuts) {
    const [lutR, lutG, lutB] = toneLuts;
    for (let i = 0; i < n; i += 1) {
      if (alpha[i]! <= 0) continue;
      const p = i * 4;
      const gf = glassFactor ? glassFactor[i]! : 0;
      if (gf <= 0) {
        foreground[p] = lutR[foreground[p]!]!;
        foreground[p + 1] = lutG[foreground[p + 1]!]!;
        foreground[p + 2] = lutB[foreground[p + 2]!]!;
      } else if (gf < 0.999) {
        const w = 1 - gf;
        foreground[p] = Math.round(foreground[p]! * gf + lutR[foreground[p]!]! * w);
        foreground[p + 1] = Math.round(foreground[p + 1]! * gf + lutG[foreground[p + 1]!]! * w);
        foreground[p + 2] = Math.round(foreground[p + 2]! * gf + lutB[foreground[p + 2]!]! * w);
      }
    }
  }

  return { foreground, alpha, glassModified };
}

function buildRebuiltShadowField(alpha: Float32Array, width: number, height: number): Float32Array {
  const n = width * height;
  const half = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (alpha[i]! >= 0.5) half[i] = 1;
  const { labels, components } = labelComponents(half, width, height, 8);
  const darkening = new Float32Array(n);
  if (components.length === 0) return darkening;
  const maxPixels = components.reduce((best, part) => Math.max(best, part.pixels), 0);
  const borderBand = Math.max(8, Math.round(Math.min(width, height) * 0.045));

  for (const part of components) {
    if (part.pixels < maxPixels * 0.02) continue;
    const bottom = part.box.y + part.box.height - 1;
    if (bottom >= height - borderBand) continue;
    const slabHeight = Math.max(3, Math.round(part.box.height * 0.035));
    const slabTop = Math.max(part.box.y, bottom - slabHeight);
    let minCol = width, maxCol = -1;
    for (let y = slabTop; y <= bottom; y += 1) {
      for (let x = part.box.x; x < part.box.x + part.box.width; x += 1) {
        if (labels[y * width + x] === part.id) {
          if (x < minCol) minCol = x;
          if (x > maxCol) maxCol = x;
        }
      }
    }
    if (maxCol < minCol) continue;
    const soft = Math.max(4, Math.min(48, part.box.height * 0.016));
    const reachX = Math.ceil(soft * 3.2), reachY = Math.ceil(soft * 2.2);
    const y0 = Math.max(borderBand, Math.floor(slabTop - soft)), y1 = Math.min(height - 1 - borderBand, bottom + reachY);
    const x0 = Math.max(borderBand, minCol - reachX), x1 = Math.min(width - 1 - borderBand, maxCol + reachX);
    const cx = (minCol + maxCol) / 2, halfSpan = Math.max(2, (maxCol - minCol) / 2);
    for (let y = y0; y <= y1; y += 1) {
      const climb = y < slabTop ? Math.max(0, 1 - (slabTop - y) / soft) : 1;
      const dy = (y - bottom) / soft;
      for (let x = x0; x <= x1; x += 1) {
        const i = y * width + x;
        if (alpha[i]! >= 0.5) continue;
        const dx = Math.max(0, Math.abs(x - cx) - halfSpan * 0.85) / (soft * 1.6);
        const d2 = dx * dx + dy * dy;
        const val = 0.26 * Math.exp(-0.5 * d2) * climb * (1 - alpha[i]!);
        if (val > darkening[i]!) darkening[i] = val;
      }
    }
  }
  return darkening;
}

function applyShadowToBackground(
  rgba: Uint8Array,
  alpha: Float32Array,
  foreground: Uint8Array,
  darkening: Float32Array,
  background: readonly [number, number, number],
  width: number,
  height: number,
): Uint8Array {
  const n = width * height;
  const footprint = new Uint8Array(n);
  const bgLin = [SRGB8_TO_LINEAR[background[0]]!, SRGB8_TO_LINEAR[background[1]]!, SRGB8_TO_LINEAR[background[2]]!] as const;
  const borderFade = Math.max(8, Math.round(Math.min(width, height) * 0.045));

  for (let y = 0; y < height; y += 1) {
    const fadeY = Math.min(smoothstep(borderFade * 0.6, borderFade * 1.5, y), smoothstep(borderFade * 0.6, borderFade * 1.5, height - 1 - y));
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const rawDark = darkening[i]!;
      if (rawDark <= 0 || alpha[i]! >= 0.999) continue;
      const fadeX = Math.min(smoothstep(borderFade * 0.6, borderFade * 1.5, x), smoothstep(borderFade * 0.6, borderFade * 1.5, width - 1 - x));
      const d = rawDark * fadeX * fadeY;
      if (d <= SHADOW_FOOTPRINT_MIN) continue;
      footprint[i] = 1;
      const a = alpha[i]!, p = i * 4;
      for (let c = 0; c < 3; c += 1) {
        const fgLin = SRGB8_TO_LINEAR[foreground[p + c]!]!;
        const shadowedBg = bgLin[c]! * (1 - d);
        rgba[p + c] = encodeLinear(a * fgLin + (1 - a) * shadowedBg);
      }
    }
  }
  return footprint;
}

/**
 * Replaces the background behind a subject matte at 1:1 resolution with edge decontamination
 * and configurable contact-shadow preservation or synthesis. Shared by Ask and batch stages.
 */
export function replaceSubjectBackground(options: SubjectBackgroundFillOptions): SubjectBackgroundFillResult {
  const { width, height, rgba, subjectAlpha, shadow = 'keep', sweep = null, toneLuts = null } = options;
  const background = options.background ?? [255, 255, 255];
  const n = width * height;
  const { foreground, alpha } = decontaminateSubjectForeground({ width, height, rgba, subjectAlpha, background, sweep, toneLuts });
  const bgLin = [SRGB8_TO_LINEAR[background[0]]!, SRGB8_TO_LINEAR[background[1]]!, SRGB8_TO_LINEAR[background[2]]!] as const;
  const out = new Uint8Array(n * 4);

  for (let i = 0; i < n; i += 1) {
    const a = alpha[i]!, p = i * 4;
    out[p + 3] = 255;
    if (a === 0) {
      out[p] = background[0]; out[p + 1] = background[1]; out[p + 2] = background[2];
    } else if (a === 1) {
      out[p] = foreground[p]!; out[p + 1] = foreground[p + 1]!; out[p + 2] = foreground[p + 2]!;
    } else {
      out[p] = encodeLinear(a * SRGB8_TO_LINEAR[foreground[p]!]! + (1 - a) * bgLin[0]);
      out[p + 1] = encodeLinear(a * SRGB8_TO_LINEAR[foreground[p + 1]!]! + (1 - a) * bgLin[1]);
      out[p + 2] = encodeLinear(a * SRGB8_TO_LINEAR[foreground[p + 2]!]! + (1 - a) * bgLin[2]);
    }
  }

  let footprint: Uint8Array = new Uint8Array(n);
  if (shadow === 'rebuild') {
    const darkening = buildRebuiltShadowField(alpha, width, height);
    footprint = applyShadowToBackground(out, alpha, foreground, darkening, background, width, height);
  } else if (shadow === 'keep' && sweep) {
    const half = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) if (subjectAlpha[i]! >= 128) half[i] = 1;
    const distSq = squaredDistanceTransform(half, width, height);
    const bbox = alphaBoundingBox(subjectAlpha, { width, height }, 30);
    const maxReach = bbox ? Math.max(8, Math.round(Math.max(bbox.width, bbox.height) * 0.065)) : 24;
    const darkening = new Float32Array(n);
    const bPix = new Float64Array(3);
    const deadband = Math.max(0.018, (sweep.noiseSigma * 2.0) / 255);
    for (let y = 0; y < height; y += 1) {
      const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height));
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        if (alpha[i]! >= 0.5) continue;
        const d = Math.sqrt(distSq[i]!);
        if (d > maxReach) continue;
        const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width));
        const wi = wy * sweep.width + wx;
        if (!sweep.sweepShadow[wi]) continue;
        sampleStudioSweepAt(sweep, wx, wy, bPix);
        const p = i * 4;
        let ratioSum = 0, rMin = Infinity, rMax = -Infinity;
        for (let c = 0; c < 3; c += 1) {
          const sRatio = rgba[p + c]! / Math.max(1, bPix[c]!);
          rMin = Math.min(rMin, sRatio); rMax = Math.max(rMax, sRatio);
          const bClamped = Math.max(1, Math.min(255, Math.round(bPix[c]!)));
          ratioSum += SRGB8_TO_LINEAR[rgba[p + c]!]! / Math.max(0.05, SRGB8_TO_LINEAR[bClamped]!);
        }
        if (rMax > 1.02 || rMin < 0.45 || rMax - rMin > 0.055) continue;
        const rawDrop = Math.max(0, 1 - ratioSum / 3);
        const reachFade = 1 - smoothstep(maxReach * 0.45, maxReach, d);
        const cleanFade = smoothstep(deadband, deadband * 2.8, rawDrop);
        darkening[i] = rawDrop * reachFade * cleanFade * (1 - alpha[i]!);
      }
    }
    footprint = applyShadowToBackground(out, alpha, foreground, darkening, background, width, height);
  }
  return { width, height, rgba: out, alpha, foreground, shadowFootprint: footprint };
}

interface AxisWeights {
  readonly offset: Int32Array;
  readonly start: Int32Array;
  readonly count: Int32Array;
  readonly weights: Float64Array;
  readonly lo: number;
  readonly hi: number;
}

function buildAxisWeights(destSize: number, sourceSize: number, scale: number, translate: number): AxisWeights {
  const radius = Math.max(1, 1 / scale);
  const span = Math.ceil(2 * radius) + 1;
  const offset = new Int32Array(destSize), start = new Int32Array(destSize), count = new Int32Array(destSize);
  const weights = new Float64Array(destSize * span);
  let lo = sourceSize, hi = -1;
  for (let d = 0; d < destSize; d += 1) {
    offset[d] = d * span;
    const u = (d + 0.5 - translate) / scale - 0.5;
    if (u < -0.5 || u >= sourceSize - 0.5) continue;
    const first = Math.max(0, Math.ceil(u - radius)), last = Math.min(sourceSize - 1, Math.floor(u + radius));
    let n = 0, total = 0, begin = -1;
    for (let i = first; i <= last; i += 1) {
      const w = 1 - Math.abs(i - u) / radius;
      if (w <= 0) { if (begin >= 0) break; continue; }
      if (begin < 0) begin = i;
      weights[d * span + n] = w;
      total += w; n += 1;
    }
    if (n === 0) continue;
    for (let k = 0; k < n; k += 1) weights[d * span + k]! /= total;
    start[d] = begin; count[d] = n;
    if (begin < lo) lo = begin;
    if (begin + n - 1 > hi) hi = begin + n - 1;
  }
  return { offset, start, count, weights, lo, hi };
}

/**
 * Measures full product extent including thin parts (`alpha >= 0.12`, such as laces, straps and glass rims)
 * so centring and scaling at `targetFill` never clips fine extremities.
 */
export function wholeProductBounds(subjectAlpha: Uint8Array, size: Size): Rect | null {
  const { width, height } = size;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (subjectAlpha[row + x]! >= 31) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * Centres and scales the whole decontaminated product onto `targetSize` at `targetFill` (default 85%)
 * in linear light over `background`, preserving or rebuilding soft contact shadow without cropping.
 */
export function frameSubjectOnBackground(input: FramedSubjectInput): FramedSubjectResult {
  const { width: sw, height: sh, rgba, subjectAlpha, targetSize, shadow = 'keep', sweep = null } = input;
  const background = input.background ?? [255, 255, 255];
  const targetFill = input.targetFill ?? 0.85;
  const sourceSize = { width: sw, height: sh };
  const sourceBbox = wholeProductBounds(subjectAlpha, sourceSize);
  if (!sourceBbox) throw new Error('empty-matte: the cutout found no product pixels');

  const transform = planLayout(
    sourceBbox,
    sourceSize,
    { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: targetFill }, exportCanvas: targetSize },
    { mode: 'centre', canvas: targetSize, targetFill },
  );

  const { foreground: sourceFg, alpha: sourceAlpha, glassModified } = decontaminateSubjectForeground({
    width: sw, height: sh, rgba, subjectAlpha, background, sweep, toneLuts: input.toneLuts ?? null,
  });

  const { width: dw, height: dh } = targetSize;
  const dn = dw * dh;
  const outRgba = new Uint8Array(dn * 4);
  for (let i = 0; i < dn; i += 1) {
    outRgba[i * 4] = background[0];
    outRgba[i * 4 + 1] = background[1];
    outRgba[i * 4 + 2] = background[2];
    outRgba[i * 4 + 3] = 255;
  }
  const outAlpha = new Float32Array(dn);
  const outFg = new Uint8Array(dn * 4);
  for (let i = 0; i < dn; i += 1) {
    outFg[i * 4] = background[0];
    outFg[i * 4 + 1] = background[1];
    outFg[i * 4 + 2] = background[2];
    outFg[i * 4 + 3] = 255;
  }

  const bgLin = [SRGB8_TO_LINEAR[background[0]]!, SRGB8_TO_LINEAR[background[1]]!, SRGB8_TO_LINEAR[background[2]]!] as const;
  const xw = buildAxisWeights(dw, sw, transform.scale, transform.translateX);
  const yw = buildAxisWeights(dh, sh, transform.scale, transform.translateY);

  if (xw.hi >= 0 && yw.hi >= 0) {
    const columns = xw.hi - xw.lo + 1;
    const rowColour = new Float64Array(columns * 3), rowAlpha = new Float64Array(columns);
    for (let dy = 0; dy < dh; dy += 1) {
      const ny = yw.count[dy]!;
      if (ny === 0) continue;
      rowColour.fill(0); rowAlpha.fill(0);
      for (let k = 0; k < ny; k += 1) {
        const wy = yw.weights[yw.offset[dy]! + k]!, sy = yw.start[dy]! + k;
        for (let c = 0; c < columns; c += 1) {
          const sx = xw.lo + c, si = sy * sw + sx, a = sourceAlpha[si]!;
          if (a === 0) continue;
          const wa = wy * a, p = si * 4;
          rowAlpha[c]! += wa;
          rowColour[c * 3]! += wa * SRGB8_TO_LINEAR[sourceFg[p]!]!;
          rowColour[c * 3 + 1]! += wa * SRGB8_TO_LINEAR[sourceFg[p + 1]!]!;
          rowColour[c * 3 + 2]! += wa * SRGB8_TO_LINEAR[sourceFg[p + 2]!]!;
        }
      }
      for (let dx = 0; dx < dw; dx += 1) {
        const nx = xw.count[dx]!;
        if (nx === 0) continue;
        let rawA = 0, r = 0, g = 0, b = 0;
        for (let k = 0; k < nx; k += 1) {
          const wx = xw.weights[xw.offset[dx]! + k]!, c = xw.start[dx]! + k - xw.lo;
          rawA += wx * rowAlpha[c]!;
          r += wx * rowColour[c * 3]!;
          g += wx * rowColour[c * 3 + 1]!;
          b += wx * rowColour[c * 3 + 2]!;
        }
        const a = rawA < ALPHA_SNAP ? 0 : rawA > 1 - ALPHA_SNAP ? 1 : rawA;
        if (a === 0) continue;
        const di = dy * dw + dx, p = di * 4;
        outAlpha[di] = a;
        outRgba[p] = encodeLinear(r + (1 - a) * bgLin[0]);
        outRgba[p + 1] = encodeLinear(g + (1 - a) * bgLin[1]);
        outRgba[p + 2] = encodeLinear(b + (1 - a) * bgLin[2]);
        outFg[p] = encodeLinear(Math.min(1, r / a));
        outFg[p + 1] = encodeLinear(Math.min(1, g / a));
        outFg[p + 2] = encodeLinear(Math.min(1, b / a));
      }
    }
  }

  // Fill nearest core foreground colour outside `a > 0` so edge-shadow blending never mixes background twice.
  const hasFg = new Uint8Array(dn);
  for (let i = 0; i < dn; i += 1) if (outAlpha[i]! >= 0.5) hasFg[i] = 1;
  const nearest = nearestSiteIndex(hasFg, dw, dh, 8);
  for (let i = 0; i < dn; i += 1) {
    if (outAlpha[i]! > 0 && outAlpha[i]! < 0.2 && nearest[i]! >= 0) {
      const q = nearest[i]! * 4, p = i * 4;
      outFg[p] = outFg[q]!; outFg[p + 1] = outFg[q + 1]!; outFg[p + 2] = outFg[q + 2]!;
    }
  }

  let shadowFootprint: Uint8Array = new Uint8Array(dn);
  if (shadow === 'rebuild') {
    const darkening = buildRebuiltShadowField(outAlpha, dw, dh);
    shadowFootprint = applyShadowToBackground(outRgba, outAlpha, outFg, darkening, background, dw, dh);
  } else if (shadow === 'keep' && sweep) {
    const half = new Uint8Array(dn);
    for (let i = 0; i < dn; i += 1) if (outAlpha[i]! >= 0.25) half[i] = 1;
    const distSq = squaredDistanceTransform(half, dw, dh);
    const placedLongest = Math.max(
      transform.placedBox.right - transform.placedBox.left,
      transform.placedBox.bottom - transform.placedBox.top,
    );
    const maxReach = Math.max(8, Math.round(placedLongest * 0.065));
    const darkening = new Float32Array(dn);
    const bPix = new Float64Array(3);
    const deadband = Math.max(0.018, (sweep.noiseSigma * 2.0) / 255);

    for (let dy = 0; dy < dh; dy += 1) {
      const sy = Math.round((dy + 0.5 - transform.translateY) / transform.scale - 0.5);
      if (sy < 0 || sy >= sh) continue;
      const wy = Math.min(sweep.height - 1, Math.floor((sy + 0.5) * sweep.height / sh));
      for (let dx = 0; dx < dw; dx += 1) {
        const di = dy * dw + dx;
        if (outAlpha[di]! >= 0.5) continue;
        const d = Math.sqrt(distSq[di]!);
        if (d > maxReach) continue;
        const sx = Math.round((dx + 0.5 - transform.translateX) / transform.scale - 0.5);
        if (sx < 0 || sx >= sw) continue;
        const wx = Math.min(sweep.width - 1, Math.floor((sx + 0.5) * sweep.width / sw));
        const wi = wy * sweep.width + wx;
        if (!sweep.sweepShadow[wi]) continue;
        sampleStudioSweepAt(sweep, wx, wy, bPix);
        const sp = (sy * sw + sx) * 4;
        let ratioSum = 0, rMin = Infinity, rMax = -Infinity;
        for (let c = 0; c < 3; c += 1) {
          const sRatio = rgba[sp + c]! / Math.max(1, bPix[c]!);
          rMin = Math.min(rMin, sRatio); rMax = Math.max(rMax, sRatio);
          const bClamped = Math.max(1, Math.min(255, Math.round(bPix[c]!)));
          ratioSum += SRGB8_TO_LINEAR[rgba[sp + c]!]! / Math.max(0.05, SRGB8_TO_LINEAR[bClamped]!);
        }
        if (rMax > 1.02 || rMin < 0.45 || rMax - rMin > 0.055) continue;
        const rawDrop = Math.max(0, 1 - ratioSum / 3);
        const reachFade = 1 - smoothstep(maxReach * 0.45, maxReach, d);
        const cleanFade = smoothstep(deadband, deadband * 2.8, rawDrop);
        darkening[di] = rawDrop * reachFade * cleanFade * (1 - outAlpha[di]!);
      }
    }
    shadowFootprint = applyShadowToBackground(outRgba, outAlpha, outFg, darkening, background, dw, dh);
  }

  let sourceForResample = rgba;
  if (input.toneLuts || glassModified) {
    const [lutR, lutG, lutB] = input.toneLuts ?? [null, null, null];
    const toned = rgba.slice();
    for (let i = 0; i < sw * sh; i += 1) {
      const p = i * 4;
      if (glassModified && glassModified[i]) {
        toned[p] = sourceFg[p]!;
        toned[p + 1] = sourceFg[p + 1]!;
        toned[p + 2] = sourceFg[p + 2]!;
      } else if (lutR && lutG && lutB) {
        toned[p] = lutR[toned[p]!]!;
        toned[p + 1] = lutG[toned[p + 1]!]!;
        toned[p + 2] = lutB[toned[p + 2]!]!;
      }
    }
    sourceForResample = toned;
  }
  const resampledSource = resampleSourceOpaque({ width: sw, height: sh, data: sourceForResample }, transform);
  return {
    width: dw,
    height: dh,
    rgba: outRgba,
    alpha: outAlpha,
    shadowFootprint,
    resampledSource,
    transform,
    sourceBbox,
  };
}

// ── Named colours and matte preparation shared with Ask ─────────────────────
// Ask drafts a background replacement as a live, non-destructive `color-fill` node whose GPU pass
// (`src/engine/shaders/ops/maskedColorFill.ts`) performs the same linear-light unmix as
// `decontaminateSubjectForeground` above; Keep never bakes pixels. What runs on the CPU for that
// draft (the colour words, the matte spill tightening, the grounded contact shadow and the matte
// upsample) lives here beside the batch path so both surfaces share one implementation. The colour
// words live in the dependency-free `subjectBackgroundColours.ts`, so Ask's request parser does not
// load these pixel helpers.

/**
 * Tightens outer boundary spill (`alpha <= 220`) where pixel colour matches the local exterior
 * background much closer than the eroded interior subject, removing coloured wall pockets and ghost
 * rims on solid or transparent backdrops while leaving genuine hair strands untouched.
 */
export function tightenSubjectEdgeSpill(
  width: number,
  height: number,
  rgba: Uint8Array,
  subjectAlpha: Uint8Array,
): Uint8Array {
  if (width < 4 || height < 4 || rgba.length !== width * height * 4 || subjectAlpha.length !== width * height) {
    return subjectAlpha.slice();
  }
  const out = subjectAlpha.slice();
  const radius = Math.max(3, Math.min(10, Math.round(Math.min(width, height) * 0.007)));
  const step = Math.max(1, Math.floor(radius / 2));
  const coreOffset = Math.max(1, Math.min(5, Math.round(radius * 0.5)));

  const core = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      if (subjectAlpha[idx]! < 238) continue;
      if (
        subjectAlpha[Math.max(0, y - coreOffset) * width + x]! >= 210
        && subjectAlpha[Math.min(height - 1, y + coreOffset) * width + x]! >= 210
        && subjectAlpha[row + Math.max(0, x - coreOffset)]! >= 210
        && subjectAlpha[row + Math.min(width - 1, x + coreOffset)]! >= 210
      ) {
        core[idx] = 1;
      }
    }
  }

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const a = subjectAlpha[idx]!;
      if (a === 0 || a > 220) continue;

      let fgR = 0, fgG = 0, fgB = 0, fgN = 0;
      let fbR = 0, fbG = 0, fbB = 0, fbN = 0;
      let bgR = 0, bgG = 0, bgB = 0, bgN = 0;
      const y0 = Math.max(0, y - radius), y1 = Math.min(height - 1, y + radius);
      const x0 = Math.max(0, x - radius), x1 = Math.min(width - 1, x + radius);
      for (let ny = y0; ny <= y1; ny += step) {
        const nrow = ny * width;
        for (let nx = x0; nx <= x1; nx += step) {
          const ni = nrow + nx;
          const na = subjectAlpha[ni]!;
          if (core[ni]) {
            const o = ni * 4;
            fgR += rgba[o]!; fgG += rgba[o + 1]!; fgB += rgba[o + 2]!; fgN += 1;
          } else if (na >= 235) {
            const o = ni * 4;
            fbR += rgba[o]!; fbG += rgba[o + 1]!; fbB += rgba[o + 2]!; fbN += 1;
          } else if (na <= 8) {
            const o = ni * 4;
            bgR += rgba[o]!; bgG += rgba[o + 1]!; bgB += rgba[o + 2]!; bgN += 1;
          }
        }
      }
      if (fgN === 0 && fbN > 0) {
        fgR = fbR; fgG = fbG; fgB = fbB; fgN = fbN;
      }
      if (fgN === 0 || bgN === 0) continue;
      fgR /= fgN; fgG /= fgN; fgB /= fgN;
      bgR /= bgN; bgG /= bgN; bgB /= bgN;

      const sep = Math.hypot(fgR - bgR, fgG - bgG, fgB - bgB);
      if (sep < 24) continue;
      const po = idx * 4;
      const pr = rgba[po]!, pg = rgba[po + 1]!, pb = rgba[po + 2]!;
      const distBg = Math.hypot(pr - bgR, pg - bgG, pb - bgB);
      const distFg = Math.hypot(pr - fgR, pg - fgG, pb - fgB);
      if (a <= 96) {
        const maxBgDist = Math.max(16, sep * 0.22);
        if (distBg <= maxBgDist && distBg * 2.3 < distFg) {
          const floor = Math.max(5, sep * 0.07);
          const keepRatio = Math.max(0, Math.min(1, (distBg - floor) / Math.max(9, maxBgDist - floor)));
          out[idx] = Math.round(a * keepRatio);
        }
      } else if (bgN >= 3 && distBg <= Math.max(15, sep * 0.18) && distBg * 2.8 < distFg) {
        const keepRatio = Math.max(0, Math.min(1, (distBg - 6) / 11));
        out[idx] = Math.round(a * keepRatio);
      }
    }
  }
  return out;
}

/**
 * Detects a grounded neutral contact shadow immediately beneath a non-portrait product on a smooth
 * surface and returns its soft alpha (`0..185`) so background replacement preserves natural grounding
 * instead of making tabletop products look pasted-on. Returns `null` for portraits, busy scenes, dark
 * backdrops, or subjects cropped by the bottom edge.
 */
export function extractGroundedContactShadowAlpha8(
  width: number,
  height: number,
  rgba: Uint8Array,
  subjectAlpha: Uint8Array,
  options?: Readonly<{ hasFace?: boolean }>,
): Uint8Array | null {
  if (
    options?.hasFace === true
    || width < 16
    || height < 16
    || rgba.length !== width * height * 4
    || subjectAlpha.length !== width * height
  ) {
    return null;
  }

  let minX = width, maxX = -1, minY = height, maxY = -1, subjectPixels = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (subjectAlpha[row + x]! >= 128) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        subjectPixels += 1;
      }
    }
  }
  if (subjectPixels < 16 || maxX < minX || maxY < minY) return null;
  // Waist-up portraits and edge-cropped objects touch the bottom edge; grounded tabletop products sit inside the frame.
  if (minY < Math.floor(height * 0.015) || maxY >= height - Math.max(2, Math.floor(height * 0.025))) return null;

  const objW = maxX - minX + 1;
  const objH = maxY - minY + 1;
  if (objW < 6 || objH < 6) return null;

  // Measure the surrounding studio/tabletop surface flanking the lower third of the object.
  const refY0 = Math.max(0, minY + Math.floor(objH * 0.62));
  const refY1 = Math.min(height - 1, maxY + Math.max(4, Math.round(objH * 0.14)));
  const marginInner = Math.max(3, Math.round(objW * 0.10));
  const marginOuter = Math.max(marginInner + 4, Math.round(objW * 0.35));

  let sumR = 0, sumG = 0, sumB = 0, sumY = 0, sumY2 = 0, bgSamples = 0;
  for (let y = refY0; y <= refY1; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const distLeft = minX - x;
      const distRight = x - maxX;
      const inFlank = (distLeft >= marginInner && distLeft <= marginOuter)
        || (distRight >= marginInner && distRight <= marginOuter);
      if (!inFlank) continue;
      const idx = row + x;
      if (subjectAlpha[idx]! > 8) continue;
      const o = idx * 4;
      const r = SRGB8_TO_LINEAR[rgba[o]!]!;
      const g = SRGB8_TO_LINEAR[rgba[o + 1]!]!;
      const b = SRGB8_TO_LINEAR[rgba[o + 2]!]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumR += r; sumG += g; sumB += b;
      sumY += luma; sumY2 += luma * luma;
      bgSamples += 1;
    }
  }
  if (bgSamples < 20) return null;
  const meanR = sumR / bgSamples;
  const meanG = sumG / bgSamples;
  const meanB = sumB / bgSamples;
  const meanY = sumY / bgSamples;
  const stdY = Math.sqrt(Math.max(0, sumY2 / bgSamples - meanY * meanY));
  // Dark backdrops (`meanY < 0.14`, ~sRGB 105) or textured scenes (`stdY > 0.09`) do not have a clean studio shadow to lift.
  if (meanY < 0.14 || stdY > 0.09) return null;

  const baseChromaR = meanR / meanY;
  const baseChromaG = meanG / meanY;
  const baseChromaB = meanB / meanY;

  const zoneX0 = Math.max(2, minX - Math.max(3, Math.round(objW * 0.12)));
  const zoneX1 = Math.min(width - 3, maxX + Math.max(3, Math.round(objW * 0.12)));
  const zoneY0 = Math.max(2, minY + Math.floor(objH * 0.72));
  const zoneY1 = Math.min(height - 3, maxY + Math.max(4, Math.round(objH * 0.12)));

  const candidate = new Float32Array(width * height);
  const mask = new Uint8Array(width * height);
  for (let y = zoneY0; y <= zoneY1; y += 1) {
    const row = y * width;
    for (let x = zoneX0; x <= zoneX1; x += 1) {
      const idx = row + x;
      if (subjectAlpha[idx]! >= 220) continue;
      const o = idx * 4;
      const r = SRGB8_TO_LINEAR[rgba[o]!]!;
      const g = SRGB8_TO_LINEAR[rgba[o + 1]!]!;
      const b = SRGB8_TO_LINEAR[rgba[o + 2]!]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const darkening = 1 - luma / meanY;
      if (darkening < 0.05 || darkening > 0.68) continue;
      if (luma > 0.015) {
        const chromaDiff = Math.max(
          Math.abs(r / luma - baseChromaR),
          Math.abs(g / luma - baseChromaG),
          Math.abs(b / luma - baseChromaB),
        );
        if (chromaDiff > 0.28) continue;
      }
      mask[idx] = 1;
      candidate[idx] = Math.min(0.68, (darkening - 0.03) * 0.95);
    }
  }

  // Retain only shadow components directly connected to the lower base of the subject silhouette.
  const connected = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0, tail = 0;
  for (let y = zoneY0; y <= zoneY1; y += 1) {
    const row = y * width;
    for (let x = zoneX0; x <= zoneX1; x += 1) {
      const idx = row + x;
      if (!mask[idx] || connected[idx]) continue;
      let touchesBase = false;
      for (let dy = -2; dy <= 2 && !touchesBase; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -2; dx <= 2; dx += 1) {
          const nx = x + dx;
          if (nx >= 0 && nx < width && subjectAlpha[ny * width + nx]! >= 180) {
            touchesBase = true;
            break;
          }
        }
      }
      if (touchesBase) {
        connected[idx] = 1;
        queue[tail++] = idx;
      }
    }
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % width;
    const cy = (cur - cx) / width;
    if (cx > zoneX0 && mask[cur - 1] && !connected[cur - 1]) { connected[cur - 1] = 1; queue[tail++] = cur - 1; }
    if (cx < zoneX1 && mask[cur + 1] && !connected[cur + 1]) { connected[cur + 1] = 1; queue[tail++] = cur + 1; }
    if (cy > zoneY0 && mask[cur - width] && !connected[cur - width]) { connected[cur - width] = 1; queue[tail++] = cur - width; }
    if (cy < zoneY1 && mask[cur + width] && !connected[cur + width]) { connected[cur + width] = 1; queue[tail++] = cur + width; }
  }
  if (tail < Math.max(6, Math.round(objW * 0.08))) return null;

  const field = new Float32Array(width * height);
  for (let i = 0; i < tail; i += 1) {
    const idx = queue[i]!;
    field[idx] = candidate[idx]!;
  }

  // Soften the extracted contact shadow so its outer falloff never reads as a cut-out contour.
  const blurR = Math.max(1, Math.min(8, Math.round(Math.min(width, height) * 0.006)));
  const temp = new Float32Array(width * height);
  const weightSum1D = (blurR + 1) * (blurR + 1);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = Math.max(0, zoneY0 - blurR * 2); y <= Math.min(height - 1, zoneY1 + blurR * 2); y += 1) {
      const row = y * width;
      for (let x = Math.max(0, zoneX0 - blurR * 2); x <= Math.min(width - 1, zoneX1 + blurR * 2); x += 1) {
        let sum = 0;
        for (let dx = -blurR; dx <= blurR; dx += 1) {
          const sx = x + dx < 0 ? 0 : x + dx >= width ? width - 1 : x + dx;
          sum += field[row + sx]! * (blurR + 1 - Math.abs(dx));
        }
        temp[row + x] = sum / weightSum1D;
      }
    }
    for (let y = Math.max(0, zoneY0 - blurR * 2); y <= Math.min(height - 1, zoneY1 + blurR * 2); y += 1) {
      for (let x = Math.max(0, zoneX0 - blurR * 2); x <= Math.min(width - 1, zoneX1 + blurR * 2); x += 1) {
        let sum = 0;
        for (let dy = -blurR; dy <= blurR; dy += 1) {
          const sy = y + dy < 0 ? 0 : y + dy >= height ? height - 1 : y + dy;
          sum += temp[sy * width + x]! * (blurR + 1 - Math.abs(dy));
        }
        field[y * width + x] = sum / weightSum1D;
      }
    }
  }

  const out = new Uint8Array(width * height);
  let anyShadow = false;
  for (let i = 0; i < out.length; i += 1) {
    const v = Math.round(Math.min(185, field[i]! * 255));
    if (v >= 4) {
      out[i] = v;
      anyShadow = true;
    }
  }
  return anyShadow ? out : null;
}

/** Bilinearly upsamples a working-size matte (`0..255`) to full document dimensions without stair-stepping. */
export function upsampleAlpha8Bilinear(
  src: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): Uint8Array {
  if (srcWidth === dstWidth && srcHeight === dstHeight) return src.slice();
  const out = new Uint8Array(dstWidth * dstHeight);
  for (let y = 0; y < dstHeight; y += 1) {
    const sy = Math.max(0, Math.min(srcHeight - 1, ((y + 0.5) * srcHeight) / dstHeight - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcHeight - 1, y0 + 1);
    const fy = sy - y0;
    const row0 = y0 * srcWidth;
    const row1 = y1 * srcWidth;
    const dstRow = y * dstWidth;
    for (let x = 0; x < dstWidth; x += 1) {
      const sx = Math.max(0, Math.min(srcWidth - 1, ((x + 0.5) * srcWidth) / dstWidth - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcWidth - 1, x0 + 1);
      const fx = sx - x0;
      const top = src[row0 + x0]! * (1 - fx) + src[row0 + x1]! * fx;
      const bot = src[row1 + x0]! * (1 - fx) + src[row1 + x1]! * fx;
      out[dstRow + x] = Math.round(top * (1 - fy) + bot * fy);
    }
  }
  return out;
}
