import { fillMatchRing } from '@/lib/automation/generalImage/sources/fillSource';
import type { RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';

export const MIN_SHARED_OVERLAY_PHOTOS = 6;
const MIN_CORRELATION = 0.90;
const SHIFT = 2;
const WIDE_SHIFT = 8;
const WIDE_STRIDE = 2;
const CHANNELS = [0, 1, 2] as const;
type Rgb = [number, number, number];
type Offset = { dx: number; dy: number };
type Source = { width: number; height: number; rgba: Uint8Array };
type Gradient = [number, number, number, number, number, number];

interface Edge {
  x: number;
  y: number;
  vector: Gradient;
  power: number;
}

export interface OverlaySample {
  id: string;
  scene: string;
  crop: RgbCrop;
  edges: Edge[];
  backdrop: Rgb;
}

export interface OverlayEstimate {
  width: number;
  height: number;
  mode: 'ring-fill' | 'unmix';
  mask: Uint8Array;
  alpha: Float32Array;
  ink: Float32Array;
}

export interface OverlayFit extends Offset {
  status: 'ready' | 'residual' | 'unsafe-surround';
  correlation: number;
  opacityScale: number;
  residual: { mae: number; p95: number; max: number } | null;
  surroundP98: number | null;
  surroundMax: number | null;
}

export interface OverlayCohort {
  estimate: OverlayEstimate;
  fits: Map<string, OverlayFit>;
}

type CohortAbstention = 'too-few-same-size-scenes' | 'no-matching-artwork' | 'unreliable-cohort';

export function sharedOverlayRegion(width: number, height: number) {
  const w = Math.min(1024, Math.ceil(width * .27)), h = Math.min(384, Math.ceil(height * .10));
  return { x: width - w, y: height - h, width: w, height: h };
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  return (values[Math.floor((values.length - 1) / 2)]! + values[Math.floor(values.length / 2)]!) / 2;
}

function dot(a: Gradient, b: Gradient): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] + a[4] * b[4] + a[5] * b[5];
}

function gradient(crop: RgbCrop, x: number, y: number, vector: Gradient = [0, 0, 0, 0, 0, 0]): Gradient {
  const at = (y * crop.width + x) * 4, lower = at + crop.width * 4;
  const data = crop.data;
  const rx = data[at + 4]! - data[at]!, gx = data[at + 5]! - data[at + 1]!, bx = data[at + 6]! - data[at + 2]!;
  const ry = data[lower]! - data[at]!, gy = data[lower + 1]! - data[at + 1]!, by = data[lower + 2]! - data[at + 2]!;
  // Weight luminance and both colour-difference channels so gray and saturated artwork can both match.
  vector[0] = .299 * rx + .587 * gx + .114 * bx;
  vector[1] = .5 * (bx - gx);
  vector[2] = .5 * (rx - gx);
  vector[3] = .299 * ry + .587 * gy + .114 * by;
  vector[4] = .5 * (by - gy);
  vector[5] = .5 * (ry - gy);
  return vector;
}

function cropBackdrop(crop: RgbCrop): Rgb {
  const samples: [number[], number[], number[]] = [[], [], []];
  for (let y = 0; y < crop.height; y++) {
    for (let x = 0; x < crop.width; x++) {
      if (x < crop.width - 3 && y < crop.height - 3) continue;
      const at = (y * crop.width + x) * 4;
      for (const c of CHANNELS) samples[c].push(crop.data[at + c]!);
    }
  }
  return [median(samples[0]), median(samples[1]), median(samples[2])];
}

