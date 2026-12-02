import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Raster, Rgb, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import type { Size } from '@/lib/marketplace/types';
import { facetPosition, fitSilhouetteFacet, renderSilhouetteFacet, type FacetBoundary } from './silhouetteFacetPartition';
import { SourceUnavailableError } from './types';

export interface SeamContinuation {
  readonly transposed: boolean;
  readonly slope: number;
  readonly intercept: number;
  readonly start: number;
  readonly end: number;
  readonly startTones: readonly [Rgb, Rgb];
  readonly endTones: readonly [Rgb, Rgb];
  readonly facet?: FacetBoundary;
}

interface Bounds {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
}

interface EdgeSample {
  readonly u: number;
  readonly v: number;
  readonly tones: readonly [Rgb, Rgb];
}

const WITNESS_LENGTH = 8;
const MIN_STEP = 16;
const PHASE_ERROR = 0.8;
const WORKING_SCALE = { width: 1, height: 1 };

function contrastBytes(data: Uint8Array, a: number, b: number): number {
  return (Math.abs(data[a]! - data[b]!) + Math.abs(data[a + 1]! - data[b + 1]!)
    + Math.abs(data[a + 2]! - data[b + 2]!)) / 3;
}

function toneDistance(a: Rgb, b: Rgb): number {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

function matteBounds({ width, height }: RgbCrop, alpha: Uint8Array): Bounds | null {
  let x0 = width, x1 = -1, y0 = height, y1 = -1;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    const x = i % width, y = Math.floor(i / width);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  return x1 < x0 ? null : { x0, x1, y0, y1 };
}

function sampleEdge(
  crop: RgbCrop, alpha: Uint8Array, transposed: boolean, u: number, from: number, to: number, step: number,
): EdgeSample | null {
  const { data, width } = crop;
  const atPixel = (v: number) => (transposed ? u * width + v : v * width + u) * 4;
  const offset = (sample: number) => atPixel(from + sample * step);
  const last = Math.floor((to + 1 - from) / step) - 1;
  // Measure edge contrast over a working pixel, while checking every native pixel
  // on the witness strip for overlap with the matte or transparency.
  for (let v = from; v <= to + 1; v++) {
    const p = atPixel(v);
    if (alpha[p / 4] || data[p + 3] !== 255) return null;
  }
  let peak = 0, position = 0;
  for (let v = 0; v <= last; v++) {
    const a = offset(v), b = offset(v + 1);
    const contrast = contrastBytes(data, a, b);
    if (contrast > peak) {
      peak = contrast;
      position = v;
    }
  }
  if (peak < MIN_STEP / 2 || position < 3 || position > last - 3) return null;

  // Two adjacent gradient samples can be the antialiasing of one boundary.
  // A distinct response or a reversal within the peak has no unique phase.
  for (let v = 0; v <= last; v++) {
    if (Math.abs(v - position) <= 1) continue;
    if (contrastBytes(data, offset(v), offset(v + 1)) >= Math.max(MIN_STEP / 2, peak * 0.5)) return null;
  }
  const mean = (start: number): Rgb => {
    const a = offset(start), b = offset(start + 1), c = offset(start + 2);
    const channel = (k: number) => (data[a + k]! + data[b + k]! + data[c + k]!) / 3;
    return [channel(0), channel(1), channel(2)];
  };
  const low = mean(position - 3), high = mean(position + 2);
  const contrast = (Math.abs(high[0] - low[0]) + Math.abs(high[1] - low[1]) + Math.abs(high[2] - low[2])) / 3;
  if (contrast < MIN_STEP) return null;
  for (const [start, tone] of [[position - 3, low], [position + 2, high]] as const) {
    for (let v = start; v < start + 3; v++) {
      const p = offset(v);
      if (Math.max(Math.abs(data[p]! - tone[0]), Math.abs(data[p + 1]! - tone[1]), Math.abs(data[p + 2]! - tone[2])) > 8) return null;
    }
  }
  const prev = contrastBytes(data, offset(position - 1), offset(position));
  const next = contrastBytes(data, offset(position + 1), offset(position + 2));
  if (Math.abs(peak + prev + next - contrast) > contrast * 0.2) return null;
  return { u, v: from + step * (position + 0.5) + step * (next - prev) / (prev + peak + next), tones: [low, high] };
}

function fitPhase(samples: readonly EdgeSample[]) {
  const n = samples.length;
  const u = samples.reduce((sum, p) => sum + p.u, 0) / n;
  const v = samples.reduce((sum, p) => sum + p.v, 0) / n;
  const slope = samples.reduce((sum, p) => sum + (p.u - u) * (p.v - v), 0)
    / samples.reduce((sum, p) => sum + (p.u - u) ** 2, 0);
  return { slope, intercept: v - slope * u };
}

function fitOrientation(crop: RgbCrop, alpha: Uint8Array, bounds: Bounds, transposed: boolean, scale: Size): SeamContinuation | null {
  const [start, end, from, to, along, across] = transposed
    ? [bounds.y0, bounds.y1, bounds.x0, bounds.x1, crop.height, crop.width]
    : [bounds.x0, bounds.x1, bounds.y0, bounds.y1, crop.width, crop.height];
  const span = end - start + 1;
  const [alongScale, acrossScale] = transposed ? [scale.height, scale.width] : [scale.width, scale.height];
  const near = Math.round(2 * alongScale);
  const margin = Math.round(3 * acrossScale);
  const acrossStep = Math.round(acrossScale);
  // The native ROI can have less padding in working pixels. Keep distinct witness strips within it.
  const context = Math.min(start, along - end - 1);
  const stride = Math.min(alongScale, (context - near) / (WITNESS_LENGTH - 1));
  if (span < Math.round(4 * alongScale) || span > Math.round(3 * WITNESS_LENGTH * alongScale)
    || to - from + 1 < Math.round(9 * acrossScale) || to - from + 1 > Math.round(64 * acrossScale)
    || stride < 1) return null;
  const left: EdgeSample[] = [], right: EdgeSample[] = [], heldLeft: EdgeSample[] = [], heldRight: EdgeSample[] = [];
  const stripFrom = Math.max(0, from - margin), stripTo = Math.min(across - 2, to + margin);
  for (let i = 0; i < WITNESS_LENGTH; i++) {
    const offset = near + Math.round(i * stride);
    const a = sampleEdge(crop, alpha, transposed, start - offset, stripFrom, stripTo, acrossStep);
    const b = sampleEdge(crop, alpha, transposed, end + offset, stripFrom, stripTo, acrossStep);
    if (a) (i % 2 ? heldLeft : left).push(a);
    if (b) (i % 2 ? heldRight : right).push(b);
  }
  if ([left, right, heldLeft, heldRight].some(samples => samples.length < 3)) return null;
  const l = fitPhase(left), r = fitPhase(right);
  const midpoint = (start + end) / 2;
  if (Math.abs(l.slope - r.slope) * span > 1.6 * acrossScale
    || Math.abs((l.slope - r.slope) * midpoint + l.intercept - r.intercept) > 1.5 * acrossScale) return null;
  const { slope, intercept } = fitPhase([...left, ...right]);
  if (Math.abs(slope) > acrossScale / alongScale || [start, end].some(u => {
    const edge = slope * u + intercept;
    return edge < from + margin || edge > to - margin;
  })) return null;

  const tones = (samples: readonly EdgeSample[]): readonly [Rgb, Rgb] => {
    const mean = (side: 0 | 1, c: 0 | 1 | 2) => samples.reduce((sum, p) => sum + p.tones[side][c], 0) / samples.length;
    return [[mean(0, 0), mean(0, 1), mean(0, 2)], [mean(1, 0), mean(1, 1), mean(1, 2)]];
  };
  const startTones = tones(left), endTones = tones(right);
  if (startTones.some((tone, side) => toneDistance(tone, endTones[side]!) > 16)) return null;
  for (const [samples, predicted] of [[left.concat(heldLeft), startTones], [right.concat(heldRight), endTones]] as const) {
    if (samples.some(p => Math.abs(p.v - (slope * p.u + intercept)) > PHASE_ERROR * acrossScale
      || p.tones.some((tone, side) => toneDistance(tone, predicted[side]!) > 10))) return null;
  }
  return { start, end, slope, intercept, transposed, startTones, endTones };
}

const unit = (n: number) => Math.max(0, Math.min(1, n));
const identity = (n: number) => n;

/** Aim the edge at output pixel centres so native Keep retains the line's phase across rounded ROIs. */
export function renderSeamContinuation(
  original: RgbCrop, alpha: Uint8Array, seam: SeamContinuation,
  mapX = identity, mapY = identity, pixelWidth = 1, pixelHeight = 1,
): RgbCrop {
  if (seam.facet) return renderSilhouetteFacet(original, alpha, seam.facet, mapX, mapY, pixelWidth, pixelHeight);
  const { width, height, data } = original;
  const out = data.slice();
  const { slope, intercept, transposed, start, end, startTones, endTones } = seam;
  const ramp = transposed ? Math.max(pixelWidth, Math.abs(slope) * pixelHeight)
    : Math.max(pixelHeight, Math.abs(slope) * pixelWidth);
  const linearize = (tones: readonly Rgb[]) => tones.map(tone => tone.map(value => SRGB8_TO_LINEAR[Math.round(value)]!));
  const a = linearize(startTones), b = linearize(endTones);
  for (let y = 0; y < height; y++) {
    const sy = mapY(y);
    for (let x = 0; x < width; x++) {
      const i = y * width + x, offset = i * 4;
      if (!alpha[i] || data[offset + 3] !== 255) continue;
      const sx = mapX(x);
      const u = transposed ? sy : sx, v = transposed ? sx : sy;
      const t = unit((u - start) / (end - start));
      const mix = unit((v - (slope * u + intercept)) / ramp + 0.5);
      for (let c = 0; c < 3; c++) {
        const low = a[0]![c]! * (1 - t) + b[0]![c]! * t;
        const high = a[1]![c]! * (1 - t) + b[1]![c]! * t;
        out[offset + c] = encodeLinear(low * (1 - mix) + high * mix);
      }
    }
  }
  return { ...original, data: out };
}

function outsideTone(data: Uint8Array, offset: number, tone: Rgb): boolean {
  return Math.max(Math.abs(data[offset]! - tone[0]), Math.abs(data[offset + 1]! - tone[1]),
    Math.abs(data[offset + 2]! - tone[2])) > 24;
}

function interruptsBothSides(crop: RgbCrop, alpha: Uint8Array, seam: SeamContinuation): boolean {
  const changed = [0, 0], samples = [0, 0];
  const { width, data } = crop;
  const { slope, intercept, transposed, startTones, endTones } = seam;
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] !== 255) continue;
    const x = i % width, y = Math.floor(i / width), offset = i * 4;
    if (data[offset + 3] !== 255) return false;
    const u = transposed ? y : x, v = transposed ? x : y;
    const distance = v - (slope * u + intercept);
    if (Math.abs(distance) < 2) continue;
    const side = distance < 0 ? 0 : 1;
    samples[side]! += 1;
    if (outsideTone(data, offset, startTones[side]) && outsideTone(data, offset, endTones[side])) changed[side]! += 1;
  }
  return samples.every((count, side) => count >= 12 && changed[side]! >= count * 0.65);
}

