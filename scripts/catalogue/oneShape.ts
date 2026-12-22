// One shape for every photo (`catalogue:one-shape`): the photo is only scaled and placed, its own backdrop stays, and a
// plain backdrop is continued where the new shape is wider or taller than the photo. Nothing is cut out and no light or
// color is changed. A photo whose missing part would have to be invented, or whose product is not found, is held.
import { planLayout, type LayoutTransform } from '@/lib/marketplace/layout';
import { resampleSourceOpaque } from '@/lib/marketplace/resample';

import type { DecodedSource } from '../marketplaceBatch/decode';
import { analyzePlainSweep, CONSISTENCY_ENLARGEMENT_MAX, type ConsistencyPolicy } from './consistency';

export type OneShapeVerdict = 'pass' | 'look' | 'held';
type Side = 'left' | 'right' | 'top' | 'bottom';
const SIDES: readonly Side[] = ['left', 'right', 'top', 'bottom'];

export interface BackdropEdge {
  /** Canvas pixels to be added on this side. */
  readonly gap: number;
  /** Root mean square and largest departure from a smooth fit, in sRGB steps; `swing` is the fit's own steepest change. */
  readonly rms: number; readonly peak: number; readonly swing: number;
  /** Strongest line running along the edge, in sRGB steps: far fainter than grain, but it shows as a join and repeats. */
  readonly line: number;
}
export interface OneShapeResult {
  readonly verdict: OneShapeVerdict;
  readonly reason: string | null;
  readonly image: { readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null;
  readonly enlargement: number | null;
  readonly transform: LayoutTransform | null;
  readonly subjectBox: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null;
  /** Share of the output that is continued backdrop. */
  readonly addedShare: number;
  readonly edges: Partial<Record<Side, BackdropEdge>>;
}

/** The product is found on a copy no larger than this. */
const ANALYSIS_EDGE = 1000;
const ENLARGEMENT_HELD = 3;
const OFF_CENTRE_LOOK = 0.06;
/** Below this share of the box the shading around the product was measured with it, and the product came out too small. */
const VISIBLE_SHARE_LOOK = 0.75;
const EDGE_RMS_MAX = 3.5, EDGE_PEAK_MAX = 16, EDGE_SWING_MAX = 9, EDGE_LINE_MAX = 1;

function analysisCopy(source: DecodedSource): { copy: DecodedSource; step: number } {
  const step = Math.max(1, Math.ceil(Math.max(source.width, source.height) / ANALYSIS_EDGE));
  if (step === 1) return { copy: source, step };
  const width = Math.floor(source.width / step), height = Math.floor(source.height / step), rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) {
    let sum = 0;
    for (let dy = 0; dy < step; dy++) for (let dx = 0; dx < step; dx++) sum += source.rgba[((y * step + dy) * source.width + x * step + dx) * 4 + c]!;
    rgba[(y * width + x) * 4 + c] = Math.round(sum / (step * step));
  }
  return { copy: { ...source, width, height, rgba }, step };
}

/** The sweep analysis reads pale neutral backdrops only, so a plain colored or dark one is moved to that level first. */
function paleBackdrop(source: DecodedSource): DecodedSource {
  const { width, height, rgba } = source;
  const border = [0, 1, 2].map(c => {
    const values: number[] = [];
    for (let x = 0; x < width; x++) values.push(rgba[x * 4 + c]!, rgba[((height - 1) * width + x) * 4 + c]!);
    for (let y = 0; y < height; y++) values.push(rgba[y * width * 4 + c]!, rgba[(y * width + width - 1) * 4 + c]!);
    return values.sort((a, b) => a - b)[values.length >> 1]!;
  });
  if (Math.min(...border) >= 160 && Math.max(...border) - Math.min(...border) <= 32) return source;
  const moved = rgba.slice();
  for (let i = 0; i < moved.length; i += 4) for (let c = 0; c < 3; c++) moved[i + c] = Math.max(0, Math.min(255, moved[i + c]! - border[c]! + 210));
  return { ...source, rgba: moved };
}

interface Raster { width: number; height: number; rgba: Uint8Array }
/** The part of the canvas the photo covers, whole pixels only. */
interface Window { left: number; top: number; right: number; bottom: number }

/** Addresses one side of the window as (along the edge, depth inward); negative depth is the gap to fill. */
function sideView(raster: Raster, window: Window, side: Side) {
  const across = side === 'left' || side === 'right';
  const from = across ? window.top : window.left, to = across ? window.bottom : window.right;
  const index = (along: number, depth: number) => {
    const inward = side === 'left' ? window.left + depth : side === 'right' ? window.right - 1 - depth
      : side === 'top' ? window.top + depth : window.bottom - 1 - depth;
    return (across ? (from + along) * raster.width + inward : inward * raster.width + from + along) * 4;
  };
  const gap = side === 'left' ? window.left : side === 'right' ? raster.width - window.right : side === 'top' ? window.top : raster.height - window.bottom;
  return { length: to - from, index, gap };
}

