import type { Raster } from './layerProgramTypes';

/**
 * Phase-locked JPEG artefact measurement and $0 repair. Nothing here invents detail: every pass only
 * redistributes values that are already in the photo, and only where its own artefact was measured.
 */
export interface CompressionArtefactReport {
  /** True when an 8×8 grid or 4:2:0 chroma bleed was measured; repair is the identity otherwise. */
  readonly detected: boolean;
  /** Pixel coordinates congruent to the first pixel of a block, modulo eight; null unless both axes agree. */
  readonly gridPhase: Readonly<{ x: number | null; y: number | null }>;
  /** Mean over both axes of the peak-phase low-activity luma step over the other phases (1 = no grid). */
  readonly blockiness: number;
  /** Laplacian energy 2–4 px beside strong luma edges over the same energy on flat ground (1 = none). */
  readonly ringing: number;
  /** Share of chroma gradient energy lying 1–3 px off sharp luma edges rather than on them (0 = crisp). */
  readonly chromaBleed: number;
}

/** Steps at or above this are treated as real structure, never as a block seam. */
const STRUCTURE_STEP = 24;
const MIN_PHASE_SAMPLES = 64;
const MIN_PHASE_RATIO = 1.25;
const MIN_PHASE_EXCESS = 0.4;
const STRONG_EDGE = 32;
const LUMA_EDGE = 24;
const CHROMA_STEP = 2;
const BLEED_BAND = 3;
const RING_BAND = 4;
const MIN_RINGING = 1.5;
const MIN_BLEED = 0.4;
const MIN_BLEED_SAMPLES = 32;

interface Planes {
  readonly width: number;
  readonly height: number;
  readonly y: Float32Array;
  readonly cb: Float32Array;
  readonly cr: Float32Array;
  readonly opaque: Uint8Array;
}

/** JPEG (JFIF, BT.601 full-range) Y'CbCr, the space the encoder quantized in. */
function toPlanes(image: Raster): Planes {
  const { width, height, data } = image;
  const n = width * height;
  const y = new Float32Array(n), cb = new Float32Array(n), cr = new Float32Array(n), opaque = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!;
    y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    cb[i] = -0.168736 * r - 0.331264 * g + 0.5 * b;
    cr[i] = 0.5 * r - 0.418688 * g - 0.081312 * b;
    opaque[i] = data[i * 4 + 3] === 255 ? 1 : 0;
  }
  return { width, height, y, cb, cr, opaque };
}

interface AxisPhase {
  readonly phase: number | null;
  readonly ratio: number;
  readonly excess: number;
}

/**
 * Low-activity luma steps by position modulo eight along one axis. `along` = 1 measures vertical seams
 * (steps between columns), `along` = width measures horizontal seams.
 */
function measureAxis(planes: Planes, horizontal: boolean): AxisPhase {
  const { width, height, y, opaque } = planes;
  const sums = new Float64Array(8), counts = new Uint32Array(8);
  const step = horizontal ? 1 : width;
  const length = horizontal ? width : height;
  const lines = horizontal ? height : width;
  const lineStep = horizontal ? width : 1;
  for (let line = 0; line < lines; line += 1) {
    const base = line * lineStep;
    for (let t = 2; t < length - 1; t += 1) {
      const i = base + t * step;
      if (!opaque[i - 2 * step] || !opaque[i - step] || !opaque[i] || !opaque[i + step]) continue;
      const d0 = Math.abs(y[i]! - y[i - step]!);
      const dl = Math.abs(y[i - step]! - y[i - 2 * step]!);
      const dr = Math.abs(y[i + step]! - y[i]!);
      if (d0 >= STRUCTURE_STEP || dl >= STRUCTURE_STEP || dr >= STRUCTURE_STEP) continue;
      sums[t & 7]! += d0;
      counts[t & 7]! += 1;
    }
  }
  const means = Array.from(sums, (sum, phase) => sum / Math.max(1, counts[phase]!));
  const peak = means.indexOf(Math.max(...means));
  let others = 0;
  for (let phase = 0; phase < 8; phase += 1) if (phase !== peak) others += means[phase]!;
  others /= 7;
  // The +0.5 floor keeps a near-flat photo's rounding jitter from reading as a large ratio.
  const ratio = (means[peak]! + 0.5) / (others + 0.5);
  const excess = means[peak]! - others;
  const enough = counts.every(count => count >= MIN_PHASE_SAMPLES);
  return { phase: enough && ratio >= MIN_PHASE_RATIO && excess >= MIN_PHASE_EXCESS ? peak : null, ratio, excess };
}

