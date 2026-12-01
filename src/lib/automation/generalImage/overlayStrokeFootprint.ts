import { dilateSquare } from './criticCoverageKernel';
import { limitChromaticMarkFringe } from './markCollarRepair';

export type TextBadgeColour = 'red' | 'green' | 'blue' | 'yellow' | 'orange' | 'purple';

const TEXT_NOUN_SOURCE = '(?:texts?|lettering|promo\\w*|words?|letters?|watermarks?|overlays?|labels?|stamps?|captions?)';
const BADGE_NOUN_SOURCE = '(?:badges?|stickers?|seals?|logos?|emblems?|marks?)';
const COLOUR_ADJECTIVE_SOURCE: readonly (readonly [TextBadgeColour, string])[] = [
  ['red', '(?:red|crimson|scarlet|salmon|coral)'],
  ['green', '(?:green|emerald|lime)'],
  ['blue', '(?:blue|navy|cyan|azure)'],
  ['yellow', '(?:yellow|gold|golden|amber)'],
  ['orange', '(?:orange)'],
  ['purple', '(?:purple|violet|magenta|pink)'],
];

/** Infers a named text/badge colour from the person's request when the planner omits the colour adjective in a SAM prompt. */
export function inferRequestedTextBadgeColour(
  texts: readonly (string | null | undefined)[],
  intent: { readonly isText: boolean; readonly isBadge: boolean },
): TextBadgeColour | null {
  const nounParts: string[] = [];
  if (intent.isText) nounParts.push(TEXT_NOUN_SOURCE);
  if (intent.isBadge) nounParts.push(BADGE_NOUN_SOURCE);
  if (nounParts.length === 0) return null;
  const nounPattern = `(?:${nounParts.join('|')})`;
  for (const raw of texts) {
    if (typeof raw !== 'string' || raw.trim().length === 0) continue;
    for (const [colour, adj] of COLOUR_ADJECTIVE_SOURCE) {
      const pattern = new RegExp(`\\b${adj}\\b(?:\\s+(?!on\\b|of\\b|from\\b|in\\b|over\\b)[\\w'-]+){0,3}\\s+\\b${nounPattern}\\b`, 'i');
      if (pattern.test(raw)) return colour;
    }
  }
  return null;
}

const SRGB_TO_LINEAR_LUT = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    const c = i / 255;
    lut[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return lut;
})();

function labF(t: number): number {
  return t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116;
}

function matchesChromaColour(L: number, a: number, b: number, colour: TextBadgeColour, strict: boolean): boolean {
  switch (colour) {
    case 'red':
      return strict
        ? a > 24 && b > -8 && L > 15 && L < 92
        : a > 14 && b > -10 && L > 12 && L < 95;
    case 'green':
      return strict
        ? a < -20 && L > 15 && L < 92
        : a < -12 && L > 12 && L < 95;
    case 'blue':
      return strict
        ? b < -22 && L > 12 && L < 92
        : b < -14 && L > 10 && L < 95;
    case 'yellow':
      return strict
        ? b > 28 && a > -16 && a < 28 && L > 35 && L < 96
        : b > 18 && a > -18 && a < 30 && L > 30 && L < 97;
    case 'orange':
      return strict
        ? a > 16 && b > 24 && L > 25 && L < 92
        : a > 10 && b > 16 && L > 20 && L < 95;
    case 'purple':
      return strict
        ? a > 20 && b < -10 && L > 15 && L < 92
        : a > 12 && b < -6 && L > 12 && L < 95;
  }
}

export interface ChromaStrokeResult {
  readonly alpha: Uint8Array;
  readonly componentCount: number;
  readonly pixelCount: number;
}

/**
 * Deterministic CIE Lab chroma/stroke mask for coloured promotional text or badges.
 * Uses hysteresis (strict seed core + relaxed antialiased fringe) so full strokes are captured without grabbing neutral product surfaces,
 * and chains components across the padded product bounds so overlays extending onto white margins stay intact.
 */
