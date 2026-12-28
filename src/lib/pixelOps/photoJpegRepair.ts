import type { RgbaImage } from './rgbaImage';

/**
 * Phase-locked JPEG block-grid measurement and parameterized repair for the photo-noise worker.
 *
 * Measures the step across every eighth line and column against the steps beside it over the whole
 * photo and across 24–64 places for all eight offsets (with a 2× box-downsampled fallback for
 * 2×-enlarged JPEGs). Skips constant backdrop spans equally across all phases so smooth studio
 * backdrops never dilute Q10–Q50 strength, rejects clean photos and regular periodic/flat tile
 * patterns, localizes one or more pasted JPEG regions, and scales repair to the measured step and
 * the caller's slider multiplier.
 */

export interface PhotoJpegRepairRoi {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface PhotoJpegRepairRegion {
  readonly phaseX: number;
  readonly phaseY: number;
  readonly excessX: number;
  readonly excessY: number;
  readonly strength: number;
  readonly ringing: number;
  readonly bleedRepair: boolean;
  readonly roi: PhotoJpegRepairRoi;
}

export interface PhotoJpegRepairPlan {
  readonly phaseX: number;
  readonly phaseY: number;
  readonly excessX: number;
  readonly excessY: number;
  readonly strength: number;
  readonly ringing: number;
  readonly bleedRepair: boolean;
  readonly period: 8 | 16;
  readonly regions: readonly PhotoJpegRepairRegion[] | null;
}

const STRUCTURE_STEP = 24;
const MIN_PHASE_SAMPLES = 64;
const MIN_PHASE_RATIO = 1.25;
const MIN_TEXTURED_RATIO = 1.18;
const MIN_TEXTURED_NET = 1.25;
const MIN_PHASE_EXCESS = 0.62;
const MIN_WHOLE_NET = 0.56;
const FULL_STRENGTH_NET = 1.05;
const MIN_PEAK_GAP = 0.5;
const MIN_ADJ_FRAC = 0.75;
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
 * rounded up to a 3-block multiple (24 px) for bit-exact band and loupe parity.
 */
export const JPEG_REPAIR_HALO_PX = 24;

const FULL_MEASURE_MAX_PIXELS = 1024 * 1024;
const SAMPLE_WINDOW_EDGE = 512;
const AXIS_SCAN_MAX_PIXELS = 4_500_000;
const REPAIR_TILE = 2048;

/** Internal Y'CbCr + opacity planes: `[width, height, y, cb, cr, opaque]`. */
type Planes = readonly [number, number, Float32Array, Float32Array, Float32Array, Uint8Array];
/** Internal 8-phase axis stats: `[peak, ratio, excess, net, others, uniqGap, enough]`. */
type AxisStats = readonly [number, number, number, number, number, number, number];
/** Internal cell scan result: `[cols, rows, rx0, ry0, rx1, ry1, cw, ch, wholeH, wholeV, cellsH, cellsV]`. */
type CellGrid = readonly [number, number, number, number, number, number, number, number, AxisStats, AxisStats, AxisStats[], AxisStats[]];
type RepairSpec = Pick<PhotoJpegRepairPlan, 'phaseX' | 'phaseY' | 'excessX' | 'excessY' | 'strength' | 'ringing' | 'bleedRepair'>;

const lumaAt = (d: Uint8ClampedArray, i: number) => 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
const isInt = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;

/** Copies a `w × h` RGBA rectangle from `src` at `(sx, sy)` into `dst` at `(dx, dy)`. */
export function blitRgba(
  dst: Uint8ClampedArray, dstW: number, src: Uint8ClampedArray, srcW: number,
  dx: number, dy: number, sx: number, sy: number, w: number, h: number,
): void {
  for (let y = 0; y < h; y += 1) {
    const from = ((sy + y) * srcW + sx) * 4;
    dst.set(src.subarray(from, from + w * 4), ((dy + y) * dstW + dx) * 4);
  }
}

/** Copies a rectangular sub-image from `img`. */
export function sliceRgba(img: RgbaImage, x0: number, y0: number, w: number, h: number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  blitRgba(data, w, img.data, img.width, 0, 0, x0, y0, w, h);
  return { width: w, height: h, data };
}

/** Encodes a measured plan as a scalar parameter string (`""` when clean, so callers know measurement ran). */
export function encodeJpegRepairPlan(plan: PhotoJpegRepairPlan | null): string {
  if (!plan) return '';
  const enc = (p: RepairSpec, period: 8 | 16, roi: PhotoJpegRepairRoi | null) =>
    [p.phaseX, p.phaseY, +p.excessX.toFixed(4), +p.excessY.toFixed(4), +p.ringing.toFixed(4), p.bleedRepair ? 1 : 0, +p.strength.toFixed(4),
      ...(roi ? [roi.x0, roi.y0, roi.x1, roi.y1] : period === 16 ? [16] : [])].join(',');
  return plan.regions?.length ? plan.regions.map(r => enc(r, 8, r.roi)).join(';') : enc(plan, plan.period, null);
}

/** Decodes an encoded plan string, returning `null` for clean (`""` / `0` / `false`) or malformed values. */
export function decodeJpegRepairPlan(raw: unknown): PhotoJpegRepairPlan | null {
  if (typeof raw !== 'string' || !raw) return null;
  const chunks = raw.split(';');
  const regions: PhotoJpegRepairRegion[] = [];
  for (const chunk of chunks) {
    const p = chunk.split(',').map(Number);
    const n = p.length;
    if (n !== 6 && n !== 7 && n !== 8 && n !== 11) return null;
    const period: 8 | 16 = n === 8 ? 16 : 8;
    const [phaseX, phaseY, excessX, excessY, ringing, bl] = p as [number, number, number, number, number, number];
    const strength = n >= 7 ? p[6]! : 1;
    if ((n === 8 && p[7] !== 16) || !isInt(phaseX, 0, period - 1) || !isInt(phaseY, 0, period - 1)
      || !(excessX >= 0 && excessX < 1e9 && excessY >= 0 && excessY < 1e9 && ringing >= 0 && ringing < 1e9)
      || (bl !== 0 && bl !== 1) || !(strength > 0 && strength <= 1)) return null;
    const spec: RepairSpec = { phaseX, phaseY, excessX, excessY, strength, ringing, bleedRepair: bl === 1 };
    if (n !== 11) return chunks.length === 1 ? { ...spec, period, regions: null } : null;
    const [x0, y0, x1, y1] = p.slice(7) as [number, number, number, number];
    if (!isInt(x0, 0, 1e9) || !isInt(y0, 0, 1e9) || !isInt(x1, x0 + 1, 1e9) || !isInt(y1, y0 + 1, 1e9)) return null;
    regions.push({ ...spec, roi: { x0, y0, x1, y1 } });
  }
  return combineRegions(regions);
}

function combineRegions(regions: PhotoJpegRepairRegion[]): PhotoJpegRepairPlan | null {
  const f = regions[0];
  return f ? {
    ...f,
    strength: Math.max(...regions.map(r => r.strength)),
    ringing: Math.max(...regions.map(r => r.ringing)),
    bleedRepair: regions.some(r => r.bleedRepair),
    period: 8,
    regions,
  } : null;
}

function toPlanesRegion(img: RgbaImage, x0: number, y0: number, w: number, h: number): Planes {
  const n = w * h;
  const y = new Float32Array(n); const cb = new Float32Array(n); const cr = new Float32Array(n); const op = new Uint8Array(n);
  const { width, data } = img;
  for (let row = 0; row < h; row += 1) {
    const srcRow = (y0 + row) * width + x0; const dstRow = row * w;
    for (let col = 0; col < w; col += 1) {
      const at = (srcRow + col) * 4;
      const r = data[at]!; const g = data[at + 1]!; const b = data[at + 2]!;
      const dst = dstRow + col;
      y[dst] = 0.299 * r + 0.587 * g + 0.114 * b;
      cb[dst] = -0.168736 * r - 0.331264 * g + 0.5 * b;
      cr[dst] = 0.5 * r - 0.418688 * g - 0.081312 * b;
      op[dst] = data[at + 3] === 255 ? 1 : 0;
    }
  }
  return [w, h, y, cb, cr, op];
}

function evalAxis(sums: Float64Array, netSums: Float64Array, counts: Uint32Array, off: number, minS: number): AxisStats {
  let peak = 0; let peakM = -1; let secM = -1; let sumAll = 0; let enough = 1;
  const ms = new Float64Array(8);
  for (let p = 0; p < 8; p += 1) {
    const c = counts[off + p]!;
    if (c < minS) enough = 0;
    const m = sums[off + p]! / Math.max(1, c);
    ms[p] = m; sumAll += m;
    if (m > peakM) { secM = peakM; peakM = m; peak = p; }
    else if (m > secM) secM = m;
  }
  const others = (sumAll - peakM) / 7;
  const excess = peakM - others;
  const net = netSums[off + peak]! / Math.max(1, counts[off + peak]!);
  let netSec = -Infinity;
  for (let p = 0; p < 8; p += 1) if (p !== peak) netSec = Math.max(netSec, netSums[off + p]! / Math.max(1, counts[off + p]!));
  const adj = peakM - 0.5 * (ms[(peak + 7) & 7]! + ms[(peak + 1) & 7]!);
  const uniq = enough && excess > 0 && net > 0 && adj >= MIN_ADJ_FRAC * excess
    ? Math.min((peakM - secM) / excess, (net - netSec) / net) : 0;
  return [peak, (peakM + 0.5) / (others + 0.5), excess, net, others, uniq, enough];
}

/**
 * Shared 8-px span scanner for both axes (`lum < 0` marks non-opaque pixels): skips completely flat
 * or fully transparent 8-px spans (`max - min < 0.5` across the 11-px stencil) equally across all 8
 * phases so constant studio backdrops never bias phases or dilute Q10–Q50 strength.
 */
function scanSpan8(
  lum: Float32Array, s0: number, s1: number, phaseBase: number,
  S: Float64Array, N: Float64Array, C: Uint32Array, cellOff: number,
): void {
  if (s1 - s0 === 8) {
    let mn = lum[s0 - 2]!; let mx = mn;
    for (let i = s0 - 1; i <= s1; i += 1) { const v = lum[i]!; if (v < mn) mn = v; else if (v > mx) mx = v; }
    if (mx - mn < 0.5) return;
  }
  for (let i = s0; i < s1; i += 1) {
    const a = lum[i - 2]!; const b = lum[i - 1]!; const c = lum[i]!; const d = lum[i + 1]!;
    if (a < 0 || b < 0 || c < 0 || d < 0) continue;
    const d0 = Math.abs(c - b); const dl = Math.abs(b - a); const dr = Math.abs(d - c);
    if (d0 >= STRUCTURE_STEP || dl >= STRUCTURE_STEP || dr >= STRUCTURE_STEP) continue;
    const ci = cellOff + ((phaseBase + i) & 7);
    S[ci]! += d0; N[ci]! += d0 - 0.5 * (dl + dr); C[ci]! += 1;
  }
}

function scanGridRegion(
  img: RgbaImage, rx0: number, ry0: number, rx1: number, ry1: number, cols: number, rows: number, strideBlocks: number,
): CellGrid {
  const { width, height, data } = img;
  const rw = rx1 - rx0; const rh = ry1 - ry0;
  const cw = Math.max(8, Math.floor(rw / cols) & ~7);
  const ch = Math.max(8, Math.floor(rh / rows) & ~7);
  const total = cols * rows;
  const cS = [new Float64Array(total * 8), new Float64Array(total * 8)] as const;
  const cN = [new Float64Array(total * 8), new Float64Array(total * 8)] as const;
  const cC = [new Uint32Array(total * 8), new Uint32Array(total * 8)] as const;
  const lumRows = Array.from({ length: 11 }, () => new Float32Array(rw));
  const rs = width * 4;
  const vLum = new Float32Array(11);
  const hxStart = Math.max(2, Math.max(2, rx0) - rx0);
  const hxEnd = Math.min(rw - 1, Math.min(width - 1, rx1) - rx0);

  for (let br = ry0 >> 3; br < ((ry1 + 7) >> 3); br += strideBlocks) {
    const yBase = br * 8;
    const yStart = Math.max(ry0, yBase); const yEnd = Math.min(ry1, yBase + 8);
    if (yEnd <= yStart) continue;
    for (let k = 0; k < 11; k += 1) {
      const yy = yBase - 2 + k;
      if (yy < 0 || yy >= height) continue;
      const lum = lumRows[k]!; const base = yy * rs + rx0 * 4;
      for (let lx = 0; lx < rw; lx += 1) { const at = base + lx * 4; lum[lx] = data[at + 3] === 255 ? lumaAt(data, at) : -1; }
    }
    const rc = Math.min(rows - 1, ((yStart - ry0) / ch) | 0);
    for (let yy = yStart; yy < yEnd; yy += 1) {
      const lum = lumRows[yy - yBase + 2]!;
      for (let bx = ((rx0 + hxStart) & ~7) - rx0; bx < hxEnd; bx += 8) {
        const s0 = Math.max(hxStart, bx); const s1 = Math.min(hxEnd, bx + 8);
        if (s1 > s0) scanSpan8(lum, s0, s1, rx0, cS[0], cN[0], cC[0], (rc * cols + Math.min(cols - 1, (s0 / cw) | 0)) * 8);
      }
    }
    const vy0 = Math.max(2, yStart); const vy1 = Math.min(height - 1, yEnd);
    if (vy1 <= vy0) continue;
    const k0 = vy0 - yBase + 2; const k1 = vy1 - yBase + 2;
    for (let lx = 0; lx < rw; lx += 1) {
      for (let k = k0 - 2; k <= k1; k += 1) vLum[k] = lumRows[k]![lx]!;
      scanSpan8(vLum, k0, k1, yBase - 2, cS[1], cN[1], cC[1], (rc * cols + Math.min(cols - 1, (lx / cw) | 0)) * 8);
    }
  }

  const wholeMin = Math.min(MIN_PHASE_SAMPLES, Math.max(16, Math.floor((rw * rh) / (128 * strideBlocks))));
  const cellMin = Math.min(32, Math.max(8, Math.floor((rw * rh) / Math.max(1, total * strideBlocks * 256))));
  const whole: AxisStats[] = []; const cells: AxisStats[][] = [[], []];
  for (let a = 0; a < 2; a += 1) {
    const wS = new Float64Array(8); const wN = new Float64Array(8); const wC = new Uint32Array(8);
    for (let i = 0; i < total; i += 1) {
      const off = i * 8;
      for (let p = 0; p < 8; p += 1) { wS[p]! += cS[a]![off + p]!; wN[p]! += cN[a]![off + p]!; wC[p]! += cC[a]![off + p]!; }
      cells[a]!.push(evalAxis(cS[a]!, cN[a]!, cC[a]!, off, cellMin));
    }
    whole.push(evalAxis(wS, wN, wC, 0, wholeMin));
  }
  return [cols, rows, rx0, ry0, rx1, ry1, cw, ch, whole[0]!, whole[1]!, cells[0]!, cells[1]!];
}

const rgbNear = (d: Uint8ClampedArray, a: number, b: number, t: number) =>
  Math.abs(d[a]! - d[b]!) <= t && Math.abs(d[a + 1]! - d[b + 1]!) <= t && Math.abs(d[a + 2]! - d[b + 2]!) <= t;

/** Rejects regular periodic 8-px/16-px patterns (lags 8..32 in RGB) and flat low-palette tile graphics. */
function isRegularPeriodicPattern(
  img: RgbaImage, phaseX: number, phaseY: number, x0: number, y0: number, x1: number, y1: number, period: 8 | 16 = 8,
): boolean {
  const { width, data } = img;
  const rw = x1 - x0; const rh = y1 - y0;
  if (rw < 32 || rh < 32) return false;
  const rs = width * 4; const mask = period - 1;
  const lags = period === 16 ? [16, 32] : [8, 16, 24, 32];
  const align = (v: number, ph: number) => v + ((ph - (v & mask) + period) & mask);

  const axisRep = (p0Raw: number, p1: number, s0: number, s1: number, ph: number, pStep: number, sStep: number): boolean => {
    const first = align(Math.max(1, p0Raw), ph);
    const pStride = Math.max(1, Math.floor((p1 - p0Raw - 18) / 256)) * period;
    const sStride = Math.max(1, Math.floor((s1 - s0) / 48));
    const act = new Uint32Array(lags.length); const hit = new Uint32Array(lags.length);
    for (let s = s0; s < s1; s += sStride) {
      for (let p = first; p < p1 - period; p += pStride) {
        const at = p * pStep + s * sStep;
        if ((data[at + 3]! & data[at - pStep + 3]!) !== 255 || rgbNear(data, at, at - pStep, 1)) continue;
        for (let i = 0; i < lags.length; i += 1) {
          const lag = lags[i]!;
          if (p + lag < p1) {
            act[i]! += 1;
            if (rgbNear(data, at, at + lag * pStep, 2) && rgbNear(data, at - pStep, at + (lag - 1) * pStep, 2)) hit[i]! += 1;
          }
        }
      }
    }
    return lags.some((_, i) => act[i]! >= 24 && hit[i]! / act[i]! >= 0.72);
  };
  if (axisRep(x0, x1, y0, y1, phaseX, 4, rs) && axisRep(y0, y1, x0, x1, phaseY, rs, 4)) return true;

  if (rw >= 128 && rh >= 128) {
    const sx = Math.max(period, (rw >> 5) & ~mask); const sy = Math.max(period, (rh >> 5) & ~mask);
    const colors = new Set<number>(); let total = 0; let flat = 0;
    for (let y = align(y0, phaseY) + 2; y + 2 < y1; y += sy) {
      for (let x = align(x0, phaseX) + 2; x + 2 < x1; x += sx) {
        const at = y * rs + x * 4;
        if (data[at + 3] !== 255) continue;
        total += 1;
        if (rgbNear(data, at, at + 4, 1) && rgbNear(data, at, at + rs, 1)) flat += 1;
        if (colors.size <= 9) colors.add(((data[at]! >> 1) << 14) | ((data[at + 1]! >> 1) << 7) | (data[at + 2]! >> 1));
      }
    }
    if (total >= 32 && flat / total >= 0.96 && colors.size <= 8) return true;
  }
  return false;
}

function floodCells(cols: number, rows: number, seed: number, match: (i: number) => boolean): number[] {
  const seen = new Uint8Array(cols * rows);
  const q = [seed]; const out: number[] = [];
  seen[seed] = 1;
  while (q.length) {
    const cur = q.pop()!; out.push(cur);
    const cr = Math.floor(cur / cols); const cc = cur % cols;
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        const nr = cr + dr; const nc = cc + dc; const ni = nr * cols + nc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && !seen[ni] && match(ni)) { seen[ni] = 1; q.push(ni); }
      }
    }
  }
  return out;
}

