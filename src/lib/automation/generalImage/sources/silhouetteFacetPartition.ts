import type { Rgb, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Size } from '@/lib/marketplace/types';

interface Phase {
  readonly u: number;
  readonly v: number;
  readonly low: Rgb;
  readonly high: Rgb;
}

export interface FacetBoundary {
  readonly transposed: boolean;
  readonly start: number;
  readonly end: number;
  readonly startEdge: number;
  readonly endEdge: number;
  readonly startSlope: number;
  readonly endSlope: number;
  readonly startTones: readonly [Rgb, Rgb];
  readonly endTones: readonly [Rgb, Rgb];
}

type Bounds = Readonly<{ x0: number; x1: number; y0: number; y1: number }>;

const MIN_EDGE = 26;
const WITNESS_STRIPS = 9;
const unit = (n: number) => Math.min(1, Math.max(0, n));
const distance = (a: Rgb, b: Rgb) => Math.max(...a.map((value, c) => Math.abs(value - b[c]!)));
const meanStep = (a: Rgb, b: Rgb) => a.reduce((sum, value, c) => sum + Math.abs(value - b[c]!), 0) / 3;

function phaseAt(
  crop: RgbCrop, excluded: Uint8Array, index: (u: number, v: number) => number,
  u: number, from: number, to: number, scale: number,
): Phase | null {
  const { data } = crop;
  const radius = Math.max(1, Math.round(scale));
  for (let v = from; v <= to; v++) {
    const i = index(u, v);
    if (excluded[i] || data[4 * i + 3] !== 255) return null;
  }
  const stepAt = (v: number) => {
    const a = 4 * index(u, v), b = 4 * index(u, v + 1);
    return (Math.abs(data[a]! - data[b]!) + Math.abs(data[a + 1]! - data[b + 1]!)
      + Math.abs(data[a + 2]! - data[b + 2]!)) / 3;
  };
  let edge = from, peak = 0;
  for (let v = from; v < to; v++) {
    const step = stepAt(v);
    if (step > peak) {
      peak = step;
      edge = v;
    }
  }
  if (peak < MIN_EDGE / 3 || edge - 4 * radius < from || edge + 4 * radius + 1 > to) return null;

  let strength = 0, centroid = 0;
  for (let v = from; v < to; v++) {
    const step = stepAt(v);
    if (Math.abs(v - edge) > radius) {
      if (step >= Math.max(MIN_EDGE / 3, peak * 0.5)) return null;
    } else {
      strength += step;
      centroid += step * (v + 0.5);
    }
  }
  const toneAt = (sign: number): Rgb | null => {
    const values: [number[], number[], number[]] = [[], [], []];
    for (let v = 2 * radius; v <= 4 * radius; v++) {
      const offset = 4 * index(u, edge + sign * v + Number(sign > 0));
      for (let c = 0; c < 3; c++) values[c]!.push(data[offset + c]!);
    }
    const [r, g, b] = values.map(channel => channel.sort((a, b) => a - b).at(radius)!);
    if (values.some(channel => channel.at(-1)! - channel[0]! > 14)) return null;
    return [r!, g!, b!];
  };
  const low = toneAt(-1), high = toneAt(1);
  if (!low || !high) return null;
  const step = meanStep(low, high);
  if (step < MIN_EDGE || Math.abs(strength - step) > 0.25 * step) return null;
  return { u, v: centroid / strength, low, high };
}

function fitFlank(strips: readonly (Phase | null)[], at: number, phaseTolerance: number) {
  const fit = strips.filter((p, i): p is Phase => p !== null && i % 2 === 0);
  const held = strips.filter((p, i): p is Phase => p !== null && i % 2 !== 0);
  if (fit.length < 3 || held.length < 2) return null;
  const samples = strips.filter((p): p is Phase => p !== null);
  const u0 = fit.reduce((sum, p) => sum + p.u, 0) / fit.length;
  const v0 = fit.reduce((sum, p) => sum + p.v, 0) / fit.length;
  const slope = fit.reduce((sum, p) => sum + (p.u - u0) * (p.v - v0), 0)
    / fit.reduce((sum, p) => sum + (p.u - u0) ** 2, 0);
  const edge = v0 + slope * (at - u0);
  const [near] = samples;
  if (!near || samples.some(p => Math.abs(p.v - (edge + slope * (p.u - at))) > phaseTolerance
    || distance(p.low, near.low) > 14 || distance(p.high, near.high) > 14)) return null;
  return { slope, edge, tones: [near.low, near.high] as const };
}

