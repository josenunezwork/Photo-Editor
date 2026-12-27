import type { RgbaImage } from './rgbaImage';

/**
 * Phase-locked 8×8 JPEG block-grid measurement and parameterized repair for the photo-noise worker.
 *
 * Mirrors the Y'CbCr deblock / dering / debleed passes of `compressionRepair.ts` while keeping the
 * engine's copy untouched and allowing whole-photo measured parameters to be forwarded identically
 * to every row band and loupe crop (guaranteeing bit-exact 1-worker vs K-worker and loupe parity).
 */

export interface PhotoJpegRepairPlan {
  /** Horizontal 8×8 grid seam phase (0..7). */
  readonly phaseX: number;
  /** Vertical 8×8 grid seam phase (0..7). */
  readonly phaseY: number;
  /** Measured horizontal seam excess (peak phase mean minus other 7 phases mean). */
  readonly excessX: number;
  /** Measured vertical seam excess (peak phase mean minus other 7 phases mean). */
  readonly excessY: number;
  /** Measured ringing ratio (>= MIN_RINGING) when dering should run, or 0 to skip dering. */
  readonly ringing: number;
  /** True when chroma bleed beside sharp luma edges should be snapped after deblocking. */
  readonly bleedRepair: boolean;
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

/**
 * Exact serial support radius of `deblockAxis` (7 px) + `dering` (7 px) + `debleed` (9 px) = 23 px,
 * rounded up to a full 3-block multiple (24 px) so bands and loupe crops match whole-photo output
 * bit-for-bit when `photoDenoise` runs after JPEG repair.
 */
export const JPEG_REPAIR_HALO_PX = 24;

/** Whole photos up to 1 MP measure ringing/bleed in full; larger photos aggregate up to 5 8×8-aligned 512×512 windows. */
const FULL_MEASURE_MAX_PIXELS = 1024 * 1024;
const SAMPLE_WINDOW_EDGE = 512;
/** Zero-allocation luma grid scan covers 100% of photos up to 4.5 MP and strided 8-row strips across 100% of larger photos. */
const AXIS_SCAN_MAX_PIXELS = 4_500_000;

/** Larger rasters are repaired in tiles so a single-worker 24 MP run never holds whole-photo float planes. */
const REPAIR_TILE = 2048;
const REPAIR_TILE_LIMIT = REPAIR_TILE * REPAIR_TILE;

interface Planes {
  readonly width: number;
  readonly height: number;
  readonly y: Float32Array;
  readonly cb: Float32Array;
  readonly cr: Float32Array;
  readonly opaque: Uint8Array;
}

interface AxisPhase {
  readonly phase: number | null;
  readonly excess: number;
}

/** Encodes a measured plan as a scalar parameter string (`""` when clean, so callers know measurement ran). */
export function encodeJpegRepairPlan(plan: PhotoJpegRepairPlan | null): string {
  if (!plan) return '';
  return [
    plan.phaseX,
    plan.phaseY,
    Number(plan.excessX.toFixed(4)),
    Number(plan.excessY.toFixed(4)),
    plan.ringing > 0 ? Number(plan.ringing.toFixed(4)) : 0,
    plan.bleedRepair ? 1 : 0,
  ].join(',');
}

/** Decodes an encoded plan string, returning `null` for clean (`""` / `0` / `false`) or malformed values. */
export function decodeJpegRepairPlan(raw: unknown): PhotoJpegRepairPlan | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  const parts = raw.split(',');
  if (parts.length !== 6) return null;
  const phaseX = Number(parts[0]);
  const phaseY = Number(parts[1]);
  const excessX = Number(parts[2]);
  const excessY = Number(parts[3]);
  const ringing = Number(parts[4]);
  const bleed = Number(parts[5]);
  if (
    !Number.isInteger(phaseX) || phaseX < 0 || phaseX > 7
    || !Number.isInteger(phaseY) || phaseY < 0 || phaseY > 7
    || !Number.isFinite(excessX) || excessX < 0
    || !Number.isFinite(excessY) || excessY < 0
    || !Number.isFinite(ringing) || ringing < 0
    || (bleed !== 0 && bleed !== 1)
  ) {
    return null;
  }
  return { phaseX, phaseY, excessX, excessY, ringing, bleedRepair: bleed === 1 };
}