/** Chessboard distance (capped) to the nearest pixel whose own step reaches `threshold`. */
function edgeDistance(planes: Planes, plane: Float32Array, threshold: number, cap: number): Uint8Array {
  const { width, height, opaque } = planes;
  const n = width * height;
  const dist = new Uint8Array(n).fill(cap + 1);
  for (let yy = 0; yy < height; yy += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = yy * width + x;
      if (!opaque[i]) continue;
      const v = plane[i]!;
      const step = Math.max(
        x > 0 && opaque[i - 1] ? Math.abs(v - plane[i - 1]!) : 0,
        x + 1 < width && opaque[i + 1] ? Math.abs(plane[i + 1]! - v) : 0,
        yy > 0 && opaque[i - width] ? Math.abs(v - plane[i - width]!) : 0,
        yy + 1 < height && opaque[i + width] ? Math.abs(plane[i + width]! - v) : 0,
      );
      if (step >= threshold) dist[i] = 0;
    }
  }
  for (let d = 1; d <= cap; d += 1) {
    for (let yy = 0; yy < height; yy += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = yy * width + x;
        if (dist[i]! <= d) continue;
        if ((x > 0 && dist[i - 1] === d - 1) || (x + 1 < width && dist[i + 1] === d - 1)
          || (yy > 0 && dist[i - width] === d - 1) || (yy + 1 < height && dist[i + width] === d - 1)
          || (x > 0 && yy > 0 && dist[i - width - 1] === d - 1) || (x + 1 < width && yy > 0 && dist[i - width + 1] === d - 1)
          || (x > 0 && yy + 1 < height && dist[i + width - 1] === d - 1)
          || (x + 1 < width && yy + 1 < height && dist[i + width + 1] === d - 1)) dist[i] = d;
      }
    }
  }
  return dist;
}

function laplacian(planes: Planes, i: number): number | null {
  const { width, y, opaque } = planes;
  if (!opaque[i - 1] || !opaque[i + 1] || !opaque[i - width] || !opaque[i + width]) return null;
  return Math.abs(4 * y[i]! - y[i - 1]! - y[i + 1]! - y[i - width]! - y[i + width]!);
}

function measureRinging(planes: Planes, strong: Uint8Array): number {
  const { width, height, opaque } = planes;
  let halo = 0, haloCount = 0, flat = 0, flatCount = 0;
  for (let yy = 1; yy < height - 1; yy += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = yy * width + x;
      if (!opaque[i]) continue;
      const d = strong[i]!;
      if (d === 0 || d === 1) continue;
      const lap = laplacian(planes, i);
      if (lap === null) continue;
      if (d <= RING_BAND) { halo += lap; haloCount += 1; } else { flat += lap; flatCount += 1; }
    }
  }
  if (haloCount < 32 || flatCount < 32) return 1;
  return (halo / haloCount + 1) / (flat / flatCount + 1);
}

function chromaStep(planes: Planes, i: number, x: number, yy: number): number {
  const { width, height, cb, cr, opaque } = planes;
  let best = 0;
  const probe = (j: number) => {
    if (!opaque[j]) return;
    best = Math.max(best, Math.abs(cb[i]! - cb[j]!), Math.abs(cr[i]! - cr[j]!));
  };
  if (x > 0) probe(i - 1);
  if (x + 1 < width) probe(i + 1);
  if (yy > 0) probe(i - width);
  if (yy + 1 < height) probe(i + width);
  return best;
}

function measureBleed(planes: Planes, lumaEdges: Uint8Array): { score: number; samples: number } {
  const { width, height, opaque } = planes;
  let on = 0, off = 0, samples = 0;
  for (let yy = 0; yy < height; yy += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = yy * width + x;
      if (!opaque[i] || lumaEdges[i]! > BLEED_BAND) continue;
      const g = chromaStep(planes, i, x, yy);
      if (g < CHROMA_STEP) continue;
      samples += 1;
      if (lumaEdges[i] === 0) on += g; else off += g;
    }
  }
  return { score: on + off > 0 ? off / (on + off) : 0, samples };
}