export function sampleSharedOverlay(id: string, scene: string, source: Source): OverlaySample | null {
  const roi = sharedOverlayRegion(source.width, source.height);
  const { width, height } = roi;
  if (width < 18 || height < 12) return null;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const start = ((roi.y + y) * source.width + roi.x) * 4;
    data.set(source.rgba.subarray(start, start + width * 4), y * width * 4);
  }
  if (data.some((value, index) => index % 4 === 3 && value !== 255)) return null;
  const crop = { ...roi, data, roi };
  const edges: Edge[] = [];
  // A single long line must not drown out the other edges of the artwork.
  const tile = 5;
  for (let y = SHIFT; y < height - SHIFT - 1; y += tile) {
    for (let x = SHIFT; x < width - SHIFT - 1; x += tile) {
      let best: Edge | undefined;
      for (let yy = y; yy < Math.min(y + tile, height - SHIFT - 1); yy++) {
        for (let xx = x; xx < Math.min(x + tile, width - SHIFT - 1); xx++) {
          const vector = gradient(crop, xx, yy), power = dot(vector, vector);
          if (power >= 64 && (!best || power > best.power)) best = { x: xx, y: yy, vector, power };
        }
      }
      if (best) edges.push(best);
    }
  }
  edges.sort((a, b) => b.power - a.power);
  return { id, scene, crop, edges: edges.slice(0, 192), backdrop: cropBackdrop(crop) };
}

type Match = Offset & { correlation: number };
function edgeCorrelation(a: OverlaySample, b: OverlaySample, dx: number, dy: number, other: Gradient): number {
  let aa = 0, bb = 0, ab = 0;
  const maxX = b.crop.width - 1, maxY = b.crop.height - 1;
  for (const edge of a.edges) {
    // Cap high-contrast contributions before NCC so artwork detail still matters beside a strong border.
    const weight = 1 / Math.max(1, edge.power / 6400);
    aa += weight * edge.power;
    const x = edge.x + dx, y = edge.y + dy;
    // Keep clipped edges in the anchor energy so matching only a fragment lowers the score.
    if (x < 0 || x >= maxX || y < 0 || y >= maxY) continue;
    gradient(b.crop, x, y, other);
    const power = dot(other, other);
    bb += weight * power;
    ab += weight * dot(edge.vector, other);
  }
  return aa > 0 && bb > 0 ? Math.min(1, ab / Math.sqrt(aa * bb)) : 0;
}

function match(a: OverlaySample, b: OverlaySample, onWideSearch?: () => void): Match {
  if (a.edges.length < 8) return { dx: 0, dy: 0, correlation: 0 };
  const other: Gradient = [0, 0, 0, 0, 0, 0];
  let best = { dx: 0, dy: 0, correlation: edgeCorrelation(a, b, 0, 0, other) };
  if (best.correlation > .995) return best;
  for (let dy = -SHIFT; dy <= SHIFT; dy++) {
    for (let dx = -SHIFT; dx <= SHIFT; dx++) {
      if (dx === 0 && dy === 0) continue;
      const correlation = edgeCorrelation(a, b, dx, dy, other);
      if (correlation > best.correlation) best = { dx, dy, correlation };
    }
  }
  if (best.correlation >= MIN_CORRELATION) return best;

  onWideSearch?.();
  // Refine around the best wide offset even when its coarse score trails the narrow match.
  let coarse: Match = { dx: 0, dy: 0, correlation: -Infinity };
  for (let dy = -WIDE_SHIFT; dy <= WIDE_SHIFT; dy += WIDE_STRIDE) {
    for (let dx = -WIDE_SHIFT; dx <= WIDE_SHIFT; dx += WIDE_STRIDE) {
      if (Math.abs(dx) <= SHIFT && Math.abs(dy) <= SHIFT) continue;
      const correlation = edgeCorrelation(a, b, dx, dy, other);
      if (correlation > coarse.correlation) coarse = { dx, dy, correlation };
    }
  }
  if (coarse.correlation > best.correlation) best = coarse;
  for (let dy = Math.max(-WIDE_SHIFT, coarse.dy - 1); dy <= Math.min(WIDE_SHIFT, coarse.dy + 1); dy++) {
    for (let dx = Math.max(-WIDE_SHIFT, coarse.dx - 1); dx <= Math.min(WIDE_SHIFT, coarse.dx + 1); dx++) {
      if ((dx === coarse.dx && dy === coarse.dy) || (Math.abs(dx) <= SHIFT && Math.abs(dy) <= SHIFT)) continue;
      const correlation = edgeCorrelation(a, b, dx, dy, other);
      if (correlation > best.correlation) best = { dx, dy, correlation };
    }
  }
  return best;
}

type Member = { sample: OverlaySample; match: Match };

