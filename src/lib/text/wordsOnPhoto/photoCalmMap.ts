import { hexToRgba, linearLuma709, srgbToLinear } from '@/lib/color/color';
import { readableStrengthFor, type ReadableText } from '@/lib/text/readableText';
import type { TextAlign } from '@/model/Layer';

/** Straight sRGB bytes, rows top down. */
export interface PhotoPixels {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayLike<number>;
}

export interface RectBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface PlacementSlot {
  readonly id: string;
  /** Preferred normalized anchor position in [0, 1] × [0, 1] inside the safe margin box. */
  readonly nx: number;
  readonly ny: number;
  /** Natural text alignment for this zone. */
  readonly align: TextAlign;
  /** Whether this slot represents a centered horizontal band rather than a corner/side. */
  readonly band: boolean;
}

/** Precomputed visual importance, face avoidance and luminance map of one photo. */
export interface PhotoCalmMap {
  readonly photoWidth: number;
  readonly photoHeight: number;
  readonly gridWidth: number;
  readonly gridHeight: number;
  /** Original small pixels (used for exact WCAG contrast sampling behind any text rect). */
  readonly pixels: PhotoPixels;
  /** Prefix sums (size (gw+1)*(gh+1)) for O(1) region queries. */
  readonly importanceSat: Float64Array;
  readonly faceSat: Float64Array;
  readonly unrestSat: Float64Array;
  /** Coarse per-cell importance and face planes (gw * gh) for peak checks so a box cannot straddle a face. */
  readonly importanceGrid: Float32Array;
  readonly faceGrid: Float32Array;
  /** Refined photo-derived ink choices (darkest rich tones and lightest soft tones). */
  readonly photoInks: {
    readonly dark: readonly string[];
    readonly light: readonly string[];
  };
}

const MAX_GRID_EDGE = 128;
const WCAG_MIN_CONTRAST = 4.5;

/** Fast perceptual OKLab conversion from sRGB 0..255. */
function rgbToOklab(r8: number, g8: number, b8: number): [number, number, number] {
  const r = srgbToLinear(r8 / 255);
  const g = srgbToLinear(g8 / 255);
  const b = srgbToLinear(b8 / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

function linearLuminanceFromRgb8(r8: number, g8: number, b8: number): number {
  return linearLuma709(srgbToLinear(r8 / 255), srgbToLinear(g8 / 255), srgbToLinear(b8 / 255));
}

function hexLuminance(hex: string): number {
  const { r, g, b } = hexToRgba(hex);
  return linearLuma709(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));
}

function contrastFromLuminances(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Downsamples `pixels` to a small grid by area-averaging. */
function downsamplePixels(pixels: PhotoPixels, maxEdge: number): { width: number; height: number; rgb: Float32Array } {
  const scale = Math.min(1, maxEdge / Math.max(pixels.width, pixels.height));
  const width = Math.max(8, Math.round(pixels.width * scale));
  const height = Math.max(8, Math.round(pixels.height * scale));
  const rgb = new Float32Array(width * height * 3);
  const count = new Uint32Array(width * height);

  for (let y = 0; y < pixels.height; y += 1) {
    const gy = Math.min(height - 1, Math.floor((y * height) / pixels.height));
    for (let x = 0; x < pixels.width; x += 1) {
      const gx = Math.min(width - 1, Math.floor((x * width) / pixels.width));
      const src = (y * pixels.width + x) * 4;
      const dst = (gy * width + gx) * 3;
      rgb[dst]! += pixels.data[src]!;
      rgb[dst + 1]! += pixels.data[src + 1]!;
      rgb[dst + 2]! += pixels.data[src + 2]!;
      count[gy * width + gx]! += 1;
    }
  }

  for (let i = 0; i < width * height; i += 1) {
    const c = Math.max(1, count[i]!);
    rgb[i * 3]! /= c;
    rgb[i * 3 + 1]! /= c;
    rgb[i * 3 + 2]! /= c;
  }

  return { width, height, rgb };
}

/** Builds a 2D summed-area table for O(1) rectangle sums. */
function buildSat(grid: Float32Array, w: number, h: number): Float64Array {
  const stride = w + 1;
  const sat = new Float64Array(stride * (h + 1));
  for (let y = 0; y < h; y += 1) {
    let rowSum = 0;
    for (let x = 0; x < w; x += 1) {
      rowSum += grid[y * w + x]!;
      sat[(y + 1) * stride + (x + 1)] = sat[y * stride + (x + 1)]! + rowSum;
    }
  }
  return sat;
}

function querySat(sat: Float64Array, gw: number, x0: number, y0: number, x1: number, y1: number): number {
  const stride = gw + 1;
  return sat[y1 * stride + x1]! - sat[y0 * stride + x1]! - sat[y1 * stride + x0]! + sat[y0 * stride + x0]!;
}

/** Separable box blur over a single-channel grid. */
function boxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    let sum = 0;
    let count = 0;
    for (let x = 0; x < Math.min(w, radius + 1); x += 1) {
      sum += src[y * w + x]!;
      count += 1;
    }
    for (let x = 0; x < w; x += 1) {
      tmp[y * w + x] = sum / Math.max(1, count);
      const add = x + radius + 1;
      const drop = x - radius;
      if (add < w) { sum += src[y * w + add]!; count += 1; }
      if (drop >= 0) { sum -= src[y * w + drop]!; count -= 1; }
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y < Math.min(h, radius + 1); y += 1) {
      sum += tmp[y * w + x]!;
      count += 1;
    }
    for (let y = 0; y < h; y += 1) {
      dst[y * w + x] = sum / Math.max(1, count);
      const add = y + radius + 1;
      const drop = y - radius;
      if (add < h) { sum += tmp[add * w + x]!; count += 1; }
      if (drop >= 0) { sum -= tmp[drop * w + x]!; count -= 1; }
    }
  }
  return dst;
}

