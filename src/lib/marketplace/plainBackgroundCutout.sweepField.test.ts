import { describe, expect, it } from 'vitest';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import {
  estimateStudioSweepField, resetStudioSweepMemoryForTests, type StudioSweepField, type StudioSweepFieldOptions,
} from './plainBackgroundCutout';

// ---------------------------------------------------------------------------------------------------------------
// Reference: the studio sweep fit exactly as it was before the e-sweepfield2 speed-up (plainBackgroundCutout.ts at
// f886e38c88), without the memo. The fast fit must answer byte for byte the same.
// ---------------------------------------------------------------------------------------------------------------
function refSample(field: StudioSweepField, x: number, y: number, out: Float64Array): void {
  const x0 = field.x0T[x]!, x1 = field.x1T[x]!, fx = field.fxT[x]!;
  const y0 = field.y0T[y]!, y1 = field.y1T[y]!, fy = field.fyT[y]!;
  const gw = field.gw, grid = field.grid;
  const i00 = (y0 * gw + x0) * 3, i01 = (y0 * gw + x1) * 3, i10 = (y1 * gw + x0) * 3, i11 = (y1 * gw + x1) * 3;
  for (let c = 0; c < 3; c += 1) {
    out[c] = (grid[i00 + c]! * (1 - fx) + grid[i01 + c]! * fx) * (1 - fy)
      + (grid[i10 + c]! * (1 - fx) + grid[i11 + c]! * fx) * fy;
  }
}
const MID_TONE_SWEEP_MIN_LUMINANCE = 0.1;
/** Widest channel spread of a tinted sweep border (kraft #c8a882 spreads 70). */
const MID_TONE_SWEEP_MAX_CHROMA = 96;

/** Linear relative luminance of an sRGB colour (0-255 channels). */
function sweepLinearLuminance(rgb: ArrayLike<number>): number {
  const lin = (v: number) => { const c = Math.max(0, Math.min(255, v)) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(rgb[0]!) + 0.7152 * lin(rgb[1]!) + 0.0722 * lin(rgb[2]!);
}

function midToneSweepBorder(rgb: readonly [number, number, number], chroma: number): boolean {
  return chroma <= MID_TONE_SWEEP_MAX_CHROMA && sweepLinearLuminance(rgb) >= MID_TONE_SWEEP_MIN_LUMINANCE;
}

/**
 * Fits a smooth harmonic illumination field to a pale studio sweep whose lighting falloff
 * exceeds constant-border thresholds while staying locally smooth along the frame perimeter.
 */
function refEstimate(source: PixelBuffer, options?: StudioSweepFieldOptions): StudioSweepField | null {
  const { width, height, data: rgba } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 160 || height < 160 || rgba.length !== width * height * 4) {
    return null;
  }
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return null;

  // The frame's outline clockwise from the top-left corner (width and height are at least 160 here).
  const ring = new Int32Array(2 * width + 2 * (height - 2));
  let at = 0;
  for (let x = 0; x < width; x += 1) ring[at++] = x;
  for (let y = 1; y < height - 1; y += 1) ring[at++] = y * width + width - 1;
  for (let x = width - 1; x >= 0; x -= 1) ring[at++] = (height - 1) * width + x;
  for (let y = height - 2; y >= 1; y -= 1) ring[at++] = y * width;
  const m = ring.length;
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let k = 0; k < m; k += 1) {
    const p = ring[k]! * 4;
    hist[0]![rgba[p]!] += 1; hist[1]![rgba[p + 1]!] += 1; hist[2]![rgba[p + 2]!] += 1;
  }
  const borderRgb = hist.map(ch => {
    let sum = 0;
    for (let v = 0; v < 256; v += 1) { sum += ch[v]!; if (sum >= m / 2) return v; }
    return 255;
  }) as [number, number, number];
  const borderChroma = Math.max(...borderRgb) - Math.min(...borderRgb);
  if (options?.profile === 'mid-tone' ? !midToneSweepBorder(borderRgb, borderChroma)
    : Math.min(...borderRgb) < 150 || borderChroma > 34) return null;

  return refFit(width, height, rgba, ring, borderRgb, borderChroma);
}
type SweepGrid = Pick<StudioSweepField, 'width' | 'height' | 'gw' | 'grid' | 'x0T' | 'x1T' | 'fxT' | 'y0T' | 'y1T' | 'fyT'>;

