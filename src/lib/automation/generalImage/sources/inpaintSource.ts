import { maskBoundingBox } from '@/lib/automation/generalImage/sceneModelAnalysis';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { RgbaImage } from '@/lib/marketplace/types';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { createExemplarSearchWasm, harmonicSorSolveWasm } from '@/lib/pixelOps/filtersWasm';
import { fillMatchRing } from './fillSource';
import { SourceUnavailableError, type SourceExecutionContext, type SourcePlugin } from './types';

function percentileSorted(values: readonly number[], fraction: number): number {
  if (!values.length) return 0;
  return values[Math.min(values.length - 1, Math.max(0, Math.floor(values.length * fraction)))]!;
}

/**
 * In-place Gauss-Seidel SOR over a 1-px zero-padded interleaved `[r, g, b, 0]` grid (`stride = width + 2`).
 * Padding cells and excluded exterior neighbors stay `0`, so every 4-neighbor sum needs no bounds checks or
 * division by `width`.
 */
function solveHarmonicSorJs(
  grid: Float32Array,
  stride: number,
  ptsPad: Uint32Array,
  degs: Uint8Array,
  count: number,
  iters: number,
  omega: number,
): void {
  const stride4 = stride * 4;
  for (let iter = 0; iter < iters; iter++) {
    for (let k = 0; k < count; k++) {
      const p4 = ptsPad[k]! * 4;
      const deg = degs[k]!;
      const ar = grid[p4 - 4]! + grid[p4 + 4]! + grid[p4 - stride4]! + grid[p4 + stride4]!;
      const ag = grid[p4 - 3]! + grid[p4 + 5]! + grid[p4 - stride4 + 1]! + grid[p4 + stride4 + 1]!;
      const ab = grid[p4 - 2]! + grid[p4 + 6]! + grid[p4 - stride4 + 2]! + grid[p4 + stride4 + 2]!;
      grid[p4] = grid[p4]! + omega * (ar / deg - grid[p4]!);
      grid[p4 + 1] = grid[p4 + 1]! + omega * (ag / deg - grid[p4 + 1]!);
      grid[p4 + 2] = grid[p4 + 2]! + omega * (ab / deg - grid[p4 + 2]!);
    }
  }
}

function solveHarmonicSor(
  grid: Float32Array,
  stride: number,
  paddedH: number,
  ptsPad: Uint32Array,
  degs: Uint8Array,
  count: number,
  iters: number,
  omega: number,
): void {
  if (count <= 0 || iters <= 0) return;
  if (harmonicSorSolveWasm(grid, stride, paddedH, ptsPad, degs, count, iters, omega)) return;
  solveHarmonicSorJs(grid, stride, ptsPad, degs, count, iters, omega);
}
/**
 * Solves Laplace's equation inside `mask >= 128` in linear-light RGB so mean linear radiance is
 * conserved (preventing Jensen-inequality darkening on dark textured surfaces), with optional
 * sRGB-percentile outlier clamping on the 1-px Dirichlet boundary to suppress specular glints.
 */
function harmonicSolveLinear(
  data: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
  trimBoundaryOutliers: boolean,
  maxIters = 220,
): Uint8Array {
  const n = width * height;
  const stride = width + 2;
  const grid = new Float32Array(stride * (height + 2) * 4);
  const pts: number[] = [];
  const isBnd = new Uint8Array(n);
  const bndR: number[] = [], bndG: number[] = [], bndB: number[] = [];
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const gRow = (y + 1) * stride + 1;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const p = i * 4;
      const g4 = (gRow + x) * 4;
      grid[g4] = SRGB8_TO_LINEAR[data[p]!]!;
      grid[g4 + 1] = SRGB8_TO_LINEAR[data[p + 1]!]!;
      grid[g4 + 2] = SRGB8_TO_LINEAR[data[p + 2]!]!;
      if (mask[i]! >= 128) pts.push(i);
    }
  }
  if (!pts.length) return data.slice();

  const recordBnd = (ni: number) => {
    if (mask[ni]! >= 128 || isBnd[ni] || data[ni * 4 + 3]! < 240) return;
    isBnd[ni] = 1;
    bndR.push(data[ni * 4]!);
    bndG.push(data[ni * 4 + 1]!);
    bndB.push(data[ni * 4 + 2]!);
  };
  for (const i of pts) {
    const x = i % width, y = (i - x) / width;
    if (x > 0) recordBnd(i - 1);
    if (x + 1 < width) recordBnd(i + 1);
    if (y > 0) recordBnd(i - width);
    if (y + 1 < height) recordBnd(i + width);
  }
  if (!bndR.length) return data.slice();

  if (trimBoundaryOutliers && bndR.length >= 16) {
    bndR.sort((a, b) => a - b);
    bndG.sort((a, b) => a - b);
    bndB.sort((a, b) => a - b);
    const loR = SRGB8_TO_LINEAR[Math.max(0, Math.round(percentileSorted(bndR, 0.1) - 8))]!;
    const hiR = SRGB8_TO_LINEAR[Math.min(255, Math.round(percentileSorted(bndR, 0.9) + 8))]!;
    const loG = SRGB8_TO_LINEAR[Math.max(0, Math.round(percentileSorted(bndG, 0.1) - 8))]!;
    const hiG = SRGB8_TO_LINEAR[Math.min(255, Math.round(percentileSorted(bndG, 0.9) + 8))]!;
    const loB = SRGB8_TO_LINEAR[Math.max(0, Math.round(percentileSorted(bndB, 0.1) - 8))]!;
    const hiB = SRGB8_TO_LINEAR[Math.min(255, Math.round(percentileSorted(bndB, 0.9) + 8))]!;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      const gRow = (y + 1) * stride + 1;
      for (let x = 0; x < width; x++) {
        if (!isBnd[row + x]) continue;
        const g4 = (gRow + x) * 4;
        grid[g4] = Math.max(loR, Math.min(hiR, grid[g4]!));
        grid[g4 + 1] = Math.max(loG, Math.min(hiG, grid[g4 + 1]!));
        grid[g4 + 2] = Math.max(loB, Math.min(hiB, grid[g4 + 2]!));
      }
    }
  }

  let sr = 0, sg = 0, sb = 0, sc = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const gRow = (y + 1) * stride + 1;
    for (let x = 0; x < width; x++) {
      if (!isBnd[row + x]) continue;
      const g4 = (gRow + x) * 4;
      sr += grid[g4]!; sg += grid[g4 + 1]!; sb += grid[g4 + 2]!; sc++;
    }
  }
  const initR = sr / sc, initG = sg / sc, initB = sb / sc;
  const sorPts = new Uint32Array(pts.length);
  const sorDegs = new Uint8Array(pts.length);
  const ptsPadAll = new Uint32Array(pts.length);
  let sorCount = 0;
  for (let k = 0; k < pts.length; k++) {
    const i = pts[k]!;
    const x = i % width, y = (i - x) / width;
    const pPad = (y + 1) * stride + (x + 1);
    ptsPadAll[k] = pPad;
    const g4 = pPad * 4;
    grid[g4] = initR;
    grid[g4 + 1] = initG;
    grid[g4 + 2] = initB;
    const deg = (x > 0 ? 1 : 0) + (x + 1 < width ? 1 : 0) + (y > 0 ? 1 : 0) + (y + 1 < height ? 1 : 0);
    if (deg > 0) {
      sorPts[sorCount] = pPad;
      sorDegs[sorCount] = deg;
      sorCount++;
    }
  }

  const iters = pts.length > 40_000 ? Math.min(maxIters, 80) : maxIters;
  if (sorCount > 0 && iters > 0) {
    solveHarmonicSor(grid, stride, height + 2, sorPts, sorDegs, sorCount, iters, 1.85);
  }

  const out = data.slice();
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k]! * 4;
    const g4 = ptsPadAll[k]! * 4;
    out[p] = encodeLinear(grid[g4]!);
    out[p + 1] = encodeLinear(grid[g4 + 1]!);
    out[p + 2] = encodeLinear(grid[g4 + 2]!);
    out[p + 3] = data[p + 3]!;
  }
  return out;
}

