import { dilateSquare } from './criticCoverageKernel';
import type { PixelRect, Raster } from './layerProgramTypes';

const RING_RADIUS = 6;
const MIN_EDGE_STRENGTH = 24;
const MIN_ISLAND_PIXELS = 10;
const SURROUND_LUMA_TOLERANCE = 4;
const MIN_FLAT_SURROUND_FRACTION = 0.96;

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

function landmarkCorrelation(before: Float32Array, after: Float32Array, width: number, height: number, box: PixelRect, markCore?: Uint8Array): number | null {
  let dot = 0, originalEnergy = 0, newEnergy = 0, samples = 0;
  for (let y = Math.max(1, box.y); y < Math.min(height - 1, box.y + box.height); y++) {
    for (let x = Math.max(1, box.x); x < Math.min(width - 1, box.x + box.width); x++) {
      const at = y * width + x;
      if (markCore) {
        const coverage = Boolean(markCore[at]);
        let crossesMarkEdge = false;
        for (let row = -1; row <= 1; row++) for (let col = -1; col <= 1; col++) {
          if (Boolean(markCore[at + row * width + col]) !== coverage) crossesMarkEdge = true;
        }
        if (crossesMarkEdge) continue;
      }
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

/** Longest left-to-right chain of compact strokes on a shared baseline, and how many aligned pairs exist at all. */
export function alignedStrokeChains(components: readonly PixelRect[]): { readonly strokes: number; readonly longest: number; readonly pairs: number } {
  const glyphs = [...components].sort((a, b) => a.x - b.x);
  const searchWidth = glyphs.reduce((max, glyph) => Math.max(max, glyph.width), 0)
    + glyphs.reduce((max, glyph) => Math.max(max, glyph.height), 0);
  const chain = new Uint16Array(glyphs.length).fill(1);
  let longest = Math.min(1, glyphs.length), pairs = 0;
  for (let right = 1; right < glyphs.length; right++) {
    const b = glyphs[right]!;
    for (let left = right - 1; left >= 0; left--) {
      const a = glyphs[left]!;
      if (b.x - a.x > searchWidth) break;
      const taller = Math.max(a.height, b.height);
      const shortest = Math.min(a.height, b.height);
      const gap = b.x - a.x - a.width;
      if (gap < 0 || gap > taller || taller > shortest * 1.5
        || Math.abs(a.y + a.height - b.y - b.height) > taller * 0.25) continue;
      pairs++;
      chain[right] = Math.max(chain[right]!, chain[left]! + 1);
    }
    longest = Math.max(longest, chain[right]!);
  }
  return { strokes: glyphs.length, longest, pairs };
}

/** Expected chance chains above this count are tolerated as texture. */
const CHANCE_BURST_EXPECTATION = 0.05;

/**
 * The shortest aligned chain that is unlikely to be chance. Strokes outside the longest chain estimate how often two
 * unrelated strokes line up (`rate`, aligned right-neighbours per stroke). Treating links as independent, a field of
 * `strokes` strokes holds about strokes * rate^(k-1) chains of k strokes, so a chain counts as lettering only when that
 * expectation is small. With no aligned pairs outside the chain the rate is zero and the base minimum stands.
 */
export function chanceAwareBurstMinimum(chains: ReturnType<typeof alignedStrokeChains>, base: number): number {
  const background = chains.strokes - chains.longest;
  const backgroundPairs = chains.pairs - Math.max(0, chains.longest - 1);
  if (background <= 0 || backgroundPairs <= 0) return base;
  const rate = backgroundPairs / background;
  let minimum = base;
  while (minimum < chains.strokes && chains.strokes * rate ** (minimum - 1) > CHANCE_BURST_EXPECTATION) minimum++;
  return minimum;
}

/** Eval-only: replays compare main's fixed minimum with the chance-aware one on identical saved inputs. */
export type AlignedBurstRule = 'chance' | 'fixed';
export interface AlignedBurstObservation {
  readonly strokes: number; readonly longest: number; readonly pairs: number;
  readonly base: number; readonly minimum: number; readonly flagged: boolean;
}
let burstRule: AlignedBurstRule = 'chance';
let burstObserver: ((observation: AlignedBurstObservation) => void) | null = null;
export function withAlignedBurstRule<T>(rule: AlignedBurstRule, run: () => T, observe?: (observation: AlignedBurstObservation) => void): T {
  const previousRule = burstRule, previousObserver = burstObserver;
  burstRule = rule;
  burstObserver = observe ?? null;
  try { return run(); } finally { burstRule = previousRule; burstObserver = previousObserver; }
}

function hasAlignedStrokeBurst(components: readonly PixelRect[], base: number): boolean {
  const chains = alignedStrokeChains(components);
  const minimum = burstRule === 'fixed' ? base : chanceAwareBurstMinimum(chains, base);
  const flagged = chains.longest >= minimum;
  burstObserver?.({ ...chains, base, minimum, flagged });
  return flagged;
}

/** Looks for new strong edge components with no continuation through the unmasked surround. */
export function measureGenerativeHallucination(
  before: Raster, after: Raster, mask: Uint8Array, landmarks: readonly PixelRect[] = [], markCore?: Uint8Array,
): GenerativeHallucinationReport {
  const { width, height } = before;
  const count = width * height;
  if (width !== after.width || height !== after.height || mask.length !== count && mask.length !== count * 4
    || markCore !== undefined && markCore.length !== count
    || before.data.length !== count * 4 || after.data.length !== count * 4) {
    throw new RangeError('Hallucination check inputs must share the same image grid.');
  }
  const inside = mask.length === count ? mask : Uint8Array.from({ length: count }, (_, i) => mask[i * 4 + 3]!);
  const nearInside = dilateSquare(inside, width, height, RING_RADIUS);
  const immediateOutside = dilateSquare(inside, width, height, 1);
  const outside = Uint8Array.from(inside, alpha => alpha ? 0 : 1);
  const nearOutside = dilateSquare(outside, width, height, 2);
  const a = luminance(before), b = luminance(after);
  const ring = new Uint32Array(362);
  const cleanRing = new Uint32Array(ring.length);
  const ringLuma = new Uint32Array(256);
  const strength = new Float32Array(count);
  let ringPixels = 0, cleanRingPixels = 0, interiorPixels = 0, deepInterior = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const at = y * width + x;
    if (!nearInside[at]) continue;
    const dx = gradientX(b, at, width), dy = gradientY(b, at, width);
    strength[at] = Math.hypot(dx, dy);
    if (!inside[at]) {
      const sx = gradientX(a, at, width), sy = gradientY(a, at, width);
      const bin = Math.floor(Math.hypot(sx, sy));
      ring[bin] = ring[bin]! + 1;
      if (!immediateOutside[at]) {
        cleanRing[bin] = cleanRing[bin]! + 1;
        const level = Math.round(a[at]!);
        ringLuma[level] = ringLuma[level]! + 1;
        cleanRingPixels++;
      }
      ringPixels++;
    } else {
      interiorPixels++;
      if (!nearOutside[at]) deepInterior++;
    }
  }

  const percentile90 = (bins: Uint32Array, pixels: number) => {
    let bin = 0, subtotal = 0;
    while (subtotal < pixels * 0.9 && bin < bins.length - 1) subtotal += bins[bin++]!;
    return bin;
  };
  const cleanRingP90 = percentile90(cleanRing, cleanRingPixels);
  let flatSamples = 0, flatLevel = 0, localSum = 0;
  const lumaSpan = 2 * SURROUND_LUMA_TOLERANCE + 1;
  for (let level = 0; level < ringLuma.length; level++) {
    localSum += ringLuma[level]! - (ringLuma[level - lumaSpan] ?? 0);
    if (localSum <= flatSamples) continue;
    flatSamples = localSum;
    flatLevel = level - SURROUND_LUMA_TOLERANCE;
  }
  // The Sobel stencil at the mask edge sees the original mark. Calibrate trusted surround away from that stencil.
  const simpleSurround = cleanRingPixels >= 64 && flatSamples >= cleanRingPixels * MIN_FLAT_SURROUND_FRACTION
    && cleanRingP90 < MIN_EDGE_STRENGTH / 2;
  const ringP90 = simpleSurround ? cleanRingP90 : percentile90(ring, ringPixels);
  const threshold = Math.max(MIN_EDGE_STRENGTH, 1.5 * ringP90);
  const referenceRing = simpleSurround ? cleanRing : ring;
  let ringEdges = 0;
  for (let bin = Math.ceil(threshold); bin < referenceRing.length; bin++) ringEdges += referenceRing[bin]!;
  const edges = Uint8Array.from(strength, value => value >= threshold ? 1 : 0);
  const supported = new Uint8Array(count);
  const directionMatches = (i: number, sx: number, sy: number, originalStrength: number) =>
    sx * gradientX(b, i, width) + sy * gradientY(b, i, width) >= 0.8 * originalStrength * strength[i]!;
  if (simpleSurround) for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    if (!edges[i]) continue;
    const sx = gradientX(a, i, width), sy = gradientY(a, i, width);
    const originalStrength = Math.hypot(sx, sy);
    // Cleaned pixels touching an unchanged exterior object can reveal its edge without inventing one.
    if (inside[i] && nearOutside[i] && Math.abs(b[i]! - flatLevel) <= SURROUND_LUMA_TOLERANCE) {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const neighbor = i + dy * width + dx;
        if (!inside[neighbor] && Math.abs(a[neighbor]! - flatLevel) >= MIN_EDGE_STRENGTH
          && Math.abs(a[neighbor]! - b[neighbor]!) <= SURROUND_LUMA_TOLERANCE) supported[i] = 1;
      }
      if (supported[i]) continue;
    }
    if (originalStrength < threshold * 0.6 || !directionMatches(i, sx, sy, originalStrength)) continue;
    supported[i] = 1;
    if (inside[i]) continue;
    // A clean exterior edge can explain a straight continuation through obscuring ink. Its support does not follow branches.
    const tangent = Math.max(Math.abs(sx), Math.abs(sy));
    for (const direction of [-1, 1]) {
      const dx = -direction * sy / tangent, dy = direction * sx / tangent;
      const entry = Math.round(y + dy) * width + Math.round(x + dx);
      if (!inside[entry]) continue;
      for (let step = 1; step < Math.max(width, height); step++) {
        const px = Math.round(x + dx * step), py = Math.round(y + dy * step);
        if (px < 1 || px >= width - 1 || py < 1 || py >= height - 1) break;
        const at = py * width + px;
        if (!inside[at]) break;
        if (edges[at] && directionMatches(at, sx, sy, originalStrength)) supported[at] = 1;
      }
    }
  }

  let isolatedEdgeComponents = 0, isolatedEdgePixels = 0;
  let unsupportedStructure = false;
  const pending: number[] = [];
  const compactStrokes: PixelRect[] = [];
  for (let start = 0; start < count; start++) {
    if (!edges[start] || !inside[start] || supported[start] || !simpleSurround && nearOutside[start]) continue;
    pending.length = 0;
    pending.push(start);
    edges[start] = 0;
    let touchesSupported = false, followsExterior = false, unexplained = 0;
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    for (let head = 0; head < pending.length; head++) {
      const at = pending[head]!;
      const x = at % width, y = Math.floor(at / width);
      let followsSource = false;
      if (!simpleSurround) {
        const sx = gradientX(a, at, width), sy = gradientY(a, at, width);
        const originalStrength = Math.hypot(sx, sy);
        followsSource = originalStrength >= threshold * 0.6 && directionMatches(at, sx, sy, originalStrength);
        if (!inside[at] && followsSource) followsExterior = true;
      }
      if (simpleSurround || inside[at] && !nearOutside[at] && !followsSource) {
        unexplained++;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y);
        x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
      for (let ny = y - 1; ny <= y + 1; ny++) for (let nx = x - 1; nx <= x + 1; nx++) {
        const next = ny * width + nx;
        if (supported[next]) touchesSupported = true;
        else if (edges[next] && (!simpleSurround || inside[next])) {
          edges[next] = 0;
          pending.push(next);
        }
      }
    }
    if (followsExterior || unexplained < MIN_ISLAND_PIXELS) continue;
    isolatedEdgeComponents++;
    isolatedEdgePixels += unexplained;
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (simpleSurround && unexplained >= 2 * MIN_ISLAND_PIXELS
      && (touchesSupported || Math.min(w, h) >= 6 && Math.max(w, h) <= Math.min(w, h) * 2)) {
      unsupportedStructure = true;
    }
    if (w >= 2 && h >= 4 && w <= h * 1.5 && h <= w * 4) compactStrokes.push({ x: x0, y: y0, width: w, height: h });
  }

  let landmarksChecked = 0, landmarksCorrupted = 0;
  for (const landmark of landmarks) {
    const correlation = landmarkCorrelation(a, b, width, height, landmark, markCore);
    if (correlation === null) continue;
    landmarksChecked++;
    if (correlation < 0.65) landmarksCorrupted++;
  }
  const checkedInterior = simpleSurround ? interiorPixels : deepInterior;
  const density = isolatedEdgePixels / Math.max(1, checkedInterior);
  const ringDensity = ringEdges / Math.max(1, simpleSurround ? cleanRingPixels : ringPixels);
  return {
    interiorPixels: checkedInterior, isolatedEdgePixels, isolatedEdgeComponents,
    // Scattered print texture can supply several islands on a large photo. A text burst is aligned beyond chance.
    hallucinationFlagged: unsupportedStructure || density > Math.max(0.015, 1.8 * ringDensity) || hasAlignedStrokeBurst(compactStrokes, simpleSurround ? 2 : 3),
    landmarksChecked, landmarksCorrupted,
  };
}