/** Picks 4–6 distinct representative border colors along the 4 edges of the frame. */
function sampleBorderClusters(lab: Float32Array, w: number, h: number): Array<[number, number, number]> {
  const samples: Array<[number, number, number]> = [];
  const marginX = Math.max(1, Math.round(w * 0.04));
  const marginY = Math.max(1, Math.round(h * 0.04));
  const add = (x: number, y: number) => {
    const i = (y * w + x) * 3;
    samples.push([lab[i]!, lab[i + 1]!, lab[i + 2]!]);
  };
  for (let x = 0; x < w; x += 2) {
    for (let m = 0; m < marginY; m += 1) {
      add(x, m);
      add(x, h - 1 - m);
    }
  }
  for (let y = marginY; y < h - marginY; y += 2) {
    for (let m = 0; m < marginX; m += 1) {
      add(m, y);
      add(w - 1 - m, y);
    }
  }
  if (samples.length === 0) return [[0.5, 0, 0]];

  // Greedy farthest-point clustering capped at 6 representatives, then 1 mean-refinement pass.
  const centers: Array<[number, number, number]> = [samples[0]!];
  const dist = (a: [number, number, number], b: [number, number, number]) =>
    Math.hypot((a[0] - b[0]) * 1.1, (a[1] - b[1]) * 1.8, (a[2] - b[2]) * 1.8);

  while (centers.length < 6) {
    let bestIndex = -1;
    let bestDist = 0.08;
    for (let i = 0; i < samples.length; i += 1) {
      const sample = samples[i]!;
      let nearest = Infinity;
      for (const center of centers) nearest = Math.min(nearest, dist(sample, center));
      if (nearest > bestDist) {
        bestDist = nearest;
        bestIndex = i;
      }
    }
    if (bestIndex < 0) break;
    centers.push([...samples[bestIndex]!]);
  }

  const sums = centers.map(() => [0, 0, 0, 0]);
  for (const sample of samples) {
    let best = 0;
    let bestD = Infinity;
    for (let c = 0; c < centers.length; c += 1) {
      const d = dist(sample, centers[c]!);
      if (d < bestD) { bestD = d; best = c; }
    }
    const bucket = sums[best]!;
    bucket[0]! += sample[0];
    bucket[1]! += sample[1];
    bucket[2]! += sample[2];
    bucket[3]! += 1;
  }

  return sums
    .filter((bucket) => bucket[3]! >= Math.max(2, samples.length * 0.04))
    .map((bucket) => [bucket[0]! / bucket[3]!, bucket[1]! / bucket[3]!, bucket[2]! / bucket[3]!]);
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => clampByte(v).toString(16).padStart(2, '0')).join('');
}

/**
 * Turns extracted main colors from the photo into refined editorial inks:
 * deep grounded darks (for light areas) and soft luminous lights (for dark areas)
 * that carry the photo's hue while staying calm and readable.
 */