/** True when a `jpegRepair` worker parameter carries an active 8×8 block repair plan. */
export function isJpegRepairPlanActive(raw: unknown): boolean {
  return decodeJpegRepairPlan(raw) !== null;
}

/** JPEG (JFIF, BT.601 full-range) Y'CbCr, the space the encoder quantized in. */
function toPlanes(width: number, height: number, data: Uint8ClampedArray): Planes {
  const n = width * height;
  const y = new Float32Array(n);
  const cb = new Float32Array(n);
  const cr = new Float32Array(n);
  const opaque = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const at = i * 4;
    const r = data[at]!;
    const g = data[at + 1]!;
    const b = data[at + 2]!;
    y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    cb[i] = -0.168736 * r - 0.331264 * g + 0.5 * b;
    cr[i] = 0.5 * r - 0.418688 * g - 0.081312 * b;
    opaque[i] = data[at + 3] === 255 ? 1 : 0;
  }
  return { width, height, y, cb, cr, opaque };
}

function toPlanesRegion(
  img: RgbaImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
): Planes {
  const n = w * h;
  const y = new Float32Array(n);
  const cb = new Float32Array(n);
  const cr = new Float32Array(n);
  const opaque = new Uint8Array(n);
  const { width, data } = img;
  for (let row = 0; row < h; row += 1) {
    const srcRow = (y0 + row) * width + x0;
    const dstRow = row * w;
    for (let col = 0; col < w; col += 1) {
      const at = (srcRow + col) * 4;
      const r = data[at]!;
      const g = data[at + 1]!;
      const b = data[at + 2]!;
      const dst = dstRow + col;
      y[dst] = 0.299 * r + 0.587 * g + 0.114 * b;
      cb[dst] = -0.168736 * r - 0.331264 * g + 0.5 * b;
      cr[dst] = 0.5 * r - 0.418688 * g - 0.081312 * b;
      opaque[dst] = data[at + 3] === 255 ? 1 : 0;
    }
  }
  return { width: w, height: h, y, cb, cr, opaque };
}

function axisPhase(sums: Float64Array, counts: Uint32Array): AxisPhase {
  const means = Array.from(sums, (sum, phase) => sum / Math.max(1, counts[phase]!));
  const peak = means.indexOf(Math.max(...means));
  let others = 0;
  for (let phase = 0; phase < 8; phase += 1) if (phase !== peak) others += means[phase]!;
  others /= 7;
  // The +0.5 floor keeps a near-flat photo's rounding jitter from reading as a large ratio.
  const ratio = (means[peak]! + 0.5) / (others + 0.5);
  const excess = means[peak]! - others;
  const enough = counts.every((count) => count >= MIN_PHASE_SAMPLES);
  return { phase: enough && ratio >= MIN_PHASE_RATIO && excess >= MIN_PHASE_EXCESS ? peak : null, excess };
}

