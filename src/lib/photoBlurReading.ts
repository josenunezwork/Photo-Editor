/**
 * Whether a photo is soft all over, and in which way, read from the photo itself: out of focus, or moved while it was
 * taken. Every edge across which nothing was smeared stays narrow, and a real thing always shows some narrow edges in each
 * direction. So the narrowest edges speak, each direction for itself: equally wide in all directions is a disk, wide in one
 * and narrow across it is a smear. A soft background does not count, as long as something in the photo is sharp.
 */
import type { PhotoBlur } from './photoBlurShape';

type Pixels = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;

const DIRECTIONS = 12;
/** Farthest an edge is followed to either side, in pixels. */
const REACH = 11;
/** Rise from one pixel to the next, and over the whole edge, in steps of 255, from where on an edge is read. */
const LEAST_STEP = 2.5, LEAST_EDGE = 25;
const LEAST_EDGES = 20;
/** The strongest half of the edges is read, and of those the narrowest eighth. */
const STRONG = 0.5, NARROW = 0.12;

/** Width of the narrowest edges by the direction across them, every 15 degrees; null where there are too few. */
export function edgeWidths(parts: readonly Pixels[]): (number | null)[] {
  const found: { width: number; whole: number }[][] = Array.from({ length: DIRECTIONS }, () => []);
  for (const { width, height, data } of parts) {
    const tone = Float32Array.from({ length: width * height }, (_, i) => 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!);
    const at = (x: number, y: number) => {
      const left = Math.floor(x), top = Math.floor(y), a = x - left, b = y - top, i = top * width + left;
      return (tone[i]! * (1 - a) + tone[i + 1]! * a) * (1 - b) + (tone[i + width]! * (1 - a) + tone[i + width + 1]! * a) * b;
    };
    const across = new Float32Array(tone.length), down = new Float32Array(tone.length), steep = new Float32Array(tone.length);
    for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x, u = i - width, d = i + width;
      across[i] = (tone[u + 1]! + 2 * tone[i + 1]! + tone[d + 1]! - tone[u - 1]! - 2 * tone[i - 1]! - tone[d - 1]!) / 8;
      down[i] = (tone[d - 1]! + 2 * tone[d]! + tone[d + 1]! - tone[u - 1]! - 2 * tone[u]! - tone[u + 1]!) / 8;
      steep[i] = Math.hypot(across[i]!, down[i]!);
    }
    const edge = REACH + 3;
    for (let y = edge; y < height - edge; y += 1) for (let x = edge; x < width - edge; x += 1) {
      const i = y * width + x;
      if (steep[i]! < LEAST_STEP) continue;
      const nx = across[i]! / steep[i]!, ny = down[i]! / steep[i]!;
      const tones = (offset: number) => at(x + nx * offset, y + ny * offset), step = tones(0.5) - tones(-0.5);
      if (step < tones(1.5) - tones(0.5) || step <= tones(-0.5) - tones(-1.5)) continue;
      // Only where the edge runs straight on: at a corner two directions mix.
      const straight = (j: number) => across[j]! * nx + down[j]! * ny >= 0.92 * steep[j]!;
      const sx = Math.round(ny * 2), sy = Math.round(nx * 2);
      if (!straight((y + sy) * width + x - sx) || !straight((y - sy) * width + x + sx)) continue;
      let low = tones(-0.5), high = tones(0.5);
      for (let k = 1; k <= REACH; k += 1) { const next = tones(-0.5 - k); if (next > low - 0.02 * step) break; low = next; }
      for (let k = 1; k <= REACH; k += 1) { const next = tones(0.5 + k); if (next < high + 0.02 * step) break; high = next; }
      if (high - low < LEAST_EDGE) continue;
      const turn = Math.atan2(ny, nx) / Math.PI * DIRECTIONS;
      found[((Math.round(turn) % DIRECTIONS) + DIRECTIONS) % DIRECTIONS]!.push({ width: (high - low) / step, whole: high - low });
    }
  }
  return found.map((edges) => {
    if (edges.length < LEAST_EDGES) return null;
    const strong = edges.sort((a, b) => b.whole - a.whole).slice(0, Math.max(LEAST_EDGES, Math.floor(edges.length * STRONG)));
    return strong.map(({ width }) => width).sort((a, b) => a - b)[Math.floor(strong.length * NARROW)]!;
  });
}

