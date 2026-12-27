/**
 * Whether a photo is soft all over, and in which way, read from the photo itself: out of focus, or moved while it was
 * taken. Every edge across which nothing was smeared stays narrow, and a real thing always shows some narrow edges in each
 * direction. So the narrowest edges speak, each direction for itself: equally wide in all directions is a disk, wide in one
 * and narrow across it is a smear. A soft background does not count, as long as something in the photo is sharp.
 */
import type { PhotoBlur } from './photoBlurShape';
import { readSpectrum, spectrumMiss } from './photoBlurSpectrum';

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
      steep[i] = Math.sqrt(across[i]! ** 2 + down[i]! ** 2);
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
/** Less than this a lens and a hand always do: none of twenty sharp photos read above a radius of 0.9. */
const LEAST_RADIUS = 1.05, LEAST_LENGTH = 3;
/** A stronger blur is undone this far and no farther: a reading that is a little too large draws rims, and grows less sure with size. */
const MOST_RADIUS = 3, MOST_LENGTH = 10;
/** Where even this disk fits best, no edge in the photo is sharp by nature, and its softness says nothing about a blur. */
const WIDEST = 5;

/** So many parts are read for their frequencies; weaker ones only blunt the mark. It counts this much against the edges. */
const SPECTRUM_PARTS = 8, SPECTRUM_COUNTS = 1.75;
/** From here on the frequencies alone say that the photo is blurred: no sharp photo of twenty came above 0.31, no blurred one with texture fell below 0.5. */
const SURELY_BLURRED = 0.4;

/**
 * What softened the photo, or null when it is sharp enough or cannot be told. `parts` are the ones with the strongest edges,
 * strongest first; `sharpness` is the steepest step in them, as a share of a whole edge. A good photo of candles and soft
 * cloth has few edges, and wide ones: unless its frequencies say otherwise, one crisp rim is proof that nothing blurred it.
 */
export function readBlur(parts: readonly Pixels[], sharpness: number | null): PhotoBlur | null {
  const seen = readSpectrum(parts.slice(0, SPECTRUM_PARTS)), spectrum = seen && spectrumMiss(seen), blur = fitBlur(edgeWidths(parts), spectrum);
  if (blur?.kind !== 'disk' || spectrum && spectrum(null) - spectrum(blur) > SURELY_BLURRED) return blur;
  return sharpness !== null && sharpness * Math.hypot(OWN_WIDTH, DISK_WIDTH * blur.radius) < 1.2 ? blur : null;
}

/** Edges alone are misled by texture, which reads narrower than the blur, and frequencies by a photo without any. Together they are right far more often than either. */
export function fitBlur(widths: readonly (number | null)[], spectrum: ((blur: PhotoBlur | null) => number) | null = null): PhotoBlur | null {
  const known = widths.flatMap((width, i) => (width === null ? [] : [{ width, angle: i * Math.PI / DIRECTIONS }]));
  if (known.length < DIRECTIONS / 2) return null;
  // An edge can be wider than the blur made it, because the thing itself is soft there; narrower it cannot be.
  const miss = (blur: PhotoBlur | null) => known.reduce((sum, { width, angle }) => {
    const made = blur === null ? 0 : blur.kind === 'disk' ? DISK_WIDTH * blur.radius : SMEAR_WIDTH * blur.length * Math.cos(angle - blur.degrees * Math.PI / 180);
    const off = Math.log(width / Math.hypot(OWN_WIDTH, made));
    return sum + (off < 0 ? -TOO_NARROW * off : Math.min(TOO_WIDE_MOST, off));
  }, 0) / known.length + (blur?.kind === 'smear' ? SMEAR_COST : 0);
  let best: { blur: PhotoBlur | null; miss: number } = { blur: null, miss: Infinity };
  const consider = (blurs: readonly (PhotoBlur | null)[]) => {
    // The frequencies can only add to what the edges say, so the best by edges come first and most of the others need no look.
    for (const { blur, edges } of blurs.map((blur) => ({ blur, edges: miss(blur) })).sort((a, b) => a.edges - b.edges)) {
      if (edges >= best.miss) break;
      const all = edges + (spectrum ? SPECTRUM_COUNTS * spectrum(blur) : 0);
      if (all < best.miss) best = { blur, miss: all };
    }
  };
  const disk = (radius: number): PhotoBlur => ({ kind: 'disk', radius }), smear = (length: number, degrees: number): PhotoBlur => ({ kind: 'smear', length, degrees: (degrees + 180) % 180 });
  consider([null, ...Array.from({ length: 23 }, (_, i) => disk(0.6 + i / 5)), ...Array.from({ length: 15 * 18 }, (_, i) => smear(2 + Math.floor(i / 18), i % 18 * 10))]);
  // Finer around the best.
  const near = best.blur;
  if (near?.kind === 'disk') consider([-0.1, 0.1].map((by) => disk(near.radius + by)));
  if (near?.kind === 'smear') consider([-0.5, 0, 0.5].flatMap((longer) => [-5, 0, 5].map((turn) => smear(near.length + longer, near.degrees + turn))));
  const { blur } = best;
  if (blur === null) return null;
  if (blur.kind === 'disk') return blur.radius >= LEAST_RADIUS && blur.radius < WIDEST - 0.15 ? { ...blur, radius: Math.min(MOST_RADIUS, blur.radius) } : null;
  return blur.length >= LEAST_LENGTH ? { ...blur, length: Math.min(MOST_LENGTH, blur.length) } : null;
}