export function fitSeamContinuation(crop: RgbCrop, alpha: Uint8Array, scale: Size = WORKING_SCALE): SeamContinuation | null {
  // A padded local matte can testify to a short gap. Large regions have no single bounded continuation.
  if (crop.width * crop.height > 96 * 96 * scale.width * scale.height) return null;
  const bounds = matteBounds(crop, alpha);
  if (!bounds) return null;
  const horizontal = fitOrientation(crop, alpha, bounds, false, scale);
  const vertical = fitOrientation(crop, alpha, bounds, true, scale);
  if (horizontal && vertical) return null;
  const seam = horizontal ?? vertical;
  if (seam && interruptsBothSides(crop, alpha, seam)) return seam;
  const facet = fitSilhouetteFacet(crop, alpha, bounds, scale);
  if (!facet) return null;
  const slope = (facet.endEdge - facet.startEdge) / (facet.end - facet.start);
  return { ...facet, slope, intercept: facet.startEdge - slope * facet.start, facet };
}

export function continueSeam(crop: RgbCrop, alpha: Uint8Array, scale?: Size): RgbCrop {
  const seamContinuation = fitSeamContinuation(crop, alpha, scale);
  if (!seamContinuation) {
    throw new SourceUnavailableError('fill:continue-seam', 'A seam needs compatible visible edges on both sides of the mark.');
  }
  return { ...renderSeamContinuation(crop, alpha, seamContinuation), seamContinuation };
}