interface Measured {
  readonly report: CompressionArtefactReport;
  readonly planes: Planes;
  readonly axes: readonly [AxisPhase, AxisPhase];
  readonly bleedRepair: boolean;
  readonly ringRepair: boolean;
}

function measure(image: Raster): Measured {
  const planes = toPlanes(image);
  const axes = [measureAxis(planes, true), measureAxis(planes, false)] as const;
  const grid = axes[0].phase !== null && axes[1].phase !== null;
  const strong = edgeDistance(planes, planes.y, STRONG_EDGE, RING_BAND + 2);
  const ringing = measureRinging(planes, strong);
  const lumaEdges = edgeDistance(planes, planes.y, LUMA_EDGE, BLEED_BAND);
  const bleed = measureBleed(planes, lumaEdges);
  const bleedRepair = bleed.samples >= MIN_BLEED_SAMPLES && bleed.score >= MIN_BLEED;
  const report: CompressionArtefactReport = Object.freeze({
    detected: grid || bleedRepair,
    gridPhase: Object.freeze(grid ? { x: axes[0].phase, y: axes[1].phase } : { x: null, y: null }),
    blockiness: (axes[0].ratio + axes[1].ratio) / 2,
    ringing,
    chromaBleed: bleed.score,
  });
  return { report, planes, axes, bleedRepair, ringRepair: grid && ringing >= MIN_RINGING };
}

export function measureCompressionArtefacts(image: Raster): CompressionArtefactReport {
  return measure(image).report;
}

/**
 * Spreads a measured seam step evenly over the eight pixels around a grid line, only where both blocks are
 * flat next to it and the step is below real structure. Seams eight apart never share a pixel, so it runs in place.
 */
function deblockAxis(planes: Planes, phase: number, excess: number, horizontal: boolean): void {
  const { width, height, opaque } = planes;
  const step = horizontal ? 1 : width;
  const length = horizontal ? width : height;
  const lines = horizontal ? height : width;
  const lineStep = horizontal ? width : 1;
  // The seam threshold follows the measured quantization step; flatness allows half of it inside a block.
  const maxStep = Math.min(STRUCTURE_STEP, Math.max(6, 8 * excess));
  const flat = Math.max(1.5, maxStep / 4);
  const values = new Float32Array(8);
  for (let line = 0; line < lines; line += 1) {
    const base = line * lineStep;
    for (let t = phase === 0 ? 8 : phase; t + 4 <= length; t += 8) {
      if (t < 4) continue;
      const first = base + (t - 4) * step;
      let usable = true;
      for (let k = 0; k < 8 && usable; k += 1) usable = opaque[first + k * step] === 1;
      if (!usable) continue;
      for (const plane of [planes.y, planes.cb, planes.cr]) {
        for (let k = 0; k < 8; k += 1) values[k] = plane[first + k * step]!;
        const d = values[4]! - values[3]!;
        if (Math.abs(d) >= maxStep || Math.abs(d) < 0.75) continue;
        let inner = 0;
        for (let k = 0; k < 7; k += 1) if (k !== 3) inner = Math.max(inner, Math.abs(values[k + 1]! - values[k]!));
        if (inner > flat || inner >= Math.abs(d)) continue;
        for (let k = 0; k < 8; k += 1) plane[first + k * step] = values[k]! + d * (k < 4 ? (k + 0.5) / 8 : -(7.5 - k) / 8);
      }
    }
  }
}