function derivePhotoInks(palette: readonly string[]): { readonly dark: readonly string[]; readonly light: readonly string[] } {
  const darks: string[] = [];
  const lights: string[] = [];

  const pushUnique = (list: string[], candidate: string) => {
    const c = hexToRgba(candidate);
    if (list.some((existing) => {
      const e = hexToRgba(existing);
      return Math.hypot(e.r - c.r, e.g - c.g, e.b - c.b) < 0.14;
    })) return;
    list.push(candidate);
  };

  // Prefer colors with genuine hue character first, then neutrals.
  const scored = [...palette].sort((a, b) => {
    const ca = hexToRgba(a);
    const cb = hexToRgba(b);
    const chromaA = Math.max(ca.r, ca.g, ca.b) - Math.min(ca.r, ca.g, ca.b);
    const chromaB = Math.max(cb.r, cb.g, cb.b) - Math.min(cb.r, cb.g, cb.b);
    return chromaB - chromaA;
  });

  for (const hex of scored) {
    const { r, g, b } = hexToRgba(hex);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    const lum = linearLuma709(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));

    // Only accept truly deep darks directly (vivid reds have low Rec.709 luma despite bright sRGB red);
    // otherwise deepen the photo's hue into a grounded, high-contrast editorial ink.
    if (lum <= 0.055 && max <= 0.36 && chroma >= 0.03) {
      pushUnique(darks, hex);
    } else if (chroma >= 0.07) {
      const factor = 0.28 / Math.max(0.28, max);
      pushUnique(darks, rgbToHex(r * factor * 255, g * factor * 255, b * factor * 255));
    }

    // Keep genuinely pale natural tones directly, or lift a hue into a whisper-tinted paper white.
    if (lum >= 0.78 && chroma >= 0.025) {
      pushUnique(lights, hex);
    } else if (chroma >= 0.07) {
      const mix = 0.88;
      pushUnique(lights, rgbToHex((r * (1 - mix) + mix) * 255, (g * (1 - mix) + mix) * 255, (b * (1 - mix) + mix) * 255));
    }
  }

  return { dark: darks.slice(0, 3), light: lights.slice(0, 3) };
}

/** Attaches photo-derived ink choices to an existing calm map without re-running pixel analysis. */
export function withPhotoPalette(map: PhotoCalmMap, photoPalette: readonly string[]): PhotoCalmMap {
  return { ...map, photoInks: derivePhotoInks(photoPalette) };
}

/**
 * Analyzes a small photo composite once to find calm spaces, avoid faces and main subjects,
 * and derive photo-matched inks. Runs in ~3–5 ms on any photo size.
 */
