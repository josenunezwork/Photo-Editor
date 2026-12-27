import { areaAverageAlpha, areaAverageRgba } from './areaAverage';
import type { frameRenderHelpersForTest, FramedSubjectInput } from './subjectBackgroundFill';

/** Inclusive pixel bounds of the reach the shadow is kept within. */
interface Box { readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number }

/** A step this deep in the kept shade, with under half as much of a step in the photo, is a tear. */
const SHADOW_TEAR_STEP = 0.05;
/** Tears per pixel of product outline past which the shadow is not kept. On 371 pictures whole ones measured under 0.08, torn ones 0.13 to 1.6 and one 0.09. */
const SHADOW_TEAR_MAX = 0.1;
/** The same for shade kept as Prepare keeps it. On 96 pictures accepted shadows measured under 0.004, torn ones 0.047 to 0.33. */
const PREPARED_TEAR_MAX = 0.03;

type ShadeReaders = Pick<typeof frameRenderHelpersForTest,
  'filterKeptStudioShadowField' | 'keptShadeWeight' | 'lumaDropAgainstSweep' | 'measureAgainstSweep' | 'reachBounds' | 'sampleSweepAt' | 'squaredDistanceLean'>;

const ramp = (from: number, to: number, value: number): number => {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/**
 * Whether the shade a render keeps has hard edges that the photo's own shade does not. Shade is kept only where it reads
 * as the neutral darkening of the measured backdrop, so light bounced off a gold ring, a woven cloth or the cut at the
 * product's top leaves it in rags: holes against the product, speckle and straight edges.
 *
 * Asked on the sweep model's own grid and never on the output's: a reduced draft carries that very grid, so the draft and
 * the full-size picture get one answer. The shade itself is read as `frameSubjectOnBackground` reads it.
 */
export function keptShadowIsTorn(input: ShadowPhoto, sweep: Sweep, read: ShadeReaders, asPrepared = false): boolean {
  return keptShadowTears(input, sweep, read, asPrepared) > (asPrepared ? PREPARED_TEAR_MAX : SHADOW_TEAR_MAX);
}

type ShadowPhoto = Pick<FramedSubjectInput, 'width' | 'height' | 'rgba' | 'subjectAlpha' | 'refractiveTrimap'>;
type Sweep = NonNullable<FramedSubjectInput['sweep']>;

/** Tears per pixel of product outline. `asPrepared` reads the shade as Prepare keeps it: all or nothing, where the sweep model marks shadow. */
export function keptShadowTears(input: ShadowPhoto, sweep: Sweep, read: ShadeReaders, asPrepared: boolean): number {
  const { width, height } = sweep, size = { width, height }, n = width * height;
  const alpha8 = areaAverageAlpha(input.subjectAlpha, input.width, input.height, width, height);
  const alpha = new Float32Array(n), half = new Uint8Array(n);
  let left = width, right = -1, top = height, bottom = -1;
  for (let i = 0; i < n; i += 1) {
    alpha[i] = alpha8[i]! / 255;
    if (alpha8[i]! >= 128) half[i] = 1;
    if (alpha8[i]! < 30) continue;
    const x = i % width, y = (i - x) / width;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = y;
  }
  if (right < 0) return 0;
  const tall = bottom + 1 - top;
  const maxReach = Math.max(8, Math.round(Math.max(right + 1 - left, tall) * 0.065));
  const distSq = read.squaredDistanceLean(half, width, height), reach = read.reachBounds(distSq, width, height, maxReach * maxReach);
  const rgba = areaAverageRgba(input, size, reach);
  // `seen` is what the photo shows, before any of it is refused as not neutral, not connected or above the product.
  const seen = new Float32Array(n), kept = new Float32Array(n), srgbDrop = new Float32Array(n);
  const backdrop = new Float64Array(3), measured = new Float64Array(3), deadband = Math.max(0.018, sweep.noiseSigma * 2 / 255);
  for (let y = reach.y0; y <= reach.y1; y += 1) {
    const grounding = input.refractiveTrimap ? ramp(0.92, 1, (y - top) / tall) : 1;
    if (grounding === 0) continue;
    for (let x = reach.x0; x <= reach.x1; x += 1) {
      const i = y * width + x, d = Math.sqrt(distSq[i]!), p = i * 4;
      if (alpha[i]! >= 0.5 || d > maxReach) continue;
      read.sampleSweepAt(sweep, x, y, backdrop);
      read.measureAgainstSweep(rgba, p, backdrop, measured);
      const low = measured[1]!, high = measured[2]!, drop = Math.max(0, 1 - measured[0]! / 3);
      if (high <= 1.02 && high - low <= 0.08) srgbDrop[i] = read.lumaDropAgainstSweep(rgba, p, backdrop);
      seen[i] = drop * (1 - ramp(maxReach * 0.45, maxReach, d)) * ramp(deadband, deadband * 2.8, drop) * grounding * (1 - alpha[i]!);
      if (asPrepared && !sweep.sweepShadow[i]) continue;
      kept[i] = seen[i]! * read.keptShadeWeight(rgba, p, backdrop, low, high, !asPrepared);
    }
  }
  if (!asPrepared) read.filterKeptStudioShadowField({ darkening: kept, srgbDrop, alpha, distSq, maxReach, productTop: top, productBottom: bottom + 1,
    refractiveTrimap: input.refractiveTrimap, width, height, reach });
  let tears = 0, outline = 0;
  const step = (i: number, j: number): void => {
    if (alpha[i]! >= 0.5 !== alpha[j]! >= 0.5) outline += 1;
    if (alpha[i]! > 0 || alpha[j]! > 0) return;
    const drop = Math.abs(kept[i]! - kept[j]!);
    if (drop >= SHADOW_TEAR_STEP && Math.abs(seen[i]! - seen[j]!) <= drop * 0.5) tears += 1;
  };
  for (let y = reach.y0; y <= reach.y1; y += 1) {
    for (let x = reach.x0; x <= reach.x1; x += 1) {
      const i = y * width + x;
      if (x + 1 < width) step(i, i + 1);
      if (y + 1 < height) step(i, i + width);
    }
  }
  return outline ? tears / outline : 0;
}

/** The 3x3 mean of the luma darkening outside the product, whose own pixels never count. */
export function evenedLuma(drop: Float32Array, alpha: Float32Array, width: number, height: number, { x0, x1, y0, y1 }: Box): Float32Array {
  const out = new Float32Array(drop.length);
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      if (alpha[y * width + x]! > 0) continue;
      let sum = 0, count = 0;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) {
          const j = ny * width + nx;
          if (alpha[j]! > 0) continue;
          sum += drop[j]!;
          count += 1;
        }
      }
      out[y * width + x] = sum / count;
    }
  }
  return out;
}