function sharedBounds(members: readonly Member[]) {
  const { width, height } = members[0]!.sample.crop;
  return {
    left: Math.max(0, ...members.map(({ match }) => -match.dx)),
    right: Math.min(width, ...members.map(({ match }) => width - match.dx)),
    top: Math.max(0, ...members.map(({ match }) => -match.dy)),
    bottom: Math.min(height, ...members.map(({ match }) => height - match.dy)),
  };
}

function alignedRgb(member: Member, x: number, y: number, c: number): number {
  return member.sample.crop.data[((y + member.match.dy) * member.sample.crop.width + x + member.match.dx) * 4 + c]!;
}

function opacityEvidence(members: readonly Member[]) {
  // Wide, independent background pairs identify opacity. A single backdrop only identifies the composite colour.
  const ordered = [...members].sort((a, b) => {
    const mean = ({ sample }: Member) => sample.backdrop[0] + sample.backdrop[1] + sample.backdrop[2];
    return mean(a) - mean(b);
  });
  return ordered.slice(0, Math.min(8, Math.floor(ordered.length / 2))).flatMap((dark, i) => {
    const light = ordered[ordered.length - 1 - i]!;
    const difference = CHANNELS.map(c => light.sample.backdrop[c] - dark.sample.backdrop[c]);
    const power = difference.reduce((sum, value) => sum + value ** 2, 0);
    return power >= 3 * 24 ** 2 ? [{ dark, light, difference, power }] : [];
  });
}

function estimateSharedOverlay(members: readonly Member[]): OverlayEstimate | null {
  const { width, height } = members[0]!.sample.crop;
  const bounds = sharedBounds(members);
  const pixels = width * height, mask = new Uint8Array(pixels), alpha = new Float32Array(pixels);
  const ink = new Float32Array(pixels * 3), edges = new Uint8Array(pixels);
  const pairs = opacityEvidence(members);
  const mode = pairs.length >= 3 ? 'unmix' : 'ring-fill';
  const deltas = new Array<number>(members.length);
  for (let y = bounds.top; y < bounds.bottom; y++) {
    for (let x = bounds.left; x < bounds.right; x++) {
      const p = y * width + x;
      let strong = false, agreement = true;
      for (const c of CHANNELS) {
        for (let i = 0; i < members.length; i++) {
          const member = members[i]!;
          deltas[i] = alignedRgb(member, x, y, c) - member.sample.backdrop[c];
        }
        const middle = median(deltas);
        strong ||= Math.abs(middle) >= 1;
        if (deltas.filter(value => Math.abs(value - middle) <= 4).length < .7 * members.length) agreement = false;
      }
      if (!agreement && mode === 'ring-fill') continue;
      let a = 1;
      if (mode === 'unmix') {
        a = median(pairs.map(({ dark, light, difference, power }) => {
          const covariance = difference.reduce((sum, d, c) => sum + d * (alignedRgb(light, x, y, c) - alignedRgb(dark, x, y, c)), 0);
          return 1 - covariance / power;
        }));
        a = Math.max(0, Math.min(1, a));
        strong = a >= .025;
      }
      if (!strong) continue;
      for (const c of CHANNELS) {
        for (let i = 0; i < members.length; i++) {
          const member = members[i]!;
          deltas[i] = alignedRgb(member, x, y, c) - (1 - a) * member.sample.backdrop[c];
        }
        ink[p * 3 + c] = Math.max(0, Math.min(255, median(deltas) / a));
      }
      if (mode === 'unmix' && members.filter(member => CHANNELS.every(c => Math.abs(
        alignedRgb(member, x, y, c) - ((1 - a) * member.sample.backdrop[c] + a * ink[p * 3 + c]!),
      ) <= 5)).length < .7 * members.length) continue;
      alpha[p] = a;
      mask[p] = 255;
      // The signed median rejects edges which appear in only a subset of the aligned photos.
      for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
        if (x + dx >= bounds.right || y + dy >= bounds.bottom) continue;
        for (const c of CHANNELS) {
          for (let i = 0; i < members.length; i++) {
            deltas[i] = alignedRgb(members[i]!, x + dx, y + dy, c) - alignedRgb(members[i]!, x, y, c);
          }
          if (Math.abs(median(deltas)) >= 8) {
            edges[p] = 1;
            edges[p + dy * width + dx] = 1;
          }
        }
      }
    }
  }
  // Keep only connected support with a repeated edge. This also retains faint, attached JPEG ringing.
  const connected = new Uint8Array(pixels), queue: number[] = [];
  for (let p = 0; p < pixels; p++) {
    if (mask[p] && edges[p]) { connected[p] = 255; queue.push(p); }
  }
  for (let i = 0; i < queue.length; i++) {
    const p = queue[i]!, x = p % width;
    for (const next of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) {
      if (mask[next] && !connected[next]) { connected[next] = 255; queue.push(next); }
    }
  }
  if (queue.length < 24 || queue.length > pixels * .60) return null;
  // A mark crossing the search boundary has an unknown footprint.
  if (queue.some(p => p % width <= bounds.left || Math.floor(p / width) <= bounds.top
    || p % width >= bounds.right - 1 || Math.floor(p / width) >= bounds.bottom - 1)) return null;
  for (let p = 0; p < pixels; p++) {
    if (connected[p]) continue;
    alpha[p] = 0;
    ink.fill(0, p * 3, p * 3 + 3);
  }
  return { width, height, mode, mask: connected, alpha, ink };
}