export function facetPosition(boundary: FacetBoundary, u: number) {
  const { start, end, startEdge, endEdge, startSlope, endSlope } = boundary;
  const span = end - start;
  const t = unit((u - start) / span);
  return startEdge + t * ((endEdge - startEdge) * t * (3 - 2 * t)
    + span * (1 - t) * (startSlope * (1 - t) - endSlope * t));
}

function fitOrientation(
  crop: RgbCrop, excluded: Uint8Array, bounds: Bounds, transposed: boolean, scale: Size,
): FacetBoundary | null {
  const { width, height, data } = crop;
  const [start, end, low, high, along, across, alongScale, acrossScale] = transposed
    ? [bounds.y0, bounds.y1, bounds.x0, bounds.x1, height, width, scale.height, scale.width]
    : [bounds.x0, bounds.x1, bounds.y0, bounds.y1, width, height, scale.width, scale.height];
  const span = end - start;
  if (span < 6 * alongScale || span > 144 * alongScale || high - low > 96 * acrossScale) return null;
  const index = (u: number, v: number) => transposed ? u * width + v : v * width + u;
  const from = Math.max(0, low - Math.ceil(7 * acrossScale)), to = Math.min(across - 1, high + Math.ceil(7 * acrossScale));
  const stride = Math.max(1, Math.min(alongScale, (Math.min(start, along - 1 - end) - 1) / (WITNESS_STRIPS - 1)));
  const left: (Phase | null)[] = [], right: (Phase | null)[] = [];
  for (let i = 0; i < WITNESS_STRIPS; i++) {
    const offset = 1 + Math.round(stride * i);
    if (start - offset < 0 || end + offset >= along) return null;
    const a = phaseAt(crop, excluded, index, start - offset, from, to, acrossScale);
    const b = phaseAt(crop, excluded, index, end + offset, from, to, acrossScale);
    left.push(a);
    right.push(b);
  }
  // Fit independently and check the strips between fitting samples before extrapolating into the hole.
  const tolerance = Math.max(0.7, 0.45 * acrossScale);
  const a = fitFlank(left, start, tolerance), b = fitFlank(right, end, tolerance);
  if (!a || !b || a.tones.some((tone, side) => distance(tone, b.tones[side]!) > 24)) return null;
  const chord = (b.edge - a.edge) / span;
  const maximumSlope = acrossScale / alongScale;
  if ([a.slope, b.slope, chord].some(slope => Math.abs(slope) > maximumSlope)
    || Math.abs(chord - (a.slope + b.slope) / 2) * span > 2.5 * acrossScale) return null;

  // Limiting each tangent to the chord's direction and magnitude keeps the cubic monotone.
  const tangent = (slope: number) => Math.sign(chord) * Math.min(1.5 * Math.abs(chord), Math.max(0, slope * Math.sign(chord)));
  const boundary = { transposed, start, end, startEdge: a.edge, endEdge: b.edge,
    startSlope: tangent(a.slope), endSlope: tangent(b.slope), startTones: a.tones, endTones: b.tones };

  // A real interruption reaches both faces of the removal footprint. An edge
  // that merely passes nearby gives no permission to borrow the other facet.
  let crossings = 0, missing = 0, oneSided = 0;
  for (let u = start; u <= end; u++) {
    const edge = facetPosition(boundary, u);
    const lo = Math.floor(edge), hi = Math.ceil(edge);
    if (lo < 0 || hi >= across) return null;
    const loPixel = index(u, lo), hiPixel = index(u, hi);
    const covered = excluded[loPixel] === 255 || excluded[hiPixel] === 255;
    if (!covered) {
      if (u === start || u === end) return null;
      continue;
    }
    crossings++;
    const offset = (v: number) => 4 * index(u, v);
    const guard = Math.ceil(acrossScale);
    if (lo < guard || hi + guard >= across) return null;
    const p = offset(lo - guard), q = offset(hi + guard);
    if (data[p + 3] !== 255 || data[q + 3] !== 255) continue;
    const actual = [0, 1, 2].reduce((sum, c) =>
      sum + Math.abs((data[q + c]! - data[p + c]!) - (a.tones[1][c]! - a.tones[0][c]!)), 0) / 3;
    if (actual > meanStep(a.tones[0], a.tones[1]) * 0.5) missing++;
    if (Boolean(excluded[p / 4]) !== Boolean(excluded[q / 4])) oneSided++;
  }
  const bends = Math.abs(boundary.startSlope - boundary.endSlope) * span > 1.5 * acrossScale;
  return crossings >= 0.75 * (span + 1) && missing >= 0.65 * crossings
    && (bends || oneSided >= 0.65 * crossings) ? boundary : null;
}