/** How far from the outline, as a share of the product's longer side, a gap in its contact shade is closed. */
const CONTACT_SHADE_SHARE = 0.02;

/**
 * Right at the contact a shadow is too dark, or too full of the product's own colour, to read as shade: left unshaded, that
 * gap shows as a white seam between the product and its shadow. So the kept shade just outside goes on inward to the
 * outline, by as much as the photo itself is dark there: never darker than the shade beside it, and a spot that is light in
 * the photo stays light.
 */
export function carryShadeToContact(darkening: Float32Array, seenLuma: Float32Array, alpha: Float32Array, distSq: Int32Array | Float64Array | Float32Array,
  longest: number, width: number, height: number, { x0, x1, y0, y1 }: Box): void {
  const reach = Math.max(3, Math.round(longest * CONTACT_SHADE_SHARE)), band: number[] = [];
  for (let y = Math.max(1, y0); y <= Math.min(height - 2, y1); y += 1) for (let x = Math.max(1, x0); x <= Math.min(width - 2, x1); x += 1) {
    const i = y * width + x;
    if (alpha[i]! < 0.5 && seenLuma[i]! > 0 && distSq[i]! <= reach * reach) band.push(i);
  }
  band.sort((a, b) => distSq[b]! - distSq[a]! || a - b);
  for (const i of band) {
    let sum = 0, count = 0;
    for (let dy = -width; dy <= width; dy += width) for (let j = i + dy - 1; j <= i + dy + 1; j += 1) {
      if (distSq[j]! <= distSq[i]!) continue;
      sum += darkening[j]! * Math.min(1, seenLuma[i]! / Math.max(1, seenLuma[j]!)); count += 1;
    }
    if (count) darkening[i] = Math.max(darkening[i]!, sum / count);
  }
}