function scanGridAxes(
  img: RgbaImage,
): readonly [AxisPhase, AxisPhase] {
  const { width, height, data } = img;
  const hSums = new Float64Array(8);
  const hCounts = new Uint32Array(8);
  const vSums = new Float64Array(8);
  const vCounts = new Uint32Array(8);
  const strideBlocks = Math.max(1, Math.floor((width * height) / AXIS_SCAN_MAX_PIXELS));
  const rowStride = width * 4;
  const lumaAt = (at: number) => 0.299 * data[at]! + 0.587 * data[at + 1]! + 0.114 * data[at + 2]!;

  for (let blockRow = 0; blockRow * 8 < height; blockRow += strideBlocks) {
    const yStart = blockRow * 8;
    const yEnd = Math.min(height, yStart + 8);
    for (let yy = yStart; yy < yEnd; yy += 1) {
      const row = yy * rowStride;
      for (let x = 2; x < width - 1; x += 1) {
        const at = row + x * 4;
        if (data[at - 5] !== 255 || data[at - 1] !== 255 || data[at + 3] !== 255 || data[at + 7] !== 255) continue;
        const y0 = lumaAt(at);
        const yL1 = lumaAt(at - 4);
        const d0 = Math.abs(y0 - yL1);
        if (d0 >= STRUCTURE_STEP) continue;
        if (Math.abs(yL1 - lumaAt(at - 8)) >= STRUCTURE_STEP) continue;
        if (Math.abs(lumaAt(at + 4) - y0) >= STRUCTURE_STEP) continue;
        hSums[x & 7]! += d0;
        hCounts[x & 7]! += 1;
      }
      if (yy < 2 || yy >= height - 1) continue;
      const above2 = row - 2 * rowStride;
      const above = row - rowStride;
      const below = row + rowStride;
      let sum = 0;
      let count = 0;
      for (let x = 0; x < width; x += 1) {
        const off = x * 4;
        if (data[above2 + off + 3] !== 255 || data[above + off + 3] !== 255
          || data[row + off + 3] !== 255 || data[below + off + 3] !== 255) continue;
        const v = lumaAt(row + off);
        const va = lumaAt(above + off);
        const d0 = Math.abs(v - va);
        if (d0 >= STRUCTURE_STEP) continue;
        if (Math.abs(va - lumaAt(above2 + off)) >= STRUCTURE_STEP) continue;
        if (Math.abs(lumaAt(below + off) - v) >= STRUCTURE_STEP) continue;
        sum += d0;
        count += 1;
      }
      vSums[yy & 7]! += sum;
      vCounts[yy & 7]! += count;
    }
  }
  return [axisPhase(hSums, hCounts), axisPhase(vSums, vCounts)];
}

function propagateDistance(dist: Uint8Array, width: number, height: number): void {
  const last = width - 1;
  let left = dist[0]!;
  for (let x = 1; x < width; x += 1) {
    const cur = dist[x]!;
    const c = left + 1;
    if (c < cur) { dist[x] = c; left = c; } else left = cur;
  }
  for (let yy = 1; yy < height; yy += 1) {
    const row = yy * width;
    const up = row - width;
    let u = dist[up]!;
    let ur = width > 1 ? dist[up + 1]! : 255;
    let m = u < ur ? u : ur;
    let cur = dist[row]!;
    if (m + 1 < cur) { cur = m + 1; dist[row] = cur; }
    left = cur;
    let ul = u;
    u = ur;
    for (let x = 1; x < last; x += 1) {
      ur = dist[up + x + 1]!;
      m = left < ul ? left : ul;
      if (u < m) m = u;
      if (ur < m) m = ur;
      cur = dist[row + x]!;
      if (m + 1 < cur) { cur = m + 1; dist[row + x] = cur; }
      left = cur;
      ul = u;
      u = ur;
    }
    if (last >= 1) {
      m = left < ul ? left : ul;
      if (u < m) m = u;
      cur = dist[row + last]!;
      if (m + 1 < cur) dist[row + last] = m + 1;
    }
  }
  const bottom = (height - 1) * width;
  let right = dist[bottom + last]!;
  for (let x = last - 1; x >= 0; x -= 1) {
    const cur = dist[bottom + x]!;
    const c = right + 1;
    if (c < cur) { dist[bottom + x] = c; right = c; } else right = cur;
  }
  for (let yy = height - 2; yy >= 0; yy -= 1) {
    const row = yy * width;
    const down = row + width;
    let d = dist[down + last]!;
    let dl = width > 1 ? dist[down + last - 1]! : 255;
    let m = d < dl ? d : dl;
    let cur = dist[row + last]!;
    if (m + 1 < cur) { cur = m + 1; dist[row + last] = cur; }
    right = cur;
    let dr = d;
    d = dl;
    for (let x = last - 1; x > 0; x -= 1) {
      dl = dist[down + x - 1]!;
      m = right < dr ? right : dr;
      if (d < m) m = d;
      if (dl < m) m = dl;
      cur = dist[row + x]!;
      if (m + 1 < cur) { cur = m + 1; dist[row + x] = cur; }
      right = cur;
      dr = d;
      d = dl;
    }
    if (last >= 1) {
      m = right < dr ? right : dr;
      if (d < m) m = d;
      cur = dist[row]!;
      if (m + 1 < cur) dist[row] = m + 1;
    }
  }
}

