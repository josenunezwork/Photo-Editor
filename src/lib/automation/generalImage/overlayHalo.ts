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

/** Semi-transparent lettering over white measures as pale pink (C06, C10: about 45-55). */
const MIN_INK_CHROMA = 40;
/** Core pixels below this RGB spread are neutral (product structure or anti-aliasing), not ink samples. */
const SATURATED = 30;
const MIN_CORE_PIXELS = 200;
const MAX_RING = 6;
/** Close enough to stay local across ground changes; a drop shadow farther out than this is not modelled. */
const SURROUND_FROM = 14;
const SURROUND_TO = 18;
const MAX_SHADOW_SHIFT = 8;
/** Box radii (applied twice, roughly Gaussian): crisp and soft drop shadows. */
const SHADOW_BLURS = [1, 2, 3] as const;
const MAX_SHADOW_SAMPLES = 30_000;
/** How far toward its glyph copy a shadow pixel is checked for lighter ground (a seam, not a shadow). */
const SHADOW_STEP_PX = 3;
/** Anti-aliased ink edge: every glyph lightens or darkens its first pixels, so they say nothing about a shadow. */
const FRINGE_PX = 2;
const REFERENCE_WINDOW = 6;
const MAX_SHADOW_DARKENING = 0.5;

/** Two passes of a separable box blur of a 0/1 mask, as floats in 0..1. */
function boxBlur(mask: Uint8Array, width: number, height: number, r: number): Float32Array {
  let current = Float32Array.from(mask);
  for (let pass = 0; pass < 2; pass++) {
    for (const horizontal of [true, false]) {
      const out = new Float32Array(current.length);
      const lines = horizontal ? height : width, length = horizontal ? width : height;
      for (let line = 0; line < lines; line++) {
        const at = (k: number) => horizontal ? line * width + k : k * width + line;
        let sum = 0;
        for (let k = -r; k <= r; k++) if (k >= 0 && k < length) sum += current[at(k)]!;
        for (let k = 0; k < length; k++) {
          out[at(k)] = sum / (2 * r + 1);
          const add = k + r + 1, drop = k - r;
          if (add < length) sum += current[at(add)]!;
          if (drop >= 0) sum -= current[at(drop)]!;
        }
      }
      current = out;
    }
  }
  return current;
}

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
  // Ink: the median of the core's chromatic pixels. A detector can sweep neutral product structure
  // into the core (C04's door frames); the halo hugs only the pixels that carry the ink itself.
  const chroma = (o: number): [number, number] => {
    const l = encodedLuma(data as Uint8Array, o);
    return [data[o]! - l, data[o + 2]! - l];
  };
  const crs: number[] = [], cbs: number[] = [];
  for (let i = 0; i < size; i++) {
    if (!core[i]) continue;
    const o = i * 4;
    if (Math.max(data[o]!, data[o + 1]!, data[o + 2]!) - Math.min(data[o]!, data[o + 1]!, data[o + 2]!) < SATURATED) continue;
    const [cr, cb] = chroma(o);
    crs.push(cr); cbs.push(cb);
  }
  if (crs.length < MIN_CORE_PIXELS) return null;
  const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
  const ink: [number, number] = [median(crs), median(cbs)];
  const inkLength = Math.hypot(ink[0], ink[1]);
  if (inkLength < MIN_INK_CHROMA) return null;
  const glyph = new Uint8Array(size);
  let glyphPixels = 0;
  for (let i = 0; i < size; i++) {
    if (!core[i]) continue;
    const [cr, cb] = chroma(i * 4);
    // Semi-transparent and anti-aliased edges keep the ink's hue at a fraction of its strength.
    const along = (cr * ink[0] + cb * ink[1]) / inkLength;
    const across = Math.abs(cr * ink[1] - cb * ink[0]) / inkLength;
    if (along < inkLength / 4 || across > along) continue;
    glyph[i] = 1;
    glyphPixels++;
  }
  if (glyphPixels < MIN_CORE_PIXELS) return null;
  if (counters) counters.chromatic++;

  const distance = chamferDistance(glyph, width, height, SURROUND_TO);
  // Surround reference: each pixel inherits the luma of its nearest pixel in the clean band
  // SURROUND_FROM..SURROUND_TO away from the ink, propagated inward through the glyphs so letter
  // counters inherit the surround seen across the stroke.
  const luma = new Float32Array(size);
  for (let i = 0; i < size; i++) luma[i] = encodedLuma(data as Uint8Array, i * 4);
  const reference = new Float32Array(size).fill(Number.NaN);
  const queue: number[] = [];
  for (let i = 0; i < size; i++) {
    if (distance[i]! < SURROUND_FROM || distance[i]! > SURROUND_TO) continue;
    // Seed with the band's local mean so one noisy pixel does not set the reference for a whole region.
    const x = i % width, y = (i - x) / width;
    let sum = 0, n = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const j = ny * width + nx;
      if (distance[j]! >= SURROUND_FROM && distance[j]! <= SURROUND_TO) { sum += luma[j]!; n++; }
    }
    reference[i] = sum / n;
    queue.push(i);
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
  // Noise: the surround band's median neighbour-to-neighbour luma step. A median, so a few textured
  // or structured stretches of band (cabinet edges, vents) do not lift the floor for the whole mark.
  const stepHistogram = new Uint32Array(256);
  let steps = 0;
  for (let i = 0; i < size; i++) {
    if (distance[i]! < SURROUND_FROM || distance[i]! > SURROUND_TO) continue;
    const x = i % width;
    if (x + 1 < width && distance[i + 1]! >= SURROUND_FROM) { stepHistogram[Math.min(255, Math.round(Math.abs(luma[i]! - luma[i + 1]!)))]!++; steps++; }
  }
  let medianStep = 0;
  for (let seen = 0; medianStep < 255 && (seen += stepHistogram[medianStep]!) < steps / 2;) medianStep++;
  const noise = Math.max(6, 2.5 * medianStep);

  // Anti-aliased fringe: just outside the core, a pixel that is ink blended over the plain ground. Its ink
  // share follows from its chroma along the ink; when that share of the nearest glyph pixel's colour over
  // the surround reproduces its luma, the pixel's deviation is the ink's own soft edge, not an outline or
  // a shadow, so it is neither evidence for one nor part of one.
  const nearestGlyph = new Int32Array(size).fill(-1);
  const fringeQueue: number[] = [];
  for (let i = 0; i < size; i++) if (glyph[i]) { nearestGlyph[i] = i; fringeQueue.push(i); }
  for (let head = 0; head < fringeQueue.length; head++) {
    const i = fringeQueue[head]!;
    const x = i % width, y = (i - x) / width;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= width) continue;
        const j = ny * width + nx;
        if (nearestGlyph[j]! >= 0 || distance[j]! > FRINGE_PX) continue;
        nearestGlyph[j] = nearestGlyph[i]!;
        fringeQueue.push(j);
      }
    }
  }
  const alongInk = (o: number) => { const [cr, cb] = chroma(o); return (cr * ink[0] + cb * ink[1]) / inkLength; };
  const inkFringe = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const d = distance[i]!, g = nearestGlyph[i]!;
    if (core[i] || d < 1 || d > FRINGE_PX || g < 0 || Number.isNaN(reference[i]!)) continue;
    const share = Math.min(1, alongInk(i * 4) / alongInk(g * 4));
    if (!(share > 0)) continue;
    const blend = (ref: number) => share * luma[g]! + (1 - share) * ref;
    const lo = Math.min(blend(refMin[i]!), blend(refMax[i]!)), hi = Math.max(blend(refMin[i]!), blend(refMax[i]!));
    if (luma[i]! >= lo - noise && luma[i]! <= hi + noise) inkFringe[i] = 1;
  }

  // Shadow: a darker, offset and possibly blurred copy of the glyphs. A shadow multiplies the ground,
  // so fit relative darkening ~ k * blur_r(glyph) shifted by (dx, dy) over the surround inside the
  // reference band; keep the fit explaining the most.
  const fade = noise / 2;
  const ground = (i: number) => Math.max(24, refMin[i]!);
  const samples: number[] = [];
  for (let i = 0; i < size; i++) {
    if (core[i] || inkFringe[i] || distance[i]! < 1 || distance[i]! >= SURROUND_FROM || Number.isNaN(reference[i]!)) continue;
    samples.push(i);
  }
  const sampleStride = Math.max(1, Math.ceil(samples.length / MAX_SHADOW_SAMPLES));
  let best: { dx: number; dy: number; radius: number; k: number; explained: number; copy: Float32Array } | null = null;
  for (const radius of SHADOW_BLURS) {
    const copy = boxBlur(glyph, width, height, radius);
    for (let dy = -MAX_SHADOW_SHIFT; dy <= MAX_SHADOW_SHIFT; dy++) {
      for (let dx = -MAX_SHADOW_SHIFT; dx <= MAX_SHADOW_SHIFT; dx++) {
        if (Math.abs(dx) + Math.abs(dy) < 2) continue;
        let cross = 0, energy = 0;
        for (let s = 0; s < samples.length; s += sampleStride) {
          const i = samples[s]!;
          const x = i % width - dx, y = (i - i % width) / width - dy;
          if (x < 0 || x >= width || y < 0 || y >= height) continue;
          const c = copy[y * width + x]!;
          if (!c) continue;
          cross -= darker[i]! / ground(i) * c;
          energy += c * c;
        }
        if (cross <= 0 || energy <= 0) continue;
        const explained = cross * cross / energy;
        if (!best || explained > best.explained) best = { dx, dy, radius, k: cross / energy, explained, copy };
      }
    }
  }
  // A real shadow darkens its copy's core by more than the noise on the typical surround.
  let groundSum = 0;
  for (let s = 0; s < samples.length; s += sampleStride) groundSum += ground(samples[s]!);
  const typicalGround = samples.length ? groundSum / Math.ceil(samples.length / sampleStride) : 0;
  const shadowOffset = best && best.k * typicalGround > noise ? { dx: best.dx, dy: best.dy } : null;
  let shadowFootprint: Uint8Array | null = null;
  const predicted = new Float32Array(size);
  if (best && shadowOffset) {
    shadowFootprint = new Uint8Array(size);
    for (let y = 0; y < height; y++) {
      const sy = y - best.dy;
      if (sy < 0 || sy >= height) continue;
      for (let x = 0; x < width; x++) {
        const sx = x - best.dx;
        if (sx < 0 || sx >= width) continue;
        const i = y * width + x;
        if (Number.isNaN(refMin[i]!)) continue;
        const darkening = best.k * best.copy[sy * width + sx]! * ground(i);
        predicted[i] = darkening;
        if (darkening > fade) shadowFootprint[i] = 1;
      }
    }
  }
  // Ring: outside the shadow, the signed mean deviation by distance from the ink stays beyond noise for 1..w.
  const light = new Float64Array(MAX_RING + 1), dark = new Float64Array(MAX_RING + 1), counts = new Float64Array(MAX_RING + 1);
  for (let i = 0; i < size; i++) {
    const d = distance[i]!;
    if (d < 1 || d > MAX_RING || core[i] || inkFringe[i] || Number.isNaN(reference[i]!) || shadowFootprint?.[i]) continue;
    light[d] += lighter[i]!;
    dark[d] -= darker[i]!;
    counts[d]++;
  }
  const ringSign: -1 | 0 | 1 = !counts[1] ? 0
    : light[1]! / counts[1]! > noise && light[1]! >= dark[1]! ? 1
      : dark[1]! / counts[1]! > noise ? -1 : 0;
  const ringStep = ringSign > 0 ? light : dark;
  const ringDeviation = ringSign > 0 ? lighter : darker;
  // The first ring pixel must clear the noise; a soft outline then fades, so it continues while it
  // stays above half the noise.
  let ringWidth = 0;
  if (ringSign) {
    for (let d = 1; d <= MAX_RING; d++) {
      if (!counts[d] || ringStep[d]! / counts[d]! <= (d === 1 ? noise : fade)) break;
      ringWidth = d;
    }
  }

  if (!ringWidth && !shadowOffset) return null;

  // A shadow darkens steadily toward its glyph copy (or stays flat inside a crisp one). A seam or a lock
  // edge inside the footprint is a dark line with lighter ground on its glyph side; it stays out. The
  // check stops at the lettering itself: its outline ring and anti-aliased fringe are lighter by design.
  const glyphEdge = Math.max(ringWidth, FRINGE_PX);
  const darkFeatureAgainstShadow = (i: number): boolean => {
    const x = i % width, y = (i - x) / width;
    if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) return false;
    const gx = predicted[i + 1]! - predicted[i - 1]!, gy = predicted[i + width]! - predicted[i - width]!;
    const g = Math.hypot(gx, gy);
    if (g < 1e-3) return false;
    // A one-pixel dark ridge across the shadow's gradient (lighter on both sides) is a line, not a shadow.
    const ux = Math.round(gx / g), uy = Math.round(gy / g);
    const ahead = i + uy * width + ux, behind = i - uy * width - ux;
    if ((ux || uy) && !core[ahead] && !core[behind]
      && luma[ahead]! - luma[i]! > noise && luma[behind]! - luma[i]! > noise) return true;
    for (let step = 1; step <= SHADOW_STEP_PX; step++) {
      const nx = Math.round(x + step * gx / g), ny = Math.round(y + step * gy / g);
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;
      const j = ny * width + nx;
      if (core[j] || distance[j]! <= glyphEdge) break;
      if (luma[j]! - luma[i]! > noise) return true;
    }
    return false;
  };
  const halo = new Uint8Array(size);
  let haloPixels = 0;
  for (let i = 0; i < size; i++) {
    if (core[i] || inkFringe[i] || allowed[i] !== 255 || Number.isNaN(reference[i]!)) continue;
    // Product beside the lettering (a black cabinet edge next to a letter on white) deviates far more
    // than the measured ring or shadow does there; it stays out.
    const d = distance[i]!;
    const deviation = Math.abs(ringDeviation[i]!);
    const ring = ringWidth > 0 && d <= ringWidth && deviation > (d === 1 ? noise : fade)
      && deviation <= 3 * ringStep[d]! / counts[d]! + noise;
    // Overlay shadows are translucent: hardware darker than half its ground (a lock under the letters) is not shadow.
    const shadow = shadowFootprint?.[i] === 1 && darker[i]! < -fade
      && -darker[i]! <= Math.min(2 * best!.k * ground(i) + noise, MAX_SHADOW_DARKENING * ground(i))
      && !darkFeatureAgainstShadow(i);
    if (ring || shadow) { halo[i] = 255; haloPixels++; }
  }
  // Product structure (a door seam, a lock) continues past the halo; a ring or shadow does not. Halo
  // pixels connected to a deviating non-halo pixel outside the core belong to that structure.
  const zone = shadowFootprint ? chamferDistance(shadowFootprint, width, height, 2) : null;
  const queue2: number[] = [];
  for (let i = 0; i < size; i++) {
    if (halo[i] || core[i] || Number.isNaN(reference[i]!) || distance[i]! <= ringWidth + 2 || (zone && zone[i]! <= 2)) continue;
    if (darker[i]! < -2 * noise || lighter[i]! > 2 * noise) queue2.push(i);
  }
  for (let head = 0; head < queue2.length; head++) {
    const i = queue2[head]!;
    const x = i % width, y = (i - x) / width;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= width) continue;
        const j = ny * width + nx;
        if (!halo[j]) continue;
        halo[j] = 0;
        haloPixels--;
        queue2.push(j);
      }
    }
  }
  if (!haloPixels) return null;
  if (counters) counters.measured++;
  return { halo, ringWidth, ringSign, shadowOffset, haloPixels };
}