/** Darkening up to which kept shade is evened fully, and past which it stays as the photo has it. */
const FAINT = 0.07, FIRM = 0.16;
/** A step in darkening this large is a shadow's own edge and never evened; the squares of a saved photo step by far less. */
const OWN_EDGE = 0.08;
/** How alike the shade around must be, 0 to 1: on a real slope it is not, and evening that would only make it steeper. */
const SLOPE = 0.35, LEVEL = 0.65;
/**
 * Noise of the backdrop, in levels, up to which shade is evened fully, and past which not at all. Grain hides the squares, and
 * a speck of dust in it would stand alone if only the shade round it were evened. Photos with squares measured 1.4 or less.
 */
const CALM = 1.5, GRAINY = 2;
/** A saved photo holds faint shade in squares of this many of its own pixels, and evening out reaches no further than this share of the product. */
const PHOTO_BLOCK = 8, MOST_EVENED = 0.02;

/**
 * The faint outer end of a kept shadow without the squares a photo was saved in: evened over about one of them, among shade
 * of nearly its own darkness only, and let run out to nothing within `maxReach`.
 */
export function evenFaintShade(darkening: Float32Array, alpha: Float32Array, distSq: Int32Array | Float64Array | Float32Array, maxReach: number, scale: number, longest: number, noise: number,
  width: number, height: number, { x0, x1, y0, y1 }: Box): void {
  const radius = Math.min(PHOTO_BLOCK * scale, longest * MOST_EVENED), calm = 1 - ramp(CALM, GRAINY, noise);
  if (radius < 1 || calm === 0) return;
  // Only where shade is near: most of a frame has none. Cells are as wide as the evening reaches, so asking the nine around does.
  const cell = Math.max(8, Math.ceil(radius * 2)), across = Math.ceil(width / cell), shaded = new Uint8Array(across * Math.ceil(height / cell));
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) if (darkening[y * width + x]! > 0) shaded[Math.floor(y / cell) * across + Math.floor(x / cell)] = 1;
  const near = shaded.map((_, k) => [-1, 0, 1].some(dy => [-1, 0, 1].some(dx => k % across + dx >= 0 && k % across + dx < across && shaded[k + dy * across + dx])) ? 1 : 0);
  // Few samples a round, so that a large picture costs no more per pixel; each closer round evens out what lies between the last ones.
  for (const reach of [radius, radius / 2, radius / 4]) {
    const from = darkening.slice(), steps = [-1, -0.5, 0, 0.5, 1].map(t => Math.round(t * reach));
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
      if (!near[Math.floor(y / cell) * across + Math.floor(x / cell)]) { x += cell - 1 - x % cell; continue; }
      const i = y * width + x, own = from[i]!, d = distSq[i]!;
      if (alpha[i]! > 0 || own >= FIRM || d > maxReach * maxReach) continue;
      let sum = 0, weight = 0, count = 0;
      for (let a = 0; a < 5; a += 1) for (let b = 0; b < 5; b += 1) {
        const nx = x + steps[b]!, ny = y + steps[a]!, j = ny * width + nx;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || alpha[j]! > 0) continue;
        const alike = 1 - Math.abs(from[j]! - own) / OWN_EDGE;
        count += 1;
        if (alike > 0) { sum += from[j]! * alike; weight += alike; }
      }
      // Evened shade reaches a little further than before, and the reach still ends at nothing.
      const mean = sum / weight * (1 - ramp(maxReach * 0.7, maxReach, Math.sqrt(d)));
      darkening[i] = own + (mean - own) * calm * (1 - ramp(FAINT, FIRM, own)) * ramp(SLOPE, LEVEL, weight / count);
    }
  }
}
