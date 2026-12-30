/**
 * Ground-truth metrics for enlarging a photo:
 * - difference (`rmse`, `psnr`, `apart`)
 * - edge steepness (`steep`, `edges`)
 * - pale or dark rims beside edges (`rims`)
 * - stairs / jaggies on slanted lines (`stairs`)
 * - flat-area grain & invented pattern (`grain`, `invented`)
 * - small letter readability (`letterAcc`, `letterCorr`)
 */

export interface RgbaPixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export interface EnlargeReading {
  /** RGB RMSE in 0..255 sRGB steps. Lower is better. */
  readonly rmse: number;
  /** PSNR in dB. Higher is better. */
  readonly psnr: number;
  /** Gradient magnitude dissimilarity (GMSD-style, 0 = same). Lower is better. */
  readonly apart: number;
  /** Edge steepness ratio vs truth (1.0 = matches truth, <1 = softer, >1.25 = oversharpened). */
  readonly steep: number;
  /** Share of true fine detail preserved on strong edges (1.0 = all). */
  readonly edges: number;
  /** 98th percentile overshoot past true 3x3 local min/max around strong edges (0..255 steps). Lower is better. */
  readonly rims: number;
  /** Excess high-frequency ripple along slanted edge tangents (jaggies/stairs, 0..255 steps). Lower is better. */
  readonly stairs: number;
  /** RMS fine-detail error in flat areas (0..255 steps). Lower is better. */
  readonly grain: number;
  /** Uncorrelated fine energy on texture/edges not in truth (0..255 steps). Lower is better. */
  readonly invented: number;
}

export interface LetterReading {
  /** Fraction of small letters recognized at rank 1 against the 32-glyph bank (0..1). */
  readonly letterAcc: number;
  /** Mean normalized cross-correlation with the true glyph (0..1). */
  readonly letterCorr: number;
  /** Number of characters tested. */
  readonly count: number;
}

type Plane = Float32Array;

const FLAT = 1;
const TEXTURE = 2;
const EDGE = 3;
const BESIDE = 4;

function soft(plane: Plane, width: number, height: number, sigma: number): Plane {
  const reach = Math.ceil(sigma * 3);
  const weights = Float32Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)));
  let total = 0;
  for (let i = 0; i < weights.length; i += 1) total += weights[i]!;
  for (let i = 0; i < weights.length; i += 1) weights[i] = weights[i]! / total;
  const across = new Float32Array(plane.length);
  const out = new Float32Array(plane.length);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let k = -reach; k <= reach; k += 1) {
        const cx = x + k < 0 ? 0 : x + k >= width ? width - 1 : x + k;
        sum += weights[k + reach]! * plane[row + cx]!;
      }
      across[row + x] = sum;
    }
  }
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let k = -reach; k <= reach; k += 1) {
        const cy = y + k < 0 ? 0 : y + k >= height ? height - 1 : y + k;
        sum += weights[k + reach]! * across[cy * width + x]!;
      }
      out[row + x] = sum;
    }
  }
  return out;
}

function lumaOf({ data, width, height }: RgbaPixels): Plane {
  const n = width * height;
  const tone = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    tone[i] = 0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!;
  }
  return tone;
}

function gradients(tone: Plane, width: number, height: number): { readonly gx: Plane; readonly gy: Plane; readonly mag: Plane } {
  const n = width * height;
  const gx = new Float32Array(n);
  const gy = new Float32Array(n);
  const mag = new Float32Array(n);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x, u = i - width, d = i + width;
      const dx = (tone[u + 1]! + tone[i + 1]! + tone[d + 1]! - tone[u - 1]! - tone[i - 1]! - tone[d - 1]!) / 3;
      const dy = (tone[d - 1]! + tone[d]! + tone[d + 1]! - tone[u - 1]! - tone[u]! - tone[u + 1]!) / 3;
      gx[i] = dx;
      gy[i] = dy;
      mag[i] = Math.hypot(dx, dy);
    }
  }
  return { gx, gy, mag };
}

/** Bilinear sample of a plane at floating coordinates. */
function sampleBilinear(plane: Plane, width: number, height: number, x: number, y: number): number {
  const cx = Math.max(0, Math.min(width - 1.001, x));
  const cy = Math.max(0, Math.min(height - 1.001, y));
  const x0 = Math.floor(cx), y0 = Math.floor(cy);
  const fx = cx - x0, fy = cy - y0;
  const i00 = y0 * width + x0;
  const top = plane[i00]! * (1 - fx) + plane[i00 + 1]! * fx;
  const bot = plane[i00 + width]! * (1 - fx) + plane[i00 + width + 1]! * fx;
  return top * (1 - fy) + bot * fy;
}

export interface KnownEnlarge {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
  readonly tone: Plane;
  readonly fine: Plane;
  readonly gx: Plane;
  readonly gy: Plane;
  readonly mag: Plane;
  readonly place: Uint8Array;
  readonly slanted: readonly number[];
}