/** A plausible edge may compete only where the existing winner has lost the witnessed step. */
export function missesWitnessedSeam(
  existing: Raster, candidate: Raster, roi: RgbCrop['roi'], alpha: Uint8Array, seam: SeamContinuation,
): boolean {
  let samples = 0, error = 0;
  const { transposed, slope, intercept, start, end } = seam;
  const pixel = (u: number, v: number) => transposed ? u * roi.width + v : v * roi.width + u;
  const offset = (u: number, v: number) =>
    ((roi.y + (transposed ? u : v)) * existing.width + roi.x + (transposed ? v : u)) * 4;
  for (let u = start; u <= end; u++) {
    const v = seam.facet ? facetPosition(seam.facet, u) : slope * u + intercept;
    const low = Math.floor(v) - 1, high = Math.ceil(v) + 1;
    const admittedLow = alpha[pixel(u, low)] === 255, admittedHigh = alpha[pixel(u, high)] === 255;
    if (seam.facet ? !admittedLow && !admittedHigh : !admittedLow || !admittedHigh) continue;
    const a = offset(u, low), b = offset(u, high);
    if (seam.facet && (existing.data[a + 3] !== 255 || existing.data[b + 3] !== 255)) continue;
    for (let c = 0; c < 3; c++) {
      error += Math.abs((existing.data[b + c]! - existing.data[a + c]!)
        - (candidate.data[b + c]! - candidate.data[a + c]!));
      samples++;
    }
  }
  return samples >= 12 && error / samples > MIN_STEP / 2;
}
