import { encodedLuma } from './photoPhysicsProfile';

/**
 * Measured halo of chromatic overlay lettering: the light or dark outline ring that hugs the ink and
 * the drop shadow (a darker, offset copy of the glyphs). Both belong to the mark, but a grounded core
 * holds only the ink, so source-backed checks treat them as photographed detail and repaint them
 * from the source after a clean fill (C07's white letter silhouettes and shadow remnants).
 */
export interface OverlayHaloMeasure {
  readonly halo: Uint8Array;
  readonly ringWidth: number;
  readonly ringSign: -1 | 0 | 1;
  readonly shadowOffset: Readonly<{ dx: number; dy: number }> | null;
  readonly haloPixels: number;
}

interface HaloRaster { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

export interface OverlayHaloCounters { reached: number; chromatic: number; measured: number }

const MIN_INK_CHROMA = 60;
const MIN_CORE_PIXELS = 200;
const MAX_RING = 6;
const SURROUND_FROM = 14;
const SURROUND_TO = 18;
const MAX_SHADOW_SHIFT = 12;
const SHADOW_BLUR = 3;
const MAX_SHADOW_SAMPLES = 20_000;
/** Anti-aliased ink edge: every glyph darkens or lightens its first pixels, shadow or not. */
const FRINGE_PX = 2;
const REFERENCE_WINDOW = 6;

/** Separable min or max over a (2r+1)^2 window, ignoring NaN (unreferenced) pixels. */
function windowExtreme(values: Float32Array, width: number, height: number, r: number, pick: (a: number, b: number) => number): Float32Array {
  const pass = (input: Float32Array, horizontal: boolean) => {
    const out = new Float32Array(input.length).fill(Number.NaN);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let best = Number.NaN;
      for (let k = -r; k <= r; k++) {
        const nx = horizontal ? x + k : x, ny = horizontal ? y : y + k;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const v = input[ny * width + nx]!;
        if (!Number.isNaN(v)) best = Number.isNaN(best) ? v : pick(best, v);
      }
      out[y * width + x] = best;
    }
    return out;
  };
  return pass(pass(values, true), false);
}

function chamferDistance(mask: Uint8Array, width: number, height: number, cap: number): Uint8Array {
  const far = cap + 1;
  const distance = new Uint8Array(width * height).fill(far);
  const queue: number[] = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) { distance[i] = 0; queue.push(i); }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!;
    const next = distance[i]! + 1;
    if (next > cap) continue;
    const x = i % width, y = (i - x) / width;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= width) continue;
        const j = ny * width + nx;
        if (distance[j]! > next) { distance[j] = next; queue.push(j); }
      }
    }
  }
  return distance;
}

/**
 * Measure the halo inside `allowed` (the write scope). Returns `null` unless the core is chromatic
 * lettering and a ring or shadow is measured, so neutral marks, engravings and logos never change.
 */