export function extractChromaStrokeMask(
  rgba: Uint8Array,
  width: number,
  height: number,
  colour: TextBadgeColour,
  hostBounds?: Readonly<{ x: number; y: number; width: number; height: number }> | null,
): ChromaStrokeResult | null {
  const count = width * height;
  if (width < 1 || height < 1 || rgba.length !== count * 4) return null;
  const seed = new Uint8Array(count);
  const fringe = new Uint8Array(count);
  let totalSeed = 0;
  for (let i = 0, off = 0; i < count; i += 1, off += 4) {
    if (rgba[off + 3]! < 128) continue;
    const r = SRGB_TO_LINEAR_LUT[rgba[off]!]!;
    const g = SRGB_TO_LINEAR_LUT[rgba[off + 1]!]!;
    const b = SRGB_TO_LINEAR_LUT[rgba[off + 2]!]!;
    const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
    const y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b;
    const z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883;
    const fx = labF(x);
    const fy = labF(y);
    const fz = labF(z);
    const L = 116 * fy - 16;
    const labA = 500 * (fx - fy);
    const labB = 200 * (fy - fz);
    if (matchesChromaColour(L, labA, labB, colour, false)) {
      fringe[i] = 1;
      if (matchesChromaColour(L, labA, labB, colour, true)) {
        seed[i] = 1;
        totalSeed += 1;
      }
    }
  }
  const minSeedPerComponent = count >= 40_000 ? 12 : 4;
  if (totalSeed < minSeedPerComponent) return null;

  interface ChromaComp {
    readonly id: number;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    seedCount: number;
    area: number;
  }
  const labels = new Int32Array(count);
  const stack = new Int32Array(count);
  const comps: ChromaComp[] = [];
  let nextId = 1;
  for (let start = 0; start < count; start += 1) {
    if (!fringe[start] || labels[start] !== 0) continue;
    const id = nextId++;
    let top = 0;
    labels[start] = id;
    stack[top++] = start;
    let x0 = width;
    let y0 = height;
    let x1 = -1;
    let y1 = -1;
    let seedCount = 0;
    let area = 0;
    while (top > 0) {
      const idx = stack[--top]!;
      area += 1;
      if (seed[idx]) seedCount += 1;
      const px = idx % width;
      const py = (idx - px) / width;
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = py + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = px + dx;
          if (nx < 0 || nx >= width) continue;
          const next = ny * width + nx;
          if (fringe[next] && labels[next] === 0) {
            labels[next] = id;
            stack[top++] = next;
          }
        }
      }
    }
    if (seedCount >= minSeedPerComponent) {
      comps.push({ id, x0, y0, x1, y1, seedCount, area });
    }
  }
  if (comps.length === 0) return null;

  // Reject a lone tiny hardware indicator dot (e.g. a small red lock dot on a 1000x1000 photo).
  const survivingSeedTotal = comps.reduce((sum, item) => sum + item.seedCount, 0);
  if (count >= 40_000 && comps.length === 1 && survivingSeedTotal < 250) return null;

  let keptComps: ChromaComp[] = comps;
  if (hostBounds) {
    const pad = Math.max(16, Math.round(0.12 * Math.max(hostBounds.width, hostBounds.height)));
    const hx0 = hostBounds.x - pad;
    const hy0 = hostBounds.y - pad;
    const hx1 = hostBounds.x + hostBounds.width + pad;
    const hy1 = hostBounds.y + hostBounds.height + pad;
    const kept = new Set<number>();
    for (let i = 0; i < comps.length; i += 1) {
      const c = comps[i]!;
      if (c.x1 >= hx0 && c.x0 <= hx1 && c.y1 >= hy0 && c.y0 <= hy1) kept.add(i);
    }
    if (kept.size > 0) {
      const chainGap = Math.max(48, Math.round(0.14 * Math.max(width, height)));
      let changed = true;
      while (changed) {
        changed = false;
        for (let i = 0; i < comps.length; i += 1) {
          if (kept.has(i)) continue;
          const a = comps[i]!;
          for (const j of kept) {
            const b = comps[j]!;
            const gx = Math.max(0, Math.max(a.x0 - b.x1, b.x0 - a.x1));
            const gy = Math.max(0, Math.max(a.y0 - b.y1, b.y0 - a.y1));
            if (gx <= chainGap && gy <= chainGap) {
              kept.add(i);
              changed = true;
              break;
            }
          }
        }
      }
      keptComps = [...kept].map(i => comps[i]!);
    }
  }

  const keptIds = new Set(keptComps.map(c => c.id));
  const alpha = new Uint8Array(count);
  let pixelCount = 0;
  for (let i = 0; i < count; i += 1) {
    if (keptIds.has(labels[i]!)) {
      alpha[i] = 255;
      pixelCount += 1;
    }
  }
  return pixelCount > 0 ? { alpha, componentCount: keptComps.length, pixelCount } : null;
}