/** Isophote-prioritized local patch exemplar inpainting for crossing high-contrast edges. */
function exemplarInpaint(
  data: Uint8Array,
  alpha: Uint8Array,
  width: number,
  height: number,
  maskBox: { x: number; y: number; width: number; height: number },
): Uint8Array | null {
  const R = 4;
  const n = width * height;
  const filled = new Uint8Array(n);
  const conf = new Float32Array(n);
  const out = data.slice();
  const luma = new Float64Array(n);
  let remaining = 0;
  for (let i = 0; i < n; i++) {
    if (alpha[i]! < 128) {
      filled[i] = 1;
      conf[i] = 1;
    } else {
      remaining++;
    }
    const p = i * 4;
    luma[i] = 0.2126 * out[p]! + 0.7152 * out[p + 1]! + 0.0722 * out[p + 2]!;
  }
  if (!remaining) return out;

  const sx0 = Math.max(R, maskBox.x - 44), sy0 = Math.max(R, maskBox.y - 44);
  const sx1 = Math.min(width - R - 1, maskBox.x + maskBox.width + 44);
  const sy1 = Math.min(height - R - 1, maskBox.y + maskBox.height + 44);
  if (sx0 > sx1 || sy0 > sy1) return null;

  // Integral image of invalid pixels (`alpha >= 128 || dataAlpha < 240`) gives O(1) patch validity checks.
  const invStride = width + 1;
  const invPrefix = new Int32Array(invStride * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const row = y * width;
    const prevPref = y * invStride;
    const currPref = (y + 1) * invStride;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      if (alpha[idx]! >= 128 || data[idx * 4 + 3]! < 240) rowSum++;
      invPrefix[currPref + x + 1] = invPrefix[prevPref + x + 1]! + rowSum;
    }
  }

  const maxCands = (Math.floor((sy1 - sy0) / 2) + 1) * (Math.floor((sx1 - sx0) / 2) + 1);
  const validSrc = new Int32Array(maxCands);
  const vX = new Int32Array(maxCands);
  const vY = new Int32Array(maxCands);
  let vCount = 0;
  for (let y = sy0; y <= sy1; y += 2) {
    const topRow = (y - R) * invStride;
    const botRow = (y + R + 1) * invStride;
    const yOff = y * width;
    for (let x = sx0; x <= sx1; x += 2) {
      const left = x - R;
      const right = x + R + 1;
      const invalid = invPrefix[botRow + right]! - invPrefix[topRow + right]! - invPrefix[botRow + left]! + invPrefix[topRow + left]!;
      if (invalid === 0) {
        validSrc[vCount] = yOff + x;
        vX[vCount] = x;
        vY[vCount] = y;
        vCount++;
      }
    }
  }
  if (!vCount) return null;

  const yStart = Math.max(1, maskBox.y), yEnd = Math.min(height - 1, maskBox.y + maskBox.height);
  const xStart = Math.max(1, maskBox.x), xEnd = Math.min(width - 1, maskBox.x + maskBox.width);
  const patchArea = (2 * R + 1) ** 2;

  // Explicit active frontier: each unfilled pixel in [xStart, xEnd) x [yStart, yEnd) enters at most once.
  const inFrontier = new Uint8Array(n);
  const frontier = new Int32Array(remaining);
  let frontierLen = 0;
  for (let y = yStart; y < yEnd; y++) {
    const row = y * width;
    for (let x = xStart; x < xEnd; x++) {
      const idx = row + x;
      if (filled[idx]) continue;
      if (filled[idx - 1] || filled[idx + 1] || filled[idx - width] || filled[idx + width]) {
        inFrontier[idx] = 1;
        frontier[frontierLen++] = idx;
      }
    }
  }

  const knownOff = new Int32Array(patchArea);
  const knownR = new Uint8Array(patchArea);
  const knownG = new Uint8Array(patchArea);
  const knownB = new Uint8Array(patchArea);
  const tgtMask = new Uint8Array(96);
  const tgtR = new Uint8Array(96);
  const tgtG = new Uint8Array(96);
  const tgtB = new Uint8Array(96);
  const activeOffs = new Uint32Array(6);
  const activeChunks = new Uint8Array(6 * 64);
  const maxSteps = Math.max(256, Math.ceil(remaining / 4) + 64);

  // Valid source patches contain only initially-filled pixels (`alpha < 128`), which `exemplarInpaint`
  // never overwrites, so packing them into WASM linear memory once stays exact across all fill steps.
  let wasmSearch = createExemplarSearchWasm(out, width, height, vX.subarray(0, vCount), vY.subarray(0, vCount));

  try {
    for (let step = 0; step < maxSteps && remaining > 0; step++) {
      let bestP = -1, bestPri = -1;
      let fi = 0;
      while (fi < frontierLen) {
        const idx = frontier[fi]!;
        if (filled[idx]) {
          frontier[fi] = frontier[--frontierLen]!;
          continue;
        }
        fi++;
        const x = idx % width, y = (idx - x) / width;
        const dy0 = y < R ? -y : -R;
        const dy1 = y + R >= height ? height - 1 - y : R;
        const dx0 = x < R ? -x : -R;
        const dx1 = x + R >= width ? width - 1 - x : R;
        let cSum = 0;
        for (let dy = dy0; dy <= dy1; dy++) {
          const nRow = (y + dy) * width;
          for (let dx = dx0; dx <= dx1; dx++) {
            cSum += conf[nRow + x + dx]!;
          }
        }
        const C = cSum / patchArea;
        const nx = (filled[idx + 1]! - filled[idx - 1]!) * 0.5;
        const ny = (filled[idx + width]! - filled[idx - width]!) * 0.5;
        const nLen = Math.hypot(nx, ny) || 1;
        let gx = 0, gy = 0, gMag = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const py = y + dy;
          if (py <= 0 || py >= height - 1) continue;
          const pRow = py * width;
          for (let dx = -1; dx <= 1; dx++) {
            const px = x + dx;
            if (px <= 0 || px >= width - 1) continue;
            const pi = pRow + px;
            if (!filled[pi] || !filled[pi - 1] || !filled[pi + 1] || !filled[pi - width] || !filled[pi + width]) continue;
            const lx = (luma[pi + 1]! - luma[pi - 1]!) * 0.5;
            const ly = (luma[pi + width]! - luma[pi - width]!) * 0.5;
            const m = lx * lx + ly * ly;
            if (m > gMag) { gMag = m; gx = lx; gy = ly; }
          }
        }
        const D = (Math.abs(-gy * nx + gx * ny) / nLen) / 255 + 0.01;
        const pri = C * D;
        if (pri > bestPri || (pri === bestPri && idx < bestP)) { bestPri = pri; bestP = idx; }
      }
      if (bestP < 0) break;

      const tx = bestP % width, ty = (bestP - tx) / width;
      const tdy0 = ty < R ? -ty : -R;
      const tdy1 = ty + R >= height ? height - 1 - ty : R;
      const tdx0 = tx < R ? -tx : -R;
      const tdx1 = tx + R >= width ? width - 1 - tx : R;
      let kn = 0;
      let cSum = 0;
      let bestSrc = -1;

      if (wasmSearch !== null) {
        tgtMask.fill(0);
        for (let dy = tdy0; dy <= tdy1; dy++) {
          const nRow = (ty + dy) * width;
          const slotRow = (dy + R) * 9;
          for (let dx = tdx0; dx <= tdx1; dx++) {
            const ni = nRow + tx + dx;
            cSum += conf[ni]!;
            if (!filled[ni]) continue;
            const slot = slotRow + dx + R;
            const no = ni * 4;
            tgtMask[slot] = 255;
            tgtR[slot] = out[no]!;
            tgtG[slot] = out[no + 1]!;
            tgtB[slot] = out[no + 2]!;
            kn++;
          }
        }
        if (!kn) break;
        let numActive = 0;
        for (let c = 0; c < 6; c++) {
          const cBase = c * 16;
          let any = 0;
          for (let lane = 0; lane < 16; lane++) any |= tgtMask[cBase + lane]!;
          if (any) {
            activeOffs[numActive] = c * 48;
            const dstOff = numActive * 64;
            activeChunks.set(tgtMask.subarray(cBase, cBase + 16), dstOff);
            activeChunks.set(tgtR.subarray(cBase, cBase + 16), dstOff + 16);
            activeChunks.set(tgtG.subarray(cBase, cBase + 16), dstOff + 32);
            activeChunks.set(tgtB.subarray(cBase, cBase + 16), dstOff + 48);
            numActive++;
          }
        }
        const bestK = wasmSearch.bestPatch(tx, ty, activeOffs, activeChunks, numActive, kn);
        if (bestK >= 0) {
          bestSrc = validSrc[bestK]!;
        } else {
          wasmSearch.dispose();
          wasmSearch = null;
        }
      }

      if (bestSrc < 0) {
        kn = 0;
        cSum = 0;
        for (let dy = tdy0; dy <= tdy1; dy++) {
          const nRow = (ty + dy) * width;
          const offRow = dy * width;
          for (let dx = tdx0; dx <= tdx1; dx++) {
            const ni = nRow + tx + dx;
            cSum += conf[ni]!;
            if (!filled[ni]) continue;
            const no = ni * 4;
            knownOff[kn] = (offRow + dx) * 4;
            knownR[kn] = out[no]!;
            knownG[kn] = out[no + 1]!;
            knownB[kn] = out[no + 2]!;
            kn++;
          }
        }
        if (!kn) break;
        bestSrc = validSrc[0]!;
        let bestCost = Infinity;
        for (let k = 0; k < vCount; k++) {
          const sc = validSrc[k]!;
          let cost = 0.05 * Math.hypot(vX[k]! - tx, vY[k]! - ty) * kn;
          if (cost >= bestCost) continue;
          const scBase = sc * 4;
          for (let j = 0; j < kn; j++) {
            const si = scBase + knownOff[j]!;
            const dr = out[si]! - knownR[j]!, dg = out[si + 1]! - knownG[j]!, db = out[si + 2]! - knownB[j]!;
            cost += dr * dr + dg * dg + db * db;
            if (cost >= bestCost) break;
          }
          if (cost < bestCost) { bestCost = cost; bestSrc = sc; }
        }
      }

      const fsx = bestSrc % width, fsy = (bestSrc - fsx) / width;
      const newC = cSum / patchArea;
      for (let dy = tdy0; dy <= tdy1; dy++) {
        const ny = ty + dy;
        const nRow = ny * width;
        const sRow = (fsy + dy) * width;
        for (let dx = tdx0; dx <= tdx1; dx++) {
          const nx = tx + dx;
          const ni = nRow + nx;
          if (filled[ni]) continue;
          const si = (sRow + fsx + dx) * 4;
          const r = out[si]!, g = out[si + 1]!, b = out[si + 2]!;
          const no = ni * 4;
          out[no] = r;
          out[no + 1] = g;
          out[no + 2] = b;
          luma[ni] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          filled[ni] = 1;
          conf[ni] = newC;
          remaining--;
          if (ny >= yStart && ny < yEnd) {
            if (nx - 1 >= xStart && nx - 1 < xEnd) {
              const nb = ni - 1;
              if (!filled[nb] && !inFrontier[nb]) { inFrontier[nb] = 1; frontier[frontierLen++] = nb; }
            }
            if (nx + 1 >= xStart && nx + 1 < xEnd) {
              const nb = ni + 1;
              if (!filled[nb] && !inFrontier[nb]) { inFrontier[nb] = 1; frontier[frontierLen++] = nb; }
            }
          }
          if (nx >= xStart && nx < xEnd) {
            if (ny - 1 >= yStart && ny - 1 < yEnd) {
              const nb = ni - width;
              if (!filled[nb] && !inFrontier[nb]) { inFrontier[nb] = 1; frontier[frontierLen++] = nb; }
            }
            if (ny + 1 >= yStart && ny + 1 < yEnd) {
              const nb = ni + width;
              if (!filled[nb] && !inFrontier[nb]) { inFrontier[nb] = 1; frontier[frontierLen++] = nb; }
            }
          }
        }
      }
    }
  } finally {
    wasmSearch?.dispose();
  }
  return remaining === 0 ? out : null;
}