function smoothed(values: Float64Array, sigma: number): Float64Array {
  const radius = Math.max(1, Math.round(sigma * 2.5)), n = values.length, out = new Float64Array(n);
  const kernel = Float64Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-0.5 * ((i - radius) / sigma) ** 2));
  const total = kernel.reduce((sum, value) => sum + value, 0);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      // Point reflection about the end value keeps a slope going at both ends.
      const j = i + k;
      const value = j < 0 ? 2 * values[0]! - values[Math.min(n - 1, -j)]! : j >= n ? 2 * values[n - 1]! - values[Math.max(0, 2 * n - 2 - j)]! : values[j]!;
      sum += value * kernel[k + radius]!;
    }
    out[i] = sum / total;
  }
  return out;
}

/** The backdrop beside one edge as a value at the edge and an inward slope for every position along it. */
function fitEdge(raster: Raster, window: Window, side: Side, depth: number) {
  const view = sideView(raster, window, side), { length, index } = view;
  const sigma = Math.max(2, length * 0.02), mid = (depth - 1) / 2;
  let spread = 0;
  for (let d = 0; d < depth; d++) spread += (d - mid) ** 2;
  const level: Float64Array[] = [], slope: Float64Array[] = [], broad: Float64Array[] = [];
  for (let c = 0; c < 3; c++) {
    const mean = new Float64Array(length), tilt = new Float64Array(length);
    for (let a = 0; a < length; a++) {
      let sum = 0, moment = 0;
      for (let d = 0; d < depth; d++) { const v = raster.rgba[index(a, d) + c]!; sum += v; moment += v * (d - mid); }
      mean[a] = sum / depth; tilt[a] = moment / spread;
    }
    const smoothMean = smoothed(mean, sigma), smoothTilt = smoothed(tilt, sigma * 6);
    const edge = smoothMean.map((value, a) => value - smoothTilt[a]! * mid);
    level.push(edge); slope.push(smoothTilt); broad.push(smoothed(edge, length * 0.12));
  }
  const residual = (a: number, d: number, c: number) => raster.rgba[index(a, d) + c]! - level[c]![a]! - slope[c]![a]! * d;
  return { ...view, level, slope, broad, residual };
}

function edgeQuality(fit: ReturnType<typeof fitEdge>, depth: number): Omit<BackdropEdge, 'gap'> {
  let squares = 0, count = 0, swing = 0;
  const off: number[] = [], rows = Array.from({ length: depth }, () => [0, 0, 0]);
  for (let a = 0; a < fit.length; a++) for (let d = 0; d < depth; d++) {
    let worst = 0;
    for (let c = 0; c < 3; c++) { const r = fit.residual(a, d, c); squares += r * r; rows[d]![c]! += r / fit.length; worst = Math.max(worst, Math.abs(r)); }
    off.push(worst); count += 3;
  }
  off.sort((a, b) => a - b);
  const reach = Math.max(2, Math.round(fit.length * 0.05));
  for (let c = 0; c < 3; c++) for (let a = reach; a < fit.length; a++) swing = Math.max(swing, Math.abs(fit.level[c]![a]! - fit.level[c]![a - reach]!));
  let line = 0;
  for (let d = 0; d < depth; d++) for (let c = 0; c < 3; c++) {
    const beside = [d - 3, d - 2, d + 2, d + 3].flatMap(at => rows[at] ? [rows[at]![c]!] : []);
    if (beside.length) line = Math.max(line, Math.abs(rows[d]![c]! - beside.reduce((sum, value) => sum + value, 0) / beside.length));
  }
  return { rms: Math.sqrt(squares / count), peak: off[Math.floor(off.length * 0.998)]!, swing, line };
}

/** A fixed pattern in [0, 1): rounding a smooth fade with it leaves no bands, and the same photo gives the same bytes. */
const dither = (x: number, y: number) => { const v = (Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca77)) >>> 0; return ((Math.imul(v ^ (v >>> 15), 0x2c1b3c6d) >>> 8) & 0xffff) / 65536; };

