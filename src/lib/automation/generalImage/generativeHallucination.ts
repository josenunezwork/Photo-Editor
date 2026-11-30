import { dilateSquare } from './criticCoverageKernel';
import type { PixelRect, Raster } from './layerProgramTypes';

const RING_RADIUS = 6;
const MIN_EDGE_STRENGTH = 24;
const MIN_ISLAND_PIXELS = 10;
const MIN_INTERIOR_DISTANCE = 3;

export interface GenerativeHallucinationReport {
  readonly interiorPixels: number;
  readonly isolatedEdgePixels: number;
  readonly isolatedEdgeComponents: number;
  readonly hallucinationFlagged: boolean;
  readonly landmarksChecked: number;
  readonly landmarksCorrupted: number;
}

function luminance(raster: Raster): Float32Array {
  const result = new Float32Array(raster.width * raster.height);
  for (let i = 0, at = 0; i < result.length; i++, at += 4) {
    result[i] = 0.2126 * raster.data[at]! + 0.7152 * raster.data[at + 1]! + 0.0722 * raster.data[at + 2]!;
  }
  return result;
}

function gradientX(luma: Float32Array, i: number, width: number): number {
  const a = i - width, b = i + width;
  return (luma[a + 1]! - luma[a - 1]! + 2 * (luma[i + 1]! - luma[i - 1]!) + luma[b + 1]! - luma[b - 1]!) / 4;
}

function gradientY(luma: Float32Array, i: number, width: number): number {
  const a = i - width, b = i + width;
  return (luma[b - 1]! - luma[a - 1]! + 2 * (luma[b]! - luma[a]!) + luma[b + 1]! - luma[a + 1]!) / 4;
}

function landmarkCorrelation(before: Float32Array, after: Float32Array, width: number, height: number, box: PixelRect): number | null {
  let dot = 0, originalEnergy = 0, newEnergy = 0, samples = 0;
  for (let y = Math.max(1, box.y); y < Math.min(height - 1, box.y + box.height); y++) {
    for (let x = Math.max(1, box.x); x < Math.min(width - 1, box.x + box.width); x++) {
      const at = y * width + x;
      const ax = gradientX(before, at, width), ay = gradientY(before, at, width);
      const bx = gradientX(after, at, width), by = gradientY(after, at, width);
      dot += ax * bx + ay * by;
      originalEnergy += ax * ax + ay * ay;
      newEnergy += bx * bx + by * by;
      samples++;
    }
  }
  if (!samples || originalEnergy < samples * 16) return null;
  if (newEnergy < originalEnergy * 0.25) return 0;
  return dot / Math.sqrt(originalEnergy * newEnergy);
}

function hasAlignedStrokeBurst(components: readonly PixelRect[]): boolean {
  const glyphs = [...components].sort((a, b) => a.x - b.x);
  const searchWidth = glyphs.reduce((max, glyph) => Math.max(max, glyph.width), 0)
    + glyphs.reduce((max, glyph) => Math.max(max, glyph.height), 0);
  const chain = new Uint8Array(glyphs.length).fill(1);
  for (let right = 1; right < glyphs.length; right++) {
    const b = glyphs[right]!;
    for (let left = right - 1; left >= 0 && chain[right]! < 3; left--) {
      const a = glyphs[left]!;
      if (b.x - a.x > searchWidth) break;
      const taller = Math.max(a.height, b.height);
      const shortest = Math.min(a.height, b.height);
      const gap = b.x - a.x - a.width;
      if (gap < 0 || gap > taller || taller > shortest * 1.5
        || Math.abs(a.y + a.height - b.y - b.height) > taller * 0.25) continue;
      chain[right] = Math.max(chain[right]!, chain[left]! + 1);
    }
    if (chain[right]! >= 3) return true;
  }
  return false;
}