function nearestExteriorBfs(mask: Uint8Array, width: number, height: number): { dist: Int16Array; nearest: Int32Array } {
  const n = width * height;
  const dist = new Int16Array(n).fill(-1);
  const nearest = new Int32Array(n).fill(-1);
  const q = new Int32Array(n);
  let head = 0, tail = 0;
  for (let i = 0; i < n; i++) {
    if (mask[i]! < 128) {
      dist[i] = 0;
      nearest[i] = i;
      q[tail++] = i;
    }
  }
  while (head < tail) {
    const i = q[head++]!;
    const d = dist[i]! + 1;
    const src = nearest[i]!;
    const x = i % width, y = (i - x) / width;
    if (x > 0 && dist[i - 1] === -1) { dist[i - 1] = d; nearest[i - 1] = src; q[tail++] = i - 1; }
    if (x + 1 < width && dist[i + 1] === -1) { dist[i + 1] = d; nearest[i + 1] = src; q[tail++] = i + 1; }
    if (y > 0 && dist[i - width] === -1) { dist[i - width] = d; nearest[i - width] = src; q[tail++] = i - width; }
    if (y + 1 < height && dist[i + width] === -1) { dist[i + width] = d; nearest[i + width] = src; q[tail++] = i + width; }
  }
  return { dist, nearest };
}

/** Onion-peel 5x5 local patch continuation across thin opaque borders and text strokes (2-4 px). */
function fillThinOpaqueHole(data: Uint8Array, hole: Uint8Array, width: number, height: number): Uint8Array {
  const n = width * height;
  const { dist, nearest } = nearestExteriorBfs(hole, width, height);
  const out = data.slice();
  const filled = Uint8Array.from(hole, v => (v >= 128 ? 0 : 1));
  const byDist: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (hole[i]! < 128) continue;
    const d = dist[i]!;
    if (d < 1) continue;
    while (byDist.length <= d) byDist.push([]);
    byDist[d]!.push(i);
  }
  const R = 2;
  for (let d = 1; d < byDist.length; d++) {
    for (const idx of byDist[d]!) {
      const x = idx % width, y = (idx - x) / width;
      const kDx: number[] = [], kDy: number[] = [];
      const kR: number[] = [], kG: number[] = [], kB: number[] = [];
      for (let dy = -R; dy <= R; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -R; dx <= R; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const ni = ny * width + nx;
          if (!filled[ni]) continue;
          kDx.push(dx); kDy.push(dy);
          kR.push(out[ni * 4]!); kG.push(out[ni * 4 + 1]!); kB.push(out[ni * 4 + 2]!);
        }
      }
      if (!kDx.length) continue;
      const fallback = nearest[idx]! >= 0 ? nearest[idx]! * 4 : idx * 4;
      let bestCost = Infinity;
      let bestR = out[fallback]!, bestG = out[fallback + 1]!, bestB = out[fallback + 2]!;
      const sy0 = Math.max(R, y - 10), sy1 = Math.min(height - R - 1, y + 10);
      const sx0 = Math.max(R, x - 10), sx1 = Math.min(width - R - 1, x + 10);
      for (let sy = sy0; sy <= sy1; sy++) {
        for (let sx = sx0; sx <= sx1; sx++) {
          const sc = sy * width + sx;
          if (hole[sc]! >= 128) continue;
          let cost = 0.3 * Math.hypot(sx - x, sy - y) * kDx.length;
          let ok = true;
          for (let k = 0; k < kDx.length; k++) {
            const si = (sy + kDy[k]!) * width + (sx + kDx[k]!);
            if (hole[si]! >= 128) { ok = false; break; }
            const sp = si * 4;
            const dr = out[sp]! - kR[k]!, dg = out[sp + 1]! - kG[k]!, db = out[sp + 2]! - kB[k]!;
            cost += dr * dr + dg * dg + db * db;
            if (cost >= bestCost) { ok = false; break; }
          }
          if (ok && cost < bestCost) {
            bestCost = cost;
            bestR = out[sc * 4]!; bestG = out[sc * 4 + 1]!; bestB = out[sc * 4 + 2]!;
          }
        }
      }
      out[idx * 4] = bestR;
      out[idx * 4 + 1] = bestG;
      out[idx * 4 + 2] = bestB;
      filled[idx] = 1;
    }
  }
  return out;
}