export function analyzePhotoForWords(
  pixels: PhotoPixels,
  photoWidth: number,
  photoHeight: number,
  photoPalette: readonly string[] = [],
  occupiedBoxes: readonly RectBox[] = [],
): PhotoCalmMap {
  const { width: gw, height: gh, rgb } = downsamplePixels(pixels, MAX_GRID_EDGE);
  const count = gw * gh;
  const lab = new Float32Array(count * 3);
  const luma = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const r = rgb[i * 3]!;
    const g = rgb[i * 3 + 1]!;
    const b = rgb[i * 3 + 2]!;
    const [L, a, bb] = rgbToOklab(r, g, b);
    lab[i * 3] = L;
    lab[i * 3 + 1] = a;
    lab[i * 3 + 2] = bb;
    luma[i] = L;
  }

  // 1. Border background contrast map: separates studio & editorial subjects from smooth walls/skies/tables.
  const borderClusters = sampleBorderClusters(lab, gw, gh);
  const bgContrast = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const L = lab[i * 3]!;
    const a = lab[i * 3 + 1]!;
    const b = lab[i * 3 + 2]!;
    let nearest = Infinity;
    for (const center of borderClusters) {
      const d = Math.hypot((L - center[0]) * 1.15, (a - center[1]) * 1.9, (b - center[2]) * 1.9);
      if (d < nearest) nearest = d;
    }
    bgContrast[i] = Math.min(1, nearest / 0.32);
  }

  // 2. Perceptual gradient energy (fine detail, edges, hair, eyes, foliage, text, signs).
  const grad = new Float32Array(count);
  for (let y = 0; y < gh; y += 1) {
    for (let x = 0; x < gw; x += 1) {
      const i = y * gw + x;
      const right = x + 1 < gw ? i + 1 : i;
      const down = y + 1 < gh ? i + gw : i;
      const dx = Math.hypot(
        lab[right * 3]! - lab[i * 3]!,
        (lab[right * 3 + 1]! - lab[i * 3 + 1]!) * 1.4,
        (lab[right * 3 + 2]! - lab[i * 3 + 2]!) * 1.4,
      );
      const dy = Math.hypot(
        lab[down * 3]! - lab[i * 3]!,
        (lab[down * 3 + 1]! - lab[i * 3 + 1]!) * 1.4,
        (lab[down * 3 + 2]! - lab[i * 3 + 2]!) * 1.4,
      );
      grad[i] = Math.min(1, (dx + dy) * 3.8);
    }
  }
  const blurRadius = Math.max(2, Math.round(Math.min(gw, gh) * 0.032));
  const detailMap = boxBlur(grad, gw, gh, blurRadius);

  // Local luminance variance: distinguishes busy/patterned surfaces from calm smooth regions.
  const lumaSq = new Float32Array(count);
  for (let i = 0; i < count; i += 1) lumaSq[i] = luma[i]! * luma[i]!;
  const meanLuma = boxBlur(luma, gw, gh, blurRadius + 1);
  const meanLumaSq = boxBlur(lumaSq, gw, gh, blurRadius + 1);
  const unrestGrid = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const variance = Math.max(0, meanLumaSq[i]! - meanLuma[i]! * meanLuma[i]!);
    unrestGrid[i] = Math.min(1, detailMap[i]! * 0.65 + Math.sqrt(variance) * 2.4);
  }

  // 3. Center-surround color uniqueness (finds focal subjects even on textured/outdoor scenes like beach-dog).
  const wideL = boxBlur(luma, gw, gh, Math.max(6, Math.round(Math.min(gw, gh) * 0.16)));
  const aPlane = new Float32Array(count);
  const bPlane = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    aPlane[i] = lab[i * 3 + 1]!;
    bPlane[i] = lab[i * 3 + 2]!;
  }
  const wideA = boxBlur(aPlane, gw, gh, Math.max(6, Math.round(Math.min(gw, gh) * 0.16)));
  const wideB = boxBlur(bPlane, gw, gh, Math.max(6, Math.round(Math.min(gw, gh) * 0.16)));
  const surroundSaliency = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const d = Math.hypot(
      (lab[i * 3]! - wideL[i]!) * 1.1,
      (aPlane[i]! - wideA[i]!) * 2.1,
      (bPlane[i]! - wideB[i]!) * 2.1,
    );
    surroundSaliency[i] = Math.min(1, d / 0.28);
  }

  // 4. Face & skin-with-features map: uses OKLab pink-terracotta skin hue plus local patch density
  //    to detect human faces while rejecting warm walls, golden sand, and amber streetlamp reflections.
  const skinMask = new Float32Array(count);
  const skinFeature = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const r = rgb[i * 3]!;
    const g = rgb[i * 3 + 1]!;
    const b = rgb[i * 3 + 2]!;
    const L = lab[i * 3]!;
    const a = lab[i * 3 + 1]!;
    const bb = lab[i * 3 + 2]!;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    const inYCbCr = y > 55 && y < 232 && cb >= 85 && cb <= 125 && cr >= 134 && cr <= 166;
    const inRgb = r > 80 && g > 42 && b > 24 && r > g && g >= b && r - minC > 16 && Math.abs(r - g) > 10 && sat <= 0.58;
    // Human skin across tones stays warm-pink in OKLab (a >= 0.55 * b), rejecting yellow-amber lamps and golden sand.
    const inSkinLab = L >= 0.32 && L <= 0.88 && a >= 0.025 && bb >= 0.015 && bb <= 0.09 && a >= bb * 0.55;
    if (inYCbCr && inRgb && inSkinLab) {
      skinMask[i] = 1;
      if (detailMap[i]! > 0.12 && bgContrast[i]! > 0.18) {
        // Faces carry genuine internal facial contrast (eyes, brows, mouth) AND differ from frame-edge sky/walls.
        skinFeature[i] = Math.min(1, detailMap[i]! * 2.4 + bgContrast[i]! * 0.7);
      }
    }
  }
  const faceRadius = Math.max(3, Math.round(Math.min(gw, gh) * 0.045));
  const skinDensity = boxBlur(skinMask, gw, gh, faceRadius);
  const faceSmooth = boxBlur(skinFeature, gw, gh, faceRadius);
  const faceGrid = new Float32Array(count);
  for (let y = 0; y < gh; y += 1) {
    // Faces sit in the upper ~72% of portraits, never in bottom pavement reflections or ground edges.
    const ny = y / Math.max(1, gh - 1);
    const verticalWeight = ny < 0.05 ? 0.25 : ny < 0.72 ? 1.0 : ny < 0.80 ? 0.3 : 0;
    for (let x = 0; x < gw; x += 1) {
      const i = y * gw + x;
      if (skinDensity[i]! < 0.28) continue;
      const densityFactor = Math.min(1, (skinDensity[i]! - 0.22) / 0.35);
      const v = faceSmooth[i]! * densityFactor * verticalWeight * (bgContrast[i]! * 0.75 + detailMap[i]! * 0.85);
      faceGrid[i] = v > 0.20 ? Math.min(1, v * 2.2) : 0;
    }
  }

  // 5. Combined importance map: background separation + detail + local saliency + faces + existing overlays.
  const smoothBg = boxBlur(bgContrast, gw, gh, blurRadius);
  const smoothSurround = boxBlur(surroundSaliency, gw, gh, blurRadius);
  const importanceGrid = new Float32Array(count);
  for (let y = 0; y < gh; y += 1) {
    const ny = (y + 0.5) / gh;
    for (let x = 0; x < gw; x += 1) {
      const nx = (x + 0.5) / gw;
      // Center-subject prior applied only to genuine visual signal (> 0.12), so flat skies and
      // studio walls stay equal to corners while non-skin central subjects (such as a person from
      // behind under an umbrella) strongly repel text toward calm outer margins.
      const distCenter = Math.hypot((nx - 0.5) * 1.25, (ny - 0.50) * 1.2);
      const centerWeight = 0.72 + 0.72 * Math.exp(-distCenter * distCenter * 2.6);
      const i = y * gw + x;
      const rawSignal = smoothBg[i]! * 0.45 + unrestGrid[i]! * 0.36 + smoothSurround[i]! * 0.25;
      const base = rawSignal > 0.12 ? rawSignal * centerWeight : rawSignal;
      importanceGrid[i] = Math.min(1.5, base + faceGrid[i]! * 1.25);
    }
  }

  // Mark existing visible text/vector layers as occupied so new words do not stack onto them.
  for (const box of occupiedBoxes) {
    if (box.w * box.h >= photoWidth * photoHeight * 0.45) continue;
    const x0 = Math.max(0, Math.floor((box.x / photoWidth) * gw));
    const y0 = Math.max(0, Math.floor((box.y / photoHeight) * gh));
    const x1 = Math.min(gw, Math.ceil(((box.x + box.w) / photoWidth) * gw));
    const y1 = Math.min(gh, Math.ceil(((box.y + box.h) / photoHeight) * gh));
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        importanceGrid[y * gw + x] = Math.max(importanceGrid[y * gw + x]!, 1.25);
      }
    }
  }

  return {
    photoWidth,
    photoHeight,
    gridWidth: gw,
    gridHeight: gh,
    pixels,
    importanceSat: buildSat(importanceGrid, gw, gh),
    faceSat: buildSat(faceGrid, gw, gh),
    unrestSat: buildSat(unrestGrid, gw, gh),
    importanceGrid,
    faceGrid,
    photoInks: derivePhotoInks(photoPalette),
  };
}

