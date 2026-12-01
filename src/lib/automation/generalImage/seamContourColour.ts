import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { Raster } from './layerProgramTypes';

const LINEAR = Float64Array.from({ length: 256 }, (_, byte) => srgbToLinearChannel(byte / 255));
const CHANNELS = [0, 1, 2] as const;
const MIN_SAMPLES = 12;
const MIN_FIT_BYTE = 8;
const MAX_FIT_BYTE = 247;
const MAX_EDGE_STEP = 6;

type Rgb = [number, number, number];

export interface ContourSample {
  readonly pixel: number;
  readonly normal: number;
  readonly observed: Rgb;
  readonly expected: Rgb;
  readonly tolerance: number;
}

function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function encode(value: number): number {
  return 255 * linearToSrgbChannel(clampUnit(value));
}

export function collectContourSample(
  samples: ContourSample[], draft: Raster, mask: Uint8Array, foreground: Raster | undefined,
  x: number, y: number, dx: number, dy: number, p: number, q: number, next: number, gradient: number,
): void {
  const observed = foreground?.data ?? draft.data;
  let distance = 1;
  if (foreground) {
    // A narrow feather obscures the source in the composite. Sample the
    // registered layer where its contribution is substantial.
    while (observed[p + 3]! < 128) {
      x -= dx;
      y -= dy;
      if (++distance > 3 || x < 0 || x >= draft.width || y < 0 || y >= draft.height) return;
      const pixel = y * draft.width + x;
      p = 4 * pixel;
      if (!mask[pixel] || draft.data[p + 3] !== 255) return;
    }
  }
  const expected: Rgb = [0, 0, 0];
  const values: Rgb = [0, 0, 0];
  const { data } = draft;
  for (const channel of CHANNELS) {
    values[channel] = observed[p + channel]!;
    const outside = LINEAR[data[q + channel]!]!;
    expected[channel] = clampUnit(outside + distance * (outside - LINEAR[data[next + channel]!]!));
  }
  samples.push({
    pixel: p / 4, normal: dx === -1 ? 0 : dx === 1 ? 1 : dy === -1 ? 2 : 3,
    observed: values, expected, tolerance: 2 + distance * gradient,
  });
}

function fitsByte(value: number, gain: boolean): boolean {
  // Clipped channels carry no exposure measurement. Additive repair can still
  // estimate a dark offset from an unclipped zero-adjacent channel.
  return !gain || (value >= MIN_FIT_BYTE && value <= MAX_FIT_BYTE);
}

function fitContour(samples: readonly ContourSample[], gain: boolean): Rgb {
  const fit: Rgb = gain ? [1, 1, 1] : [0, 0, 0];
  for (const channel of CHANNELS) {
    const estimates: number[] = [];
    for (const sample of samples) {
      const observed = sample.observed[channel];
      if (!fitsByte(observed, gain)) continue;
      const linear = LINEAR[observed]!;
      estimates.push(gain ? sample.expected[channel] / linear : sample.expected[channel] - linear);
    }
    if (estimates.length < MIN_SAMPLES) continue;
    estimates.sort((a, b) => a - b);
    const median = estimates[estimates.length >> 1]!;
    // An extreme exposure ratio is indistinguishable from different material.
    if (!gain || (median >= 0.25 && median <= 4)) fit[channel] = median;
  }
  return fit;
}

function agrees(sample: ContourSample, fit: Rgb, gain: boolean): boolean {
  let changed = false;
  for (const channel of CHANNELS) {
    const byte = sample.observed[channel];
    if (!fitsByte(byte, gain)) continue;
    const linear = LINEAR[byte]!;
    const expected = encode(sample.expected[channel]);
    const corrected = encode(gain ? linear * fit[channel] : linear + fit[channel]);
    const residual = Math.abs(corrected - expected);
    if (residual > sample.tolerance) return false;
    if (Math.abs(byte - expected) - residual > sample.tolerance) changed = true;
  }
  return changed;
}

function smoothLink(data: Uint8Array, first: number, second: number): boolean {
  return Math.abs(data[first]! - data[second]!) <= MAX_EDGE_STEP
    && Math.abs(data[first + 1]! - data[second + 1]!) <= MAX_EDGE_STEP
    && Math.abs(data[first + 2]! - data[second + 2]!) <= MAX_EDGE_STEP;
}

function reachablePixels(
  draft: Raster, mask: Uint8Array, foreground: Raster | undefined, inliers: readonly ContourSample[],
): Uint32Array {
  const { width, data } = draft;
  const seen = new Uint8Array(mask.length);
  const queue = new Uint32Array(mask.length);
  let end = 0;
  for (const { pixel } of inliers) {
    if (seen[pixel]) continue;
    seen[pixel] = 1;
    queue[end++] = pixel;
  }
  function visit(pixel: number, next: number): void {
    if (seen[next] || !mask[next] || data[4 * next + 3] !== 255) return;
    // A supplied layer defines its own material. For a raster-only repair,
    // texture edges can bound an unrelated surface within the same scope.
    if (foreground ? !foreground.data[4 * next + 3] : !smoothLink(data, 4 * pixel, 4 * next)) return;
    seen[next] = 1;
    queue[end++] = next;
  }
  for (let index = 0; index < end; index++) {
    const pixel = queue[index]!;
    const x = pixel % width;
    if (x > 0) visit(pixel, pixel - 1);
    if (x + 1 < width) visit(pixel, pixel + 1);
    if (pixel >= width) visit(pixel, pixel - width);
    if (pixel + width < mask.length) visit(pixel, pixel + width);
  }
  return queue.subarray(0, end);
}

export function applyContourColour(
  draft: Raster, mask: Uint8Array, foreground: Raster | undefined, samples: readonly ContourSample[],
  hasRasterSeam: boolean,
) {
  const gain = Boolean(foreground);
  const fit = fitContour(samples, gain);
  const inliers = samples.filter(sample => agrees(sample, fit, gain));
  const contourSamples = samples.length;
  const contourInliers = inliers.length;
  const normalCounts = [0, 0, 0, 0];
  for (const { normal } of inliers) normalCounts[normal]!++;
  let raster: Raster | undefined;
  // A single edge can be the real boundary of an object. Require independent
  // contour directions before moving the entire connected interior.
  if ((gain || hasRasterSeam) && contourInliers >= Math.max(MIN_SAMPLES, contourSamples / 2)
    && normalCounts.filter(count => count >= 3).length >= 2) {
    const { data } = draft;
    const layer = foreground?.data;
    let corrected: Uint8Array | undefined;
    for (const pixel of reachablePixels(draft, mask, foreground, inliers)) {
      const p = 4 * pixel;
      for (const channel of CHANNELS) {
        const offset = p + channel;
        const original = data[offset]!;
        const delta = layer
          ? (layer[p + 3]! / 255) * (clampUnit(LINEAR[layer[offset]!]! * fit[channel]) - LINEAR[layer[offset]!]!)
          : fit[channel];
        const byte = Math.round(encode(LINEAR[original]! + delta));
        if (byte === original) continue;
        corrected ??= new Uint8Array(data);
        corrected[offset] = byte;
      }
    }
    if (corrected) raster = { ...draft, data: corrected };
  }
  return {
    raster, contourSamples, contourInliers, contourRejected: contourSamples - contourInliers,
    contourApplied: raster !== undefined,
  };
}