function ringFor(mask: Uint8Array, width: number, height: number): Uint8Array {
  const ring = new Uint8Array(mask.length);
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    const x = p % width, y = Math.floor(p / width);
    for (let yy = Math.max(0, y - 2); yy <= Math.min(height - 1, y + 2); yy++) {
      for (let xx = Math.max(0, x - 2); xx <= Math.min(width - 1, x + 2); xx++) {
        const q = yy * width + xx;
        if (!mask[q]) ring[q] = 255;
      }
    }
  }
  return ring;
}

function translate(mask: Uint8Array, width: number, dx: number, dy: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    const x = p % width + dx, y = Math.floor(p / width) + dy;
    if (x < 0 || x >= width || y < 0 || y * width >= mask.length) throw new Error('Shared overlay offset clips the mask');
    out[y * width + x] = mask[p]!;
  }
  return out;
}

function percentile(sorted: readonly number[], fraction: number): number {
  return sorted[Math.floor((sorted.length - 1) * fraction)]!;
}

function fitPhoto(estimate: OverlayEstimate, member: Member): OverlayFit {
  const { dx, dy, correlation } = member.match, { width, height, mask, alpha, ink } = estimate;
  const { crop, backdrop } = member.sample;
  const shifted = translate(mask, width, dx, dy), ring = ringFor(shifted, width, height);
  const near: number[] = [];
  for (let p = 0; p < ring.length; p++) {
    if (ring[p]) near.push(Math.max(...CHANNELS.map(c => Math.abs(crop.data[p * 4 + c]! - backdrop[c]))));
  }
  near.sort((a, b) => a - b);
  const surroundP98 = near.length ? percentile(near, .98) : null, surroundMax = near.at(-1) ?? null;
  const fit: OverlayFit = { dx, dy, correlation, status: 'unsafe-surround', opacityScale: 1, residual: null, surroundP98, surroundMax };
  if (surroundP98 === null || surroundP98 > 8 || surroundMax! > 24) return fit;

  let numerator = 0, denominator = 0;
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    const x = p % width, y = Math.floor(p / width);
    for (const c of CHANNELS) {
      const expected = alpha[p]! * (ink[p * 3 + c]! - backdrop[c]);
      numerator += expected * (alignedRgb(member, x, y, c) - backdrop[c]);
      denominator += expected ** 2;
    }
  }
  if (denominator === 0) return { ...fit, status: 'residual' };
  const opacityScale = Math.max(.9, Math.min(1.1, numerator / denominator));
  const errors: number[] = [];
  let sum = 0;
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    const x = p % width, y = Math.floor(p / width), a = Math.min(1, alpha[p]! * opacityScale);
    for (const c of CHANNELS) {
      const expected = (1 - a) * backdrop[c] + a * ink[p * 3 + c]!;
      const error = Math.abs(alignedRgb(member, x, y, c) - expected);
      sum += error;
      errors.push(error);
    }
  }
  errors.sort((a, b) => a - b);
  const residual = { mae: sum / errors.length, p95: percentile(errors, .95), max: errors.at(-1)! };
  const status = residual.mae <= 3 && residual.p95 <= 8 && residual.max <= 28 ? 'ready' : 'residual';
  return { ...fit, status, opacityScale, residual };
}