/**
 * Detects and unmixes a uniform semi-transparent overlay baked in gamma-encoded sRGB
 * (`I_obs = (1 - a) * I_clean + a * C`, per `physics.md`). Uses directional boundary pairs
 * or 3x3 block-averaged reduced-major-axis regression with per-channel correlation and
 * gamut/statistics validation so opaque marks and mismatched surfaces leave `prior` untouched.
 */
function unmixBakedTranslucentOverlay(
  data: Uint8Array,
  mask: Uint8Array,
  prior: Uint8Array,
  width: number,
  height: number,
  priorIsCleanDonor: boolean,
): Uint8Array | null {
  const n = width * height;
  const { dist, nearest } = nearestExteriorBfs(mask, width, height);
  const coreR: number[] = [], coreG: number[] = [], coreB: number[] = [];
  for (let i = 0; i < n; i++) {
    if (dist[i]! >= 4 && data[i * 4 + 3]! >= 240) {
      coreR.push(data[i * 4]!);
      coreG.push(data[i * 4 + 1]!);
      coreB.push(data[i * 4 + 2]!);
    }
  }
  if (coreR.length < 40) return null;
  coreR.sort((a, b) => a - b);
  coreG.sort((a, b) => a - b);
  coreB.sort((a, b) => a - b);
  const mR = percentileSorted(coreR, 0.5);
  const mG = percentileSorted(coreG, 0.5);
  const mB = percentileSorted(coreB, 0.5);

  const isFill = new Uint8Array(n);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      if (dist[i]! < 3) continue;
      const p = i * 4;
      if (data[p + 3]! < 240) continue;
      if (Math.max(Math.abs(data[p]! - mR), Math.abs(data[p + 1]! - mG), Math.abs(data[p + 2]! - mB)) > 28) continue;
      let maxGrad = 0;
      for (let c = 0; c < 3; c++) {
        const gx = Math.abs(data[(i + 1) * 4 + c]! - data[(i - 1) * 4 + c]!);
        const gy = Math.abs(data[(i + width) * 4 + c]! - data[(i - width) * 4 + c]!);
        if (gx > maxGrad) maxGrad = gx;
        if (gy > maxGrad) maxGrad = gy;
      }
      if (maxGrad <= 20) isFill[i] = 1;
    }
  }
  // Erode by 1 px for parameter estimation so anti-aliased text or border fringes cannot bias (t, b).
  const cleanFill = new Uint8Array(n);
  let cleanFillCount = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      if (isFill[i] && isFill[i - 1] && isFill[i + 1] && isFill[i - width] && isFill[i + width]) {
        cleanFill[i] = 1;
        cleanFillCount++;
      }
    }
  }
  if (cleanFillCount < 30) return null;

  interface FitResult {
    readonly t: number;
    readonly b: readonly [number, number, number];
    readonly stdE: number;
  }

  const validateFit = (t: number, b: readonly [number, number, number], stdE: number): FitResult | null => {
    if (!Number.isFinite(t) || t < 0.04 || t > 0.92) return null;
    let clipped = 0;
    for (let i = 0; i < n; i++) {
      if (!cleanFill[i]) continue;
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        const v = (data[p + c]! - b[c]!) / t;
        if (v < -15 || v > 270) clipped++;
      }
    }
    if (clipped / (cleanFillCount * 3) > 0.03) return null;
    return { t, b, stdE };
  };

  // Pass 1: Huber IRLS on clean consensus donor (if available) or smooth outward boundary rays.
  const fitRayOrDonor = (): FitResult | null => {
    const sampleIdx: number[] = [];
    const sampleE: number[] = [];
    if (priorIsCleanDonor) {
      for (let i = 0; i < n; i++) {
        if (!cleanFill[i]) continue;
        const p = i * 4;
        sampleIdx.push(i);
        sampleE.push(prior[p]!, prior[p + 1]!, prior[p + 2]!);
      }
    } else {
      for (let i = 0; i < n; i++) {
        if (!cleanFill[i] || dist[i]! > 7) continue;
        const x = i % width, y = (i - x) / width;
        const ni = nearest[i]!;
        if (ni < 0 || data[ni * 4 + 3]! < 240) continue;
        const nx = ni % width, ny = (ni - nx) / width;
        const dx = nx - x, dy = ny - y;
        const len = Math.hypot(dx, dy) || 1;
        const ox = Math.round(nx + (dx / len) * 2);
        const oy = Math.round(ny + (dy / len) * 2);
        if (ox < 0 || ox >= width || oy < 0 || oy >= height) continue;
        const oi = oy * width + ox;
        if (mask[oi]! >= 128 || data[oi * 4 + 3]! < 240) continue;
        const rayDiff = Math.max(
          Math.abs(data[ni * 4]! - data[oi * 4]!),
          Math.abs(data[ni * 4 + 1]! - data[oi * 4 + 1]!),
          Math.abs(data[ni * 4 + 2]! - data[oi * 4 + 2]!),
        );
        if (rayDiff > 12) continue;
        sampleIdx.push(i);
        sampleE.push(data[ni * 4]!, data[ni * 4 + 1]!, data[ni * 4 + 2]!);
      }
    }
    const numSamples = sampleIdx.length;
    if (numSamples < 25) return null;

    const weights = new Float64Array(numSamples).fill(1);
    let tOls = 0, tRma = 0, stdE = 0, corr = 0, resMae = Infinity;
    const mE: [number, number, number] = [0, 0, 0];
    const mI: [number, number, number] = [0, 0, 0];
    for (let iter = 0; iter < 5; iter++) {
      let sw = 0;
      mE[0] = 0; mE[1] = 0; mE[2] = 0;
      mI[0] = 0; mI[1] = 0; mI[2] = 0;
      for (let k = 0; k < numSamples; k++) {
        const w = weights[k]!;
        const p = sampleIdx[k]! * 4;
        const eOff = k * 3;
        sw += w;
        for (let c = 0; c < 3; c++) {
          mE[c] += w * sampleE[eOff + c]!;
          mI[c] += w * data[p + c]!;
        }
      }
      if (sw <= 1e-6) return null;
      for (let c = 0; c < 3; c++) { mE[c] /= sw; mI[c] /= sw; }
      let cov = 0, varE = 0, varI = 0;
      for (let k = 0; k < numSamples; k++) {
        const w = weights[k]!;
        const p = sampleIdx[k]! * 4;
        const eOff = k * 3;
        for (let c = 0; c < 3; c++) {
          const de = sampleE[eOff + c]! - mE[c]!;
          const di = data[p + c]! - mI[c]!;
          cov += w * de * di;
          varE += w * de * de;
          varI += w * di * di;
        }
      }
      const denom = 3 * sw;
      const vE = varE / denom;
      const vI = varI / denom;
      stdE = Math.sqrt(vE);
      tOls = varE > 1e-3 ? cov / varE : 0;
      tRma = vE > 1e-3 && vI > 1 / 12 ? Math.sqrt((vI - 1 / 12) / vE) : 0;
      corr = varE > 1e-3 && varI > 1e-3 ? cov / Math.sqrt(varE * varI) : 0;
      let rSum = 0;
      for (let k = 0; k < numSamples; k++) {
        const p = sampleIdx[k]! * 4;
        const eOff = k * 3;
        let err = 0;
        for (let c = 0; c < 3; c++) {
          const bc = mI[c]! - tOls * mE[c]!;
          err += Math.abs(data[p + c]! - (tOls * sampleE[eOff + c]! + bc));
        }
        err /= 3;
        rSum += err;
        weights[k] = err <= 1.0 ? 1 : 1.0 / err;
      }
      resMae = rSum / numSamples;
    }

    let minChCorr = 1;
    for (let c = 0; c < 3; c++) {
      let cc = 0, ve = 0, vi = 0;
      for (let k = 0; k < numSamples; k++) {
        const w = weights[k]!;
        const de = sampleE[k * 3 + c]! - mE[c]!;
        const di = data[sampleIdx[k]! * 4 + c]! - mI[c]!;
        cc += w * de * di; ve += w * de * de; vi += w * di * di;
      }
      const rC = ve > 1e-3 && vi > 1e-3 ? cc / Math.sqrt(ve * vi) : 0;
      if (rC < minChCorr) minChCorr = rC;
    }
    if (stdE < 8 || corr < 0.72 || minChCorr < 0.55 || resMae > 2.0) return null;
    const t = corr >= 0.94 || tRma <= tOls ? tOls : Math.min(tRma, tOls / Math.sqrt(corr));
    const b: [number, number, number] = [mI[0] - t * mE[0], mI[1] - t * mE[1], mI[2] - t * mE[2]];
    return validateFit(t, b, stdE);
  };

  // Pass 2 (for textured/non-periodic surfaces without clean donor): 3x3 block-averaged RMA regression
  // suppresses pixel-scale quantization variance and spatial offset attenuation.
  const fitBlockRma = (): FitResult | null => {
    if (priorIsCleanDonor) return null;
    const iVals: number[] = [];
    const eVals: number[] = [];
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const i = row + x;
        if (!cleanFill[i] || dist[i]! > 8) continue;
        let ir = 0, ig = 0, ib = 0, ic = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const jRow = (y + dy) * width;
          for (let dx = -1; dx <= 1; dx++) {
            const ji = jRow + x + dx;
            if (!cleanFill[ji]) continue;
            const jp = ji * 4;
            ir += data[jp]!; ig += data[jp + 1]!; ib += data[jp + 2]!; ic++;
          }
        }
        if (ic < 5) continue;
        const ni = nearest[i]!;
        if (ni < 0) continue;
        const nx = ni % width, ny = (ni - nx) / width;
        let er = 0, eg = 0, eb = 0, ec = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ey = ny + dy;
          if (ey < 0 || ey >= height) continue;
          const eRow = ey * width;
          for (let dx = -1; dx <= 1; dx++) {
            const ex = nx + dx;
            if (ex < 0 || ex >= width) continue;
            const ei = eRow + ex;
            if (mask[ei]! >= 128 || data[ei * 4 + 3]! < 240) continue;
            const ep = ei * 4;
            er += data[ep]!; eg += data[ep + 1]!; eb += data[ep + 2]!; ec++;
          }
        }
        if (ec < 4) continue;
        iVals.push(ir / ic, ig / ic, ib / ic);
        eVals.push(er / ec, eg / ec, eb / ec);
      }
    }
    const count = iVals.length / 3;
    if (count < 30) return null;
    const mE: [number, number, number] = [0, 0, 0];
    const mI: [number, number, number] = [0, 0, 0];
    for (let k = 0; k < count; k++) {
      for (let c = 0; c < 3; c++) {
        mE[c] += eVals[k * 3 + c]!;
        mI[c] += iVals[k * 3 + c]!;
      }
    }
    for (let c = 0; c < 3; c++) { mE[c] /= count; mI[c] /= count; }
    let cov = 0, varE = 0, varI = 0, minChCorr = 1;
    for (let c = 0; c < 3; c++) {
      let cc = 0, ve = 0, vi = 0;
      for (let k = 0; k < count; k++) {
        const de = eVals[k * 3 + c]! - mE[c]!;
        const di = iVals[k * 3 + c]! - mI[c]!;
        cc += de * di; ve += de * de; vi += di * di;
      }
      cov += cc; varE += ve; varI += vi;
      const rC = ve > 1e-3 && vi > 1e-3 ? cc / Math.sqrt(ve * vi) : 0;
      if (rC < minChCorr) minChCorr = rC;
    }
    const denom = count * 3;
    const vE = varE / denom;
    const vI = varI / denom;
    const stdE = Math.sqrt(vE);
    const corr = varE > 1e-3 && varI > 1e-3 ? cov / Math.sqrt(varE * varI) : 0;
    const tRma = vE > 1e-3 && vI > 0.015 ? Math.sqrt((vI - 0.012) / vE) : 0;
    if (stdE < 6 || corr < 0.45 || minChCorr < 0.35) return null;
    const b: [number, number, number] = [mI[0] - tRma * mE[0], mI[1] - tRma * mE[1], mI[2] - tRma * mE[2]];
    return validateFit(tRma, b, stdE);
  };

  const fit = fitRayOrDonor() ?? fitBlockRma();
  if (!fit) return null;
  const { t, b, stdE } = fit;

  // When a clean donor exists, project it into the exact 8-bit quantization interval of I_obs
  // so high-frequency substrate geometry is preserved while lighting or colour drift is eliminated.
  if (priorIsCleanDonor) {
    const out = prior.slice();
    for (let i = 0; i < n; i++) {
      if (!cleanFill[i]) continue;
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        const lo = (data[p + c]! - 0.5 - b[c]!) / t;
        const hi = (data[p + c]! + 0.5 - b[c]!) / t;
        out[p + c] = Math.max(0, Math.min(255, Math.round(Math.max(lo, Math.min(hi, prior[p + c]!)))));
      }
    }
    return out;
  }

  // Reconstruct over every un-eroded fill pixel whose inverted RGB stays in gamut so the
  // remaining opaque hole contains only actual opaque border and glyph strokes.
  const reconFill = new Uint8Array(n);
  const rawRec = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (isFill[i]) {
      const vr = (data[p]! - b[0]!) / t;
      const vg = (data[p + 1]! - b[1]!) / t;
      const vb = (data[p + 2]! - b[2]!) / t;
      if (vr >= -10 && vr <= 265 && vg >= -10 && vg <= 265 && vb >= -10 && vb <= 265) {
        reconFill[i] = 1;
        rawRec[i * 3] = Math.max(0, Math.min(255, vr));
        rawRec[i * 3 + 1] = Math.max(0, Math.min(255, vg));
        rawRec[i * 3 + 2] = Math.max(0, Math.min(255, vb));
      }
    } else if (mask[i]! < 128) {
      rawRec[i * 3] = data[p]!;
      rawRec[i * 3 + 1] = data[p + 1]!;
      rawRec[i * 3 + 2] = data[p + 2]!;
    }
  }

  const denoised = data.slice();
  const opaqueHole = new Uint8Array(n);
  const sigmaR = Math.max(12, 2.0 / t);
  const invTwoSigmaR2 = 1 / (2 * sigmaR * sigmaR);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      if (mask[i]! < 128) continue;
      if (!reconFill[i]) { opaqueHole[i] = 255; continue; }
      const cr = rawRec[i * 3]!, cg = rawRec[i * 3 + 1]!, cb = rawRec[i * 3 + 2]!;
      let wr = 0, wg = 0, wb = 0, ws = 0;
      for (let dy = -3; dy <= 3; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        const nRow = ny * width;
        for (let dx = -3; dx <= 3; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const ni = nRow + nx;
          if (!reconFill[ni]) continue;
          const nr = rawRec[ni * 3]!, ng = rawRec[ni * 3 + 1]!, nb = rawRec[ni * 3 + 2]!;
          const dc2 = ((nr - cr) ** 2 + (ng - cg) ** 2 + (nb - cb) ** 2) / 3;
          const w = Math.exp(-(dx * dx + dy * dy) / 10 - dc2 * invTwoSigmaR2);
          wr += w * nr; wg += w * ng; wb += w * nb; ws += w;
        }
      }
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        const lo = (data[p + c]! - 0.5 - b[c]!) / t;
        const hi = (data[p + c]! + 0.5 - b[c]!) / t;
        const v = (c === 0 ? wr : c === 1 ? wg : wb) / ws;
        denoised[p + c] = Math.max(0, Math.min(255, Math.round(Math.max(lo, Math.min(hi, v)))));
      }
    }
  }

  // Fail-closed perimeter statistics check: verify the unmixed perimeter matches the exterior
  // mean and does not explode variance before replacing `prior`.
  let sumU = 0, sumE = 0, sqU = 0, sqE = 0, bndCount = 0;
  for (let i = 0; i < n; i++) {
    if (!cleanFill[i] || dist[i]! > 6) continue;
    const ni = nearest[i]!;
    if (ni < 0 || data[ni * 4 + 3]! < 240) continue;
    const p = i * 4, ep = ni * 4;
    for (let c = 0; c < 3; c++) {
      const uv = denoised[p + c]!, ev = data[ep + c]!;
      sumU += uv; sumE += ev;
      sqU += uv * uv; sqE += ev * ev;
    }
    bndCount += 3;
  }
  if (bndCount > 0) {
    const mU = sumU / bndCount, mE = sumE / bndCount;
    const sU = Math.sqrt(Math.max(0, sqU / bndCount - mU * mU));
    const sE = Math.sqrt(Math.max(0, sqE / bndCount - mE * mE));
    if (Math.abs(mU - mE) > Math.max(12, 0.45 * stdE) || sU > 1.45 * sE + 8) return null;
  }

  if (stdE >= 15) return fillThinOpaqueHole(denoised, opaqueHole, width, height);
  return harmonicSolveLinear(denoised, opaqueHole, width, height, false, 160);
}

