import { describe, expect, it } from 'vitest';
import { createSelectionFromNormalizedMask, featherSelection, growSelection, shrinkSelection } from '@/model/Selection';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { dilate, erode, labelComponents } from './morphology';
import { maskSanity } from './maskSanity';
import {
  assessCutout, estimateStudioSweepField, resetStudioSweepMemoryForTests, sampleStudioSweepAt, studioSweepCutout,
  sweepLinearLuminance, sweepShadowWeight, type StudioSweepField, type StudioSweepFieldOptions,
} from './plainBackgroundCutout';

// ---------------------------------------------------------------------------------------------------------------
// Reference: the studio sweep fit, cutout and shade peel exactly as they were before the w-sweepfit speed-up
// (plainBackgroundCutout.ts at 1df173062d), without the memo. The new code must answer byte for byte the same.
// ---------------------------------------------------------------------------------------------------------------
const MID_TONE_SWEEP_MIN_LUMINANCE = 0.1;
/** Widest channel spread of a tinted sweep border (kraft #c8a882 spreads 70). */
const MID_TONE_SWEEP_MAX_CHROMA = 96;

/** Linear relative luminance of an sRGB colour (0-255 channels). */
export function sweepLinearLuminance(rgb: ArrayLike<number>): number {
  const lin = (v: number) => { const c = Math.max(0, Math.min(255, v)) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(rgb[0]!) + 0.7152 * lin(rgb[1]!) + 0.0722 * lin(rgb[2]!);
}

function midToneSweepBorder(rgb: readonly [number, number, number], chroma: number): boolean {
  return chroma <= MID_TONE_SWEEP_MAX_CHROMA && sweepLinearLuminance(rgb) >= MID_TONE_SWEEP_MIN_LUMINANCE;
}
function outerContourCompact(labels: Int32Array, keepIds: Uint8Array, width: number, height: number): boolean {
  const exterior = new Uint8Array(labels.length), queue = new Int32Array(labels.length);
  let head = 0, tail = 0;
  const isKept = (i: number): boolean => keepIds[labels[i]!] === 1;
  const enqueue = (i: number): void => { if (!isKept(i) && !exterior[i]) { exterior[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x += 1) { enqueue(x); enqueue((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { enqueue(y * width); enqueue(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % width, y = (i - x) / width;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) enqueue(ny * width + nx);
    }
  }
  const enclosedArea = labels.length - tail;
  if (enclosedArea < 1) return false;
  let perimeter = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (!isKept(i)) continue;
    if (x === 0 || exterior[i - 1]) perimeter += 1;
    if (x === width - 1 || exterior[i + 1]) perimeter += 1;
    if (y === 0 || exterior[i - width]) perimeter += 1;
    if (y === height - 1 || exterior[i + width]) perimeter += 1;
  }
  return perimeter / Math.sqrt(enclosedArea) <= 16;
}
function assessStudioProductSet(alpha: Uint8Array, width: number, height: number): boolean {
  if (width < 160 || height < 160 || alpha.length !== width * height) return false;
  const sanity = maskSanity(alpha, { width, height });
  if (!sanity.sane || sanity.coverage < 0.01 || sanity.coverage > 0.85 || sanity.borderContact > 0.12) return false;
  const binary = Uint8Array.from(alpha, v => v >= 128 ? 1 : 0);
  const { components, labels } = labelComponents(binary, width, height, 8);
  if (components.length === 0) return false;
  const total = components.reduce((sum, part) => sum + part.pixels, 0);
  const sorted = [...components].sort((a, b) => b.pixels - a.pixels);
  const top = sorted.slice(0, 6).filter(part => part.pixels >= total * 0.02);
  if (top.length === 0) return false;
  const topShare = top.reduce((sum, part) => sum + part.pixels, 0) / total;
  if (topShare < 0.94) return false;
  const keepIds = new Uint8Array(components.length + 1);
  for (const part of top) keepIds[part.id] = 1;
  return outerContourCompact(labels, keepIds, width, height);
}
function refEstimate(source: PixelBuffer, options?: StudioSweepFieldOptions): StudioSweepField | null {
  const { width, height, data: rgba } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 160 || height < 160 || rgba.length !== width * height * 4) {
    return null;
  }
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return null;

  const ring: number[] = [];
  for (let x = 0; x < width; x += 1) ring.push(x);
  for (let y = 1; y < height - 1; y += 1) ring.push(y * width + width - 1);
  for (let x = width - 1; x >= 0; x -= 1) ring.push((height - 1) * width + x);
  for (let y = height - 2; y >= 1; y -= 1) ring.push(y * width);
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
function refFit(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray, ring: readonly number[],
  borderRgb: [number, number, number], borderChroma: number): StudioSweepField | null {
  const n = width * height, m = ring.length;
  const win = Math.max(4, Math.min(32, Math.round(m / 160)));
  const pref = [new Float64Array(2 * m + 1), new Float64Array(2 * m + 1), new Float64Array(2 * m + 1)];
  for (let k = 0; k < 2 * m; k += 1) {
    const p = ring[k % m]! * 4;
    for (let c = 0; c < 3; c += 1) pref[c]![k + 1] = pref[c]![k]! + rgba[p + c]!;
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
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    sampleStudioSweepAt(fieldBase as StudioSweepField, x, y, bPix);
    const i = y * width + x, p = i * 4;
    const diff = Math.max(Math.abs(rgba[p]! - bPix[0]!), Math.abs(rgba[p + 1]! - bPix[1]!), Math.abs(rgba[p + 2]! - bPix[2]!));
    if (diff <= sweepThreshold) sweepCand[i] = 1;
  }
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
    sampleStudioSweepAt(fieldBase as StudioSweepField, x, y, bPix);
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
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    sampleStudioSweepAt(fieldBase as StudioSweepField, x, y, bPix);
    const i = y * width + x, p = i * 4;
    const diff = Math.max(Math.abs(rgba[p]! - bPix[0]!), Math.abs(rgba[p + 1]! - bPix[1]!), Math.abs(rgba[p + 2]! - bPix[2]!));
    if (diff <= sweepThreshold) matchSweep[i] = 1;
  }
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
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    for (let d = 0; d < 4; d += 1) {
      const nx = x + (d === 0 ? -1 : d === 1 ? 1 : 0);
      if (nx < 0 || nx >= width) continue;
      const j = i + (d === 0 ? -1 : d === 1 ? 1 : d === 2 ? -width : width);
      if (j < 0 || j >= n || sweepShadow[j]) continue;
      const jy = (j - nx) / width, p = j * 4;
      sampleStudioSweepAt(fieldBase as StudioSweepField, nx, jy, bPix);
      let rMin = Infinity, rMax = -Infinity;
      for (let c = 0; c < 3; c += 1) {
        const ratio = rgba[p + c]! / Math.max(1, bPix[c]!);
        rMin = Math.min(rMin, ratio); rMax = Math.max(rMax, ratio);
      }
      if (rMax <= 1.02 && rMin >= 0.45 && rMax - rMin <= 0.055) {
        sweepShadow[j] = 1;
        queue[tail++] = j;
      }
    }
  }

  return { ...fieldBase, fieldRms, noiseSigma, cleanSweep, sweepShadow };
}
function refCutout(source: PixelBuffer, sweep: StudioSweepField | null): { alpha: Uint8Array; unfeathered: Uint8Array; sweep: StudioSweepField } | null {
  if (!sweep) return null;
  const { width, height, data: rgba } = source;
  const n = width * height;
  const span = Math.max(1, Math.min(4, Math.round(Math.min(width, height) / 320)));
  const bPix = new Float64Array(3);
  const fgSeed = new Uint8Array(n);
  const strictThreshold = Math.min(sweep.sweepThreshold, 11);

  for (let y = 0; y < height; y += 1) {
    const yu = Math.max(0, y - span), yd = Math.min(height - 1, y + span);
    for (let x = 0; x < width; x += 1) {
      sampleStudioSweepAt(sweep, x, y, bPix);
      const i = y * width + x, p = i * 4;
      const xl = Math.max(0, x - span), xr = Math.min(width - 1, x + span);
      let diff = 0, minDrop = Infinity, maxDrop = -Infinity, rMin = Infinity, rMax = -Infinity, grad = 0;
      for (let c = 0; c < 3; c += 1) {
        const drop = bPix[c]! - rgba[p + c]!;
        diff = Math.max(diff, Math.abs(drop));
        minDrop = Math.min(minDrop, drop);
        maxDrop = Math.max(maxDrop, drop);
        const ratio = rgba[p + c]! / Math.max(1, bPix[c]!);
        rMin = Math.min(rMin, ratio);
        rMax = Math.max(rMax, ratio);
        const gx = Math.abs(rgba[(y * width + xr) * 4 + c]! - rgba[(y * width + xl) * 4 + c]!);
        const gy = Math.abs(rgba[(yd * width + x) * 4 + c]! - rgba[(yu * width + x) * 4 + c]!);
        grad = Math.max(grad, Math.hypot(gx, gy));
      }
      // Sharp refractive glass rims have a step gradient even when their neutral darkening overlaps floor-shadow levels.
      const rimEdge = grad >= 6 && diff >= 4;
      const softFloorShadow = !rimEdge && grad < 6 && minDrop >= -2 && maxDrop <= 32 && (rMax - rMin) <= 0.055;
      if (rimEdge || (diff > strictThreshold && !softFloorShadow)) fgSeed[i] = 1;
    }
  }

  // Drop tiny DCT/sensor specks in floor shadows before morphological closing can bridge them to the product.
  const seedParts = labelComponents(fgSeed, width, height, 8);
  const maxSeedPart = seedParts.components.reduce((best, part) => Math.max(best, part.pixels), 0);
  if (maxSeedPart >= 64) {
    const keepSeed = new Uint8Array(seedParts.components.length + 1);
    for (const part of seedParts.components) {
      const longSide = Math.max(part.box.width, part.box.height);
      if (part.pixels >= 24 || longSide >= 16) keepSeed[part.id] = 1;
    }
    for (let i = 0; i < n; i += 1) {
      if (!keepSeed[seedParts.labels[i]!]) fgSeed[i] = 0;
    }
  }

  // Seal narrow specular gaps along curved clear-glass shoulders without bridging across the frame border.
  const closeRadius = Math.max(2, Math.min(8, Math.round(Math.min(width, height) * 0.005)));
  const closed = erode(dilate(fgSeed, width, height, closeRadius), width, height, closeRadius);
  for (let x = 0; x < width; x += 1) {
    if (!fgSeed[x]) closed[x] = 0;
    const bot = (height - 1) * width + x;
    if (!fgSeed[bot]) closed[bot] = 0;
  }
  for (let y = 1; y < height - 1; y += 1) {
    const left = y * width, right = left + width - 1;
    if (!fgSeed[left]) closed[left] = 0;
    if (!fgSeed[right]) closed[right] = 0;
  }

  // Retain only significant product components before bridging or closing glass-shoulder bays.
  const initialParts = labelComponents(closed, width, height, 8);
  const largest = initialParts.components.reduce((best, part) => Math.max(best, part.pixels), 0);
  const keepInitial = new Uint8Array(initialParts.components.length + 1);
  for (const part of initialParts.components) {
    const longSide = Math.max(part.box.width, part.box.height), shortSide = Math.max(1, Math.min(part.box.width, part.box.height));
    const slender = longSide / shortSide >= 5 && longSide >= Math.min(width, height) * 0.04;
    if (part.pixels >= Math.max(24, largest * 0.01) || slender) keepInitial[part.id] = 1;
  }
  for (let i = 0; i < n; i += 1) {
    if (!keepInitial[initialParts.labels[i]!]) closed[i] = 0;
  }

  // Bridge vertically aligned parts of a single tall transparent container (cap/neck above label/base)
  // when clear glass walls between them match the backdrop illumination within sensor tolerance.
  const significant = initialParts.components
    .filter(part => part.pixels >= Math.max(24, largest * 0.015) && !part.touchesFrame)
    .sort((a, b) => a.box.y - b.box.y);
  if (significant.length >= 2 && significant.length <= 6) {
    for (let a = 0; a < significant.length - 1; a += 1) {
      const upper = significant[a]!.box, lower = significant[a + 1]!.box;
      const gapY = lower.y - (upper.y + upper.height);
      const upperCx = upper.x + upper.width / 2, lowerCx = lower.x + lower.width / 2;
      if (gapY >= -4 && gapY <= height * 0.22 && Math.abs(upperCx - lowerCx) <= Math.max(upper.width, lower.width) * 0.3) {
        const y0 = Math.max(0, upper.y + Math.floor(upper.height * 0.7));
        const y1 = Math.min(height - 1, lower.y + Math.min(lower.height - 1, Math.max(4, Math.round(height * 0.12))));
        for (let y = y0; y <= y1; y += 1) {
          const t = (y - y0) / Math.max(1, y1 - y0);
          const leftEdge = Math.round(upper.x * (1 - t) + lower.x * t);
          const rightEdge = Math.round((upper.x + upper.width - 1) * (1 - t) + (lower.x + lower.width - 1) * t);
          for (let x = leftEdge; x <= rightEdge; x += 1) {
            if (x >= 1 && x < width - 1) closed[y * width + x] = 1;
          }
        }
      }
    }
  }

  // When a single container already connects its cap/neck to its lower walls, close open shoulder bays
  // on rows strictly below the top cap span where vertically supported glass rims are present.
  let globalTopY = height, topMinX = width, topMaxX = -1;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      if (closed[y * width + x]) {
        if (y < globalTopY) globalTopY = y;
        if (y <= globalTopY + Math.max(8, Math.round(height * 0.08))) {
          if (x < topMinX) topMinX = x;
          if (x > topMaxX) topMaxX = x;
        }
      }
    }
  }
  if (topMaxX >= topMinX) {
    const topCenter = (topMinX + topMaxX) / 2;
    const bayFill = new Uint8Array(n);
    for (let y = globalTopY + 1; y < height - 1; y += 1) {
      let rowLeft = -1, rowRight = -1;
      for (let x = 1; x < width - 1; x += 1) {
        if (closed[y * width + x] && (closed[(y - 1) * width + x] || closed[(y + 1) * width + x])) {
          if (rowLeft < 0) rowLeft = x;
          rowRight = x;
        }
      }
      if (rowLeft >= 0 && rowRight > rowLeft && rowLeft <= topCenter && rowRight >= topCenter) {
        let sharpGap = false;
        sampleStudioSweepAt(sweep, Math.round(topCenter), y, bPix);
        for (let x = rowLeft; x <= rowRight; x += 1) {
          if (closed[y * width + x]) continue;
          const p = (y * width + x) * 4;
          if (Math.max(Math.abs(rgba[p]! - bPix[0]!), Math.abs(rgba[p + 1]! - bPix[1]!), Math.abs(rgba[p + 2]! - bPix[2]!)) > sweep.sweepThreshold + 8) {
            sharpGap = true;
            break;
          }
        }
        if (!sharpGap) {
          const lp = (y * width + rowLeft) * 4, rp = (y * width + rowRight) * 4;
          const leftContrast = Math.max(Math.abs(rgba[lp]! - bPix[0]!), Math.abs(rgba[lp + 1]! - bPix[1]!), Math.abs(rgba[lp + 2]! - bPix[2]!));
          const rightContrast = Math.max(Math.abs(rgba[rp]! - bPix[0]!), Math.abs(rgba[rp + 1]! - bPix[1]!), Math.abs(rgba[rp + 2]! - bPix[2]!));
          if (leftContrast <= 42 && rightContrast <= 42) {
            for (let x = rowLeft; x <= rowRight; x += 1) bayFill[y * width + x] = 1;
          }
        }
      }
    }
    // Require multi-row vertical continuity on filled shoulder bays so single-row streaks never survive.
    for (let y = globalTopY + 2; y < height - 2; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const i = y * width + x;
        if (bayFill[i] && bayFill[i - width] && bayFill[i + width]) closed[i] = 1;
      }
    }
  }

  const exterior = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seed = (i: number): void => { if (!closed[i] && !exterior[i]) { exterior[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x += 1) { seed(x); seed((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { seed(y * width); seed(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    if (x > 0) seed(i - 1); if (x < width - 1) seed(i + 1);
    if (i >= width) seed(i - width); if (i < n - width) seed(i + width);
  }

  const solid = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) solid[i] = exterior[i] ? 0 : 1;
  // Punch out only sharp-edged enclosed background openings (handle loops), never gradual clear glass.
  const holeCand = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (solid[i] && sweep.cleanSweep[i] === 0) {
    const x = i % width, y = (i - x) / width, p = i * 4;
    sampleStudioSweepAt(sweep, x, y, bPix);
    if (Math.max(Math.abs(rgba[p]! - bPix[0]!), Math.abs(rgba[p + 1]! - bPix[1]!), Math.abs(rgba[p + 2]! - bPix[2]!)) <= Math.max(4, sweep.noiseSigma * 1.8)) {
      holeCand[i] = 1;
    }
  }
  const holeLabels = labelComponents(holeCand, width, height, 4);
  for (const hole of holeLabels.components) {
    if (hole.touchesFrame || hole.pixels < 24 || hole.pixels > n * 0.15) continue;
    const boxArea = hole.box.width * hole.box.height;
    if (hole.pixels / boxArea > 0.85) continue;
    let perim = 0, sharp = 0;
    for (let y = hole.box.y; y < hole.box.y + hole.box.height; y += 1) {
      for (let x = hole.box.x; x < hole.box.x + hole.box.width; x += 1) {
        const i = y * width + x;
        if (holeLabels.labels[i] !== hole.id) continue;
        sampleStudioSweepAt(sweep, x, y, bPix);
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height || holeLabels.labels[ny * width + nx] === hole.id) continue;
          perim += 1;
          for (let step = 1; step <= 4; step += 1) {
            const sx = x + dx * step, sy = y + dy * step;
            if (sx < 0 || sx >= width || sy < 0 || sy >= height) break;
            const q = (sy * width + sx) * 4;
            if (Math.max(Math.abs(rgba[q]! - bPix[0]!), Math.abs(rgba[q + 1]! - bPix[1]!), Math.abs(rgba[q + 2]! - bPix[2]!)) >= 28) {
              sharp += 1;
              break;
            }
          }
        }
      }
    }
    if (perim > 0 && sharp / perim >= 0.9) {
      for (let y = hole.box.y; y < hole.box.y + hole.box.height; y += 1) {
        for (let x = hole.box.x; x < hole.box.x + hole.box.width; x += 1) {
          if (holeLabels.labels[y * width + x] === hole.id) solid[y * width + x] = 0;
        }
      }
    }
  }

  const parts = labelComponents(solid, width, height, 8);
  const maxPart = parts.components.reduce((best, part) => Math.max(best, part.pixels), 0);
  const keep = new Uint8Array(parts.components.length + 1);
  for (const part of parts.components) {
    const longSide = Math.max(part.box.width, part.box.height), shortSide = Math.max(1, Math.min(part.box.width, part.box.height));
    const slender = longSide / shortSide >= 5 && longSide >= Math.min(width, height) * 0.04;
    if (part.pixels >= Math.max(8, maxPart * 0.004) || slender) keep[part.id] = 1;
  }
  const normalized = new Float32Array(n);
  for (let i = 0; i < n; i += 1) normalized[i] = keep[parts.labels[i]!] ? 1 : 0;
  refPeel(normalized, rgba, width, height, sweep);
  const selection = shrinkSelection(growSelection(createSelectionFromNormalizedMask(width, height, normalized), 1), 1);
  const unfeathered = Uint8Array.from(selection.data, v => Math.round(v * 255));
  const feathered = featherSelection(selection, 1).data;
  const alpha = Uint8Array.from(feathered, v => Math.round(v * 255));
  if (!assessCutout(alpha, width, height).valid && !assessStudioProductSet(alpha, width, height)) return null;
  if (!maskSanity(alpha, { width, height }).sane) return null;
  return { alpha, unfeathered, sweep };
}
/** Largest per-channel sRGB step between neighbours that still continues a shadow ramp (a product edge steps further). */
const SHADE_PEEL_MAX_STEP = 12;
/** Share of the product's inner pixels that must read as a colour of their own before shade can be told apart by colour. */
const SHADE_PEEL_MIN_DISTINCT = 0.6;
/** Share of the largest piece below which a piece left after peeling is a crumb of shade. */
const SHADE_PEEL_CRUMB = 0.01;
/** Darkest border channel from which a sweep counts as white or off-white and its outline is not peeled. */
const SHADE_PEEL_MAX_BACKDROP = 235;
function refPeel(body: Float32Array, rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, sweep: StudioSweepField): void {
  // On a white or off-white sweep the outline is left exactly as it was (a peeled off-white bottle read as not separated).
  if (Math.min(...sweep.borderRgb) >= SHADE_PEEL_MAX_BACKDROP) return;
  const n = width * height, bPix = new Float64Array(3);
  const shadeAt = (i: number): number => {
    const x = i % width, p = i * 4;
    sampleStudioSweepAt(sweep, x, (i - x) / width, bPix);
    return sweepShadowWeight(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!, bPix);
  };
  const inner = erode(Uint8Array.from(body, v => v > 0 ? 1 : 0), width, height, 2);
  let innerCount = 0, distinct = 0;
  for (let i = 0; i < n; i += 1) {
    if (!inner[i]) continue;
    innerCount += 1;
    if (shadeAt(i) < 0.5) distinct += 1;
  }
  if (!innerCount || distinct < innerCount * SHADE_PEEL_MIN_DISTINCT) return;
  const peeled = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0, bodyCount = 0;
  const smoothStep = (i: number, j: number): boolean => {
    const p = i * 4, q = j * 4;
    return Math.max(Math.abs(rgba[p]! - rgba[q]!), Math.abs(rgba[p + 1]! - rgba[q + 1]!), Math.abs(rgba[p + 2]! - rgba[q + 2]!)) <= SHADE_PEEL_MAX_STEP;
  };
  const visit = (j: number, from: number): void => {
    if (!body[j] || peeled[j] || !smoothStep(j, from) || shadeAt(j) < 0.5) return;
    peeled[j] = 1;
    queue[tail++] = j;
  };
  const neighbours = (i: number, fn: (j: number) => void): void => {
    const x = i % width;
    if (x > 0) fn(i - 1);
    if (x < width - 1) fn(i + 1);
    if (i >= width) fn(i - width);
    if (i < n - width) fn(i + width);
  };
  for (let i = 0; i < n; i += 1) {
    if (body[i]) { bodyCount += 1; continue; }
    neighbours(i, j => visit(j, i));
  }
  while (head < tail) {
    const i = queue[head++]!;
    neighbours(i, j => visit(j, i));
  }
  // A peel that would take most of the mask has met a product the colour test cannot see; keep the mask.
  if (!tail || tail > bodyCount * 0.5) return;
  const before = Uint8Array.from(body, v => v > 0 ? 1 : 0), after = before.slice();
  for (let i = 0; i < n; i += 1) if (peeled[i]) after[i] = 0;
  // Deep contact shade the colour test cannot call shade can be left as crumbs once the rest is peeled; they go
  // with it. Shade that joined two real parts of the product is not peeled apart.
  const pieces = (mask: Uint8Array) => {
    const parts = labelComponents(mask, width, height, 8);
    const largest = parts.components.reduce((best, part) => Math.max(best, part.pixels), 0);
    return { parts, significant: parts.components.filter(part => part.pixels >= Math.max(24, largest * SHADE_PEEL_CRUMB)) };
  };
  const kept = pieces(after);
  if (kept.significant.length > pieces(before).significant.length) return;
  const keep = new Uint8Array(kept.parts.components.length + 1);
  for (const part of kept.significant) keep[part.id] = 1;
  for (let i = 0; i < n; i += 1) if (!keep[kept.parts.labels[i]!]) body[i] = 0;
}
// ---------------------------------------------------------------------------------------------------------------

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

type Scene = 'plain' | 'shadowed' | 'tinted' | 'white-on-white' | 'glass' | 'warm-paper' | 'contact';

/** Synthetic studio frames: a sweep with falloff and noise, a product, and the scene's own feature. */
function scene(kind: Scene, width: number, height: number, seed = 1): PixelBuffer {
  const rand = rng(seed);
  const data = new Uint8ClampedArray(width * height * 4);
  const tint: [number, number, number] = kind === 'tinted' || kind === 'contact' ? [0.97, 0.93, 0.86] : kind === 'warm-paper' ? [0.86, 0.74, 0.6] : [1, 0.99, 0.975];
  const top = kind === 'white-on-white' ? 252 : 244, fall = kind === 'white-on-white' ? 6 : 20;
  const left = Math.round(width * 0.36), right = Math.round(width * 0.64), y0 = Math.round(height * 0.18), y1 = Math.round(height * 0.78);
  const neckL = Math.round(width * 0.46), neckR = Math.round(width * 0.54), shoulder = Math.round(height * 0.38);
  for (let y = 0; y < height; y += 1) {
    const t = y / Math.max(1, height - 1), v = top - fall * t * t;
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4, e = (rand() - 0.5) * 3;
      let rgb: [number, number, number] = [v * tint[0], v * tint[1], v * tint[2]];
      const inBox = y >= y0 && y < y1 && (kind === 'glass' ? (y < shoulder ? x >= neckL && x < neckR : x >= left && x < right) : x >= left && x < right);
      if (inBox) {
        if (kind === 'white-on-white') rgb = [236, 236, 238];
        else if (kind === 'glass') {
          // Clear glass: backdrop seen through it, slightly darker, with a hard dark rim and a label band.
          const rim = x === left || x === right - 1 || x === left + 1 || x === right - 2 || (y < shoulder && (x === neckL || x === neckR - 1));
          const label = y > height * 0.5 && y < height * 0.65;
          rgb = rim ? [120, 125, 130] : label ? [200, 60, 40] : [v * 0.95, v * 0.95, v * 0.94];
        } else {
          const label = y > height * 0.45 && y < height * 0.6;
          rgb = label ? [200, 50, 60] : [60, 95, 150];
        }
      } else if (kind === 'contact' && y >= y1) {
        // A steep contact shadow ramp: its gradient passes the rim test, so the seed swallows it and the peel has work.
        const r = Math.hypot((x - width / 2) / (width * 0.2), (y - y1) / (height * 0.06));
        const shade = r < 1 ? 0.55 + 0.45 * r : 1;
        rgb = [rgb[0] * shade, rgb[1] * shade, rgb[2] * shade];
      } else if ((kind === 'shadowed' || kind === 'tinted' || kind === 'warm-paper') && y >= y1) {
        const dy = (y - y1) / (height * 0.06), dx = Math.max(0, Math.abs(x - width / 2) - (right - left) / 2) / (width * 0.05);
        const shade = 1 - 0.3 * Math.exp(-(dx * dx + dy * dy));
        rgb = [rgb[0] * shade, rgb[1] * shade, rgb[2] * shade];
      }
      data[p] = rgb[0] + e; data[p + 1] = rgb[1] + e; data[p + 2] = rgb[2] + e; data[p + 3] = 255;
    }
  }
  return { width, height, data };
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

function expectSameCutout(actual: ReturnType<typeof studioSweepCutout>, expected: ReturnType<typeof refCutout>): void {
  if (!expected || !actual) { expect(actual).toBe(expected); return; }
  expect(bytes(actual.alpha).equals(bytes(expected.alpha)), 'alpha').toBe(true);
  expect(bytes(actual.unfeathered).equals(bytes(expected.unfeathered)), 'unfeathered').toBe(true);
}

/** A hand-built field for frames too small to fit one, so the cutout's border windows run at odd sizes. */
function handField(width: number, height: number, rgb: [number, number, number]): StudioSweepField {
  const gw = 4, gh = 4, grid = new Float64Array(gw * gh * 3);
  for (let k = 0; k < gw * gh; k += 1) for (let c = 0; c < 3; c += 1) grid[k * 3 + c] = rgb[c]! - (k >> 2) * 1.5 + (k & 3) * 0.25;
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
  const n = width * height, cleanSweep = new Uint8Array(n), sweepShadow = new Uint8Array(n);
  for (let i = 0; i < n; i += 3) cleanSweep[i] = 1;
  return { width, height, borderRgb: rgb, fieldRms: 1, noiseSigma: 1.5, sweepThreshold: 12, gw, gh, grid, x0T, x1T, fxT, y0T, y1T, fyT, cleanSweep, sweepShadow };
}

describe('studio sweep fit and cutout: fast path equals the reference byte for byte', () => {
  const scenes: Scene[] = ['plain', 'shadowed', 'tinted', 'white-on-white', 'glass', 'warm-paper', 'contact'];
  const sizes: [number, number][] = [[160, 160], [203, 171], [331, 257], [257, 331]];

  it('fits the same field and cuts the same matte on every scene and size', () => {
    let fits = 0, cuts = 0;
    for (const kind of scenes) for (const [width, height] of sizes) for (const seed of [1, 2]) {
      const source = scene(kind, width, height, seed);
      for (const options of [undefined, { profile: 'mid-tone' } as const]) {
        resetStudioSweepMemoryForTests();
        const expected = refEstimate(source, options);
        const actual = estimateStudioSweepField(source, options);
        expectSameField(actual, expected);
        if (!expected) continue;
        fits += 1;
        const cut = refCutout(source, expected);
        expectSameCutout(studioSweepCutout(source, actual), cut);
        if (cut) cuts += 1;
      }
    }
    // The guard reaches both changed functions on most frames.
    expect(fits).toBeGreaterThanOrEqual(60);
    expect(cuts).toBeGreaterThanOrEqual(30);
  });

  it('cuts the same matte with the shade peel reached on a tinted sweep', () => {
    // A contact shadow on a tinted sweep below off-white runs peelAttachedShade past its early returns.
    const source = scene('contact', 360, 300, 7);
    resetStudioSweepMemoryForTests();
    const expected = refEstimate(source);
    expect(expected).not.toBeNull();
    expect(Math.min(...expected!.borderRgb)).toBeLessThan(SHADE_PEEL_MAX_BACKDROP);
    const cut = refCutout(source, expected);
    expect(cut).not.toBeNull();
    expectSameCutout(studioSweepCutout(source, estimateStudioSweepField(source)), cut);
  });

  it('cuts the same matte at odd and degenerate sizes with a hand-built field', () => {
    for (const [width, height] of [[1, 9], [9, 1], [7, 5], [5, 7], [2, 2], [33, 17], [161, 163]] as [number, number][]) {
      const source = scene('shadowed', width, height, 3);
      for (const rgb of [[240, 238, 235], [200, 190, 170]] as [number, number, number][]) {
        const field = handField(width, height, rgb);
        let expected: ReturnType<typeof refCutout> | Error, actual: ReturnType<typeof studioSweepCutout> | Error;
        try { expected = refCutout(source, field); } catch (error) { expected = error as Error; }
        try { actual = studioSweepCutout(source, field); } catch (error) { actual = error as Error; }
        if (expected instanceof Error || actual instanceof Error) { expect(String(actual)).toBe(String(expected)); continue; }
        expectSameCutout(actual, expected);
      }
    }
  });

  it('refuses the same small and narrow frames', () => {
    for (const [width, height] of [[1, 400], [400, 1], [159, 300], [7, 5]] as [number, number][]) {
      const source = scene('plain', width, height, 5);
      resetStudioSweepMemoryForTests();
      expectSameField(estimateStudioSweepField(source), refEstimate(source));
    }
  });

  it('fits and cuts the same on a full 4001 x 2999 frame', () => {
    const source = scene('tinted', 4001, 2999, 11);
    resetStudioSweepMemoryForTests();
    const expected = refEstimate(source);
    expect(expected).not.toBeNull();
    const actual = estimateStudioSweepField(source);
    expectSameField(actual, expected);
    expectSameCutout(studioSweepCutout(source, actual), refCutout(source, expected));
  }, 120_000);
});
