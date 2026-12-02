import type { Raster } from './layerProgramTypes';

export interface PhotoPhysicsProfile {
  /** Robust noise estimate in encoded sRGB levels on locally flat tiles. */
  readonly sigmaFlat: number | null;
  /** Pixel coordinates are congruent to the first pixel of a block, modulo eight. */
  readonly jpegBlockPhase: Readonly<{ x: number | null; y: number | null }>;
  /** Measured 10–90% widths in native pixels on edges paired with sharper luma edges. */
  readonly chromaEdgeWidth: Readonly<{ cr: number | null; cb: number | null }>;
  /** Screen-plane linear-light shading slope. Reflectance and light cannot be separated from RGB alone. */
  readonly sceneLightVector: Readonly<{ x: number; y: number }> | null;
}

const TILES_PER_AXIS = 12;
const CHROMA_RADIUS = 6;
const MAX_CHROMA_EDGES = 96;
const GAUSSIAN_LAPLACIAN_MAD = 0.67449 * Math.sqrt(20);
const GRADIENT_TOLERANCE = 0.35;
const SRGB_TO_LINEAR = Float64Array.from({ length: 256 }, (_, byte) => {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
});

export function encodedLuma(data: Uint8Array, offset: number): number {
  return 0.2126 * data[offset]! + 0.7152 * data[offset + 1]! + 0.0722 * data[offset + 2]!;
}

export function photoGradientTolerance(sigmaFlat: number, gradient: number): number {
  return sigmaFlat + GRADIENT_TOLERANCE * gradient;
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const middle = values.length >> 1;
  return (values[middle]! + values[(values.length - 1) >> 1]!) / 2;
}

function blockPhase(sums: Float64Array, counts: Uint32Array): number | null {
  const means = Array.from(sums, (sum, phase) => sum / Math.max(1, counts[phase]!));
  const peak = means.indexOf(Math.max(...means));
  const next = Math.max(...means.filter((_, phase) => phase !== peak));
  // A periodic contrast peak with no clear separation from the other alignments is ambiguous.
  return counts.every(count => count >= 32) && means[peak]! >= next * 1.25 + 0.2 ? peak : null;
}

function transitionWidth(profile: Float64Array, minContrast: number): number | null {
  const contrast = profile[profile.length - 1]! - profile[0]!;
  if (Math.abs(contrast) < minContrast) return null;
  let low = -1;
  let high = -1;
  let reverse = 0;
  for (let i = 1; i < profile.length; i += 1) {
    const left = (profile[i - 1]! - profile[0]!) / contrast;
    const right = (profile[i]! - profile[0]!) / contrast;
    reverse += Math.max(0, left - right);
    if (low < 0 && right >= 0.1) low = i - 1 + (0.1 - left) / (right - left);
    if (high < 0 && right >= 0.9) high = i - 1 + (0.9 - left) / (right - left);
  }
  return reverse <= 0.15 && high > low && low >= 1 && high <= profile.length - 2 ? high - low : null;
}

function measureChromaEdge(
  data: Uint8Array, center: number, stride: number,
  profiles: readonly [Float64Array, Float64Array, Float64Array], widths: number[][],
): void {
  const [luma, cr, cb] = profiles;
  for (let step = -CHROMA_RADIUS; step <= CHROMA_RADIUS; step += 1) {
    const offset = center + step * stride;
    if (data[offset + 3] !== 255) return;
    const y = encodedLuma(data, offset);
    const i = step + CHROMA_RADIUS;
    luma[i] = y;
    cr[i] = (data[offset]! - y) * 0.635;
    cb[i] = (data[offset + 2]! - y) * 0.539;
  }
  const lumaWidth = transitionWidth(luma, 20);
  if (lumaWidth === null || lumaWidth > 2) return;
  for (let channel = 0; channel < 2; channel += 1) {
    const width = transitionWidth(profiles[channel + 1]!, 8);
    if (width === null) continue;
    widths[channel]!.push(width / lumaWidth);
    widths[channel + 2]!.push(width);
  }
}

interface TileSample {
  readonly x: number;
  readonly y: number;
  readonly linearLuma: number;
  readonly gradient: number;
  readonly laplacians: number[];
}

function sceneLight(tiles: readonly TileSample[]): PhotoPhysicsProfile['sceneLightVector'] {
  if (tiles.length < 16) return null;
  let x = 0, y = 0, light = 0;
  for (const tile of tiles) {
    x += tile.x;
    y += tile.y;
    light += tile.linearLuma;
  }
  x /= tiles.length;
  y /= tiles.length;
  light /= tiles.length;
  let xx = 0, xy = 0, yy = 0, xl = 0, yl = 0, ll = 0;
  for (const tile of tiles) {
    const dx = tile.x - x, dy = tile.y - y, dl = tile.linearLuma - light;
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
    xl += dx * dl;
    yl += dy * dl;
    ll += dl * dl;
  }
  const determinant = xx * yy - xy * xy;
  if (determinant <= 0 || ll === 0) return null;
  const sx = (yy * xl - xy * yl) / determinant;
  const sy = (xx * yl - xy * xl) / determinant;
  return (sx * xl + sy * yl) >= 0.5 * ll && Math.hypot(sx, sy) >= 0.01
    ? Object.freeze({ x: sx, y: sy })
    : null;
}