function exemplarPassesBoundaryCheck(
  data: Uint8Array,
  alpha: Uint8Array,
  prior: Uint8Array,
  exemplar: Uint8Array,
  maskPts: readonly number[],
  width: number,
  height: number,
  ringSpread: number,
): boolean {
  if (!maskPts.length) return false;
  let exR = 0, exG = 0, exB = 0;
  let prR = 0, prG = 0, prB = 0;
  let seamEx = 0, seamPr = 0, seamCnt = 0;
  const checkEdge = (insideIdx: number, outsideIdx: number) => {
    if (alpha[outsideIdx]! >= 128 || data[outsideIdx * 4 + 3]! < 240) return;
    const ip = insideIdx * 4, op = outsideIdx * 4;
    for (let c = 0; c < 3; c++) {
      seamEx += Math.abs(exemplar[ip + c]! - data[op + c]!);
      seamPr += Math.abs(prior[ip + c]! - data[op + c]!);
    }
    seamCnt += 3;
  };
  for (const i of maskPts) {
    const p = i * 4;
    exR += exemplar[p]!; exG += exemplar[p + 1]!; exB += exemplar[p + 2]!;
    prR += prior[p]!; prG += prior[p + 1]!; prB += prior[p + 2]!;
    const x = i % width, y = (i - x) / width;
    if (x > 0) checkEdge(i, i - 1);
    if (x + 1 < width) checkEdge(i, i + 1);
    if (y > 0) checkEdge(i, i - width);
    if (y + 1 < height) checkEdge(i, i + width);
  }
  const n = maskPts.length;
  const meanDiff = Math.max(
    Math.abs(exR - prR) / n,
    Math.abs(exG - prG) / n,
    Math.abs(exB - prB) / n,
  );
  if (meanDiff > Math.max(8, ringSpread * 0.25)) return false;
  if (seamCnt > 0 && seamEx / seamCnt > (seamPr / seamCnt) * 1.6 + 6) return false;
  return true;
}