function gridRect(g: CellGrid, ids: readonly number[], pad = 0): readonly [number, number, number, number] {
  const [cols, rows, rx0, ry0, rx1, ry1, cw, ch] = g;
  let c0 = cols; let c1 = 0; let r0 = rows; let r1 = 0;
  for (const i of ids) {
    const r = Math.floor(i / cols); const c = i % cols;
    if (c < c0) c0 = c; if (c > c1) c1 = c;
    if (r < r0) r0 = r; if (r > r1) r1 = r;
  }
  return [
    rx0 + Math.max(0, c0 - pad) * cw,
    ry0 + Math.max(0, r0 - pad) * ch,
    c1 + 1 + pad >= cols ? rx1 : rx0 + (c1 + 1 + pad) * cw,
    r1 + 1 + pad >= rows ? ry1 : ry0 + (r1 + 1 + pad) * ch,
  ];
}

function checkWholeConsensus(
  cols: number, rows: number, wholeH: AxisStats, wholeV: AxisStats, cellsH: readonly AxisStats[], cellsV: readonly AxisStats[],
  minNetFloor = MIN_WHOLE_NET,
): number | null {
  const minNet = Math.min(wholeH[3], wholeV[3]);
  const minRat = Math.min(wholeH[1], wholeV[1]);
  if (Math.min(wholeH[5], wholeV[5]) < MIN_PEAK_GAP || minNet < minNetFloor || Math.min(wholeH[2], wholeV[2]) < MIN_PHASE_EXCESS) return null;
  if (minRat < MIN_PHASE_RATIO && !(minNet >= MIN_TEXTURED_NET && minRat >= MIN_TEXTURED_RATIO)) return null;

  let quiet = 0; let agree = 0; let oneAxis = 0; let cleanSm = 0; let cleanCells = 0;
  const nets: number[] = [];
  const axisOk = (c: AxisStats, pk: number) => c[0] === pk && c[5] >= 0.4 && c[3] >= 0.4 && c[2] >= 0.45 && c[1] >= 1.15;
  for (let i = 0; i < cols * rows; i += 1) {
    const ch = cellsH[i]!; const cv = cellsV[i]!;
    if (!ch[6] || !cv[6]) continue;
    quiet += 1;
    const hOk = axisOk(ch, wholeH[0]); const vOk = axisOk(cv, wholeV[0]);
    if (hOk && vOk) {
      agree += 1; oneAxis += 1; nets.push(Math.min(ch[3], cv[3]));
    } else if (hOk || vOk) {
      oneAxis += 1;
    } else if (Math.max(ch[2], cv[2]) < 0.25) {
      cleanCells += 1;
      if (Math.max(ch[4], cv[4]) < 3 && Math.max(ch[2], cv[2]) < 0.2) cleanSm += 1;
    }
  }
  const studioWhole = quiet >= 4 && cleanCells === 0 && minNet >= 1.5 && minRat >= 1.6 && agree >= Math.max(4, quiet / 4) && oneAxis > quiet * 0.75;
  if (!studioWhole && ((quiet >= 4 && agree <= quiet / 2) || (quiet >= 8 && cleanSm >= quiet * 0.35 && agree < quiet * 0.7))) return null;
  nets.sort((a, b) => a - b);
  return Math.max(minNet, nets.length ? nets[Math.floor((nets.length - 1) * 0.75)]! : minNet);
}