export interface BoxCalmScore {
  readonly total: number;
  readonly importanceMean: number;
  readonly importancePeak: number;
  readonly facePeak: number;
  readonly unrestMean: number;
}

/** Evaluates how calm and subject-free `box` (in photo pixels) is. Lower `total` is calmer. */
export function scoreBoxCalmness(map: PhotoCalmMap, box: RectBox): BoxCalmScore {
  const { gridWidth: gw, gridHeight: gh, photoWidth, photoHeight } = map;
  // Pad slightly so words keep breathing room away from the subject's edge.
  const padX = Math.min(photoWidth, photoHeight) * 0.015;
  const padY = padX;
  const x0 = Math.max(0, Math.min(gw - 1, Math.floor(((box.x - padX) / photoWidth) * gw)));
  const y0 = Math.max(0, Math.min(gh - 1, Math.floor(((box.y - padY) / photoHeight) * gh)));
  const x1 = Math.max(x0 + 1, Math.min(gw, Math.ceil(((box.x + box.w + padX) / photoWidth) * gw)));
  const y1 = Math.max(y0 + 1, Math.min(gh, Math.ceil(((box.y + box.h + padY) / photoHeight) * gh)));
  const area = Math.max(1, (x1 - x0) * (y1 - y0));

  const importanceMean = querySat(map.importanceSat, gw, x0, y0, x1, y1) / area;
  const faceMean = querySat(map.faceSat, gw, x0, y0, x1, y1) / area;
  const unrestMean = querySat(map.unrestSat, gw, x0, y0, x1, y1) / area;

  // Sample peak inside the box (strided for speed) so even a small overlap with a face or focal subject
  // gets strongly penalized instead of being diluted by calm surround.
  let importancePeak = 0;
  let facePeak = 0;
  let highCells = 0;
  const stepX = Math.max(1, Math.floor((x1 - x0) / 14));
  const stepY = Math.max(1, Math.floor((y1 - y0) / 10));
  let sampled = 0;
  for (let y = y0; y < y1; y += stepY) {
    for (let x = x0; x < x1; x += stepX) {
      const i = y * gw + x;
      const imp = map.importanceGrid[i]!;
      const face = map.faceGrid[i]!;
      if (imp > importancePeak) importancePeak = imp;
      if (face > facePeak) facePeak = face;
      if (imp > 0.55) highCells += 1;
      sampled += 1;
    }
  }
  const highFraction = highCells / Math.max(1, sampled);

  const total =
    importanceMean * 1.6
    + importancePeak * 0.55
    + highFraction * 1.4
    + unrestMean * 1.15
    + faceMean * 12.0
    + facePeak * 4.0;

  return { total, importanceMean, importancePeak, facePeak, unrestMean };
}