/** Measures a fixed grid of native-resolution tiles; resizing would erase block phase and sensor noise. */
export function computePhotoPhysicsProfile(image: Raster): PhotoPhysicsProfile {
  const { width, height, data } = image;
  const tiles: TileSample[] = [];
  const phaseSums = [new Float64Array(8), new Float64Array(8)];
  const phaseCounts = [new Uint32Array(8), new Uint32Array(8)];
  const edgeProfile = () => new Float64Array(2 * CHROMA_RADIUS + 1);
  const profiles = [edgeProfile(), edgeProfile(), edgeProfile()] as const;
  const chromaWidths: number[][] = [[], [], [], []];
  let edgeProbes = 0;
  const tileCols = Math.min(TILES_PER_AXIS, Math.floor(width / 10));
  const tileRows = Math.min(TILES_PER_AXIS, Math.floor(height / 10));
  const rowStride = width * 4;
  for (let row = 0; row < tileRows; row += 1) {
    const y0 = Math.floor((row + 0.5) * height / tileRows) - 4;
    for (let col = 0; col < tileCols; col += 1) {
      const x0 = Math.floor((col + 0.5) * width / tileCols) - 4;
      const laplacians: number[] = [];
      let gradient = 0, linearLuma = 0;
      for (let y = y0; y < y0 + 8; y += 1) {
        for (let x = x0; x < x0 + 8; x += 1) {
          const o = y * rowStride + x * 4;
          if (data[o + 3] !== 255 || data[o - 1] !== 255 || data[o + 7] !== 255
            || data[o - rowStride + 3] !== 255 || data[o + rowStride + 3] !== 255) continue;
          const center = encodedLuma(data, o);
          const left = encodedLuma(data, o - 4), right = encodedLuma(data, o + 4);
          const up = encodedLuma(data, o - rowStride), down = encodedLuma(data, o + rowStride);
          const dx = Math.abs(center - left), dy = Math.abs(center - up);
          phaseSums[0]![x & 7]! += dx;
          phaseSums[1]![y & 7]! += dy;
          phaseCounts[0]![x & 7]! += 1;
          phaseCounts[1]![y & 7]! += 1;
          laplacians.push(Math.abs(4 * center - left - right - up - down));
          gradient += 0.5 * (Math.abs(right - left) + Math.abs(down - up));
          linearLuma += 0.2126 * SRGB_TO_LINEAR[data[o]!]!
            + 0.7152 * SRGB_TO_LINEAR[data[o + 1]!]! + 0.0722 * SRGB_TO_LINEAR[data[o + 2]!]!;
          // Select sharp, isolated luma steps before spending samples on the wider chroma profiles.
          if (edgeProbes >= MAX_CHROMA_EDGES) continue;
          if (dx >= 12 && dx >= 2 * dy && x >= CHROMA_RADIUS && x + CHROMA_RADIUS < width) {
            measureChromaEdge(data, o, 4, profiles, chromaWidths);
            edgeProbes += 1;
          } else if (dy >= 12 && dy >= 2 * dx && y >= CHROMA_RADIUS && y + CHROMA_RADIUS < height) {
            measureChromaEdge(data, o, rowStride, profiles, chromaWidths);
            edgeProbes += 1;
          }
        }
      }
      if (laplacians.length >= 48) {
        tiles.push({ x: (x0 + 4) / width, y: (y0 + 4) / height, laplacians,
          gradient: gradient / laplacians.length, linearLuma: linearLuma / laplacians.length });
      }
    }
  }
  const light = sceneLight(tiles);
  tiles.sort((a, b) => a.gradient - b.gradient);
  const flat = tiles.slice(0, Math.ceil(tiles.length * 0.15)).flatMap(tile => tile.laplacians);
  const chromaWidth = (channel: number) => chromaWidths[channel]!.length >= 4 && median(chromaWidths[channel]!) >= 1.5
    ? median(chromaWidths[channel + 2]!)
    : null;
  return Object.freeze({
    sigmaFlat: flat.length ? median(flat) / GAUSSIAN_LAPLACIAN_MAD : null,
    jpegBlockPhase: Object.freeze({ x: blockPhase(phaseSums[0]!, phaseCounts[0]!), y: blockPhase(phaseSums[1]!, phaseCounts[1]!) }),
    chromaEdgeWidth: Object.freeze({ cr: chromaWidth(0), cb: chromaWidth(1) }),
    sceneLightVector: light,
  });
}

const compositeProfiles = new WeakMap<Raster, PhotoPhysicsProfile>();

/** Candidate compositors share the immutable destination raster and its measured noise floor. */
export function memoizedPhotoPhysicsProfile(image: Raster): PhotoPhysicsProfile {
  const measured = compositeProfiles.get(image);
  if (measured) return measured;
  const profile = computePhotoPhysicsProfile(image);
  compositeProfiles.set(image, profile);
  return profile;
}