/**
 * Pure-CPU on-device same-photo donor patcher for periodic/repeating surfaces (browser-safe $0 fallback
 * when the paired Python worker's FFT+Poisson `donorInpaint.py` solver is not attached).
 * Searches clean unmasked donor shifts inside `fullPhoto` (when supplied and larger than `rgbCrop`) or `rgbCrop`,
 * combines top consensus donors with harmonic illumination transfer, falls back to outlier-trimmed harmonic
 * interpolation when no rigid donor fits, and applies fail-closed gamma-sRGB unmixing when measured evidence
 * proves a semi-transparent baked overlay.
 */
export function runDeviceDonorInpaint(
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  ring: Uint8Array,
  fullPhoto?: RgbaImage,
): RgbCrop {
  // When `fullPhoto` is larger than `rgbCrop`, search a wider window (up to 96 px extra context)
  // so marks wider than the tight 12 px runner pad still find clean non-overlapping same-photo donors.
  if (
    fullPhoto
    && fullPhoto.width >= rgbCrop.roi.x + rgbCrop.width
    && fullPhoto.height >= rgbCrop.roi.y + rgbCrop.height
    && (fullPhoto.width > rgbCrop.width || fullPhoto.height > rgbCrop.height)
  ) {
    const pad = Math.min(96, Math.max(rgbCrop.width, rgbCrop.height) + 16);
    const wx0 = Math.max(0, rgbCrop.roi.x - pad);
    const wy0 = Math.max(0, rgbCrop.roi.y - pad);
    const wx1 = Math.min(fullPhoto.width, rgbCrop.roi.x + rgbCrop.width + pad);
    const wy1 = Math.min(fullPhoto.height, rgbCrop.roi.y + rgbCrop.height + pad);
    const ww = wx1 - wx0;
    const wh = wy1 - wy0;
    if (ww > rgbCrop.width || wh > rgbCrop.height) {
      const offX = rgbCrop.roi.x - wx0;
      const offY = rgbCrop.roi.y - wy0;
      const winData = new Uint8Array(ww * wh * 4);
      for (let y = 0; y < wh; y += 1) {
        const srcOff = ((wy0 + y) * fullPhoto.width + wx0) * 4;
        winData.set(fullPhoto.data.subarray(srcOff, srcOff + ww * 4), y * ww * 4);
      }
      // Stamp `rgbCrop.data` over the window ROI so upstream layer edits inside `rgbCrop` are preserved.
      for (let y = 0; y < rgbCrop.height; y += 1) {
        const dstOff = ((offY + y) * ww + offX) * 4;
        winData.set(rgbCrop.data.subarray(y * rgbCrop.width * 4, (y + 1) * rgbCrop.width * 4), dstOff);
      }
      const winAlpha = new Uint8Array(ww * wh);
      const winRing = new Uint8Array(ww * wh);
      for (let y = 0; y < rgbCrop.height; y += 1) {
        const dstRow = (offY + y) * ww + offX;
        const srcRow = y * rgbCrop.width;
        winAlpha.set(alpha.subarray(srcRow, srcRow + rgbCrop.width), dstRow);
        winRing.set(ring.subarray(srcRow, srcRow + rgbCrop.width), dstRow);
      }
      const wideResult = runDeviceDonorInpaint(
        { width: ww, height: wh, roi: { x: wx0, y: wy0, width: ww, height: wh }, data: winData },
        winAlpha,
        winRing,
      );
      const sliced = new Uint8Array(rgbCrop.width * rgbCrop.height * 4);
      for (let y = 0; y < rgbCrop.height; y += 1) {
        const srcOff = ((offY + y) * ww + offX) * 4;
        sliced.set(wideResult.data.subarray(srcOff, srcOff + rgbCrop.width * 4), y * rgbCrop.width * 4);
      }
      return { width: rgbCrop.width, height: rgbCrop.height, roi: { ...rgbCrop.roi }, data: sliced };
    }
  }

  const { width, height, data, roi } = rgbCrop;
  const maskBox = maskBoundingBox(alpha, width, height, 128);
  if (!maskBox) return { width, height, roi: { ...roi }, data: data.slice() };

  const n = width * height;
  const luma = new Float32Array(n);
  const gx = new Float32Array(n);
  const gy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    luma[i] = 0.2126 * data[p]! + 0.7152 * data[p + 1]! + 0.0722 * data[p + 2]!;
  }
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      gx[i] = (luma[i + 1]! - luma[i - 1]!) * 0.5;
      gy[i] = (luma[i + width]! - luma[i - width]!) * 0.5;
    }
  }

  const ringPts: { readonly x: number; readonly y: number; readonly r: number; readonly g: number; readonly b: number; readonly gx: number; readonly gy: number }[] = [];
  const stride = maskBox.width * maskBox.height > 4096 ? 2 : 1;
  for (let y = 0; y < height; y += stride) {
    const row = y * width;
    for (let x = 0; x < width; x += stride) {
      const i = row + x;
      if (ring[i]! < 128 || alpha[i]! >= 128) continue;
      const o = i * 4;
      if (data[o + 3]! < 240) continue;
      ringPts.push({ x, y, r: data[o]!, g: data[o + 1]!, b: data[o + 2]!, gx: gx[i]!, gy: gy[i]! });
    }
  }
  if (ringPts.length < 8) return fillMatchRing(rgbCrop, alpha, ring);

  // Measure the clean surround's observed tonal bounds so a donor shift on a low-contrast
  // surface cannot secretly copy an unrelated shadow or feature inside its interior.
  const ringR = ringPts.map(p => p.r).sort((a, b) => a - b);
  const ringG = ringPts.map(p => p.g).sort((a, b) => a - b);
  const ringB = ringPts.map(p => p.b).sort((a, b) => a - b);
  const ringSpread = Math.max(
    percentileSorted(ringR, 0.85) - percentileSorted(ringR, 0.15),
    percentileSorted(ringG, 0.85) - percentileSorted(ringG, 0.15),
    percentileSorted(ringB, 0.85) - percentileSorted(ringB, 0.15),
  );
  const rangePad = Math.max(8, ringSpread * 0.25);
  const rLo = ringR[0]! - rangePad;
  const rHi = ringR[ringR.length - 1]! + rangePad;
  const gLo = ringG[0]! - rangePad;
  const gHi = ringG[ringG.length - 1]! + rangePad;
  const bLo = ringB[0]! - rangePad;
  const bHi = ringB[ringB.length - 1]! + rangePad;
  const rejectExtremeInterior = ringSpread <= 20;
  const maxAllowedOutlier = Math.max(18, ringSpread * 0.9);

  const maskPts: number[] = [];
  for (let y = maskBox.y; y < maskBox.y + maskBox.height; y++) {
    const row = y * width;
    for (let x = maskBox.x; x < maskBox.x + maskBox.width; x++) {
      if (alpha[row + x]! >= 128) maskPts.push(row + x);
    }
  }
  const maskCheckStep = Math.max(1, Math.floor(maskPts.length / 256));
  const ringStep = ringPts.length > 320 ? 2 : 1;

  const minDx = -maskBox.x;
  const maxDx = width - (maskBox.x + maskBox.width);
  const minDy = -maskBox.y;
  const maxDy = height - (maskBox.y + maskBox.height);

  const fitsCleanDonor = (dx: number, dy: number): boolean => {
    if (Math.abs(dx) >= maskBox.width || Math.abs(dy) >= maskBox.height) return true;
    for (const idx of maskPts) {
      if (alpha[idx + dy * width + dx]! >= 128) return false;
    }
    return true;
  };

  interface DonorCandidate {
    readonly score: number;
    readonly rgbMae: number;
    readonly dx: number;
    readonly dy: number;
    readonly dr: number;
    readonly dg: number;
    readonly db: number;
  }

  const evalShift = (dx: number, dy: number): DonorCandidate | null => {
    if (dx === 0 && dy === 0) return null;
    if (dx < minDx || dx > maxDx || dy < minDy || dy > maxDy) return null;
    for (let k = 0; k < maskPts.length; k += maskCheckStep) {
      const idx = maskPts[k]!;
      const mx = idx % width;
      const my = (idx - mx) / width;
      const sx = mx + dx;
      const sy = my + dy;
      if (sx < 0 || sx >= width || sy < 0 || sy >= height) return null;
      if (alpha[sy * width + sx]! >= 128) return null;
    }
    let sumDr = 0, sumDg = 0, sumDb = 0, cnt = 0;
    for (let k = 0; k < ringPts.length; k += ringStep) {
      const p = ringPts[k]!;
      const sx = p.x + dx;
      const sy = p.y + dy;
      if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
      if (alpha[sy * width + sx]! >= 128) continue;
      const so = (sy * width + sx) * 4;
      if (data[so + 3]! < 240) continue;
      sumDr += p.r - data[so]!;
      sumDg += p.g - data[so + 1]!;
      sumDb += p.b - data[so + 2]!;
      cnt++;
    }
    if (cnt < Math.max(6, Math.floor((ringPts.length / ringStep) * 0.25))) return null;
    const dr = Math.max(-36, Math.min(36, sumDr / cnt));
    const dg = Math.max(-36, Math.min(36, sumDg / cnt));
    const db = Math.max(-36, Math.min(36, sumDb / cnt));

    // Reject shifts whose illumination-adjusted interior introduces extreme colours absent from the ring.
    let intExcessSum = 0, intSamples = 0;
    for (let k = 0; k < maskPts.length; k += maskCheckStep) {
      const idx = maskPts[k]!;
      const mx = idx % width;
      const my = (idx - mx) / width;
      const so = ((my + dy) * width + (mx + dx)) * 4;
      if (data[so + 3]! < 240) return null;
      const vr = data[so]! + dr;
      const vg = data[so + 1]! + dg;
      const vb = data[so + 2]! + db;
      const exR = vr < rLo ? rLo - vr : vr > rHi ? vr - rHi : 0;
      const exG = vg < gLo ? gLo - vg : vg > gHi ? vg - gHi : 0;
      const exB = vb < bLo ? bLo - vb : vb > bHi ? vb - bHi : 0;
      const ex = Math.max(exR, exG, exB);
      if (rejectExtremeInterior && ex > maxAllowedOutlier) return null;
      intExcessSum += ex;
      intSamples++;
    }

    let rgbErr = 0, gradErr = 0;
    for (let k = 0; k < ringPts.length; k += ringStep) {
      const p = ringPts[k]!;
      const sx = p.x + dx;
      const sy = p.y + dy;
      if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
      if (alpha[sy * width + sx]! >= 128) continue;
      const si = sy * width + sx;
      const so = si * 4;
      if (data[so + 3]! < 240) continue;
      rgbErr += Math.abs(p.r - (data[so]! + dr))
        + Math.abs(p.g - (data[so + 1]! + dg))
        + Math.abs(p.b - (data[so + 2]! + db));
      gradErr += Math.abs(p.gx - gx[si]!) + Math.abs(p.gy - gy[si]!);
    }
    const rgbMae = rgbErr / (cnt * 3);
    const gradMae = gradErr / (cnt * 2);
    const interiorPenalty = intSamples ? 2.0 * (intExcessSum / intSamples) : 0;
    const score = rgbMae + 0.7 * gradMae + interiorPenalty + 0.08 * (Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3;
    return { score, rgbMae, dx, dy, dr, dg, db };
  };

  let prior: Uint8Array;
  let priorIsCleanDonor = false;

  // On ultra-flat surfaces (virtually zero tonal spread), smooth trimmed harmonic interpolation
  // avoids importing uncorrelated donor noise; otherwise search same-photo donors with interior bounds.
  if (ringSpread <= 4) {
    prior = harmonicSolveLinear(data, alpha, width, height, true);
  } else {
    const candidates: DonorCandidate[] = [];
    const seen = new Set<number>();
    const span = width + height + 16;
    const tryShift = (dx: number, dy: number) => {
      const key = (dy + span) * (2 * span) + (dx + span);
      if (seen.has(key)) return;
      seen.add(key);
      const res = evalShift(dx, dy);
      if (res && fitsCleanDonor(dx, dy)) candidates.push(res);
    };

    const coarseStep = Math.max(1, Math.min(3, Math.floor(Math.max(width, height) / 96)));
    for (let dy = minDy; dy <= maxDy; dy += coarseStep) {
      for (let dx = minDx; dx <= maxDx; dx += coarseStep) tryShift(dx, dy);
    }
    // Always inspect pure vertical (dx = 0) and pure horizontal (dy = 0) shifts at 1-px stride
    // so axis-aligned grooves, seams, and shading bands are never skipped by coarseStep parity.
    for (let dy = minDy; dy <= maxDy; dy++) tryShift(0, dy);
    for (let dx = minDx; dx <= maxDx; dx++) tryShift(dx, 0);

    candidates.sort((a, b) => a.score - b.score);
    const topCoarse = candidates.slice(0, 8);
    for (const peak of topCoarse) {
      for (let dy = peak.dy - coarseStep; dy <= peak.dy + coarseStep; dy++) {
        for (let dx = peak.dx - coarseStep; dx <= peak.dx + coarseStep; dx++) tryShift(dx, dy);
      }
    }
    candidates.sort((a, b) => a.score - b.score);

    const best = candidates[0];
    if (best && best.rgbMae <= 7.5 && best.score <= 11.5) {
      priorIsCleanDonor = true;
      const chosen: DonorCandidate[] = [best];
      for (let k = 1; k < candidates.length && chosen.length < 5; k++) {
        const cand = candidates[k]!;
        if (cand.score > best.score * 1.15) break;
        if (chosen.every(prev => Math.hypot(cand.dx - prev.dx, cand.dy - prev.dy) >= 4)) {
          chosen.push(cand);
        }
      }
      const consR = new Float32Array(n);
      const consG = new Float32Array(n);
      const consB = new Float32Array(n);
      const bndValid = new Uint8Array(n);
      const stride = width + 2;
      const dGrid = new Float32Array(stride * (height + 2) * 4);

      // Compute consensus donor only at mask pixels (guaranteed clean by fitsCleanDonor)
      // and at exterior boundary pixels where at least one chosen donor taps clean unmasked pixels.
      for (const i of maskPts) {
        const x = i % width, y = (i - x) / width;
        let r = 0, g = 0, b = 0, wSum = 0;
        for (const c of chosen) {
          const w = 1 / Math.max(0.5, c.score);
          const sp = ((y + c.dy) * width + (x + c.dx)) * 4;
          r += w * (data[sp]! + c.dr);
          g += w * (data[sp + 1]! + c.dg);
          b += w * (data[sp + 2]! + c.db);
          wSum += w;
        }
        consR[i] = r / wSum;
        consG[i] = g / wSum;
        consB[i] = b / wSum;
      }

      const markBoundary = (ni: number) => {
        if (alpha[ni]! >= 128 || bndValid[ni] || data[ni * 4 + 3]! < 240) return;
        const nx = ni % width, ny = (ni - nx) / width;
        let r = 0, g = 0, b = 0, wSum = 0;
        for (const c of chosen) {
          const sx = nx + c.dx, sy = ny + c.dy;
          if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
          const si = sy * width + sx;
          if (alpha[si]! >= 128 || data[si * 4 + 3]! < 240) continue;
          const w = 1 / Math.max(0.5, c.score);
          const sp = si * 4;
          r += w * (data[sp]! + c.dr);
          g += w * (data[sp + 1]! + c.dg);
          b += w * (data[sp + 2]! + c.db);
          wSum += w;
        }
        if (wSum <= 0) return;
        bndValid[ni] = 1;
        const p = ni * 4;
        const g4 = ((ny + 1) * stride + (nx + 1)) * 4;
        dGrid[g4] = Math.max(-22, Math.min(22, data[p]! - r / wSum));
        dGrid[g4 + 1] = Math.max(-22, Math.min(22, data[p + 1]! - g / wSum));
        dGrid[g4 + 2] = Math.max(-22, Math.min(22, data[p + 2]! - b / wSum));
      };
      for (const i of maskPts) {
        const x = i % width, y = (i - x) / width;
        if (x > 0) markBoundary(i - 1);
        if (x + 1 < width) markBoundary(i + 1);
        if (y > 0) markBoundary(i - width);
        if (y + 1 < height) markBoundary(i + width);
      }

      // Solve harmonic illumination delta (target - consensusDonor) inside mask so seams stay
      // continuous and local shading gradients follow the target rather than the donor's lighting.
      // Unwritten exterior neighbors stay 0 in `dGrid`, so only degree varies per mask pixel.
      const sorPts = new Uint32Array(maskPts.length);
      const sorDegs = new Uint8Array(maskPts.length);
      const maskPadAll = new Uint32Array(maskPts.length);
      let sorCount = 0;
      for (let k = 0; k < maskPts.length; k++) {
        const i = maskPts[k]!;
        const x = i % width, y = (i - x) / width;
        const pPad = (y + 1) * stride + (x + 1);
        maskPadAll[k] = pPad;
        let deg = 0;
        if (x > 0 && (alpha[i - 1]! >= 128 || bndValid[i - 1])) deg++;
        if (x + 1 < width && (alpha[i + 1]! >= 128 || bndValid[i + 1])) deg++;
        if (y > 0 && (alpha[i - width]! >= 128 || bndValid[i - width])) deg++;
        if (y + 1 < height && (alpha[i + width]! >= 128 || bndValid[i + width])) deg++;
        if (deg > 0) {
          sorPts[sorCount] = pPad;
          sorDegs[sorCount] = deg;
          sorCount++;
        }
      }
      const deltaIters = maskPts.length > 40_000 ? 70 : 180;
      if (sorCount > 0) {
        solveHarmonicSor(dGrid, stride, height + 2, sorPts, sorDegs, sorCount, deltaIters, 1.85);
      }
      prior = data.slice();
      for (let k = 0; k < maskPts.length; k++) {
        const i = maskPts[k]!;
        const p = i * 4;
        const g4 = maskPadAll[k]! * 4;
        prior[p] = Math.max(0, Math.min(255, Math.round(consR[i]! + dGrid[g4]!)));
        prior[p + 1] = Math.max(0, Math.min(255, Math.round(consG[i]! + dGrid[g4 + 1]!)));
        prior[p + 2] = Math.max(0, Math.min(255, Math.round(consB[i]! + dGrid[g4 + 2]!)));
        prior[p + 3] = data[p + 3]!;
      }
    } else {
      prior = harmonicSolveLinear(data, alpha, width, height, true);
    }
  }

  const unmixed = unmixBakedTranslucentOverlay(data, alpha, prior, width, height, priorIsCleanDonor);
  if (unmixed) return { width, height, roi: { ...roi }, data: unmixed };
  if (!priorIsCleanDonor && ringSpread > 28) {
    const exemplar = exemplarInpaint(data, alpha, width, height, maskBox);
    if (exemplar && exemplarPassesBoundaryCheck(data, alpha, prior, exemplar, maskPts, width, height, ringSpread)) {
      return { width, height, roi: { ...roi }, data: exemplar };
    }
  }
  return { width, height, roi: { ...roi }, data: prior };
}

export const inpaintSourcePlugin: SourcePlugin = Object.freeze({
  id: 'builtin:inpaint',
  canHandle(source: Source): boolean {
    return 'inpaint' in source;
  },
  async execute(source: Source, rgbCrop: RgbCrop, alpha: Uint8Array, ring: Uint8Array, ctx: SourceExecutionContext) {
    if (!('inpaint' in source)) throw new TypeError('inpaintSourcePlugin received a non-inpaint Source.');
    if (source.inpaint === 'donor') {
      if (ctx.runWorkerDonorInpaint) {
        return ctx.runWorkerDonorInpaint({ rgbCrop, alpha, ring, fullPhoto: ctx.fullPhoto });
      }
      return { ...runDeviceDonorInpaint(rgbCrop, alpha, ring, ctx.fullPhoto), deviceDonorReplay: true as const };
    }
    if (!ctx.runWorkerLamaInpaint) {
      throw new SourceUnavailableError('inpaint:lama', 'Paired local worker LaMa inpainting is unavailable.');
    }
    return ctx.runWorkerLamaInpaint({ rgbCrop, alpha });
  },
});
