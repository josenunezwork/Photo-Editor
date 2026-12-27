import type { FocalPoint } from './movingPicturePlan';

export interface SampleRgba {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayLike<number>;
}

const MAX_ANALYSIS_EDGE = 120;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function medianOf(values: number[]): number {
  if (values.length === 0) return 128;
  values.sort((a, b) => a - b);
  return values[values.length >> 1]!;
}

/** Downsamples RGBA to at most MAX_ANALYSIS_EDGE on the long side for fast saliency scoring. */
function downsampleForAnalysis(sample: SampleRgba): { width: number; height: number; data: Uint8Array } {
  const longEdge = Math.max(sample.width, sample.height);
  if (longEdge <= MAX_ANALYSIS_EDGE) {
    const out = new Uint8Array(sample.width * sample.height * 4);
    for (let i = 0; i < out.length; i += 1) out[i] = sample.data[i] ?? 0;
    return { width: sample.width, height: sample.height, data: out };
  }
  const scale = MAX_ANALYSIS_EDGE / longEdge;
  const width = Math.max(8, Math.round(sample.width * scale));
  const height = Math.max(8, Math.round(sample.height * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(sample.height - 1, Math.floor(((y + 0.5) * sample.height) / height));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(sample.width - 1, Math.floor(((x + 0.5) * sample.width) / width));
      const srcAt = (sy * sample.width + sx) * 4;
      const dstAt = (y * width + x) * 4;
      data[dstAt] = sample.data[srcAt] ?? 0;
      data[dstAt + 1] = sample.data[srcAt + 1] ?? 0;
      data[dstAt + 2] = sample.data[srcAt + 2] ?? 0;
      data[dstAt + 3] = sample.data[srcAt + 3] ?? 255;
    }
  }
  return { width, height, data };
}

/**
 * Finds the likely focal point (main subject) of a photo entirely on-device in a
 * few milliseconds. Combines four-border background contrast (so sky and ground
 * are both treated as background), local edge sharpness, and a gentle center prior.
 */