/**
 * Sets `out[i] = 1` where every channel is within `threshold` of the sweep. The sample is
 * `sampleStudioSweepAt`'s expression inlined with its operands in the same order, so it is bit-identical.
 */
function refMarkNearSweep(field: SweepGrid, rgba: Uint8Array | Uint8ClampedArray, threshold: number, out: Uint8Array): void {
  const { width, height, gw, grid, x0T, x1T, fxT, y0T, y1T, fyT } = field;
  for (let y = 0; y < height; y += 1) {
    const r0 = y0T[y]! * gw, r1 = y1T[y]! * gw, fy = fyT[y]!, gy = 1 - fy;
    for (let x = 0, i = y * width; x < width; x += 1, i += 1) {
      const x0 = x0T[x]!, x1 = x1T[x]!, fx = fxT[x]!, gx = 1 - fx;
      const i00 = (r0 + x0) * 3, i01 = (r0 + x1) * 3, i10 = (r1 + x0) * 3, i11 = (r1 + x1) * 3, p = i * 4;
      const s0 = (grid[i00]! * gx + grid[i01]! * fx) * gy + (grid[i10]! * gx + grid[i11]! * fx) * fy;
      const s1 = (grid[i00 + 1]! * gx + grid[i01 + 1]! * fx) * gy + (grid[i10 + 1]! * gx + grid[i11 + 1]! * fx) * fy;
      const s2 = (grid[i00 + 2]! * gx + grid[i01 + 2]! * fx) * gy + (grid[i10 + 2]! * gx + grid[i11 + 2]! * fx) * fy;
      const diff = Math.max(Math.abs(rgba[p]! - s0), Math.abs(rgba[p + 1]! - s1), Math.abs(rgba[p + 2]! - s2));
      if (diff <= threshold) out[i] = 1;
    }
  }
}