/** Range-limited smoothing in the halo beside strong edges; the edge itself and its far side are excluded. */
function dering(planes: Planes, ringing: number): void {
  const { width, height, y, cb, cr, opaque } = planes;
  const strong = edgeDistance(planes, y, STRONG_EDGE, RING_BAND);
  const sigma = Math.min(12, Math.max(3, 2.5 * ringing));
  const inv = -1 / (2 * sigma * sigma);
  const updates: number[] = [];
  const values: number[] = [];
  for (let yy = 2; yy < height - 2; yy += 1) {
    for (let x = 2; x < width - 2; x += 1) {
      const i = yy * width + x;
      const d = strong[i]!;
      if (!opaque[i] || d === 0 || d > RING_BAND) continue;
      let wsum = 0, ys = 0, bs = 0, rs = 0;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const j = i + dy * width + dx;
          if (!opaque[j] || strong[j] === 0) continue;
          const diff = y[j]! - y[i]!;
          const w = Math.exp(diff * diff * inv);
          wsum += w; ys += w * y[j]!; bs += w * cb[j]!; rs += w * cr[j]!;
        }
      }
      if (wsum <= 0) continue;
      updates.push(i);
      values.push(ys / wsum, bs / wsum, rs / wsum);
    }
  }
  for (let k = 0; k < updates.length; k += 1) {
    const i = updates[k]!;
    y[i] = values[k * 3]!; cb[i] = values[k * 3 + 1]!; cr[i] = values[k * 3 + 2]!;
  }
}

/**
 * Luma-guided chroma snap: chroma near a sharp luma edge is replaced by the chroma of nearby pixels on the same
 * luma side that sit outside the bleed band. Luma is untouched, so edge position and sharpness are unchanged.
 */
function debleed(planes: Planes): void {
  const { width, height, y, cb, cr, opaque } = planes;
  const edges = edgeDistance(planes, y, LUMA_EDGE, BLEED_BAND);
  const radius = BLEED_BAND + 2;
  const inv = -1 / (2 * 6 * 6);
  const updates: number[] = [];
  const values: number[] = [];
  for (let yy = 0; yy < height; yy += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = yy * width + x;
      if (!opaque[i] || edges[i]! > BLEED_BAND) continue;
      let farWeight = 0, wsum = 0, bs = 0, rs = 0;
      for (let dy = -radius; dy <= radius; dy += 1) {
        const sy = yy + dy;
        if (sy < 0 || sy >= height) continue;
        for (let dx = -radius; dx <= radius; dx += 1) {
          const sx = x + dx;
          if (sx < 0 || sx >= width) continue;
          const j = sy * width + sx;
          if (!opaque[j]) continue;
          const diff = y[j]! - y[i]!;
          const range = Math.exp(diff * diff * inv);
          const far = edges[j]! > BLEED_BAND;
          const w = range * (far ? 1 : 0.02);
          if (far) farWeight += range;
          wsum += w; bs += w * cb[j]!; rs += w * cr[j]!;
        }
      }
      // A pixel with no same-luma ground outside the band (a thin line, an edge pixel) keeps its own chroma.
      if (farWeight < 1) continue;
      updates.push(i);
      values.push(bs / wsum, rs / wsum);
    }
  }
  for (let k = 0; k < updates.length; k += 1) {
    const i = updates[k]!;
    cb[i] = values[k * 2]!; cr[i] = values[k * 2 + 1]!;
  }
}

const clampByte = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

/**
 * Returns the input raster itself when nothing is measured. Otherwise only opaque pixels whose Y'CbCr changed
 * are rewritten; every other byte is copied unchanged.
 */
export function repairCompressionArtefacts(image: Raster): Raster {
  const measured = measure(image);
  if (!measured.report.detected) return image;
  const { planes, axes, report } = measured;
  const original = toPlanes(image);
  if (report.gridPhase.x !== null && report.gridPhase.y !== null) {
    deblockAxis(planes, report.gridPhase.x, axes[0].excess, true);
    deblockAxis(planes, report.gridPhase.y, axes[1].excess, false);
  }
  if (measured.ringRepair) dering(planes, report.ringing);
  if (measured.bleedRepair) debleed(planes);
  const data = new Uint8Array(image.data);
  const n = image.width * image.height;
  for (let i = 0; i < n; i += 1) {
    if (!planes.opaque[i]) continue;
    const yv = planes.y[i]!, cbv = planes.cb[i]!, crv = planes.cr[i]!;
    if (Math.abs(yv - original.y[i]!) < 1e-3 && Math.abs(cbv - original.cb[i]!) < 1e-3
      && Math.abs(crv - original.cr[i]!) < 1e-3) continue;
    data[i * 4] = clampByte(yv + 1.402 * crv);
    data[i * 4 + 1] = clampByte(yv - 0.344136 * cbv - 0.714136 * crv);
    data[i * 4 + 2] = clampByte(yv + 1.772 * cbv);
  }
  return { width: image.width, height: image.height, data };
}