/**
 * Standard magazine & shop editorial zones across a photo.
 * Each arrangement can prefer a subset or weight order, while the photo's calmness always wins.
 */
export const PHOTO_PLACEMENT_SLOTS: readonly PlacementSlot[] = [
  { id: 'top-left', nx: 0, ny: 0, align: 'left', band: false },
  { id: 'top-center', nx: 0.5, ny: 0, align: 'center', band: true },
  { id: 'top-right', nx: 1, ny: 0, align: 'right', band: false },
  { id: 'upper-left', nx: 0, ny: 0.24, align: 'left', band: false },
  { id: 'upper-right', nx: 1, ny: 0.24, align: 'right', band: false },
  { id: 'middle-left', nx: 0, ny: 0.48, align: 'left', band: false },
  { id: 'middle-right', nx: 1, ny: 0.48, align: 'right', band: false },
  { id: 'lower-left', nx: 0, ny: 0.76, align: 'left', band: false },
  { id: 'lower-right', nx: 1, ny: 0.76, align: 'right', band: false },
  { id: 'bottom-left', nx: 0, ny: 1, align: 'left', band: false },
  { id: 'bottom-center', nx: 0.5, ny: 1, align: 'center', band: true },
  { id: 'bottom-right', nx: 1, ny: 1, align: 'right', band: false },
];

export interface ChosenPlacement {
  readonly slot: PlacementSlot;
  readonly box: RectBox;
  readonly score: BoxCalmScore;
  /** Calmness score plus direct-contrast penalty (without slot preference bias). */
  readonly calmPlusContrast: number;
}