/** Minimum dilation radius (px) for deterministic text/overlay masks at 1000 px image scale. */
export const TEXT_OVERLAY_MIN_DILATE_AT_1000 = 8;
/** Maximum outward search distance (px) when detecting strong drop-shadow or halo cores around text/overlays. */
export const TEXT_OVERLAY_SHADOW_SEARCH_MAX_PX = 16;
/** Maximum outward distance (px) when tracing the soft Gaussian tail of a detected drop shadow or halo. */
export const TEXT_OVERLAY_SHADOW_TAIL_MAX_PX = 24;

export interface TextOverlayGrowOptions {
  readonly isBadge?: boolean;
}

export interface TextOverlayGrowResult {
  readonly alpha: Uint8Array;
  readonly radiusPx: number;
}

const SHADOW_RAY_DIRECTIONS: readonly (readonly [number, number])[] = [
  [1, 0], [1, 1], [0, 1], [-1, 1],
  [-1, 0], [-1, -1], [0, -1], [1, -1],
];

function pixelLuma(rgba: Uint8Array, pixelIndex: number): number {
  const off = pixelIndex * 4;
  return (0.2126 * rgba[off]! + 0.7152 * rgba[off + 1]! + 0.0722 * rgba[off + 2]!) / 255;
}

function percentileInt(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * fraction)));
  return sorted[idx]!;
}

/**
 * Measures the outward dilation radius (px) needed for a deterministic text or overlay mask to cover anti-aliasing,
 * inward feather margins, and any dark drop shadow or light halo companion (core within 16 px plus its soft tail
 * up to 24 px at >= 500 px image scale).
 * Defaults to at least 8 px at 1000 px image scale, and scales down proportionally on small images/badges.
 */