function detectLocalizedPastedRegions(img: RgbaImage, coarse: CellGrid): PhotoJpegRepairRegion[] {
  const g = img.width / coarse[0] > 160 || img.height / coarse[1] > 160
    ? scanGridRegion(img, 0, 0, img.width, img.height,
        Math.min(40, Math.max(coarse[0], Math.round(img.width / 128))),
        Math.min(30, Math.max(coarse[1], Math.round(img.height / 128))),
        Math.max(1, Math.floor((img.width * img.height) / 3_500_000)))
    : coarse;
  const [cols, rows, , , , , , , , , cellsH, cellsV] = g;
  const total = cols * rows;
  if (total < 4) return [];

  const keys = new Int8Array(total).fill(-1);
  for (let i = 0; i < total; i += 1) {
    const ch = cellsH[i]!; const cv = cellsV[i]!;
    if (Math.min(ch[5], cv[5]) >= 0.5 && Math.min(ch[3], cv[3]) >= 0.78
      && Math.min(ch[2], cv[2]) >= 0.85 && Math.min(ch[1], cv[1]) >= 1.25) keys[i] = ch[0] * 8 + cv[0];
  }
  const comps: [number, number[], number][] = [];
  for (let i = 0; i < total; i += 1) {
    const key = keys[i]!;
    if (key < 0) continue;
    const cells = floodCells(cols, rows, i, idx => keys[idx] === key);
    let w = 0;
    for (const idx of cells) { keys[idx] = -1; w += Math.min(cellsH[idx]![3], cellsV[idx]![3]); }
    comps.push([key, cells, w]);
  }
  comps.sort((a, b) => b[2] - a[2]);

  const regions: PhotoJpegRepairRegion[] = [];
  for (const [key, cells] of comps) {
    if (regions.length >= 8) break;
    const pX = key >> 3; const pY = key & 7;
    const [bx0, by0, bx1, by1] = gridRect(g, cells, 1);
    const bCols = Math.max(2, Math.min(32, Math.ceil((bx1 - bx0) / 24)));
    const bRows = Math.max(2, Math.min(32, Math.ceil((by1 - by0) / 24)));
    const sub = scanGridRegion(img, bx0 & ~7, by0 & ~7, Math.min(img.width, (bx1 + 7) & ~7), Math.min(img.height, (by1 + 7) & ~7), bCols, bRows, 1);
    const sH = sub[10]; const sV = sub[11];
    let bestI = -1; let peak = 0;
    const sc = sH.map((ch, i) => {
      const m = ch[6] && sV[i]![6] && ch[0] === pX && sV[i]![0] === pY && Math.min(ch[5], sV[i]![5]) >= 0.35 ? Math.min(ch[3], sV[i]![3]) : 0;
      if (m > peak) { peak = m; bestI = i; }
      return m;
    });
    const thresh = Math.max(0.45, peak * 0.25);
    if (bestI < 0 || peak < thresh) continue;
    const win = floodCells(bCols, bRows, bestI, i => sc[i]! >= thresh);
    if (win.length < (cells.length === 1 ? 8 : 4)) continue;
    const [x0r, y0r, x1r, y1r] = gridRect(sub, win);
    const x0 = Math.max(0, x0r & ~7); const y0 = Math.max(0, y0r & ~7);
    const roi: PhotoJpegRepairRoi = { x0, y0, x1: Math.min(img.width, Math.max(x0 + 16, (x1r + 7) & ~7)), y1: Math.min(img.height, Math.max(y0 + 16, (y1r + 7) & ~7)) };
    const rw = roi.x1 - roi.x0; const rh = roi.y1 - roi.y0;
    if (rw < 96 || rh < 96 || rw * rh < 16_384) continue;
    if (regions.some(e => e.roi.x0 < roi.x1 && roi.x0 < e.roi.x1 && e.roi.y0 < roi.y1 && roi.y0 < e.roi.y1)) continue;
    if (isRegularPeriodicPattern(img, pX, pY, roi.x0, roi.y0, roi.x1, roi.y1)) continue;

    let exX = 0; let exY = 0; let netH = 0; let netV = 0;
    for (const i of win) { exX += sH[i]![2]; exY += sV[i]![2]; netH += sH[i]![3]; netV += sV[i]![3]; }
    const k = win.length;
    const minNet = Math.min(netH, netV) / k;
    if (minNet < MIN_WHOLE_NET || Math.min(exX, exY) / k < MIN_PHASE_EXCESS) continue;
    // Skip mild whole-photo same-phase patches (e.g. textured Q85–88 photos) that are not pasted heavy-JPEG inserts.
    if (coarse[8][0] === pX && coarse[9][0] === pY && Math.min(coarse[8][3], coarse[9][3]) >= 0.5 && minNet < 2.0) continue;
    regions.push(buildRegion(img, pX, pY, exX / k, exY / k, minNet, roi));
  }
  return regions;
}