/** Looks for new strong edge components with no continuation through the unmasked surround. */
export function measureGenerativeHallucination(
  before: Raster, after: Raster, mask: Uint8Array, landmarks: readonly PixelRect[] = [],
): GenerativeHallucinationReport {
  const { width, height } = before;
  const count = width * height;
  if (width !== after.width || height !== after.height || mask.length !== count && mask.length !== count * 4
    || before.data.length !== count * 4 || after.data.length !== count * 4) {
    throw new RangeError('Hallucination check inputs must share the same image grid.');
  }
  const inside = mask.length === count ? mask : Uint8Array.from({ length: count }, (_, i) => mask[i * 4 + 3]!);
  const outside = Uint8Array.from(inside, alpha => alpha ? 0 : 1);
  const nearOutside = dilateSquare(outside, width, height, MIN_INTERIOR_DISTANCE - 1);
  const nearInside = dilateSquare(inside, width, height, RING_RADIUS);
  const a = luminance(before), b = luminance(after);
  const ring = new Uint32Array(362);
  const strength = new Float32Array(count);
  let ringPixels = 0, interiorPixels = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const at = y * width + x;
    if (!nearInside[at]) continue;
    const dx = gradientX(b, at, width), dy = gradientY(b, at, width);
    strength[at] = Math.hypot(dx, dy);
    if (!inside[at]) {
      const sx = gradientX(a, at, width), sy = gradientY(a, at, width);
      const bin = Math.floor(Math.hypot(sx, sy));
      ring[bin] = ring[bin]! + 1;
      ringPixels++;
    } else if (!nearOutside[at]) interiorPixels++;
  }

  let ringP90 = 0, below = 0;
  while (below < ringPixels * 0.9 && ringP90 < ring.length - 1) below += ring[ringP90++]!;
  const threshold = Math.max(MIN_EDGE_STRENGTH, 1.5 * ringP90);
  let ringEdges = 0;
  for (let bin = Math.ceil(threshold); bin < ring.length; bin++) ringEdges += ring[bin]!;
  const edges = Uint8Array.from(strength, value => value >= threshold ? 1 : 0);

  let isolatedEdgeComponents = 0, isolatedEdgePixels = 0;
  const pending: number[] = [];
  const compactStrokes: PixelRect[] = [];
  for (let start = 0; start < count; start++) {
    if (!edges[start] || !inside[start] || nearOutside[start]) continue;
    pending.length = 0;
    pending.push(start);
    edges[start] = 0;
    let supported = false, newInterior = 0;
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    for (let head = 0; head < pending.length; head++) {
      const at = pending[head]!;
      const x = at % width, y = Math.floor(at / width);
      const sx = gradientX(a, at, width), sy = gradientY(a, at, width);
      const dx = gradientX(b, at, width), dy = gradientY(b, at, width);
      const originalStrength = Math.hypot(sx, sy);
      const followsSource = originalStrength >= threshold * 0.6
        && sx * dx + sy * dy >= 0.8 * originalStrength * strength[at]!;
      if (!inside[at] && followsSource) supported = true;
      else if (inside[at] && !nearOutside[at] && !followsSource) {
        newInterior++;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y);
        x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
      for (let ny = y - 1; ny <= y + 1; ny++) for (let nx = x - 1; nx <= x + 1; nx++) {
        const next = ny * width + nx;
        if (edges[next]) {
          edges[next] = 0;
          pending.push(next);
        }
      }
    }
    if (!supported && newInterior >= MIN_ISLAND_PIXELS) {
      isolatedEdgeComponents++;
      isolatedEdgePixels += newInterior;
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      if (w >= 2 && h >= 4 && w <= h * 1.5 && h <= w * 4) compactStrokes.push({ x: x0, y: y0, width: w, height: h });
    }
  }

  let landmarksChecked = 0, landmarksCorrupted = 0;
  for (const landmark of landmarks) {
    const correlation = landmarkCorrelation(a, b, width, height, landmark);
    if (correlation === null) continue;
    landmarksChecked++;
    if (correlation < 0.65) landmarksCorrupted++;
  }
  const density = isolatedEdgePixels / Math.max(1, interiorPixels);
  const ringDensity = ringEdges / Math.max(1, ringPixels);
  return {
    interiorPixels, isolatedEdgePixels, isolatedEdgeComponents,
    // Scattered print texture can supply several islands on a large photo. A text burst is aligned.
    hallucinationFlagged: density > Math.max(0.015, 1.8 * ringDensity) || hasAlignedStrokeBurst(compactStrokes),
    landmarksChecked, landmarksCorrupted,
  };
}