function continueBackdrop(raster: Raster, window: Window, side: Side, depth: number): void {
  const fit = fitEdge(raster, window, side, depth), fade = depth * 2;
  // Only fine grain may repeat: a soft patch in the strip would otherwise come back as a pattern.
  const patch = [0, 1, 2].map(c => Array.from({ length: depth }, (_, d) =>
    smoothed(Float64Array.from({ length: fit.length }, (_value, a) => fit.residual(a, d, c)), 3)));
  for (let a = 0; a < fit.length; a++) for (let out = 1; out <= fit.gap; out++) {
    // The photo's own grain, mirrored at the edge, sits on the continued field, so level and grain both meet at the join.
    const turn = (out - 1) % (2 * depth), mirrored = turn < depth ? turn : 2 * depth - 1 - turn;
    const p = fit.index(a, -out), near = Math.exp(-out / depth);
    for (let c = 0; c < 3; c++) {
      const drift = Math.max(-3, Math.min(3, -fit.slope[c]![a]! * fade * (1 - Math.exp(-out / fade))));
      // Unevenness along the edge would run on as streaks, so it fades out within a strip's depth.
      const level = fit.broad[c]![a]! + (fit.level[c]![a]! - fit.broad[c]![a]!) * near;
      const value = level + drift + fit.residual(a, mirrored, c) - patch[c]![mirrored]![a]! * (1 - near);
      raster.rgba[p + c] = Math.max(0, Math.min(255, Math.floor(value + 0.05 + 0.9 * dither(a, out))));
    }
    raster.rgba[p + 3] = 255;
  }
}

const onWhite = (photo: DecodedSource): DecodedSource => {
  const rgba = photo.rgba.slice();
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]! / 255;
    for (let c = 0; c < 3; c++) rgba[i + c] = Math.round(rgba[i + c]! * a + 255 * (1 - a));
    rgba[i + 3] = 255;
  }
  return { ...photo, rgba };
};

/** A photo that is already cut out says itself where the product is. */
function alphaSubject({ width, height, rgba }: DecodedSource) {
  const rawSubject = new Uint8Array(width * height);
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (rgba[(y * width + x) * 4 + 3]! >= 16) {
    rawSubject[y * width + x] = 1;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (right < 0) return null;
  return { rawSubject, touchesBorder: left === 0 || top === 0 || right === width - 1 || bottom === height - 1,
    subjectBox: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } };
}

/**
 * How far the clearly visible part of the product sits from the middle of the box, as a share of the box's longer side.
 * `share` is how much of the box's longer side that part spans.
 * A cast shadow is soft-edged, neutral and paler than most products, so it adds to the box but not to this part.
 */
function visiblePart({ width, height, rgba }: DecodedSource, subject: Uint8Array, box: { x: number; y: number; width: number; height: number }): { offset: number; share: number } {
  const columns = new Float64Array(width), rows = new Float64Array(height);
  let total = 0;
  for (let y = 1; y < height; y++) for (let x = 1; x < width; x++) {
    const i = y * width + x;
    if (!subject[i]) continue;
    const at = (j: number, c: number) => rgba[j * 4 + c]!;
    const chroma = Math.max(at(i, 0), at(i, 1), at(i, 2)) - Math.min(at(i, 0), at(i, 1), at(i, 2));
    const step = Math.abs(at(i, 1) - at(i - 1, 1)) + Math.abs(at(i, 1) - at(i - width, 1));
    if (at(i, 1) < 120 || chroma > 40 || step > 14) { columns[x]!++; rows[y]!++; total++; }
  }
  if (total < 50) return { offset: 0, share: 1 };
  const span = (counts: Float64Array) => {
    let sum = 0, low = -1, high = -1;
    for (let i = 0; i < counts.length; i++) {
      sum += counts[i]!;
      if (low < 0 && sum >= total * 0.002) low = i;
      if (high < 0 && sum >= total * 0.998) high = i;
    }
    return { middle: (low + high + 1) / 2, length: high - low + 1 };
  };
  const across = span(columns), down = span(rows), longer = Math.max(box.width, box.height);
  return { offset: Math.max(Math.abs(across.middle - box.x - box.width / 2), Math.abs(down.middle - box.y - box.height / 2)) / longer,
    share: Math.max(across.length, down.length) / longer };
}