export function detectMainSubjectFocus(sample: SampleRgba): FocalPoint {
  if (sample.width < 4 || sample.height < 4) return { x: 0.5, y: 0.5 };
  const { width, height, data } = downsampleForAnalysis(sample);
  const pixelCount = width * height;

  // Build one median RGB color for each of the four image borders so split
  // backgrounds (sky top, grass/table bottom) do not pull focus off the subject.
  const bandX = Math.max(2, Math.round(width * 0.08));
  const bandY = Math.max(2, Math.round(height * 0.08));
  const sides: Array<[number[], number[], number[]]> = [
    [[], [], []],
    [[], [], []],
    [[], [], []],
    [[], [], []],
  ];

  let opaqueCount = 0;
  let opaqueSumX = 0;
  let opaqueSumY = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const a = data[at + 3]!;
      if (a > 24) {
        opaqueCount += 1;
        opaqueSumX += (x + 0.5) / width;
        opaqueSumY += (y + 0.5) / height;
      }
      if (a < 200) continue;
      const r = data[at]!;
      const g = data[at + 1]!;
      const b = data[at + 2]!;
      if (y < bandY) { sides[0]![0].push(r); sides[0]![1].push(g); sides[0]![2].push(b); }
      if (y >= height - bandY) { sides[1]![0].push(r); sides[1]![1].push(g); sides[1]![2].push(b); }
      if (x < bandX) { sides[2]![0].push(r); sides[2]![1].push(g); sides[2]![2].push(b); }
      if (x >= width - bandX) { sides[3]![0].push(r); sides[3]![1].push(g); sides[3]![2].push(b); }
    }
  }

  // If the image is mostly transparent (e.g., an isolated cut-out), the opaque silhouette IS the main subject.
  if (opaqueCount > 0 && opaqueCount < pixelCount * 0.65) {
    return {
      x: clamp(opaqueSumX / opaqueCount, 0.12, 0.88),
      y: clamp(opaqueSumY / opaqueCount, 0.12, 0.88),
    };
  }

  const borderColors: Array<[number, number, number]> = sides
    .filter(([rs]) => rs.length > 0)
    .map(([rs, gs, bs]) => [medianOf(rs), medianOf(gs), medianOf(bs)]);

  if (borderColors.length === 0) return { x: 0.5, y: 0.5 };

  const scores = new Float32Array(pixelCount);
  let maxScore = 0;

  for (let y = 1; y < height - 1; y += 1) {
    const ny = (y + 0.5) / height - 0.5;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = y * width + x;
      const at = idx * 4;
      const a = data[at + 3]!;
      if (a < 16) continue;
      const r = data[at]!;
      const g = data[at + 1]!;
      const b = data[at + 2]!;

      // Minimum perceptual distance to the four border medians.
      let minBorderDist = Infinity;
      for (const [br, bg, bb] of borderColors) {
        const dr = r - br;
        const dg = g - bg;
        const db = b - bb;
        const dist = Math.sqrt(2 * dr * dr + 4 * dg * dg + 3 * db * db) / 765;
        if (dist < minBorderDist) minBorderDist = dist;
      }

      // Local gradient magnitude (in-focus subjects carry sharper detail than bokeh backgrounds).
      const atL = at - 4;
      const atR = at + 4;
      const atU = at - width * 4;
      const atD = at + width * 4;
      const gx = (Math.abs(data[atR]! - data[atL]!) + Math.abs(data[atR + 1]! - data[atL + 1]!) + Math.abs(data[atR + 2]! - data[atL + 2]!)) / 765;
      const gy = (Math.abs(data[atD]! - data[atU]!) + Math.abs(data[atD + 1]! - data[atU + 1]!) + Math.abs(data[atD + 2]! - data[atU + 2]!)) / 765;
      const edge = Math.min(1, Math.hypot(gx, gy) * 1.4);

      const nx = (x + 0.5) / width - 0.5;
      const centerPrior = Math.exp(-(nx * nx + ny * ny) / (2 * 0.36 * 0.36));

      const score = (minBorderDist * 0.65 + edge * 0.35) * (0.35 + 0.65 * centerPrior);
      scores[idx] = score;
      if (score > maxScore) maxScore = score;
    }
  }

  if (maxScore < 0.03) return { x: 0.5, y: 0.5 };

  // Weighted centroid of the upper salient band (above 45% of peak), cubed to
  // lock onto the primary subject rather than averaging wide background noise.
  const threshold = maxScore * 0.45;
  let weightSum = 0;
  let sumX = 0;
  let sumY = 0;

  for (let y = 1; y < height - 1; y += 1) {
    const cy = (y + 0.5) / height;
    for (let x = 1; x < width - 1; x += 1) {
      const s = scores[y * width + x]!;
      if (s < threshold) continue;
      const w = (s - threshold) * (s - threshold) * s;
      weightSum += w;
      sumX += ((x + 0.5) / width) * w;
      sumY += cy * w;
    }
  }

  if (weightSum <= 0) return { x: 0.5, y: 0.5 };
  return {
    x: clamp(sumX / weightSum, 0.14, 0.86),
    y: clamp(sumY / weightSum, 0.14, 0.86),
  };
}

/** Converts a subject's horizontal position `x` (0 to 1) in a photo to the covering-placement share (0 to 1) for a frame. */
export function horizontalCoverShare(
  x: number,
  photoWidth: number,
  photoHeight: number,
  frameWidth: number,
  frameHeight: number,
): number {
  if (!(photoWidth > 0 && photoHeight > 0 && frameWidth > 0 && frameHeight > 0) || !Number.isFinite(x)) return 0.5;
  const scale = Math.max(frameWidth / photoWidth, frameHeight / photoHeight);
  const long = photoWidth * scale;
  const spare = long - frameWidth;
  if (spare <= 0.5) return 0.5;
  return clamp((x * long - frameWidth / 2) / spare, 0, 1);
}