export function measureTextOverlayDilateRadius(
  alpha: Uint8Array,
  rgba: Uint8Array | null,
  width: number,
  height: number,
  options?: TextOverlayGrowOptions,
): number {
  const count = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || alpha.length !== count) {
    throw new RangeError('mask size does not match its dimensions');
  }
  const maxDim = Math.max(width, height);
  const minDim = Math.min(width, height);
  const defaultFloor = maxDim >= 500
    ? Math.max(TEXT_OVERLAY_MIN_DILATE_AT_1000, Math.min(TEXT_OVERLAY_SHADOW_SEARCH_MAX_PX, Math.round((maxDim / 1000) * TEXT_OVERLAY_MIN_DILATE_AT_1000)))
    : count >= 4096
      ? 5
      : Math.min(5, Math.max(1, Math.floor(minDim / 16)));
  const searchMax = Math.min(TEXT_OVERLAY_SHADOW_SEARCH_MAX_PX, Math.max(4, Math.floor(minDim / 4)));
  const tailSearchMax = maxDim >= 500
    ? Math.min(TEXT_OVERLAY_SHADOW_TAIL_MAX_PX, Math.max(searchMax, Math.floor(minDim / 4)))
    : searchMax;
  if (!rgba || rgba.length !== count * 4 || searchMax <= defaultFloor) return defaultFloor;
  // Small corner badges on 320 px photos sit close to dark product plinths; keep them at the compact scale floor.
  if (options?.isBadge && maxDim < 500) return defaultFloor;

  // Subsample foreground pixels along the mask boundary so measurement stays bounded (< 10 ms at 4 MP).
  const fgIndices: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (alpha[i]! >= 128) fgIndices.push(i);
  }
  if (fgIndices.length === 0) return defaultFloor;
  const sampleStep = Math.max(1, Math.floor(fgIndices.length / 4000));
  const bgProbeCount = 5;
  const minDeltaLuma = 0.08;
  // Soft Gaussian drop-shadow tails fade below 0.08 luma (~20/255) before merging into a flat panel;
  // tracing down to 0.02 (~5/255) only after a >= 0.08 core is confirmed includes the full tail without false triggers.
  const tailDeltaLuma = 0.02;
  const maxBgSpan = 0.15;
  const minValidRays = 10;
  let bestRadius = defaultFloor;

  for (const [dx, dy] of SHADOW_RAY_DIRECTIONS) {
    let validRays = 0;
    const darkExtents: number[] = [];
    const lightExtents: number[] = [];

    for (let s = 0; s < fgIndices.length; s += sampleStep) {
      const idx = fgIndices[s]!;
      const x = idx % width;
      const y = (idx - x) / width;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height || alpha[ny * width + nx]! >= 128) continue;

      const bgVals: number[] = [];
      let rayValid = true;
      for (let d = 1; d <= tailSearchMax + bgProbeCount; d += 1) {
        const px = x + dx * d;
        const py = y + dy * d;
        if (px < 0 || px >= width || py < 0 || py >= height) { rayValid = false; break; }
        const pIdx = py * width + px;
        if (alpha[pIdx]! >= 128) { rayValid = false; break; }
        if (d > tailSearchMax) bgVals.push(pixelLuma(rgba, pIdx));
      }
      if (!rayValid || bgVals.length < 3) continue;
      let bgMin = bgVals[0]!;
      let bgMax = bgVals[0]!;
      for (let k = 1; k < bgVals.length; k += 1) {
        if (bgVals[k]! < bgMin) bgMin = bgVals[k]!;
        if (bgVals[k]! > bgMax) bgMax = bgVals[k]!;
      }
      if (bgMax - bgMin > maxBgSpan) continue;
      validRays += 1;
      const bgLuma = percentileInt(bgVals, 0.5);

      // Walk outward from the boundary for a contiguous dark companion (drop shadow) or light companion (halo/outline).
      let darkEnd = 0;
      let darkGap = 0;
      for (let d = 1; d <= searchMax; d += 1) {
        const val = pixelLuma(rgba, (y + dy * d) * width + (x + dx * d));
        if (bgLuma - val >= minDeltaLuma) {
          if (darkEnd > 0 || d <= 3) { darkEnd = d; darkGap = 0; }
          else break;
        } else {
          darkGap += 1;
          if (darkGap >= 2 && darkEnd > 0) break;
          if (d > 3 && darkEnd === 0) break;
        }
      }
      if (darkEnd >= 3) {
        let tailEnd = darkEnd;
        for (let d = darkEnd + 1; d <= tailSearchMax; d += 1) {
          const val = pixelLuma(rgba, (y + dy * d) * width + (x + dx * d));
          if (bgLuma - val >= tailDeltaLuma) tailEnd = d;
          else break;
        }
        darkExtents.push(tailEnd);
      }

      let lightEnd = 0;
      let lightGap = 0;
      for (let d = 1; d <= searchMax; d += 1) {
        const val = pixelLuma(rgba, (y + dy * d) * width + (x + dx * d));
        if (val - bgLuma >= minDeltaLuma) {
          if (lightEnd > 0 || d <= 3) { lightEnd = d; lightGap = 0; }
          else break;
        } else {
          lightGap += 1;
          if (lightGap >= 2 && lightEnd > 0) break;
          if (d > 3 && lightEnd === 0) break;
        }
      }
      if (lightEnd >= 3) {
        let tailEnd = lightEnd;
        for (let d = lightEnd + 1; d <= tailSearchMax; d += 1) {
          const val = pixelLuma(rgba, (y + dy * d) * width + (x + dx * d));
          if (val - bgLuma >= tailDeltaLuma) tailEnd = d;
          else break;
        }
        lightExtents.push(tailEnd);
      }
    }

    if (validRays < minValidRays) continue;
    const minSupport = Math.max(8, Math.floor(validRays * 0.35));
    for (const extents of [darkExtents, lightExtents]) {
      if (extents.length >= minSupport) {
        const measured = Math.ceil(percentileInt(extents, 0.75)) + 2;
        bestRadius = Math.max(bestRadius, Math.min(tailSearchMax, measured));
      }
    }
  }
  return bestRadius;
}

/** Grows a deterministic text/overlay mask to cover anti-aliasing and any measured shadow or halo companion. */
export function growTextOverlayMask(
  alpha: Uint8Array,
  rgba: Uint8Array | null,
  width: number,
  height: number,
  options?: TextOverlayGrowOptions,
): TextOverlayGrowResult {
  const radiusPx = measureTextOverlayDilateRadius(alpha, rgba, width, height, options);
  const binary = Uint8Array.from(alpha, value => value >= 128 ? 1 : 0);
  const grown = dilateSquare(binary, width, height, radiusPx);
  for (let i = 0; i < grown.length; i++) grown[i] = grown[i]! * 255;
  return { alpha: grown, radiusPx };
}