/** 2×2 box-downsampled centered 16-px-aligned window (<= 1024×1024) for 2×-enlarged JPEG detection. */
function detectEnlarged2xGrid(img: RgbaImage): PhotoJpegRepairPlan | null {
  if (img.width < 128 || img.height < 128) return null;
  const sw = Math.min(2048, img.width) & ~15; const sh = Math.min(2048, img.height) & ~15;
  const sx0 = ((img.width - sw) >> 1) & ~15; const sy0 = ((img.height - sh) >> 1) & ~15;
  const rs = img.width * 4;
  const [g0, g1] = [0, 1].map(off => {
    const w = (sw - off) >> 1; const h = (sh - off) >> 1;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      const r0 = (sy0 + y * 2 + off) * rs + (sx0 + off) * 4;
      for (let x = 0; x < w; x += 1) {
        const a = r0 + x * 8; const b = a + rs; const d = (y * w + x) * 4;
        data[d] = data[d + 1] = data[d + 2] = 0.25 * (lumaAt(img.data, a) + lumaAt(img.data, a + 4) + lumaAt(img.data, b) + lumaAt(img.data, b + 4));
        data[d + 3] = (img.data[a + 3]! & img.data[a + 7]! & img.data[b + 3]! & img.data[b + 7]!) === 255 ? 255 : 0;
      }
    }
    return scanGridRegion({ width: w, height: h, data }, 0, 0, w, h, 6, 4, 1);
  }) as [CellGrid, CellGrid];
  const xOff = g1[8][3] > g0[8][3] ? 1 : 0; const yOff = g1[9][3] > g0[9][3] ? 1 : 0;
  const gx = xOff ? g1 : g0; const gy = yOff ? g1 : g0;
  const net = checkWholeConsensus(6, 4, gx[8], gy[9], gx[10], gy[11], 0.72);
  if (net === null) return null;
  const phaseX = (gx[8][0] * 2 + xOff) & 15; const phaseY = (gy[9][0] * 2 + yOff) & 15;
  if (isRegularPeriodicPattern(img, phaseX, phaseY, 0, 0, img.width, img.height, 16)) return null;
  return { ...buildRegion(img, phaseX, phaseY, gx[8][2], gy[9][2], net, { x0: 0, y0: 0, x1: img.width, y1: img.height }), period: 16, regions: null };
}