export interface PlanSharedOverlaysOptions {
  readonly onWideSearch?: () => void;
}

export function planSharedOverlays(samples: readonly OverlaySample[], options?: PlanSharedOverlaysOptions) {
  const groups = new Map<string, OverlaySample[]>();
  for (const sample of samples) {
    const { roi } = sample.crop, key = `${roi.x + roi.width},${roi.y + roi.height}`;
    const group = groups.get(key) ?? [];
    group.push(sample);
    groups.set(key, group);
  }
  const cohorts: OverlayCohort[] = [];
  const abstentions = new Map<string, CohortAbstention>();
  for (const group of groups.values()) {
    if (new Set(group.map(sample => sample.scene)).size < MIN_SHARED_OVERLAY_PHOTOS) {
      for (const { id } of group) abstentions.set(id, 'too-few-same-size-scenes');
      continue;
    }
    for (const { id } of group) abstentions.set(id, 'no-matching-artwork');
    const remaining = new Set(group);
    const candidates = group.map(anchor => ({
      anchor,
      members: group.flatMap(sample => {
        const found = sample === anchor ? { dx: 0, dy: 0, correlation: 1 } : match(anchor, sample, options?.onWideSearch);
        return found.correlation >= MIN_CORRELATION ? [{ sample, match: found }] : [];
      }),
    })).sort((a, b) => new Set(b.members.map(m => m.sample.scene)).size - new Set(a.members.map(m => m.sample.scene)).size);
    for (const { anchor, members } of candidates) {
      if (!remaining.has(anchor)) continue;
      const available = members.filter(({ sample }) => remaining.has(sample));
      const distinct = [...new Map(available.map(member => [member.sample.scene, member])).values()];
      if (distinct.length < MIN_SHARED_OVERLAY_PHOTOS) continue;
      for (const { sample } of available) abstentions.set(sample.id, 'unreliable-cohort');
      const estimate = estimateSharedOverlay(distinct);
      if (!estimate) continue;
      const fits = new Map(available.map(member => [member.sample.id, fitPhoto(estimate, member)]));
      const ready = new Set(available.filter(m => fits.get(m.sample.id)!.status === 'ready').map(m => m.sample.scene));
      if (ready.size < MIN_SHARED_OVERLAY_PHOTOS) continue;
      cohorts.push({ estimate, fits });
      for (const { sample } of available) {
        remaining.delete(sample);
        abstentions.delete(sample.id);
      }
      if (remaining.size < MIN_SHARED_OVERLAY_PHOTOS) break;
    }
  }
  return { cohorts, abstentions };
}

export function renderSharedOverlay(source: Source, sample: OverlaySample, estimate: OverlayEstimate, fit: OverlayFit): Uint8Array {
  if (fit.status !== 'ready') return source.rgba;
  const { crop } = sample;
  const { width, height, mask, alpha, ink } = estimate;
  const shifted = translate(mask, width, fit.dx, fit.dy);
  const fill = estimate.mode === 'ring-fill' || alpha.some(value => value * fit.opacityScale >= .85)
    ? fillMatchRing(crop, shifted, ringFor(shifted, width, height))
    : null;
  const rgba = source.rgba.slice();
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    const x = p % width + fit.dx, y = Math.floor(p / width) + fit.dy;
    const out = ((crop.roi.y + y) * source.width + crop.roi.x + x) * 4;
    const local = (y * width + x) * 4, a = alpha[p]! * fit.opacityScale;
    for (const c of CHANNELS) {
      rgba[out + c] = fill && (estimate.mode === 'ring-fill' || a >= .85)
        ? fill.data[local + c]!
        : Math.max(0, Math.min(255, Math.round((crop.data[local + c]! - a * ink[p * 3 + c]!) / (1 - a))));
    }
  }
  return rgba;
}