/** Width of an edge that nothing softened, in pixels. */
const OWN_WIDTH = 1.85;
/**
 * How much wider a pixel of radius, or of length along the smear, makes an edge. Set on fifteen photos blurred by a known
 * amount, a tenth or more too high on purpose: undoing too small a blur leaves a little softness, too large a one draws rims.
 */
const DISK_WIDTH = 1.37, SMEAR_WIDTH = 0.77;
/** An edge can be wider than the blur made it, because the thing itself is soft there, so that counts little and only up to a point. Narrower it cannot be. */
const TOO_NARROW = 3, TOO_WIDE_MOST = 0.5;
/** A smear has a direction to fit with, so it must fit better by this much than a disk does. */
const SMEAR_COST = 0.12;
/** Less than this a lens and a hand always do: none of twenty sharp photos read above a radius of 0.7. */
const LEAST_RADIUS = 0.8, LEAST_LENGTH = 3;
/** A stronger blur is undone this far and no farther: a reading that is a little too large draws rims, and grows less sure with size. */
const MOST_RADIUS = 3, MOST_LENGTH = 10;
/** Where even this disk fits best, no edge in the photo is sharp by nature, and its softness says nothing about a blur. */
const WIDEST = 5;

/** What softened the photo, or null when it is sharp enough or has too few edges to tell. */
export function fitBlur(widths: readonly (number | null)[]): PhotoBlur | null {
  const known = widths.flatMap((width, i) => (width === null ? [] : [{ width, angle: i * Math.PI / DIRECTIONS }]));
  if (known.length < DIRECTIONS / 2) return null;
  // An edge can be wider than the blur made it, because the thing itself is soft there; narrower it cannot be.
  const miss = (made: (angle: number) => number) => known.reduce((sum, { width, angle }) => {
    const off = Math.log(width / Math.hypot(OWN_WIDTH, made(angle)));
    return sum + (off < 0 ? -TOO_NARROW * off : Math.min(TOO_WIDE_MOST, off));
  }, 0) / known.length;
  let best: { blur: PhotoBlur; miss: number } = { blur: { kind: 'disk', radius: 0 }, miss: miss(() => 0) };
  for (let radius = 0.5; radius <= WIDEST; radius += 0.1) {
    const off = miss(() => DISK_WIDTH * radius);
    if (off < best.miss) best = { blur: { kind: 'disk', radius }, miss: off };
  }
  for (let degrees = 0; degrees < 180; degrees += 5) {
    const turn = degrees * Math.PI / 180;
    for (let length = 2; length <= 16; length += 0.5) {
      const off = miss((angle) => SMEAR_WIDTH * length * Math.cos(angle - turn)) + SMEAR_COST;
      if (off < best.miss) best = { blur: { kind: 'smear', length, degrees }, miss: off };
    }
  }
  const { blur } = best;
  if (blur.kind === 'disk') return blur.radius >= LEAST_RADIUS && blur.radius < WIDEST - 0.15 ? { ...blur, radius: Math.min(MOST_RADIUS, blur.radius) } : null;
  return blur.length >= LEAST_LENGTH ? { ...blur, length: Math.min(MOST_LENGTH, blur.length) } : null;
}

/**
 * Whether the blur is small enough to undo it without rims. Of 36 photos blurred by a known amount, all 18 slightly blurred
 * ones read below these sizes and 17 of the 18 strongly blurred ones above, where some came out worse than untouched.
 */
export const isBlurSlight = (blur: PhotoBlur): boolean => (blur.kind === 'disk' ? blur.radius < 2.05 : blur.length <= 7);

/**
 * Whether the steepest step in the photo is as low as this disk would leave it (`sharpness`, its share of a whole edge). A
 * good photo of candles and soft cloth has few edges, and wide ones; its one crisp rim says that nothing blurred it.
 */
export const blurFitsSharpness = (blur: PhotoBlur, sharpness: number | null): boolean => blur.kind === 'smear'
  || sharpness !== null && sharpness * Math.hypot(OWN_WIDTH, DISK_WIDTH * blur.radius) < 1.2;