function edgeDistance(planes: Planes, plane: Float32Array, threshold: number, cap: number): Uint8Array {
  const [width, height, , , , op] = planes;
  const dist = new Uint8Array(width * height).fill(cap + 1);
  for (let yy = 0; yy < height; yy += 1) {
    const row = yy * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (!op[i]) continue;
      const v = plane[i]!; let step = 0;
      const nb = (j: number) => { if (op[j]) step = Math.max(step, Math.abs(v - plane[j]!)); };
      if (x > 0) nb(i - 1); if (x + 1 < width) nb(i + 1);
      if (yy > 0) nb(i - width); if (yy + 1 < height) nb(i + width);
      if (step >= threshold) dist[i] = 0;
    }
  }
  for (const dir of [1, -1] as const) {
    for (let yy = dir > 0 ? 0 : height - 1; yy >= 0 && yy < height; yy += dir) {
      const row = yy * width; const ny = yy - dir;
      for (let x = dir > 0 ? 0 : width - 1; x >= 0 && x < width; x += dir) {
        const i = row + x; let best = dist[i]!;
        if (x - dir >= 0 && x - dir < width) best = Math.min(best, dist[i - dir]! + 1);
        if (ny >= 0 && ny < height) {
          const prev = ny * width + x;
          best = Math.min(best, dist[prev]! + 1);
          if (x > 0) best = Math.min(best, dist[prev - 1]! + 1);
          if (x + 1 < width) best = Math.min(best, dist[prev + 1]! + 1);
        }
        dist[i] = best;
      }
    }
  }
  return dist;
}