export function knowEnlarge(truth: RgbaPixels): KnownEnlarge {
  const { width, height, data } = truth;
  const tone = lumaOf(truth);
  const softFine = soft(tone, width, height, 1.6);
  const fine = new Float32Array(tone.length);
  for (let i = 0; i < tone.length; i += 1) fine[i] = tone[i]! - softFine[i]!;
  const softWide = soft(tone, width, height, 5);
  const diffSq = new Float32Array(tone.length);
  for (let i = 0; i < tone.length; i += 1) {
    const d = tone[i]! - softWide[i]!;
    diffSq[i] = d * d;
  }
  const spread = soft(diffSq, width, height, 5);
  for (let i = 0; i < spread.length; i += 1) spread[i] = Math.sqrt(Math.max(0, spread[i]!));
  const { gx, gy, mag } = gradients(tone, width, height);
  const strongMask = new Float32Array(tone.length);
  for (let i = 0; i < tone.length; i += 1) strongMask[i] = mag[i]! > 38 ? 1 : 0;
  const strongNear = soft(strongMask, width, height, 2.2);
  const place = new Uint8Array(tone.length);
  const slanted: number[] = [];

  for (let y = 16; y < height - 16; y += 1) {
    for (let x = 16; x < width - 16; x += 1) {
      const i = y * width + x;
      const m = mag[i]!;
      place[i] = m > 38 ? EDGE : strongNear[i]! > 0.04 ? BESIDE : spread[i]! < 1.8 ? FLAT : spread[i]! > 3.5 && spread[i]! < 24 ? TEXTURE : 0;
      if (m > 30) {
        const ax = Math.abs(gx[i]!), ay = Math.abs(gy[i]!);
        const ratio = ax < ay ? ax / (ay + 1e-6) : ay / (ax + 1e-6);
        // 18°–72° from axes: ratio = tan(theta) in [0.32, 1.0]
        if (ratio >= 0.32) slanted.push(i);
      }
    }
  }
  return { width, height, data, tone, fine, gx, gy, mag, place, slanted };
}

export function compareEnlarge(known: KnownEnlarge, now: RgbaPixels): EnlargeReading {
  const { width, height, place } = known;
  const tone = lumaOf(now);
  const softFine = soft(tone, width, height, 1.6);
  const fine = new Float32Array(tone.length);
  for (let i = 0; i < tone.length; i += 1) fine[i] = tone[i]! - softFine[i]!;
  const { gx, gy, mag } = gradients(tone, width, height);

  // RMSE and PSNR inside the 16 px margin
  let rgbSq = 0;
  let rgbN = 0;
  for (let y = 16; y < height - 16; y += 1) {
    for (let x = 16; x < width - 16; x += 1) {
      const p = (y * width + x) * 4;
      const dr = now.data[p]! - known.data[p]!;
      const dg = now.data[p + 1]! - known.data[p + 1]!;
      const db = now.data[p + 2]! - known.data[p + 2]!;
      rgbSq += dr * dr + dg * dg + db * db;
      rgbN += 3;
    }
  }
  const mse = rgbSq / Math.max(1, rgbN);
  const rmse = Math.sqrt(mse);
  const psnr = mse > 1e-9 ? 10 * Math.log10((255 * 255) / mse) : 99;

  // GMSD-like apart metric
  const calm = 170;
  let gSum = 0, gSq = 0, gN = 0;
  for (let y = 16; y < height - 16; y += 1) {
    for (let x = 16; x < width - 16; x += 1) {
      const i = y * width + x;
      const a = known.mag[i]!, b = mag[i]!;
      const alike = (2 * a * b + calm) / (a * a + b * b + calm);
      gSum += alike;
      gSq += alike * alike;
      gN += 1;
    }
  }
  const gMean = gSum / Math.max(1, gN);
  const apart = 100 * Math.sqrt(Math.max(0, gSq / Math.max(1, gN) - gMean * gMean) + (1 - gMean) ** 2);

  // Fine detail on edges, texture, flat; plus edge steepness ratio
  const sums = Array.from({ length: 5 }, () => ({ cross: 0, own: 0, now: 0, n: 0 }));
  let edgeTrueMag = 0, edgeNowMag = 0, edgeMagN = 0;
  for (let i = 0; i < fine.length; i += 1) {
    const at = place[i]!;
    const s = sums[at]!;
    const a = known.fine[i]!, b = fine[i]!;
    s.cross += a * b;
    s.own += a * a;
    s.now += b * b;
    s.n += 1;
    if (at === EDGE) {
      edgeTrueMag += known.mag[i]!;
      edgeNowMag += mag[i]!;
      edgeMagN += 1;
    }
  }
  const share = (at: number) => (sums[at]!.n > 200 && sums[at]!.own > 1 ? sums[at]!.cross / sums[at]!.own : 1);
  const extra = (at: number) => {
    const { cross, own, now: all, n } = sums[at]!;
    return n > 200 && own > 1 ? Math.sqrt(Math.max(0, all - (cross * cross) / own) / n) : 0;
  };
  const flat = sums[FLAT]!;
  const grain = flat.n > 200 ? Math.sqrt(Math.max(0, flat.now - 2 * flat.cross + flat.own) / flat.n) : 0;
  const steep = edgeMagN > 100 && edgeTrueMag > 1 ? edgeNowMag / edgeTrueMag : 1;

  // Rims: overshoot beside strong edges past truth's 3x3 local tone range (98th percentile, in 0..255 steps)
  const past: number[] = [];
  for (let y = 16; y < height - 16; y += 1) {
    for (let x = 16; x < width - 16; x += 1) {
      const i = y * width + x;
      if (place[i] !== BESIDE) continue;
      let low = 255, high = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const r = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx += 1) {
          const v = known.tone[r + x + dx]!;
          if (v < low) low = v;
          if (v > high) high = v;
        }
      }
      past.push(Math.max(0, tone[i]! - high, low - tone[i]!));
    }
  }
  past.sort((a, b) => a - b);
  const rims = past.length > 200 ? past[Math.floor(past.length * 0.98)]! : 0;

  // Slanted-line stairs: RMS gradient-angle deviation (sin(dTheta) * 100) on 18°–72° edges.
  // Stair-stepped lines oscillate between 0° and 90° gradients instead of following the true slanted angle.
  let angleSq = 0;
  for (let k = 0; k < known.slanted.length; k += 1) {
    const i = known.slanted[k]!;
    const cross = known.gx[i]! * gy[i]! - known.gy[i]! * gx[i]!;
    const denom = (known.mag[i]! * known.mag[i]! + 36) * (mag[i]! * mag[i]! + 36);
    angleSq += (cross * cross) / denom;
  }
  const stairs = known.slanted.length >= 40 ? 100 * Math.sqrt(angleSq / known.slanted.length) : 0;

  return {
    rmse,
    psnr,
    apart,
    steep,
    edges: share(EDGE),
    rims,
    stairs,
    grain,
    invented: Math.max(extra(EDGE) / 3, extra(TEXTURE)),
  };
}