export interface OverlayStrokeCompletionOptions {
  readonly maxGapPx?: number;
  readonly colour?: TextBadgeColour | null;
  readonly permission?: Uint8Array | null;
  readonly sigmaFlat?: number | null;
}

export interface OverlayStrokeCompletionStats {
  readonly candidatesEvaluated: number;
  readonly bridgedPixels: number;
  readonly hardwareRejected: number;
  readonly outwardRejected: number;
}

export interface OverlayStrokeCompletionResult {
  readonly core: Uint8Array;
  readonly stats: OverlayStrokeCompletionStats;
}

const COMPLETION_AXES: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

/**
 * Closed-envelope <= 4 px interior gap completion for verified overlay strokes.
 * Bridges non-core pixels strictly spanned on opposite directions by verified ink transitions
 * (e.g. JPEG-desaturated stroke breaks or outlined character interiors) while excluding dark
 * stamped hardware/locks and never expanding outward beyond verified ink anchors (ADR 0180).
 */
export function completeOverlayStrokes(
  rgba: Uint8Array,
  core: Uint8Array,
  width: number,
  height: number,
  options?: OverlayStrokeCompletionOptions,
): OverlayStrokeCompletionResult {
  const count = width * height;
  const completed = core.slice();
  if (width < 1 || height < 1 || rgba.length !== count * 4 || core.length !== count) {
    return {
      core: completed,
      stats: { candidatesEvaluated: 0, bridgedPixels: 0, hardwareRejected: 0, outwardRejected: 0 },
    };
  }
  const permission = options?.permission && options.permission.length === count ? options.permission : null;
  const colour = options?.colour ?? null;
  const maxGap = Math.max(1, Math.min(4, Math.floor(options?.maxGapPx ?? 4)));

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      if (core[idx]! < 128 || (permission && permission[idx] === 0)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) {
    return {
      core: completed,
      stats: { candidatesEvaluated: 0, bridgedPixels: 0, hardwareRejected: 0, outwardRejected: 0 },
    };
  }

  // Build local summed-area tables of non-core opaque pixels so each interior gap gets an O(1) background estimate.
  const pad = maxGap + 6;
  const bx0 = Math.max(0, minX - pad);
  const by0 = Math.max(0, minY - pad);
  const bx1 = Math.min(width, maxX + pad + 1);
  const by1 = Math.min(height, maxY + pad + 1);
  const bw = bx1 - bx0;
  const bh = by1 - by0;
  const stride = bw + 1;
  const satR = new Float64Array((bw + 1) * (bh + 1));
  const satG = new Float64Array((bw + 1) * (bh + 1));
  const satB = new Float64Array((bw + 1) * (bh + 1));
  const satC = new Int32Array((bw + 1) * (bh + 1));

  for (let ly = 0; ly < bh; ly += 1) {
    const gy = by0 + ly;
    const row = gy * width;
    const dstRow = (ly + 1) * stride;
    const prevRow = ly * stride;
    let runR = 0;
    let runG = 0;
    let runB = 0;
    let runC = 0;
    for (let lx = 0; lx < bw; lx += 1) {
      const idx = row + bx0 + lx;
      const off = idx * 4;
      if (core[idx]! < 128 && rgba[off + 3]! >= 128) {
        runR += rgba[off]!;
        runG += rgba[off + 1]!;
        runB += rgba[off + 2]!;
        runC += 1;
      }
      const di = dstRow + lx + 1;
      const pi = prevRow + lx + 1;
      satR[di] = satR[pi]! + runR;
      satG[di] = satG[pi]! + runG;
      satB[di] = satB[pi]! + runB;
      satC[di] = satC[pi]! + runC;
    }
  }

  const totalNonCore = satC[bh * stride + bw]!;
  if (totalNonCore < 4) {
    return {
      core: completed,
      stats: { candidatesEvaluated: 0, bridgedPixels: 0, hardwareRejected: 0, outwardRejected: 0 },
    };
  }
  const fallbackBgR = satR[bh * stride + bw]! / totalNonCore;
  const fallbackBgG = satG[bh * stride + bw]! / totalNonCore;
  const fallbackBgB = satB[bh * stride + bw]! / totalNonCore;

  const localBgRadius = 8;
  const noiseFloor = Math.max(8, (options?.sigmaFlat ?? 1.8) * 3.5);
  let candidatesEvaluated = 0;
  let bridgedPixels = 0;
  let hardwareRejected = 0;
  let outwardRejected = 0;

  const isCoreAllowed = (x: number, y: number): boolean => {
    if (x < 0 || x >= width || y < 0 || y >= height) return false;
    const idx = y * width + x;
    return core[idx]! >= 128 && (!permission || permission[idx]! > 0);
  };

  for (let y = minY; y <= maxY; y += 1) {
    const row = y * width;
    for (let x = minX; x <= maxX; x += 1) {
      const idx = row + x;
      if (core[idx]! >= 128) continue;
      if (permission && permission[idx] === 0) continue;
      const off = idx * 4;
      if (rgba[off + 3]! < 128) continue;

      let spannedCardinal = 0;
      let spannedDiagonal = 0;
      let hasHorizSpan = false;
      let hasVertSpan = false;
      let minGapLen = maxGap + 1;
      let anchorR = 0;
      let anchorG = 0;
      let anchorB = 0;
      let anchorSamples = 0;
      let minAnchorLuma = 255;

      for (let axisIndex = 0; axisIndex < COMPLETION_AXES.length; axisIndex += 1) {
        const [dx, dy] = COMPLETION_AXES[axisIndex]!;
        let posIdx = -1;
        let dPos = 0;
        for (let step = 1; step <= maxGap; step += 1) {
          const nx = x + dx * step;
          const ny = y + dy * step;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;
          const nIdx = ny * width + nx;
          if (permission && permission[nIdx] === 0) break;
          if (core[nIdx]! >= 128) {
            posIdx = nIdx;
            dPos = step;
            break;
          }
        }
        if (posIdx < 0) continue;

        let negIdx = -1;
        let dNeg = 0;
        const maxNeg = maxGap + 1 - dPos;
        for (let step = 1; step <= maxNeg; step += 1) {
          const nx = x - dx * step;
          const ny = y - dy * step;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;
          const nIdx = ny * width + nx;
          if (permission && permission[nIdx] === 0) break;
          if (core[nIdx]! >= 128) {
            negIdx = nIdx;
            dNeg = step;
            break;
          }
        }
        if (negIdx < 0) continue;

        const gapLen = dPos + dNeg - 1;
        if (gapLen > maxGap) continue;
        if (axisIndex === 0) {
          spannedCardinal += 1;
          hasHorizSpan = true;
        } else if (axisIndex === 1) {
          spannedCardinal += 1;
          hasVertSpan = true;
        } else {
          spannedDiagonal += 1;
        }
        if (gapLen < minGapLen) minGapLen = gapLen;

        const pOff = posIdx * 4;
        const nOff = negIdx * 4;
        const pr = rgba[pOff]!;
        const pg = rgba[pOff + 1]!;
        const pb = rgba[pOff + 2]!;
        const nr = rgba[nOff]!;
        const ng = rgba[nOff + 1]!;
        const nb = rgba[nOff + 2]!;
        anchorR += pr + nr;
        anchorG += pg + ng;
        anchorB += pb + nb;
        anchorSamples += 2;
        const pLuma = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
        const nLuma = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
        if (pLuma < minAnchorLuma) minAnchorLuma = pLuma;
        if (nLuma < minAnchorLuma) minAnchorLuma = nLuma;
      }

      const spannedAxes = spannedCardinal + spannedDiagonal;
      if (spannedAxes === 0) {
        if (isCoreAllowed(x - 1, y) || isCoreAllowed(x + 1, y) || isCoreAllowed(x, y - 1) || isCoreAllowed(x, y + 1)) {
          outwardRejected += 1;
        }
        continue;
      }
      candidatesEvaluated += 1;

      // Reject an open 90-degree L-corner bridged only across a single diagonal (e.g. inside a 'C' glyph).
      if (spannedCardinal === 0 && spannedDiagonal === 1) {
        const left = isCoreAllowed(x - 1, y);
        const right = isCoreAllowed(x + 1, y);
        const up = isCoreAllowed(x, y - 1);
        const down = isCoreAllowed(x, y + 1);
        if ((left !== right) && (up !== down)) {
          outwardRejected += 1;
          continue;
        }
      }

      const wx0 = Math.max(0, x - bx0 - localBgRadius);
      const wy0 = Math.max(0, y - by0 - localBgRadius);
      const wx1 = Math.min(bw, x - bx0 + localBgRadius + 1);
      const wy1 = Math.min(bh, y - by0 + localBgRadius + 1);
      const i11 = wy1 * stride + wx1;
      const i01 = wy1 * stride + wx0;
      const i10 = wy0 * stride + wx1;
      const i00 = wy0 * stride + wx0;
      const bgCnt = satC[i11]! - satC[i01]! - satC[i10]! + satC[i00]!;
      const bgR = bgCnt >= 4 ? (satR[i11]! - satR[i01]! - satR[i10]! + satR[i00]!) / bgCnt : fallbackBgR;
      const bgG = bgCnt >= 4 ? (satG[i11]! - satG[i01]! - satG[i10]! + satG[i00]!) / bgCnt : fallbackBgG;
      const bgB = bgCnt >= 4 ? (satB[i11]! - satB[i01]! - satB[i10]! + satB[i00]!) / bgCnt : fallbackBgB;
      const bgLuma = 0.2126 * bgR + 0.7152 * bgG + 0.0722 * bgB;

      const r = rgba[off]!;
      const g = rgba[off + 1]!;
      const b = rgba[off + 2]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);

      const inkR = anchorR / anchorSamples;
      const inkG = anchorG / anchorSamples;
      const inkB = anchorB / anchorSamples;
      const inkLuma = 0.2126 * inkR + 0.7152 * inkG + 0.0722 * inkB;
      const inkChroma = Math.max(inkR, inkG, inkB) - Math.min(inkR, inkG, inkB);

      // Exclude dark stamped hardware, keyholes, and recessed locks spanned between ink strokes.
      const isDarkChromaticHardware = colour !== null && luma < 78 && chroma < 24 && luma < bgLuma - 18;
      const isDarkRecessHardware = luma < 55 && chroma < 20 && luma < minAnchorLuma - 12 && luma < bgLuma - 20;
      if (isDarkChromaticHardware || isDarkRecessHardware) {
        hardwareRejected += 1;
        continue;
      }

      // Veto contrasting-hue product features passing between strokes unless enclosed on both cardinal axes.
      if (colour !== null || inkChroma >= 28) {
        const hueDot = (r - g) * (inkR - inkG) + (g - b) * (inkG - inkB) + (b - r) * (inkB - inkR);
        if (chroma >= 28 && hueDot < 0 && spannedCardinal < 2) continue;
      }

      const bgDiff = Math.max(Math.abs(r - bgR), Math.abs(g - bgG), Math.abs(b - bgB));
      const lumaDiff = Math.abs(luma - bgLuma);

      // Verify departure from the immediate non-core pixels outside the stroke along an unspanned cardinal axis,
      // preventing an adjacent contrasting feature (e.g. a nearby brand logo) from skewing the local box mean.
      let matchesOutsideBg = false;
      if (spannedCardinal < 2) {
        const probeAxes: readonly (readonly [number, number])[] = !hasHorizSpan && !hasVertSpan
          ? [[0, 1], [1, 0]]
          : hasHorizSpan
            ? [[0, 1]]
            : [[1, 0]];
        const maxProbe = Math.min(64, Math.max(16, maxX - minX + 4, maxY - minY + 4));
        for (const [pdx, pdy] of probeAxes) {
          let closeMatch = 0;
          for (const dir of [-1, 1] as const) {
            for (let step = 1; step <= maxProbe; step += 1) {
              const px = x + pdx * dir * step;
              const py = y + pdy * dir * step;
              if (px < bx0 || px >= bx1 || py < by0 || py >= by1) break;
              const pIdx = py * width + px;
              if (core[pIdx]! >= 128) break;
              if (px >= minX && px <= maxX && py >= minY && py <= maxY) continue;
              const pOff = pIdx * 4;
              if (rgba[pOff + 3]! < 128) break;
              const d = Math.max(
                Math.abs(r - rgba[pOff]!),
                Math.abs(g - rgba[pOff + 1]!),
                Math.abs(b - rgba[pOff + 2]!),
              );
              if (d <= Math.max(6, noiseFloor * 0.75)) closeMatch += 1;
              break;
            }
          }
          if (closeMatch >= 2) {
            matchesOutsideBg = true;
            break;
          }
        }
      }
      if (matchesOutsideBg) continue;

      const vr = inkR - bgR;
      const vg = inkG - bgG;
      const vb = inkB - bgB;
      const v2 = vr * vr + vg * vg + vb * vb;
      const proj = v2 > 16 ? ((r - bgR) * vr + (g - bgG) * vg + (b - bgB) * vb) / v2 : 0;
      const perp = Math.hypot((r - bgR) - proj * vr, (g - bgG) - proj * vg, (b - bgB) - proj * vb);
      const hasResidualChroma = colour === null || chroma >= 6;
      const matchesInkTransition = hasResidualChroma && v2 > 144 && proj >= 0.18 && proj <= 1.35
        && perp <= Math.max(30, noiseFloor * 3.2) && bgDiff >= Math.max(10, noiseFloor);

      const enclosedInterior = (spannedCardinal === 2 && bgDiff >= Math.max(12, noiseFloor))
        || (spannedCardinal >= 1 && spannedAxes >= 2 && bgDiff >= Math.max(16, noiseFloor * 1.4));

      const neutralTransition = colour === null && inkChroma < 28 && (
        ((luma - bgLuma) * (inkLuma - bgLuma) > 0 && lumaDiff >= Math.max(10, noiseFloor))
        || (minGapLen <= 3 && lumaDiff >= Math.max(16, noiseFloor * 1.8) && Math.abs(inkLuma - bgLuma) >= 16)
      );

      if (matchesInkTransition || enclosedInterior || neutralTransition) {
        completed[idx] = 255;
        bridgedPixels += 1;
      }
    }
  }

  return {
    core: completed,
    stats: { candidatesEvaluated, bridgedPixels, hardwareRejected, outwardRejected },
  };
}