export function measureOverlayHalo(
  source: HaloRaster,
  core: Uint8Array,
  allowed: Uint8Array,
  counters?: OverlayHaloCounters,
): OverlayHaloMeasure | null {
  if (counters) counters.reached++;
  const { width, height, data } = source;
  const size = width * height;
  if (core.length !== size || allowed.length !== size || data.length !== size * 4) return null;
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  let corePixels = 0;
  for (let i = 0; i < size; i++) {
    if (!core[i]) continue;
    corePixels++;
    const o = i * 4;
    rs.push(data[o]!); gs.push(data[o + 1]!); bs.push(data[o + 2]!);
  }
  if (corePixels < MIN_CORE_PIXELS) return null;
  const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
  const ink = [median(rs), median(gs), median(bs)];
  if (Math.max(...ink) - Math.min(...ink) < MIN_INK_CHROMA) return null;
  if (counters) counters.chromatic++;

  const distance = chamferDistance(core, width, height, SURROUND_TO);
  // Surround reference: each pixel inherits the luma of its nearest pixel in the clean band
  // SURROUND_FROM..SURROUND_TO away from the ink, propagated inward through the glyphs so letter
  // counters inherit the surround seen across the stroke.
  const luma = new Float32Array(size);
  for (let i = 0; i < size; i++) luma[i] = encodedLuma(data as Uint8Array, i * 4);
  const reference = new Float32Array(size).fill(Number.NaN);
  const queue: number[] = [];
  for (let i = 0; i < size; i++) {
    if (distance[i]! >= SURROUND_FROM && distance[i]! <= SURROUND_TO) { reference[i] = luma[i]!; queue.push(i); }
  }
  if (queue.length < MIN_CORE_PIXELS) return null;
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!;
    const x = i % width, y = (i - x) / width;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= width) continue;
        const j = ny * width + nx;
        if (!Number.isNaN(reference[j]!) || distance[j]! >= SURROUND_FROM) continue;
        reference[j] = reference[i]!;
        queue.push(j);
      }
    }
  }
  // The nearest-band reference jumps where the ground changes (grey panel beside a dark cavity), so a
  // pixel counts as lighter only against the lightest reference nearby and darker only against the darkest.
  const refMin = windowExtreme(reference, width, height, REFERENCE_WINDOW, Math.min);
  const refMax = windowExtreme(reference, width, height, REFERENCE_WINDOW, Math.max);
  const darker = new Float32Array(size), lighter = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    if (Number.isNaN(reference[i]!)) continue;
    darker[i] = Math.min(0, luma[i]! - refMin[i]!);
    lighter[i] = Math.max(0, luma[i]! - refMax[i]!);
  }
  // Noise: the surround band's own neighbour-to-neighbour luma step.
  let stepSum = 0, steps = 0;
  for (let i = 0; i < size; i++) {
    if (distance[i]! < SURROUND_FROM || distance[i]! > SURROUND_TO) continue;
    const x = i % width;
    if (x + 1 < width && distance[i + 1]! >= SURROUND_FROM) { stepSum += Math.abs(luma[i]! - luma[i + 1]!); steps++; }
  }
  const noise = Math.max(6, steps ? 2.5 * stepSum / steps : 6);

  // Shadow: the offset copy of the core that darkens the surround most.
  const coreIndex: number[] = [];
  const stride = Math.max(1, Math.ceil(corePixels / MAX_SHADOW_SAMPLES));
  for (let i = 0, seen = 0; i < size; i++) if (core[i] && seen++ % stride === 0) coreIndex.push(i);
  let best: { dx: number; dy: number; score: number } | null = null;
  for (let dy = -MAX_SHADOW_SHIFT; dy <= MAX_SHADOW_SHIFT; dy += 1) {
    for (let dx = -MAX_SHADOW_SHIFT; dx <= MAX_SHADOW_SHIFT; dx += 1) {
      if (Math.abs(dx) + Math.abs(dy) < 2) continue;
      let sum = 0, n = 0;
      for (const i of coreIndex) {
        const x = i % width + dx, y = (i - i % width) / width + dy;
        if (x < 0 || x >= width || y < 0 || y >= height) continue;
        const j = y * width + x;
        if (distance[j]! <= FRINGE_PX || Number.isNaN(reference[j]!)) continue;
        sum += darker[j]!;
        n++;
      }
      if (n < coreIndex.length / 10) continue;
      // Per glyph sample, not per landed sample: the true offset darkens the most of the copy.
      const score = -sum / coreIndex.length;
      if (!best || score > best.score) best = { dx, dy, score };
    }
  }
  const shadowOffset = best && best.score > noise ? { dx: best.dx, dy: best.dy } : null;
  let shadowFootprint: Uint8Array | null = null;
  if (shadowOffset) {
    const shifted = new Uint8Array(size);
    for (let y = 0; y < height; y++) {
      const sy = y - shadowOffset.dy;
      if (sy < 0 || sy >= height) continue;
      for (let x = 0; x < width; x++) {
        const sx = x - shadowOffset.dx;
        if (sx >= 0 && sx < width && core[sy * width + sx]) shifted[y * width + x] = 1;
      }
    }
    const reach = chamferDistance(shifted, width, height, SHADOW_BLUR);
    shadowFootprint = reach.map(value => value <= SHADOW_BLUR ? 1 : 0);
  }
  // Ring: outside the shadow, the signed mean deviation by distance from the ink stays beyond noise for 1..w.
  const light = new Float64Array(MAX_RING + 1), dark = new Float64Array(MAX_RING + 1), counts = new Float64Array(MAX_RING + 1);
  for (let i = 0; i < size; i++) {
    const d = distance[i]!;
    if (d < 1 || d > MAX_RING || Number.isNaN(reference[i]!) || shadowFootprint?.[i]) continue;
    light[d] += lighter[i]!;
    dark[d] -= darker[i]!;
    counts[d]++;
  }
  const ringSign: -1 | 0 | 1 = !counts[1] ? 0
    : light[1]! / counts[1]! > noise && light[1]! >= dark[1]! ? 1
      : dark[1]! / counts[1]! > noise ? -1 : 0;
  const ringStep = ringSign > 0 ? light : dark;
  const ringDeviation = ringSign > 0 ? lighter : darker;
  let ringWidth = 0;
  if (ringSign) {
    for (let d = 1; d <= MAX_RING; d++) {
      if (!counts[d] || ringStep[d]! / counts[d]! <= noise) break;
      ringWidth = d;
    }
  }

  if (!ringWidth && !shadowOffset) return null;

  const halo = new Uint8Array(size);
  let haloPixels = 0;
  for (let i = 0; i < size; i++) {
    if (core[i] || allowed[i] !== 255 || Number.isNaN(reference[i]!)) continue;
    const ring = ringWidth > 0 && distance[i]! <= ringWidth && Math.abs(ringDeviation[i]!) > noise;
    const shadow = shadowFootprint?.[i] === 1 && darker[i]! < -noise;
    if (ring || shadow) { halo[i] = 255; haloPixels++; }
  }
  if (!haloPixels) return null;
  if (counters) counters.measured++;
  return { halo, ringWidth, ringSign, shadowOffset, haloPixels };
}