/** The fit behind `estimateStudioSweepField`, once the raster is opaque and its border median passed the profile's gate. */
function refFit(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray, ring: Int32Array,
  borderRgb: [number, number, number], borderChroma: number): StudioSweepField | null {
  const n = width * height, m = ring.length;
  const win = Math.max(4, Math.min(32, Math.round(m / 160)));
  const pref = [new Float64Array(2 * m + 1), new Float64Array(2 * m + 1), new Float64Array(2 * m + 1)];
  {
    // One pass over the ring twice round; integer byte sums stay exact in a double.
    const pr = pref[0]!, pg = pref[1]!, pb = pref[2]!;
    let sr = 0, sg = 0, sb = 0;
    for (let k = 0; k < 2 * m; k += 1) {
      const p = ring[k < m ? k : k - m]! * 4;
      sr += rgba[p]!; sg += rgba[p + 1]!; sb += rgba[p + 2]!;
      pr[k + 1] = sr; pg[k + 1] = sg; pb[k + 1] = sb;
    }
  }
  const borderClean = new Uint8Array(m);
  const cleanDevs: number[] = [];
  let cleanBorderCount = 0;
  for (let k = 0; k < m; k += 1) {
    const p = ring[k]! * 4, center = k + m, span = 2 * win + 1;
    let localDiff = 0, globalDiff = 0;
    const pixMax = Math.max(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!), pixMin = Math.min(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!);
    for (let c = 0; c < 3; c += 1) {
      const mean = (pref[c]![center + win + 1]! - pref[c]![center - win]!) / span;
      localDiff = Math.max(localDiff, Math.abs(rgba[p + c]! - mean));
      globalDiff = Math.max(globalDiff, Math.abs(rgba[p + c]! - borderRgb[c]!));
    }
    if (localDiff <= 8 && globalDiff <= 32 && Math.abs((pixMax - pixMin) - borderChroma) <= 12) {
      borderClean[k] = 1;
      cleanBorderCount += 1;
      cleanDevs.push(localDiff);
    }
  }
  if (cleanBorderCount / m < 0.72) return null;
  cleanDevs.sort((a, b) => a - b);
  const localP90 = cleanDevs[Math.floor(cleanDevs.length * 0.9)]!;
  if (localP90 > 6) return null;
  const sweepThreshold = Math.max(10, Math.min(22, Math.round(localP90 * 2 + 8)));

  const gw = Math.min(24, Math.max(4, Math.round(width / 16)));
  const gh = Math.min(24, Math.max(4, Math.round(height / 16)));
  const grid = new Float64Array(gw * gh * 3);
  const fixed = new Uint8Array(gw * gh);
  const cellSamples: number[][][] = Array.from({ length: gw * gh }, () => [[], [], []]);
  const cellTotal = new Uint32Array(gw * gh);
  for (let k = 0; k < m; k += 1) {
    const idx = ring[k]!, x = idx % width, y = (idx - x) / width;
    const cx = Math.min(gw - 1, Math.floor(x * gw / width)), cy = Math.min(gh - 1, Math.floor(y * gh / height));
    const cell = cy * gw + cx;
    cellTotal[cell] += 1;
    if (borderClean[k]) {
      const p = idx * 4;
      cellSamples[cell]![0]!.push(rgba[p]!);
      cellSamples[cell]![1]!.push(rgba[p + 1]!);
      cellSamples[cell]![2]!.push(rgba[p + 2]!);
    }
  }
  for (let cell = 0; cell < gw * gh; cell += 1) {
    const chs = cellSamples[cell]!;
    if (cellTotal[cell]! > 0 && chs[0]!.length >= cellTotal[cell]! * 0.5) {
      for (let c = 0; c < 3; c += 1) {
        chs[c]!.sort((a, b) => a - b);
        grid[cell * 3 + c] = chs[c]![chs[c]!.length >> 1]!;
      }
      fixed[cell] = 1;
    } else {
      for (let c = 0; c < 3; c += 1) grid[cell * 3 + c] = borderRgb[c]!;
    }
  }

  const relax = (iters: number): void => {
    for (let it = 0; it < iters; it += 1) {
      for (let cy = 0; cy < gh; cy += 1) for (let cx = 0; cx < gw; cx += 1) {
        const cell = cy * gw + cx;
        if (fixed[cell]) continue;
        for (let c = 0; c < 3; c += 1) {
          let sum = 0, cnt = 0;
          if (cx > 0) { sum += grid[(cell - 1) * 3 + c]!; cnt += 1; }
          if (cx < gw - 1) { sum += grid[(cell + 1) * 3 + c]!; cnt += 1; }
          if (cy > 0) { sum += grid[(cell - gw) * 3 + c]!; cnt += 1; }
          if (cy < gh - 1) { sum += grid[(cell + gw) * 3 + c]!; cnt += 1; }
          if (cnt) grid[cell * 3 + c] = sum / cnt;
        }
      }
    }
  };
  const smoothGrid = (): void => {
    const tmp = grid.slice();
    for (let cy = 0; cy < gh; cy += 1) for (let cx = 0; cx < gw; cx += 1) {
      const cell = cy * gw + cx;
      const l = cy * gw + Math.max(0, cx - 1), r = cy * gw + Math.min(gw - 1, cx + 1);
      for (let c = 0; c < 3; c += 1) tmp[cell * 3 + c] = 0.25 * grid[l * 3 + c]! + 0.5 * grid[cell * 3 + c]! + 0.25 * grid[r * 3 + c]!;
    }
    for (let cy = 0; cy < gh; cy += 1) for (let cx = 0; cx < gw; cx += 1) {
      const cell = cy * gw + cx;
      const u = Math.max(0, cy - 1) * gw + cx, d = Math.min(gh - 1, cy + 1) * gw + cx;
      for (let c = 0; c < 3; c += 1) grid[cell * 3 + c] = 0.25 * tmp[u * 3 + c]! + 0.5 * tmp[cell * 3 + c]! + 0.25 * tmp[d * 3 + c]!;
    }
  };
  relax(80);
  smoothGrid();

  const x0T = new Int32Array(width), x1T = new Int32Array(width), fxT = new Float64Array(width);
  const y0T = new Int32Array(height), y1T = new Int32Array(height), fyT = new Float64Array(height);
  for (let x = 0; x < width; x += 1) {
    const gx = Math.max(0, Math.min(gw - 1, (x + 0.5) * gw / width - 0.5));
    x0T[x] = Math.floor(gx); x1T[x] = Math.min(gw - 1, x0T[x]! + 1); fxT[x] = gx - x0T[x]!;
  }
  for (let y = 0; y < height; y += 1) {
    const gy = Math.max(0, Math.min(gh - 1, (y + 0.5) * gh / height - 0.5));
    y0T[y] = Math.floor(gy); y1T[y] = Math.min(gh - 1, y0T[y]! + 1); fyT[y] = gy - y0T[y]!;
  }
  const fieldBase: Omit<StudioSweepField, 'fieldRms' | 'noiseSigma' | 'cleanSweep' | 'sweepShadow'> = {
    width, height, borderRgb, sweepThreshold, gw, gh, grid, x0T, x1T, fxT, y0T, y1T, fyT,
  };
  const bPix = new Float64Array(3);
  const sweepCand = new Uint8Array(n);
  refMarkNearSweep(fieldBase, rgba, sweepThreshold, sweepCand);
  const extSweep = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seedSweep = (i: number): void => { if (sweepCand[i] && !extSweep[i]) { extSweep[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x += 1) { seedSweep(x); seedSweep((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { seedSweep(y * width); seedSweep(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    if (x > 0) seedSweep(i - 1); if (x < width - 1) seedSweep(i + 1);
    if (i >= width) seedSweep(i - width); if (i < n - width) seedSweep(i + width);
  }
  if (tail < n * 0.12) return null;

  fixed.fill(0);
  const cellStride = Math.max(1, Math.floor(Math.max(width / gw, height / gh) / 16));
  const minCellSamples = Math.max(4, Math.min(12, Math.floor((width / gw) * (height / gh) * 0.1)));
  for (let cy = 0; cy < gh; cy += 1) for (let cx = 0; cx < gw; cx += 1) {
    const x0 = Math.floor(cx * width / gw), x1 = Math.floor((cx + 1) * width / gw);
    const y0 = Math.floor(cy * height / gh), y1 = Math.floor((cy + 1) * height / gh);
    const rs: number[] = [], gs: number[] = [], bs: number[] = [];
    for (let y = y0; y < y1; y += cellStride) for (let x = x0; x < x1; x += cellStride) {
      const i = y * width + x;
      if (!extSweep[i]) continue;
      if (x >= 2 && !extSweep[i - 2]) continue;
      if (x < width - 2 && !extSweep[i + 2]) continue;
      if (y >= 2 && !extSweep[i - 2 * width]) continue;
      if (y < height - 2 && !extSweep[i + 2 * width]) continue;
      const p = i * 4;
      rs.push(rgba[p]!); gs.push(rgba[p + 1]!); bs.push(rgba[p + 2]!);
    }
    if (rs.length >= minCellSamples) {
      rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
      const q = Math.min(rs.length - 1, Math.floor(rs.length * 0.6)), cell = cy * gw + cx;
      grid[cell * 3] = rs[q]!; grid[cell * 3 + 1] = gs[q]!; grid[cell * 3 + 2] = bs[q]!;
      fixed[cell] = 1;
    }
  }
  if (!fixed.some(v => v === 1)) return null;
  relax(80);
  smoothGrid();
  smoothGrid();

  let sqSum = 0, sCount = 0;
  const devs: number[] = [];
  const checkStride = Math.max(1, Math.floor(n / 32768));
  for (let i = 0; i < n; i += checkStride) {
    if (!extSweep[i]) continue;
    const x = i % width, y = (i - x) / width, p = i * 4;
    refSample(fieldBase as StudioSweepField, x, y, bPix);
    let maxD = 0;
    for (let c = 0; c < 3; c += 1) {
      const d = rgba[p + c]! - bPix[c]!;
      sqSum += d * d;
      maxD = Math.max(maxD, Math.abs(d));
    }
    devs.push(maxD);
    sCount += 1;
  }
  if (sCount < 16) return null;
  const fieldRms = Math.sqrt(sqSum / (sCount * 3));
  if (fieldRms > 4.5) return null;
  devs.sort((a, b) => a - b);
  const noiseSigma = devs[Math.floor(devs.length * 0.85)]!;

  const matchSweep = new Uint8Array(n);
  refMarkNearSweep(fieldBase, rgba, sweepThreshold, matchSweep);
  const cleanSweep = new Uint8Array(n);
  head = 0; tail = 0;
  const seedClean = (i: number): void => { if (matchSweep[i] && !cleanSweep[i]) { cleanSweep[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x += 1) { seedClean(x); seedClean((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { seedClean(y * width); seedClean(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    if (x > 0) seedClean(i - 1); if (x < width - 1) seedClean(i + 1);
    if (i >= width) seedClean(i - width); if (i < n - width) seedClean(i + width);
  }

  const sweepShadow = cleanSweep.slice();
  head = 0; tail = 0;
  for (let i = 0; i < n; i += 1) if (cleanSweep[i]) queue[tail++] = i;
  // Grows the shadow into neighbour j (column jx) when it reads as an even darkening of the sweep.
  const growShadow = (j: number, jx: number): void => {
    if (sweepShadow[j]) return;
    const jy = (j - jx) / width, p = j * 4;
    refSample(fieldBase as StudioSweepField, jx, jy, bPix);
    let rMin = Infinity, rMax = -Infinity;
    for (let c = 0; c < 3; c += 1) {
      const ratio = rgba[p + c]! / Math.max(1, bPix[c]!);
      rMin = Math.min(rMin, ratio); rMax = Math.max(rMax, ratio);
    }
    if (rMax <= 1.02 && rMin >= 0.45 && rMax - rMin <= 0.055) {
      sweepShadow[j] = 1;
      queue[tail++] = j;
    }
  };
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    // Left, right, up, down, as before.
    if (x > 0) growShadow(i - 1, x - 1);
    if (x < width - 1) growShadow(i + 1, x + 1);
    if (i >= width) growShadow(i - width, x);
    if (i < n - width) growShadow(i + width, x);
  }

  return { ...fieldBase, fieldRms, noiseSigma, cleanSweep, sweepShadow };
}

// ---------------------------------------------------------------------------------------------------------------
// Synthetic scenes: a pale sweep with falloff and noise, a product with a label, a soft floor shadow, and on
// captioned scenes dark caption glyphs on the sweep below the product (the found-caption path's raster).
// ---------------------------------------------------------------------------------------------------------------
type Scene = 'plain' | 'captioned' | 'tinted-captioned';

function scene(kind: Scene, width: number, height: number, seed: number): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  const rand = (): number => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  const tint = kind === 'tinted-captioned' ? [1, 0.93, 0.8] : [1, 0.99, 0.97];
  const left = Math.round(width * 0.35), right = Math.round(width * 0.65), top = Math.round(height * 0.18), bottom = Math.round(height * 0.72);
  const capTop = Math.round(height * 0.84), capBottom = Math.round(height * 0.9);
  const capLeft = Math.round(width * 0.2), capRight = Math.round(width * 0.8), glyph = Math.max(3, Math.round(width / 160));
  for (let y = 0; y < height; y += 1) {
    const t = y / (height - 1), v = (kind === 'tinted-captioned' ? 214 : 246) - 22 * t * t;
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4, e = (rand() - 0.5) * 2;
      let r: number, g: number, b: number;
      if (x >= left && x < right && y >= top && y < bottom) {
        const label = y > top + (bottom - top) * 0.4 && y < top + (bottom - top) * 0.7;
        r = label ? 190 : 60; g = label ? 40 : 90; b = label ? 50 : 140;
      } else if (kind !== 'plain' && y >= capTop && y < capBottom && x >= capLeft && x < capRight
        && Math.floor((x - capLeft) / glyph) % 3 !== 2 && (Math.floor((x - capLeft) / (glyph * 3)) + Math.floor((y - capTop) / glyph)) % 2 === 0) {
        r = 30; g = 30; b = 34;
      } else {
        const dy = (y - bottom) / (height * 0.06), dx = Math.max(0, Math.abs(x - (left + right) / 2) - (right - left) / 2) / (width * 0.05);
        const shade = y >= bottom ? 1 - 0.25 * Math.exp(-(dx * dx + dy * dy)) : 1;
        r = v * tint[0]! * shade; g = v * tint[1]! * shade; b = v * tint[2]! * shade;
      }
      data[p] = r + e; data[p + 1] = g + e; data[p + 2] = b + e; data[p + 3] = 255;
    }
  }
  // Even seeds hand the fit a plain byte array, as decoded rasters do; odd seeds a clamped one, as canvases do.
  return { width, height, data: seed % 2 === 0 ? new Uint8Array(data.buffer) : data };
}

function bytes(a: ArrayBufferView): Buffer { return Buffer.from(a.buffer, a.byteOffset, a.byteLength); }

/** Bit-for-bit field equality: every scalar with Object.is, every typed array by its bytes. */
function expectSameField(actual: StudioSweepField | null, expected: StudioSweepField | null): void {
  if (!expected || !actual) { expect(actual).toBe(expected); return; }
  expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort());
  for (const key of Object.keys(expected) as (keyof StudioSweepField)[]) {
    const a = actual[key], e = expected[key];
    if (ArrayBuffer.isView(e)) expect(bytes(a as ArrayBufferView).equals(bytes(e)), key).toBe(true);
    else if (Array.isArray(e)) expect(a).toEqual(e);
    else expect(Object.is(a, e), key).toBe(true);
  }
}

describe('studio sweep field: the fast fit equals the frozen reference byte for byte', () => {
  const profiles: (StudioSweepFieldOptions | undefined)[] = [undefined, { profile: 'mid-tone' }];

  it('fits the same field on captioned and plain sweeps at 1024 x 768 and odd sizes', () => {
    let fits = 0, shadowGrown = 0;
    for (const kind of ['plain', 'captioned', 'tinted-captioned'] as Scene[]) {
      for (const [width, height] of [[1024, 768], [768, 1024], [333, 251], [160, 161]] as [number, number][]) {
        for (const seed of [1, 2]) {
          const source = scene(kind, width, height, seed);
          for (const options of profiles) {
            resetStudioSweepMemoryForTests();
            const expected = refEstimate(source, options);
            expectSameField(estimateStudioSweepField(source, options), expected);
            if (!expected) continue;
            fits += 1;
            if (expected.sweepShadow.some((v, i) => v !== expected.cleanSweep[i])) shadowGrown += 1;
          }
        }
      }
    }
    // The guard reaches the full fit (both floods and the shadow growth) on most frames.
    expect(fits).toBeGreaterThanOrEqual(30);
    expect(shadowGrown).toBeGreaterThanOrEqual(20);
  });

  it('grows the same shadow into a pocket the clean sweep touches only from below', () => {
    // A product on two red legs with a neutral shadow between them: no clean pixel sits beside the shadow, only below.
    const width = 400, height = 300, data = new Uint8ClampedArray(width * height * 4);
    const L = 150, R = 250, T = 60, B = 180, F = 220;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4, v = 244 - 16 * (y / (height - 1)) ** 2;
      let rgb = [v, v * 0.99, v * 0.97];
      if (y >= T && y < B && x >= L && x < R) rgb = [60, 95, 150];
      else if (y >= B && y < F && (x === L - 1 || x === L - 2 || x === R || x === R + 1)) rgb = [200, 40, 40];
      else if (y >= B && y < F && x >= L && x < R) rgb = [v * 0.8, v * 0.99 * 0.8, v * 0.97 * 0.8];
      data[p] = rgb[0]!; data[p + 1] = rgb[1]!; data[p + 2] = rgb[2]!; data[p + 3] = 255;
    }
    const source = { width, height, data };
    resetStudioSweepMemoryForTests();
    const expected = refEstimate(source);
    expect(expected).not.toBeNull();
    // The pocket is not clean sweep, yet the reference grows the shadow into it from the row below.
    const pocket = ((B + F) >> 1) * width + ((L + R) >> 1);
    expect(expected!.cleanSweep[pocket]).toBe(0);
    expect(expected!.sweepShadow[pocket]).toBe(1);
    expectSameField(estimateStudioSweepField(source), expected);
  });

  it('fits the same field on 12 MP captioned and plain sweeps', () => {
    for (const kind of ['captioned', 'plain'] as Scene[]) {
      const source = scene(kind, 4000, 3000, 7);
      resetStudioSweepMemoryForTests();
      const expected = refEstimate(source);
      expect(expected, kind).not.toBeNull();
      expectSameField(estimateStudioSweepField(source), expected);
    }
  }, 120_000);
});