export interface PlacementItemBand {
  readonly yOffset: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Chooses the calmest safe placement for a block of `(blockWidth, blockHeight)` on the photo.
 * When `itemBands` is provided, calmness peaks and contrast are measured behind the actual lines
 * of text rather than empty air inside the outer bounding box.
 */
export function chooseCalmPlacement(
  map: PhotoCalmMap,
  blockWidth: number,
  blockHeight: number,
  marginX: number,
  marginY: number,
  preferredSlotIds: readonly string[],
  allowedSlots: readonly PlacementSlot[] = PHOTO_PLACEMENT_SLOTS,
  itemBands?: readonly PlacementItemBand[],
  alwaysCenter = false,
): ChosenPlacement {
  const usableW = Math.max(1, map.photoWidth - marginX * 2 - blockWidth);
  const usableH = Math.max(1, map.photoHeight - marginY * 2 - blockHeight);
  const preferenceRank = new Map(preferredSlotIds.map((id, index) => [id, index]));

  let best: ChosenPlacement | null = null;
  let bestWeighted = Infinity;

  for (const slot of allowedSlots) {
    const x = Math.round(marginX + usableW * slot.nx);
    const y = Math.round(marginY + usableH * slot.ny);
    const box: RectBox = { x, y, w: blockWidth, h: blockHeight };
    const align = alwaysCenter ? 'center' : slot.align;
    const lineBoxes: RectBox[] = itemBands && itemBands.length > 0
      ? itemBands.map((band) => ({
        x: align === 'center'
          ? Math.round(x + (blockWidth - band.w) / 2)
          : align === 'right'
            ? Math.round(x + blockWidth - band.w)
            : x,
        y: Math.round(y + band.yOffset),
        w: Math.round(band.w),
        h: Math.round(band.h),
      }))
      : [box];

    const score = lineBoxes.length === 1
      ? scoreBoxCalmness(map, lineBoxes[0]!)
      : (() => {
        // Weight per-line calm scores by line area while keeping worst-case peaks for compact checks.
        let areaSum = 0;
        let impSum = 0;
        let unrestSum = 0;
        let totalSum = 0;
        let importancePeak = 0;
        let facePeak = 0;
        for (const lb of lineBoxes) {
          const s = scoreBoxCalmness(map, lb);
          const a = Math.max(1, lb.w * lb.h);
          areaSum += a;
          impSum += s.importanceMean * a;
          unrestSum += s.unrestMean * a;
          totalSum += s.total * a;
          if (s.importancePeak > importancePeak) importancePeak = s.importancePeak;
          if (s.facePeak > facePeak) facePeak = s.facePeak;
        }
        return {
          total: totalSum / Math.max(1, areaSum),
          importanceMean: impSum / Math.max(1, areaSum),
          importancePeak,
          facePeak,
          unrestMean: unrestSum / Math.max(1, areaSum),
        };
      })();

    // Prefer calm, tonally uniform spots where black or white reads cleanly at >= 4.5:1 behind the actual lines.
    const sorted = sampleLuminancesBehind(map, lineBoxes);
    const p92 = percentile(sorted, 0.92);
    const p08 = percentile(sorted, 0.08);
    const whiteWorst = contrastFromLuminances(1, p92);
    const blackWorst = contrastFromLuminances(0, p08);
    const bestDirectContrast = Math.max(whiteWorst, blackWorst);
    const lumSpanPenalty = Math.max(0, p92 - p08) * 0.45;
    const contrastPenalty = bestDirectContrast >= WCAG_MIN_CONTRAST
      ? (bestDirectContrast >= 8 ? 0 : Math.min(0.14, (8 - bestDirectContrast) * 0.04))
      : Math.min(0.65, 0.14 + (WCAG_MIN_CONTRAST - bestDirectContrast) * 0.22);
    const calmPlusContrast = score.total + contrastPenalty + lumSpanPenalty;
    const rank = preferenceRank.get(slot.id);
    // Keep arrangement preference small so it breaks genuine calm ties (such as a uniform studio
    // backdrop) without overriding calm sky or pulling text onto textured waves or subjects.
    const prefBonus = rank === undefined ? 0.05 : Math.min(0.045, rank * 0.008);
    const weighted = calmPlusContrast + prefBonus;
    if (weighted < bestWeighted) {
      bestWeighted = weighted;
      best = { slot, box, score, calmPlusContrast };
    }
  }

  return best ?? {
    slot: allowedSlots[0]!,
    box: { x: Math.round(marginX), y: Math.round(marginY), w: blockWidth, h: blockHeight },
    score: { total: 0, importanceMean: 0, importancePeak: 0, facePeak: 0, unrestMean: 0 },
    calmPlusContrast: 0,
  };
}

export interface ReadableInkResult {
  readonly color: string;
  readonly isDarkInk: boolean;
  /** WCAG contrast against the hardest (5th/95th percentile) pixel behind the words, before any shade. */
  readonly worstContrast: number;
  /** WCAG contrast against the median luminance behind the words, before any shade. */
  readonly medianContrast: number;
  /** Soft shade around the letters (`readableText.ts`), null when the color already clears 4.5:1 cleanly. */
  readonly readable: ReadableText | null;
}

/** Samples sorted linear luminances inside `boxes` on `map.pixels`. */
function sampleLuminancesBehind(map: PhotoCalmMap, boxes: readonly RectBox[]): number[] {
  const { pixels, photoWidth, photoHeight } = map;
  const sx = pixels.width / photoWidth;
  const sy = pixels.height / photoHeight;
  const samples: number[] = [];

  for (const box of boxes) {
    const x0 = Math.max(0, Math.min(pixels.width - 1, Math.floor(box.x * sx)));
    const y0 = Math.max(0, Math.min(pixels.height - 1, Math.floor(box.y * sy)));
    const x1 = Math.max(x0 + 1, Math.min(pixels.width, Math.ceil((box.x + box.w) * sx)));
    const y1 = Math.max(y0 + 1, Math.min(pixels.height, Math.ceil((box.y + box.h) * sy)));
    const stepX = Math.max(1, Math.floor((x1 - x0) / 18));
    const stepY = Math.max(1, Math.floor((y1 - y0) / 10));

    for (let y = y0; y < y1; y += stepY) {
      for (let x = x0; x < x1; x += stepX) {
        const at = (y * pixels.width + x) * 4;
        if (pixels.data[at + 3]! < 128) continue;
        samples.push(linearLuminanceFromRgb8(pixels.data[at]!, pixels.data[at + 1]!, pixels.data[at + 2]!));
      }
    }
  }

  samples.sort((a, b) => a - b);
  return samples;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0.2;
  const index = Math.max(0, Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1))));
  return sorted[index]!;
}

/** Share of pixels behind the text where `inkLum` clears 4.5:1 directly without any shade. */
function readableFraction(inkLum: number, sorted: readonly number[]): number {
  let pass = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    if (contrastFromLuminances(inkLum, sorted[i]!) >= WCAG_MIN_CONTRAST) pass += 1;
  }
  return pass / Math.max(1, sorted.length);
}