export function fitSilhouetteFacet(
  crop: RgbCrop, excluded: Uint8Array, bounds: Bounds, scale: Size,
): FacetBoundary | null {
  const horizontal = fitOrientation(crop, excluded, bounds, false, scale);
  const vertical = fitOrientation(crop, excluded, bounds, true, scale);
  return horizontal && vertical ? null : horizontal ?? vertical;
}

/** Keep each side's samples separate. Only a pixel footprint crossing the curve mixes the two fills. */
export function partitionSilhouetteFacets(
  crop: RgbCrop, alpha: Uint8Array, boundary: FacetBoundary,
  mapX: (x: number) => number, mapY: (y: number) => number, pixelWidth: number, pixelHeight: number,
): readonly [Uint8Array, Uint8Array] {
  const { width, height, data } = crop;
  const low = new Uint8Array(alpha.length), high = new Uint8Array(alpha.length);
  const along = Math.abs(boundary.transposed ? pixelHeight : pixelWidth);
  const across = Math.abs(boundary.transposed ? pixelWidth : pixelHeight);
  for (let ui = 0; ui < (boundary.transposed ? height : width); ui++) {
    const u = (boundary.transposed ? mapY : mapX)(ui);
    const edge = facetPosition(boundary, u);
    const ramp = Math.max(across, Math.abs(facetPosition(boundary, u + along / 2) - facetPosition(boundary, u - along / 2)));
    for (let vi = 0; vi < (boundary.transposed ? width : height); vi++) {
      const i = boundary.transposed ? ui * width + vi : vi * width + ui;
      if (alpha[i] !== 255 || data[i * 4 + 3] !== 255) continue;
      const v = (boundary.transposed ? mapX : mapY)(vi);
      high[i] = Math.round(255 * unit((v - edge) / ramp + 0.5));
      low[i] = 255 - high[i]!;
    }
  }
  return [low, high];
}

export function renderSilhouetteFacet(
  crop: RgbCrop, alpha: Uint8Array, boundary: FacetBoundary,
  mapX: (x: number) => number, mapY: (y: number) => number, pixelWidth: number, pixelHeight: number,
): RgbCrop {
  const [low, high] = partitionSilhouetteFacets(crop, alpha, boundary, mapX, mapY, pixelWidth, pixelHeight);
  const data = crop.data.slice();
  const toLinear = (tones: readonly Rgb[]) => tones.map(tone => tone.map(value => SRGB8_TO_LINEAR[value]!));
  const a = toLinear(boundary.startTones), b = toLinear(boundary.endTones);
  for (let i = 0; i < alpha.length; i++) {
    if (!(low[i] || high[i])) continue;
    const u = boundary.transposed ? mapY(Math.floor(i / crop.width)) : mapX(i % crop.width);
    const t = unit((u - boundary.start) / (boundary.end - boundary.start));
    for (let c = 0; c < 3; c++) {
      const lowTone = a[0]![c]! * (1 - t) + b[0]![c]! * t;
      const highTone = a[1]![c]! * (1 - t) + b[1]![c]! * t;
      data[4 * i + c] = encodeLinear((lowTone * low[i]! + highTone * high[i]!) / 255);
    }
  }
  return { ...crop, data };
}