/** Alphabet without ambiguous 0/O, 1/I pairs for crisp ground-truth letter readability measurement. */
export const LETTER_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface GlyphBox {
  readonly char: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly inverted: boolean;
}

export function normalizeVec(arr: Float32Array): Float32Array {
  let mean = 0;
  for (let i = 0; i < arr.length; i += 1) mean += arr[i]!;
  mean /= Math.max(1, arr.length);
  let sumSq = 0;
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i += 1) {
    const d = arr[i]! - mean;
    out[i] = d;
    sumSq += d * d;
  }
  const norm = Math.sqrt(sumSq);
  if (norm > 1e-5) for (let i = 0; i < out.length; i += 1) out[i] = out[i]! / norm;
  return out;
}

function extractPatch(tone: Plane, width: number, height: number, box: GlyphBox, size: number): Float32Array {
  const out = new Float32Array(size * size);
  for (let py = 0; py < size; py += 1) {
    const sy = box.y + ((py + 0.5) / size) * box.h;
    for (let px = 0; px < size; px += 1) {
      const sx = box.x + ((px + 0.5) / size) * box.w;
      const v = sampleBilinear(tone, width, height, sx, sy);
      out[py * size + px] = box.inverted ? 255 - v : v;
    }
  }
  return normalizeVec(out);
}

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i]! * b[i]!;
  return s;
}

/**
 * Evaluates small-letter readability: compares each glyph box in `enlarged` against a template bank
 * built from the ground-truth glyph renderings (shifting +/- 1 px to tolerate subpixel alignment).
 */
export function compareLetters(
  truth: RgbaPixels,
  enlarged: RgbaPixels,
  boxes: readonly GlyphBox[],
  templates: ReadonlyMap<string, Float32Array>,
  templateSize = 20,
): LetterReading {
  const tone = lumaOf(enlarged);
  const truthTone = lumaOf(truth);
  let correct = 0;
  let corrSum = 0;
  let count = 0;
  for (const box of boxes) {
    const truthVec = extractPatch(truthTone, truth.width, truth.height, box, templateSize);
    let bestTrue = -1;
    let bestAny = -1;
    let bestChar = '';
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const shifted: GlyphBox = { ...box, x: box.x + dx * 0.5, y: box.y + dy * 0.5 };
        const patch = extractPatch(tone, enlarged.width, enlarged.height, shifted, templateSize);
        const trueCorr = dot(patch, truthVec);
        if (trueCorr > bestTrue) bestTrue = trueCorr;
        for (const [ch, tpl] of templates) {
          const score = dot(patch, tpl);
          if (score > bestAny) {
            bestAny = score;
            bestChar = ch;
          }
        }
      }
    }
    if (bestChar === box.char) correct += 1;
    corrSum += Math.max(0, bestTrue);
    count += 1;
  }
  return {
    letterAcc: count > 0 ? correct / count : 0,
    letterCorr: count > 0 ? corrSum / count : 0,
    count,
  };
}