function measureRingingAndBleed(img: RgbaImage, roi: PhotoJpegRepairRoi): readonly [number, boolean] {
  const { x0, y0, x1, y1 } = roi;
  const rw = x1 - x0; const rh = y1 - y0;
  const full = rw * rh <= FULL_MEASURE_MAX_PIXELS;
  const w = full ? rw : Math.min(SAMPLE_WINDOW_EDGE, rw);
  const h = full ? rh : Math.min(SAMPLE_WINDOW_EDGE, rh);
  const seen = new Set<number>();
  let halo = 0; let haloN = 0; let flat = 0; let flatN = 0;
  let bleedOn = 0; let bleedOff = 0; let bleedN = 0;
  for (const [fx, fy] of (full ? [[0, 0]] : [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) as readonly (readonly [number, number])[]) {
    const wx = full ? x0 : Math.max(x0, Math.min(Math.max(x0, (x1 - w) & ~7), Math.floor(x0 + rw * fx - w / 2) & ~7));
    const wy = full ? y0 : Math.max(y0, Math.min(Math.max(y0, (y1 - h) & ~7), Math.floor(y0 + rh * fy - h / 2) & ~7));
    const sk = wx * 65536 + wy;
    if (seen.has(sk)) continue;
    seen.add(sk);
    const planes = toPlanesRegion(img, wx, wy, w, h);
    const [pw, ph, y, cb, cr, op] = planes;
    const strong = edgeDistance(planes, y, STRONG_EDGE, RING_BAND + 2);
    for (let yy = 1; yy < ph - 1; yy += 1) {
      for (let i = yy * pw + 1, end = yy * pw + pw - 1; i < end; i += 1) {
        const d = strong[i]!;
        if (d < 2 || !(op[i]! & op[i - 1]! & op[i + 1]! & op[i - pw]! & op[i + pw]!)) continue;
        const lap = Math.abs(4 * y[i]! - y[i - 1]! - y[i + 1]! - y[i - pw]! - y[i + pw]!);
        if (d <= RING_BAND) { halo += lap; haloN += 1; } else { flat += lap; flatN += 1; }
      }
    }
    const edges = edgeDistance(planes, y, LUMA_EDGE, BLEED_BAND);
    for (let yy = 0; yy < ph; yy += 1) {
      const row = yy * pw;
      for (let x = 0; x < pw; x += 1) {
        const i = row + x; const e = edges[i]!;
        if (!op[i] || e > BLEED_BAND) continue;
        const b = cb[i]!; const r = cr[i]!; let g = 0;
        const nb = (j: number) => { if (op[j]) g = Math.max(g, Math.abs(b - cb[j]!), Math.abs(r - cr[j]!)); };
        if (x > 0) nb(i - 1); if (x + 1 < pw) nb(i + 1);
        if (yy > 0) nb(i - pw); if (yy + 1 < ph) nb(i + pw);
        if (g >= CHROMA_STEP) { bleedN += 1; if (e === 0) bleedOn += g; else bleedOff += g; }
      }
    }
  }
  const rRatio = haloN >= 32 && flatN >= 32 ? (halo / haloN + 1) / (flat / flatN + 1) : 1;
  return [rRatio >= MIN_RINGING ? rRatio : 0, bleedN >= MIN_BLEED_SAMPLES && bleedOn + bleedOff > 0 && bleedOff / (bleedOn + bleedOff) >= MIN_BLEED];
}

function buildRegion(
  img: RgbaImage, phaseX: number, phaseY: number, excessX: number, excessY: number, net: number, roi: PhotoJpegRepairRoi,
): PhotoJpegRepairRegion {
  const strength = net >= FULL_STRENGTH_NET ? 1 : Math.max(0.15, Math.min(1, (net - 0.5) / (FULL_STRENGTH_NET - 0.5)));
  const [ringing, bleedRepair] = strength >= 0.95 ? measureRingingAndBleed(img, roi) : [0, false];
  return { phaseX, phaseY, excessX, excessY, strength, ringing, bleedRepair, roi };
}

/**
 * Measures whole-photo and per-place (at least 24 places on normal photos) JPEG block damage
 * across all eight offsets (plus a 16-px fallback for 2×-enlarged JPEGs). Returns `null` on clean
 * photos and regular periodic/flat tile patterns, and localizes pasted JPEG regions.
 */
export function measurePhotoJpegRepair(img: RgbaImage): PhotoJpegRepairPlan | null {
  const { width: w, height: h } = img;
  if (w < 16 || h < 16) return null;
  const [cols, rows] = w >= 1024 && h >= 1024 ? [8, 8] : w >= 384 && h >= 384 ? [6, 6]
    : w >= 192 && h >= 128 ? [6, 4] : w >= 128 && h >= 192 ? [4, 6] : [Math.max(1, Math.min(6, w >> 5)), Math.max(1, Math.min(6, h >> 5))];
  const grid = scanGridRegion(img, 0, 0, w, h, cols, rows, Math.max(1, Math.floor((w * h) / AXIS_SCAN_MAX_PIXELS)));

  const wholeNet = checkWholeConsensus(cols, rows, grid[8], grid[9], grid[10], grid[11]);
  if (wholeNet !== null) {
    return isRegularPeriodicPattern(img, grid[8][0], grid[9][0], 0, 0, w, h, 8)
      ? null
      : { ...buildRegion(img, grid[8][0], grid[9][0], grid[8][2], grid[9][2], wholeNet, { x0: 0, y0: 0, x1: w, y1: h }), period: 8, regions: null };
  }
  const regions = detectLocalizedPastedRegions(img, grid);
  return regions.length ? combineRegions(regions) : detectEnlarged2xGrid(img);
}

function deblockAxis(
  planes: Planes, phase: number, excess: number, strength: number, userScale: number, period: 8 | 16, origin: number, horiz: boolean,
): void {
  const [width, height, py, pcb, pcr, op] = planes;
  const step = horiz ? 1 : width; const length = horiz ? width : height;
  const lines = horiz ? height : width; const lineStep = horiz ? width : 1;
  const fullDefault = strength >= 0.999 && Math.abs(userScale - 1) < 1e-3;
  const maxStep = fullDefault
    ? Math.min(STRUCTURE_STEP, Math.max(6, 8 * excess))
    : Math.min(STRUCTURE_STEP, Math.max(3, 6 * excess * Math.min(1.5, Math.max(0.5, userScale))));
  const flat = Math.max(1.5, maxStep / 4);
  const gain = fullDefault ? 1 : Math.max(0, Math.min(1, strength * userScale));
  if (gain <= 0) return;

  const localPhase = ((phase - origin) % period + period) % period;
  const values = new Float32Array(8);
  for (let line = 0; line < lines; line += 1) {
    const base = line * lineStep;
    for (let t = localPhase < 4 ? localPhase + period : localPhase; t + 4 <= length; t += period) {
      const first = base + (t - 4) * step;
      let usable = true;
      for (let k = 0; k < 8 && usable; k += 1) usable = op[first + k * step] === 1;
      if (!usable) continue;
      for (const plane of [py, pcb, pcr]) {
        for (let k = 0; k < 8; k += 1) values[k] = plane[first + k * step]!;
        const d = period === 16 ? 0.5 * (values[4]! + values[5]! - values[2]! - values[3]!) : values[4]! - values[3]!;
        if (Math.abs(d) >= maxStep || Math.abs(d) < 0.75) continue;
        let inner = 0;
        for (let k = 0; k < 7; k += 1) {
          if (k !== 3 && !(period === 16 && (k === 2 || k === 4))) inner = Math.max(inner, Math.abs(values[k + 1]! - values[k]!));
        }
        if (inner > flat || inner >= Math.abs(d)) continue;
        const scaled = d * gain;
        for (let k = 0; k < 8; k += 1) plane[first + k * step] = values[k]! + scaled * (k < 4 ? (k + 0.5) / 8 : -(7.5 - k) / 8);
      }
    }
  }
}

function bilateralEdgePass(
  planes: Planes, edgeThresh: number, band: number, radius: number, inv: number, isDering: boolean,
): void {
  const [width, height, y, cb, cr, op] = planes;
  const dist = edgeDistance(planes, y, edgeThresh, band);
  const pad = isDering ? 2 : 0;
  const updates: number[] = []; const values: number[] = [];
  for (let yy = pad; yy < height - pad; yy += 1) {
    for (let x = pad; x < width - pad; x += 1) {
      const i = yy * width + x; const d = dist[i]!;
      if (!op[i] || d > band || (isDering && d === 0)) continue;
      let farW = 0; let wsum = 0; let ys = 0; let bs = 0; let rs = 0;
      for (let dy = -radius; dy <= radius; dy += 1) {
        const sy = yy + dy;
        if (sy < 0 || sy >= height) continue;
        for (let dx = -radius; dx <= radius; dx += 1) {
          const sx = x + dx;
          if (sx < 0 || sx >= width) continue;
          const j = sy * width + sx;
          if (!op[j] || (isDering && dist[j] === 0)) continue;
          const diff = y[j]! - y[i]!;
          const range = Math.exp(diff * diff * inv);
          const far = dist[j]! > band;
          const w = isDering ? range : range * (far ? 1 : 0.02);
          if (far) farW += range;
          wsum += w;
          if (isDering) ys += w * y[j]!;
          bs += w * cb[j]!; rs += w * cr[j]!;
        }
      }
      if (isDering ? wsum > 0 : farW >= 1) {
        updates.push(i);
        if (isDering) values.push(ys / wsum, bs / wsum, rs / wsum);
        else values.push(bs / wsum, rs / wsum);
      }
    }
  }
  const stride = isDering ? 3 : 2;
  for (let k = 0; k < updates.length; k += 1) {
    const i = updates[k]!; const o = k * stride;
    if (isDering) { y[i] = values[o]!; cb[i] = values[o + 1]!; cr[i] = values[o + 2]!; }
    else { cb[i] = values[o]!; cr[i] = values[o + 1]!; }
  }
}

const clampByte = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

function repairTile(img: RgbaImage, spec: RepairSpec, period: 8 | 16, originX: number, originY: number, userScale: number): RgbaImage {
  const planes = toPlanesRegion(img, 0, 0, img.width, img.height);
  const [, , py, pcb, pcr, op] = planes;
  const origY = new Float32Array(py); const origCb = new Float32Array(pcb); const origCr = new Float32Array(pcr);
  deblockAxis(planes, spec.phaseX, spec.excessX, spec.strength, userScale, period, originX, true);
  deblockAxis(planes, spec.phaseY, spec.excessY, spec.strength, userScale, period, originY, false);
  if (spec.ringing >= MIN_RINGING) {
    const sigma = Math.min(12, Math.max(3, 2.5 * spec.ringing));
    bilateralEdgePass(planes, STRONG_EDGE, RING_BAND, 2, -1 / (2 * sigma * sigma), true);
  }
  if (spec.bleedRepair) bilateralEdgePass(planes, LUMA_EDGE, BLEED_BAND, BLEED_BAND + 2, -1 / 72, false);

  const data = new Uint8ClampedArray(img.data);
  for (let i = 0, n = img.width * img.height; i < n; i += 1) {
    if (!op[i]) continue;
    const yv = py[i]!; const cbv = pcb[i]!; const crv = pcr[i]!;
    if (Math.abs(yv - origY[i]!) < 1e-3 && Math.abs(cbv - origCb[i]!) < 1e-3 && Math.abs(crv - origCr[i]!) < 1e-3) continue;
    const at = i * 4;
    data[at] = clampByte(yv + 1.402 * crv);
    data[at + 1] = clampByte(yv - 0.344136 * cbv - 0.714136 * crv);
    data[at + 2] = clampByte(yv + 1.772 * cbv);
  }
  return { width: img.width, height: img.height, data };
}

function repairBoxInto(
  img: RgbaImage, dst: Uint8ClampedArray, ix0: number, iy0: number, ix1: number, iy1: number,
  spec: RepairSpec, period: 8 | 16, originX: number, originY: number, userScale: number,
): void {
  for (let ty = iy0; ty < iy1; ty += REPAIR_TILE) {
    for (let tx = ix0; tx < ix1; tx += REPAIR_TILE) {
      const tx1 = Math.min(ix1, tx + REPAIR_TILE); const ty1 = Math.min(iy1, ty + REPAIR_TILE);
      const wx0 = Math.max(0, tx - JPEG_REPAIR_HALO_PX) & ~7;
      const wy0 = Math.max(0, ty - JPEG_REPAIR_HALO_PX) & ~7;
      const tile = sliceRgba(img, wx0, wy0, Math.min(img.width, tx1 + JPEG_REPAIR_HALO_PX) - wx0, Math.min(img.height, ty1 + JPEG_REPAIR_HALO_PX) - wy0);
      const repaired = repairTile(tile, spec, period, originX + wx0, originY + wy0, userScale);
      blitRgba(dst, img.width, repaired.data, tile.width, tx, ty, tx - wx0, ty - wy0, tx1 - tx, ty1 - ty);
    }
  }
}

/**
 * Applies a whole-photo or multi-region measured `PhotoJpegRepairPlan` to `img` (whose top-left
 * corner lies at `(originX, originY)` on an 8-px multiple relative to the full photo). `userScale`
 * scales deblocking gain from the user's strength slider (`h / 32`, default `1`).
 */
export function repairPhotoJpegBlocks(
  img: RgbaImage, plan: PhotoJpegRepairPlan, originX = 0, originY = 0, userScale = 1,
): RgbaImage {
  if (!plan.regions && img.width * img.height <= REPAIR_TILE * REPAIR_TILE) {
    return repairTile(img, plan, plan.period, originX, originY, userScale);
  }
  let data: Uint8ClampedArray | null = null;
  for (const r of plan.regions ?? [{ ...plan, roi: { x0: originX, y0: originY, x1: originX + img.width, y1: originY + img.height } }]) {
    const ix0 = Math.max(0, r.roi.x0 - originX); const iy0 = Math.max(0, r.roi.y0 - originY);
    const ix1 = Math.min(img.width, r.roi.x1 - originX); const iy1 = Math.min(img.height, r.roi.y1 - originY);
    if (ix1 <= ix0 || iy1 <= iy0) continue;
    data ??= new Uint8ClampedArray(img.data);
    repairBoxInto(img, data, ix0, iy0, ix1, iy1, r, plan.regions ? 8 : plan.period, originX, originY, userScale);
  }
  return data ? { width: img.width, height: img.height, data } : img;
}