export function oneShape(photo: DecodedSource, policy: ConsistencyPolicy): OneShapeResult {
  let source = photo;
  const nothing = { image: null, enlargement: null, transform: null, subjectBox: null, addedShare: 0, edges: {} };
  if (photo.alphaInput) source = onWhite(photo);
  const { copy, step } = analysisCopy(photo.alphaInput ? photo : source);
  const sweep = photo.alphaInput ? alphaSubject(copy) : analyzePlainSweep(paleBackdrop(copy));
  if (!sweep) return { ...nothing, verdict: 'held', reason: 'The backdrop is not plain, so the product cannot be placed without inventing scenery' };
  const box = { x: sweep.subjectBox.x * step, y: sweep.subjectBox.y * step, width: sweep.subjectBox.width * step, height: sweep.subjectBox.height * step };
  if (sweep.touchesBorder) return { ...nothing, subjectBox: box, verdict: 'held', reason: 'The product touches the edge of the photo' };
  const canvas = { width: policy.width, height: policy.height };
  const transform = planLayout(box, photo, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: 1 - 2 * policy.margin }, exportCanvas: canvas });
  const { scale, translateX, translateY } = transform;
  const held = (reason: string, edges: OneShapeResult['edges'] = {}): OneShapeResult => ({ ...nothing, enlargement: scale, transform, subjectBox: box, edges, verdict: 'held', reason });
  if (scale > ENLARGEMENT_HELD) return held('The photo is too small for this size: it would be enlarged ' + scale.toFixed(1) + ' times');

  // Anything besides the product that the new shape would leave out.
  let lost = 0;
  for (let i = 0; i < copy.width * copy.height; i++) {
    if (!sweep.rawSubject![i]) continue;
    const x = ((i % copy.width + 0.5) * step) * scale + translateX, y = ((Math.floor(i / copy.width) + 0.5) * step) * scale + translateY;
    if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) lost++;
  }
  if (lost > copy.width * copy.height * 2e-4) return held('Something beside the product would be cut off');

  const raster: Raster = { ...canvas, rgba: resampleSourceOpaque({ width: photo.width, height: photo.height, data: source.rgba }, transform) };
  // The outermost rows of a resampled photo mix with nothing beyond it; two pixels in, they are the photo's own.
  const inset = 2, start = (at: number) => at > 0 ? Math.ceil(at) + inset : 0;
  const end = (at: number, size: number) => at < size ? Math.floor(at) - inset : size;
  const window: Window = { left: start(translateX), top: start(translateY),
    right: end(photo.width * scale + translateX, canvas.width), bottom: end(photo.height * scale + translateY, canvas.height) };
  const placed = transform.placedBox;
  const room: Record<Side, number> = { left: placed.left - window.left, top: placed.top - window.top, right: window.right - placed.right, bottom: window.bottom - placed.bottom };
  const gap: Record<Side, number> = { left: window.left, top: window.top, right: canvas.width - window.right, bottom: canvas.height - window.bottom };
  const depth = (side: Side) => Math.round(Math.max(4, Math.min(room[side] * 0.6, 0.12 * Math.min(canvas.width, canvas.height))));
  const edges: Partial<Record<Side, BackdropEdge>> = {};
  let busyCrop = false;
  const plain = (quality: Omit<BackdropEdge, 'gap'>) => quality.rms <= EDGE_RMS_MAX && quality.peak <= EDGE_PEAK_MAX && quality.swing <= EDGE_SWING_MAX && quality.line <= EDGE_LINE_MAX;
  for (const side of SIDES) {
    if (!gap[side]) {
      // Nothing is invented here, but faint lettering or a prop may be cut by the new edge.
      if (room[side] >= 5) { const cut = edgeQuality(fitEdge(raster, window, side, 4), 4); busyCrop ||= cut.rms > EDGE_RMS_MAX || cut.peak > EDGE_PEAK_MAX; }
      continue;
    }
    if (room[side] < 5) return held('The product is too close to the edge of the photo to continue the backdrop', edges);
    const quality = edgeQuality(fitEdge(raster, window, side, depth(side)), depth(side));
    edges[side] = { gap: gap[side], ...quality };
    if (!plain(quality)) {
      return held('The backdrop at the ' + side + ' edge is not plain enough to continue', edges);
    }
  }
  const addedShare = 1 - (window.right - window.left) * (window.bottom - window.top) / (canvas.width * canvas.height);
  const grown = { ...window };
  for (const side of SIDES) {
    if (!gap[side]) continue;
    continueBackdrop(raster, grown, side, depth(side));
    if (side === 'left') grown.left = 0; else if (side === 'right') grown.right = canvas.width; else if (side === 'top') grown.top = 0; else grown.bottom = canvas.height;
  }
  const doubts: string[] = [];
  if (busyCrop) doubts.push('Something faint at the edge may be cut');
  if (photo.alphaInput) doubts.push('The transparent background was made white');
  const visible = photo.alphaInput ? null : visiblePart(copy, sweep.rawSubject!, sweep.subjectBox);
  if (visible && visible.share < VISIBLE_SHARE_LOOK) doubts.push('Shading around the product was counted with it, so the product may be too small');
  else if (visible && visible.offset > OFF_CENTRE_LOOK) doubts.push('The shadow or a faint part was counted with the product, so the product may sit off centre');
  if (scale > CONSISTENCY_ENLARGEMENT_MAX) doubts.push('Enlarged ' + scale.toFixed(1) + ' times, so it may look soft');
  return { image: raster, enlargement: scale, transform, subjectBox: box, addedShare, edges, verdict: doubts.length ? 'look' : 'pass', reason: doubts.join('; ') || null };
}