export interface OverlayStrokeFootprint {
  readonly core: Uint8Array;
  readonly alpha: Uint8Array;
  readonly radiusPx: number;
  readonly completionStats?: OverlayStrokeCompletionStats;
}

/** Start from source chroma or a detector's stroke mask. An approval or repair rectangle only clips that evidence. */
export function overlayStrokeFootprint(
  rgba: Uint8Array,
  width: number,
  height: number,
  colour: TextBadgeColour | null,
  detectedStrokes?: Uint8Array,
  permission?: Uint8Array,
): OverlayStrokeFootprint | null {
  const count = width * height;
  if (rgba.length !== count * 4 || (detectedStrokes && detectedStrokes.length !== count)
    || (permission && permission.length !== count)) return null;
  const detected = colour === null ? detectedStrokes : extractChromaStrokeMask(rgba, width, height, colour)?.alpha;
  if (!detected) return null;
  const rawCore = new Uint8Array(count);
  let coreSize = 0;
  for (let i = 0; i < count; i++) {
    if (detected[i]! < 128 || permission?.[i] === 0) continue;
    rawCore[i] = 255;
    coreSize++;
  }
  if (coreSize === 0 || coreSize > count * 0.2) return null;
  const completed = completeOverlayStrokes(rgba, rawCore, width, height, {
    colour,
    permission: permission ?? null,
  });
  const core = completed.core;
  coreSize += completed.stats.bridgedPixels;
  if (coreSize > count * 0.25) return null;
  // The generic region includes extra working room for segmentation and repair. Paid edits use the measured
  // tail without that margin, or the smaller antialias collar when there is no confirmed shadow.
  const measured = measureTextOverlayDilateRadius(core, rgba, width, height);
  const floor = measureTextOverlayDilateRadius(core, null, width, height);
  const radiusPx = Math.max(1, measured > floor ? Math.max(floor, measured - 3) : Math.floor(floor * 0.75));
  const envelope = dilateSquare(core, width, height, radiusPx);
  const alpha = permission ? envelope.slice() : envelope;
  let footprintSize = 0;
  for (let i = 0; i < count; i++) {
    if (!alpha[i]) continue;
    alpha[i] = permission?.[i] ?? 255;
    if (alpha[i]) footprintSize++;
  }
  if (footprintSize === 0 || footprintSize > count * 0.35) return null;
  if (colour !== null) limitChromaticMarkFringe(rgba, core, alpha, width, height, envelope);
  return { core, alpha, radiusPx, completionStats: completed.stats };
}
