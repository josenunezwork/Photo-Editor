import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { dilateSquare } from './criticCoverageKernel';
import type { ScenePixelBox } from './sceneModelTypes';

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
const STROKE_AXES = SHADOW_RAY_DIRECTIONS.slice(0, 4);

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


export interface OverlayStrokeFootprint {
  readonly core: Uint8Array;
  readonly alpha: Uint8Array;
  readonly radiusPx: number;
}

function colourOpponent(r: number, g: number, b: number, colour: TextBadgeColour): number {
  switch (colour) {
    case 'red': return r - Math.max(g, b);
    case 'green': return g - Math.max(r, b);
    case 'blue': return b - Math.min(r, g);
    case 'yellow': return Math.min(r, g) - b;
    case 'orange': return Math.min(r - g, g - b);
    case 'purple': return Math.min(r, b) - g;
  }
}

/** Corroborates a weak stroke with a chroma rise between two samples from the same surface. */
function localStrokeEvidence(
  rgba: Uint8Array, width: number, height: number, colour: TextBadgeColour,
  near: ScenePixelBox, contrast: Uint8Array, permission: Uint8Array, covered?: Uint8Array,
): Uint8Array {
  const evidence = new Uint8Array(width * height);
  const span = Math.max(4, Math.round(Math.max(width, height) * 0.025));
  const opponent = new Int16Array(evidence.length);
  for (let i = 0, p = 0; i < opponent.length; i++, p += 4) {
    opponent[i] = colourOpponent(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!, colour);
  }
  for (let y = near.y; y < near.y + near.height; y++) {
    for (let x = near.x; x < near.x + near.width; x++) {
      const i = y * width + x;
      const chroma = opponent[i]!;
      if (!permission[i] || !contrast[i] || covered?.[i] || rgba[i * 4 + 3]! < 128 || chroma < 8) continue;
      for (const [dx, dy] of STROKE_AXES) {
        const step = dy * width + dx;
        for (let distance = 2; distance <= span; distance *= 2) {
          const xx = dx * distance, yy = dy * distance;
          if (x - Math.abs(xx) < 0 || x + Math.abs(xx) >= width || y - yy < 0 || y + yy >= height) break;
          const first = i - step * distance, second = i + step * distance;
          if (chroma - Math.max(opponent[first]!, opponent[second]!) < 8) continue;
          const a = first * 4, b = second * 4;
          if (rgba[a + 3]! < 128 || rgba[b + 3]! < 128) continue;
          if (Math.max(Math.abs(rgba[a]! - rgba[b]!), Math.abs(rgba[a + 1]! - rgba[b + 1]!),
            Math.abs(rgba[a + 2]! - rgba[b + 2]!)) > 20) continue;
          evidence[i] = 255;
          break;
        }
        if (evidence[i]) break;
      }
    }
  }
  return evidence;
}

/** Keeps the established footprint unless source evidence identifies an uncovered stroke or a solid colour block. */
export function scopedOverlayStrokeFootprint(
  rgba: Uint8Array, width: number, height: number, colour: TextBadgeColour,
  near: ScenePixelBox, permission: Uint8Array, contrast?: Uint8Array,
): { readonly footprint: OverlayStrokeFootprint | null; readonly blockedSolid: boolean } {
  const chroma = extractChromaStrokeMask(rgba, width, height, colour)?.alpha;
  const ordinary = chroma ? footprintFromCore(rgba, width, height, chroma, permission) : null;
  const local = contrast && localStrokeEvidence(rgba, width, height, colour, near, contrast, permission, ordinary?.alpha);
  // Use the whole component to distinguish a block from a stroke when the seed clips its edge.
  const candidates = permission.map((_allowed, i) => chroma?.[i] || local?.[i] ? 255 : 0);
  const { labels, components } = labelComponents(candidates, width, height);
  const rejected = new Set<number>();
  const supported = new Set<number>();
  const minBlockSide = Math.max(12, Math.round(Math.max(width, height) * 0.035));
  const minStrokeArea = Math.max(8, Math.round(Math.max(width, height) * 0.045));
  const lostPixels = new Uint32Array(components.length + 1);
  const inScope = new Uint8Array(components.length + 1);
  for (let i = 0; i < labels.length; i++) {
    if (!labels[i] || !permission[i]) continue;
    inScope[labels[i]!] = 1;
    if (local?.[i]) lostPixels[labels[i]!]!++;
  }
  for (const { id, box, pixels } of components) {
    if (!inScope[id]) continue;
    const shortSide = Math.min(box.width, box.height);
    const longSide = Math.max(box.width, box.height);
    if (shortSide >= minBlockSide && longSide <= 3 * shortSide && pixels >= 0.85 * box.width * box.height) {
      rejected.add(id);
    } else if (lostPixels[id]! >= minStrokeArea) {
      supported.add(id);
    }
  }
  if (!rejected.size && !supported.size) return { footprint: ordinary, blockedSolid: false };
  const base = rejected.size && chroma
    ? footprintFromCore(rgba, width, height, chroma.map((value, i) => rejected.has(labels[i]!) ? 0 : value), permission)
    : ordinary;
  const core = base?.core.slice() ?? new Uint8Array(candidates.length);
  const alpha = base?.alpha.slice() ?? new Uint8Array(candidates.length);
  let corePixels = 0, footprintPixels = 0;
  for (let i = 0; i < core.length; i++) {
    const id = labels[i]!;
    if (rejected.has(id)) alpha[i] = 0;
    // Recovered evidence earns those pixels only. A wider collar could include adjacent hardware.
    if (local?.[i] && supported.has(id)) {
      core[i] = 255;
      alpha[i] = permission[i]!;
    }
    if (core[i]) corePixels++;
    if (alpha[i]) footprintPixels++;
  }
  const footprint = corePixels > 0 && corePixels <= core.length * 0.2 && footprintPixels <= core.length * 0.35
    ? { core, alpha, radiusPx: base?.radiusPx ?? 0 } : null;
  return { footprint, blockedSolid: rejected.size > 0 };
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
  return detected ? footprintFromCore(rgba, width, height, detected, permission) : null;
}

function footprintFromCore(
  rgba: Uint8Array, width: number, height: number, detected: Uint8Array, permission?: Uint8Array,
): OverlayStrokeFootprint | null {
  const count = width * height;
  const core = new Uint8Array(count);
  let coreSize = 0;
  for (let i = 0; i < count; i++) {
    if (detected[i]! < 128 || permission?.[i] === 0) continue;
    core[i] = 255;
    coreSize++;
  }
  if (coreSize === 0 || coreSize > count * 0.2) return null;
  // The generic region includes extra working room for segmentation and repair. Paid edits use the measured
  // tail without that margin, or the smaller antialias collar when there is no confirmed shadow.
  const measured = measureTextOverlayDilateRadius(core, rgba, width, height);
  const floor = measureTextOverlayDilateRadius(core, null, width, height);
  const radiusPx = Math.max(1, measured > floor ? Math.max(floor, measured - 3) : Math.floor(floor * 0.75));
  const alpha = dilateSquare(core, width, height, radiusPx);
  let footprintSize = 0;
  for (let i = 0; i < count; i++) {
    if (!alpha[i]) continue;
    alpha[i] = permission?.[i] ?? 255;
    if (alpha[i]) footprintSize++;
  }
  if (footprintSize === 0 || footprintSize > count * 0.35) return null;
  return { core, alpha, radiusPx };
}