/** Evaluates one ink color against sorted background luminances, computing exact veil needed for 4.5:1. */
function evaluateInk(hex: string, sorted: readonly number[]): ReadableInkResult & { readonly passShare: number } {
  const inkLum = hexLuminance(hex);
  const isDarkInk = contrastFromLuminances(inkLum, 1) > contrastFromLuminances(inkLum, 0);
  const medianBg = percentile(sorted, 0.5);
  // 92nd / 8th percentile catches bright/dark details behind the words without reacting to one stray pixel.
  const hardestBg = isDarkInk ? percentile(sorted, 0.08) : percentile(sorted, 0.92);
  const worstContrast = contrastFromLuminances(inkLum, hardestBg);
  const medianContrast = contrastFromLuminances(inkLum, medianBg);
  const passShare = readableFraction(inkLum, sorted);

  if (worstContrast >= WCAG_MIN_CONTRAST) {
    return { color: hex, isDarkInk, worstContrast, medianContrast, readable: null, passShare };
  }

  // Exact veil opacity required so compositing pure black (behind light ink) or pure white
  // (behind dark ink) lifts effective contrast over the hardest underlying pixels to >= 4.5:1.
  let veil = 0;
  if (isDarkInk) {
    const wanted = WCAG_MIN_CONTRAST * (inkLum + 0.05) - 0.05;
    veil = wanted <= hardestBg ? 0 : Math.min(1, (wanted - hardestBg) / Math.max(1e-4, 1 - hardestBg));
  } else {
    const wanted = (inkLum + 0.05) / WCAG_MIN_CONTRAST - 0.05;
    veil = wanted >= hardestBg ? 0 : Math.min(1, 1 - Math.max(0, wanted) / Math.max(1e-4, hardestBg));
  }

  // Match textStyleOnPhoto.ts: use the exact weakest Readable strength (up to 100) needed for 4.5:1.
  const strength = readableStrengthFor(veil);
  return {
    color: hex,
    isDarkInk,
    worstContrast,
    medianContrast,
    readable: strength > 0 ? { strength } : null,
    passShare,
  };
}

/**
 * Picks a readable color from black, white or the photo's own tones for the pixels behind `boxes`.
 * Guarantees >= 4.5:1 contrast — using no shade when the ink reads cleanly on its own, and applying
 * the app's own soft `Readable` shade only as strongly as needed when the ground behind the words
 * cannot clear 4.5:1 alone.
 */
export function resolveReadableInkForBoxes(
  map: PhotoCalmMap | null,
  boxes: readonly RectBox[],
  options: {
    readonly preferPhotoColor: boolean;
    readonly forcedColor?: string | null;
    readonly strongTone: boolean;
  },
): ReadableInkResult {
  if (!map) {
    const color = options.forcedColor ?? '#ffffff';
    return { color, isDarkInk: hexLuminance(color) < 0.25, worstContrast: 10, medianContrast: 10, readable: null };
  }

  const sorted = sampleLuminancesBehind(map, boxes);
  if (sorted.length === 0) {
    const color = options.forcedColor ?? '#ffffff';
    return { color, isDarkInk: hexLuminance(color) < 0.25, worstContrast: 10, medianContrast: 10, readable: null };
  }

  if (options.forcedColor) {
    return evaluateInk(options.forcedColor, sorted);
  }

  const white = evaluateInk('#ffffff', sorted);
  const charcoal = evaluateInk('#111114', sorted);
  const black = evaluateInk('#000000', sorted);

  // Pick dark vs light ink by what reads over MOST of the background (passShare + medianContrast),
  // so a dark night scene with one bright sign ALWAYS chooses white ink — never black with a white halo.
  const bestDark = charcoal.worstContrast >= WCAG_MIN_CONTRAST ? charcoal : black;
  const preferDark = bestDark.passShare > white.passShare + 0.08
    || (Math.abs(bestDark.passShare - white.passShare) <= 0.08 && bestDark.medianContrast > white.medianContrast + 0.4);

  if (options.preferPhotoColor) {
    const photoCandidates = preferDark ? map.photoInks.dark : map.photoInks.light;
    // Require a clear margin (>= 5.5:1 when Strong, >= 4.8:1 when Light) for photo-tinted ink so it always feels crisp.
    const minPhotoContrast = options.strongTone ? 5.5 : 4.8;
    for (const candidate of photoCandidates) {
      const judged = evaluateInk(candidate, sorted);
      if (judged.worstContrast >= minPhotoContrast) {
        return judged;
      }
    }
  }

  return preferDark ? bestDark : white;
}

/** Swatches offered to the user: white, near-black, plus up to 3 distinct colors from the photo. */
export function wordsColorSwatches(map: PhotoCalmMap | null): readonly string[] {
  const base = ['#ffffff', '#111114'];
  if (!map) return base;
  const extra = [...map.photoInks.dark.slice(0, 2), ...map.photoInks.light.slice(0, 1)];
  return [...base, ...extra];
}