function edgeDistance(planes: Planes, plane: Float32Array, threshold: number, cap: number): Uint8Array {
  const { width, height, opaque } = planes;
  const n = width * height;
  const dist = new Uint8Array(n).fill(cap + 1);
  for (let yy = 0; yy < height; yy += 1) {
    const row = yy * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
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
  propagateDistance(dist, width, height);
  return dist;
}

function sampleMeasureWindows(width: number, height: number): { x0: number; y0: number; w: number; h: number }[] {
  if (width * height <= FULL_MEASURE_MAX_PIXELS) {
    return [{ x0: 0, y0: 0, w: width, h: height }];
  }
  const w = Math.min(SAMPLE_WINDOW_EDGE, width);
  const h = Math.min(SAMPLE_WINDOW_EDGE, height);
  const maxX = Math.max(0, (width - w) & ~7);
  const maxY = Math.max(0, (height - h) & ~7);
  const snapX = (cx: number) => Math.max(0, Math.min(maxX, Math.floor(cx - w / 2) & ~7));
  const snapY = (cy: number) => Math.max(0, Math.min(maxY, Math.floor(cy - h / 2) & ~7));
  // Center + four quadrant centers so textured centers (e.g. a fur/basket foreground) never hide blocky skies or walls.
  const candidates: [number, number][] = [
    [snapX(width * 0.5), snapY(height * 0.5)],
    [snapX(width * 0.25), snapY(height * 0.25)],
    [snapX(width * 0.75), snapY(height * 0.25)],
    [snapX(width * 0.25), snapY(height * 0.75)],
    [snapX(width * 0.75), snapY(height * 0.75)],
  ];
  const seen = new Set<string>();
  const out: { x0: number; y0: number; w: number; h: number }[] = [];
  for (const [x0, y0] of candidates) {
    const key = `${x0},${y0}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ x0, y0, w, h });
  }
  return out;
}

/**
 * Measures whole-photo JPEG 8×8 block damage once per photo. Returns `null` unless BOTH axes detect
 * an 8×8 block grid, so ordinary undamaged 4:2:0 JPEGs (which exhibit chroma subsampling bleed
 * without visible block seams) bypass repair completely.
 */
export function measurePhotoJpegRepair(img: RgbaImage): PhotoJpegRepairPlan | null {
  if (img.width < 16 || img.height < 16) return null;
  const [hAxis, vAxis] = scanGridAxes(img);
  if (hAxis.phase === null || vAxis.phase === null) return null;

  const windows = sampleMeasureWindows(img.width, img.height);
  let halo = 0;
  let haloCount = 0;
  let flat = 0;
  let flatCount = 0;
  let bleedOn = 0;
  let bleedOff = 0;
  let bleedSamples = 0;

  for (const win of windows) {
    const planes = win.w === img.width && win.h === img.height
      ? toPlanes(img.width, img.height, img.data)
      : toPlanesRegion(img, win.x0, win.y0, win.w, win.h);
    const { width, height, y, cb, cr, opaque } = planes;
    const strong = edgeDistance(planes, y, STRONG_EDGE, RING_BAND + 2);
    for (let yy = 1; yy < height - 1; yy += 1) {
      const row = yy * width;
      for (let i = row + 1, end = row + width - 1; i < end; i += 1) {
        const d = strong[i]!;
        if (d < 2 || !opaque[i]) continue;
        if (!opaque[i - 1] || !opaque[i + 1] || !opaque[i - width] || !opaque[i + width]) continue;
        const lap = Math.abs(4 * y[i]! - y[i - 1]! - y[i + 1]! - y[i - width]! - y[i + width]!);
        if (d <= RING_BAND) { halo += lap; haloCount += 1; } else { flat += lap; flatCount += 1; }
      }
    }
    const lumaEdges = edgeDistance(planes, y, LUMA_EDGE, BLEED_BAND);
    for (let yy = 0; yy < height; yy += 1) {
      const row = yy * width;
      const up = yy > 0;
      const down = yy + 1 < height;
      for (let x = 0; x < width; x += 1) {
        const i = row + x;
        const edge = lumaEdges[i]!;
        if (!opaque[i] || edge > BLEED_BAND) continue;
        const b = cb[i]!;
        const r = cr[i]!;
        let g = 0;
        if (x > 0 && opaque[i - 1]) g = Math.max(g, Math.abs(b - cb[i - 1]!), Math.abs(r - cr[i - 1]!));
        if (x + 1 < width && opaque[i + 1]) g = Math.max(g, Math.abs(b - cb[i + 1]!), Math.abs(r - cr[i + 1]!));
        if (up && opaque[i - width]) g = Math.max(g, Math.abs(b - cb[i - width]!), Math.abs(r - cr[i - width]!));
        if (down && opaque[i + width]) g = Math.max(g, Math.abs(b - cb[i + width]!), Math.abs(r - cr[i + width]!));
        if (g < CHROMA_STEP) continue;
        bleedSamples += 1;
        if (edge === 0) bleedOn += g; else bleedOff += g;
      }
    }
  }

  const ringingRatio = haloCount >= 32 && flatCount >= 32
    ? (halo / haloCount + 1) / (flat / flatCount + 1)
    : 1;
  const bleedScore = bleedOn + bleedOff > 0 ? bleedOff / (bleedOn + bleedOff) : 0;
  return {
    phaseX: hAxis.phase,
    phaseY: vAxis.phase,
    excessX: hAxis.excess,
    excessY: vAxis.excess,
    ringing: ringingRatio >= MIN_RINGING ? ringingRatio : 0,
    bleedRepair: bleedSamples >= MIN_BLEED_SAMPLES && bleedScore >= MIN_BLEED,
  };
}

function deblockAxis(planes: Planes, phase: number, excess: number, horizontal: boolean): void {
  const { width, height, opaque } = planes;
  const step = horizontal ? 1 : width;
  const length = horizontal ? width : height;
  const lines = horizontal ? height : width;
  const lineStep = horizontal ? width : 1;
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
        for (let k = 0; k < 8; k += 1) {
          plane[first + k * step] = values[k]! + d * (k < 4 ? (k + 0.5) / 8 : -(7.5 - k) / 8);
        }
      }
    }
  }
}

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
      let wsum = 0;
      let ys = 0;
      let bs = 0;
      let rs = 0;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const j = i + dy * width + dx;
          if (!opaque[j] || strong[j] === 0) continue;
          const diff = y[j]! - y[i]!;
          const w = Math.exp(diff * diff * inv);
          wsum += w;
          ys += w * y[j]!;
          bs += w * cb[j]!;
          rs += w * cr[j]!;
        }
      }
      if (wsum <= 0) continue;
      updates.push(i);
      values.push(ys / wsum, bs / wsum, rs / wsum);
    }
  }
  for (let k = 0; k < updates.length; k += 1) {
    const i = updates[k]!;
    y[i] = values[k * 3]!;
    cb[i] = values[k * 3 + 1]!;
    cr[i] = values[k * 3 + 2]!;
  }
}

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
      let farWeight = 0;
      let wsum = 0;
      let bs = 0;
      let rs = 0;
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
          wsum += w;
          bs += w * cb[j]!;
          rs += w * cr[j]!;
        }
      }
      if (farWeight < 1) continue;
      updates.push(i);
      values.push(bs / wsum, rs / wsum);
    }
  }
  for (let k = 0; k < updates.length; k += 1) {
    const i = updates[k]!;
    cb[i] = values[k * 2]!;
    cr[i] = values[k * 2 + 1]!;
  }
}

const clampByte = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

function repairTile(img: RgbaImage, plan: PhotoJpegRepairPlan): RgbaImage {
  const planes = toPlanes(img.width, img.height, img.data);
  const origY = new Float32Array(planes.y);
  const origCb = new Float32Array(planes.cb);
  const origCr = new Float32Array(planes.cr);

  deblockAxis(planes, plan.phaseX, plan.excessX, true);
  deblockAxis(planes, plan.phaseY, plan.excessY, false);
  if (plan.ringing >= MIN_RINGING) dering(planes, plan.ringing);
  if (plan.bleedRepair) debleed(planes);

  const data = new Uint8ClampedArray(img.data);
  const n = img.width * img.height;
  for (let i = 0; i < n; i += 1) {
    if (!planes.opaque[i]) continue;
    const yv = planes.y[i]!;
    const cbv = planes.cb[i]!;
    const crv = planes.cr[i]!;
    if (Math.abs(yv - origY[i]!) < 1e-3
      && Math.abs(cbv - origCb[i]!) < 1e-3
      && Math.abs(crv - origCr[i]!) < 1e-3) continue;
    const at = i * 4;
    data[at] = clampByte(yv + 1.402 * crv);
    data[at + 1] = clampByte(yv - 0.344136 * cbv - 0.714136 * crv);
    data[at + 2] = clampByte(yv + 1.772 * cbv);
  }
  return { width: img.width, height: img.height, data };
}

function sliceRgba(img: RgbaImage, x0: number, y0: number, w: number, h: number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const from = ((y0 + y) * img.width + x0) * 4;
    data.set(img.data.subarray(from, from + w * 4), y * w * 4);
  }
  return { width: w, height: h, data };
}

/**
 * Applies a whole-photo measured `PhotoJpegRepairPlan` to `img` (which must start on an 8×8 grid
 * multiple relative to the full photo). Tiles above 2048×2048 with an 8-px-aligned `JPEG_REPAIR_HALO_PX`
 * collar so 1-worker and K-worker banded runs stay bounded in memory and bit-identical.
 */
export function repairPhotoJpegBlocks(img: RgbaImage, plan: PhotoJpegRepairPlan): RgbaImage {
  if (img.width * img.height <= REPAIR_TILE_LIMIT) {
    return repairTile(img, plan);
  }
  const data = new Uint8ClampedArray(img.data);
  for (let ty = 0; ty < img.height; ty += REPAIR_TILE) {
    for (let tx = 0; tx < img.width; tx += REPAIR_TILE) {
      const x0 = Math.max(0, tx - JPEG_REPAIR_HALO_PX) & ~7;
      const y0 = Math.max(0, ty - JPEG_REPAIR_HALO_PX) & ~7;
      const x1 = Math.min(img.width, tx + REPAIR_TILE + JPEG_REPAIR_HALO_PX);
      const y1 = Math.min(img.height, ty + REPAIR_TILE + JPEG_REPAIR_HALO_PX);
      const tile = sliceRgba(img, x0, y0, x1 - x0, y1 - y0);
      const repaired = repairTile(tile, plan);
      const copyW = Math.min(img.width, tx + REPAIR_TILE) - tx;
      const copyEndY = Math.min(img.height, ty + REPAIR_TILE);
      for (let y = ty; y < copyEndY; y += 1) {
        const from = ((y - y0) * tile.width + tx - x0) * 4;
        data.set(repaired.data.subarray(from, from + copyW * 4), (y * img.width + tx) * 4);
      }
    }
  }
  return { width: img.width, height: img.height, data };
}
