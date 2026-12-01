import { maskBoundingBox } from '@/lib/automation/generalImage/sceneModelAnalysis';
import type { RgbaImage } from '@/lib/marketplace/types';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { fillMatchRing } from './fillSource';
import { SourceUnavailableError, type SourceExecutionContext, type SourcePlugin } from './types';

function percentileSorted(values: readonly number[], fraction: number): number {
  if (!values.length) return 0;
  return values[Math.min(values.length - 1, Math.max(0, Math.floor(values.length * fraction)))]!;
}

/**
 * Solves Laplace's equation inside `mask >= 128` in sRGB with optional outlier clamping on the
 * 1-px Dirichlet boundary so isolated specular glints or dark grooves cannot bias smooth interiors.
 */
function harmonicSolveSrgb(
  data: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
  trimBoundaryOutliers: boolean,
  maxIters = 220,
): Uint8Array {
  const n = width * height;
  const rgb = new Float32Array(n * 3);
  const pts: number[] = [];
  const bndR: number[] = [], bndG: number[] = [], bndB: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    rgb[i * 3] = data[p]!;
    rgb[i * 3 + 1] = data[p + 1]!;
    rgb[i * 3 + 2] = data[p + 2]!;
    if (mask[i]! >= 128) pts.push(i);
  }
  if (!pts.length) return data.slice();

  for (const i of pts) {
    const x = i % width, y = (i - x) / width;
    if (x > 0 && mask[i - 1]! < 128 && data[(i - 1) * 4 + 3]! >= 240) {
      bndR.push(data[(i - 1) * 4]!); bndG.push(data[(i - 1) * 4 + 1]!); bndB.push(data[(i - 1) * 4 + 2]!);
    }
    if (x + 1 < width && mask[i + 1]! < 128 && data[(i + 1) * 4 + 3]! >= 240) {
      bndR.push(data[(i + 1) * 4]!); bndG.push(data[(i + 1) * 4 + 1]!); bndB.push(data[(i + 1) * 4 + 2]!);
    }
    if (y > 0 && mask[i - width]! < 128 && data[(i - width) * 4 + 3]! >= 240) {
      bndR.push(data[(i - width) * 4]!); bndG.push(data[(i - width) * 4 + 1]!); bndB.push(data[(i - width) * 4 + 2]!);
    }
    if (y + 1 < height && mask[i + width]! < 128 && data[(i + width) * 4 + 3]! >= 240) {
      bndR.push(data[(i + width) * 4]!); bndG.push(data[(i + width) * 4 + 1]!); bndB.push(data[(i + width) * 4 + 2]!);
    }
  }
  if (!bndR.length) return data.slice();

  bndR.sort((a, b) => a - b);
  bndG.sort((a, b) => a - b);
  bndB.sort((a, b) => a - b);
  const medR = percentileSorted(bndR, 0.5);
  const medG = percentileSorted(bndG, 0.5);
  const medB = percentileSorted(bndB, 0.5);

  if (trimBoundaryOutliers && bndR.length >= 16) {
    const loR = percentileSorted(bndR, 0.1) - 10, hiR = percentileSorted(bndR, 0.9) + 10;
    const loG = percentileSorted(bndG, 0.1) - 10, hiG = percentileSorted(bndG, 0.9) + 10;
    const loB = percentileSorted(bndB, 0.1) - 10, hiB = percentileSorted(bndB, 0.9) + 10;
    for (const i of pts) {
      const x = i % width, y = (i - x) / width;
      const clampNbr = (ni: number) => {
        if (mask[ni]! >= 128) return;
        rgb[ni * 3] = Math.max(loR, Math.min(hiR, rgb[ni * 3]!));
        rgb[ni * 3 + 1] = Math.max(loG, Math.min(hiG, rgb[ni * 3 + 1]!));
        rgb[ni * 3 + 2] = Math.max(loB, Math.min(hiB, rgb[ni * 3 + 2]!));
      };
      if (x > 0) clampNbr(i - 1);
      if (x + 1 < width) clampNbr(i + 1);
      if (y > 0) clampNbr(i - width);
      if (y + 1 < height) clampNbr(i + width);
    }
  }

  for (const i of pts) {
    rgb[i * 3] = medR;
    rgb[i * 3 + 1] = medG;
    rgb[i * 3 + 2] = medB;
  }

  const iters = pts.length > 40_000 ? Math.min(maxIters, 80) : maxIters;
  const omega = 1.85;
  for (let iter = 0; iter < iters; iter++) {
    for (const i of pts) {
      const x = i % width, y = (i - x) / width;
      let ar = 0, ag = 0, ab = 0, deg = 0;
      if (x > 0) { ar += rgb[(i - 1) * 3]!; ag += rgb[(i - 1) * 3 + 1]!; ab += rgb[(i - 1) * 3 + 2]!; deg++; }
      if (x + 1 < width) { ar += rgb[(i + 1) * 3]!; ag += rgb[(i + 1) * 3 + 1]!; ab += rgb[(i + 1) * 3 + 2]!; deg++; }
      if (y > 0) { ar += rgb[(i - width) * 3]!; ag += rgb[(i - width) * 3 + 1]!; ab += rgb[(i - width) * 3 + 2]!; deg++; }
      if (y + 1 < height) { ar += rgb[(i + width) * 3]!; ag += rgb[(i + width) * 3 + 1]!; ab += rgb[(i + width) * 3 + 2]!; deg++; }
      if (!deg) continue;
      rgb[i * 3] = rgb[i * 3]! + omega * (ar / deg - rgb[i * 3]!);
      rgb[i * 3 + 1] = rgb[i * 3 + 1]! + omega * (ag / deg - rgb[i * 3 + 1]!);
      rgb[i * 3 + 2] = rgb[i * 3 + 2]! + omega * (ab / deg - rgb[i * 3 + 2]!);
    }
  }

  const out = data.slice();
  for (const i of pts) {
    const p = i * 4;
    out[p] = Math.max(0, Math.min(255, Math.round(rgb[i * 3]!)));
    out[p + 1] = Math.max(0, Math.min(255, Math.round(rgb[i * 3 + 1]!)));
    out[p + 2] = Math.max(0, Math.min(255, Math.round(rgb[i * 3 + 2]!)));
    out[p + 3] = data[p + 3]!;
  }
  return out;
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

/**
 * Detects and unmixes a uniform semi-transparent overlay baked in gamma-encoded sRGB
 * (`I_obs = (1 - a) * I_clean + a * C`, per `physics.md`). Uses directional boundary pairs
 * or 3x3 block-averaged reduced-major-axis regression with per-channel correlation and
 * boundary-jump validation so opaque marks and mismatched surfaces leave `prior` byte-identical.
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
  // Erode by 1 px so anti-aliased text or border fringes are excluded from the regression.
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
  }

  const validateFit = (t: number, b: readonly [number, number, number]): FitResult | null => {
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
    return { t, b };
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

    // Require consistent positive correlation in every colour channel independently.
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
    // Debias OLS attenuation when r < 0.94 without overshooting tRma.
    const t = corr >= 0.94 || tRma <= tOls ? tOls : Math.min(tRma, tOls / Math.sqrt(corr));
    const b: [number, number, number] = [mI[0] - t * mE[0], mI[1] - t * mE[1], mI[2] - t * mE[2]];
    return validateFit(t, b);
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
    return validateFit(tRma, b);
  };

  const fit = fitRayOrDonor() ?? fitBlockRma();
  if (!fit) return null;
  const { t, b } = fit;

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

  // Otherwise invert the translucent fill, edge-preserving denoise 1/t quantization jitter,
  // clamp back into the quantization band, and harmonically fill only the thin opaque outline/text.
  const rawRec = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (cleanFill[i]) {
      for (let c = 0; c < 3; c++) rawRec[i * 3 + c] = Math.max(0, Math.min(255, (data[p + c]! - b[c]!) / t));
    } else if (mask[i]! < 128) {
      for (let c = 0; c < 3; c++) rawRec[i * 3 + c] = data[p + c]!;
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
      if (!cleanFill[i]) { opaqueHole[i] = 255; continue; }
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
          if (!cleanFill[ni]) continue;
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

  // Fail-closed boundary check: reject unmixing if its perimeter fill disagrees with the clean
  // exterior worse than the harmonic prior (e.g. mis-estimated transmittance on textured surfaces).
  let unmixJump = 0, priorJump = 0, bndCount = 0;
  for (let i = 0; i < n; i++) {
    if (!cleanFill[i] || dist[i]! > 6) continue;
    const ni = nearest[i]!;
    if (ni < 0 || data[ni * 4 + 3]! < 240) continue;
    const p = i * 4, ep = ni * 4;
    for (let c = 0; c < 3; c++) {
      unmixJump += Math.abs(denoised[p + c]! - data[ep + c]!);
      priorJump += Math.abs(prior[p + c]! - data[ep + c]!);
    }
    bndCount++;
  }
  if (bndCount > 0 && unmixJump > priorJump * 1.15 + bndCount * 3 * 2.5) return null;

  return harmonicSolveSrgb(denoised, opaqueHole, width, height, false, 160);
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

  // Measure the clean surround's tonal range so a donor shift cannot secretly copy an unrelated
  // shadow, screw, or logo inside its interior while matching only the perimeter ring.
  const ringR = ringPts.map(p => p.r).sort((a, b) => a - b);
  const ringG = ringPts.map(p => p.g).sort((a, b) => a - b);
  const ringB = ringPts.map(p => p.b).sort((a, b) => a - b);
  const ringSpread = Math.max(
    percentileSorted(ringR, 0.85) - percentileSorted(ringR, 0.15),
    percentileSorted(ringG, 0.85) - percentileSorted(ringG, 0.15),
    percentileSorted(ringB, 0.85) - percentileSorted(ringB, 0.15),
  );
  const rangePad = Math.max(8, ringSpread * 0.35);
  const rLo = percentileSorted(ringR, 0.05) - rangePad;
  const rHi = percentileSorted(ringR, 0.95) + rangePad;
  const gLo = percentileSorted(ringG, 0.05) - rangePad;
  const gHi = percentileSorted(ringG, 0.95) + rangePad;
  const bLo = percentileSorted(ringB, 0.05) - rangePad;
  const bHi = percentileSorted(ringB, 0.95) + rangePad;
  const maxAllowedOutlier = Math.max(18, ringSpread * 0.75);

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
      if (ex > maxAllowedOutlier) return null;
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

  // On nearly flat, low-spread surfaces (no grooves or periodic features), smooth trimmed
  // harmonic interpolation avoids importing uncorrelated donor grain or distant shadow edges.
  if (ringSpread <= 8) {
    prior = harmonicSolveSrgb(data, alpha, width, height, true);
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
      const dR = new Float32Array(n);
      const dG = new Float32Array(n);
      const dB = new Float32Array(n);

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
        dR[ni] = Math.max(-22, Math.min(22, data[p]! - r / wSum));
        dG[ni] = Math.max(-22, Math.min(22, data[p + 1]! - g / wSum));
        dB[ni] = Math.max(-22, Math.min(22, data[p + 2]! - b / wSum));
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
      const deltaIters = maskPts.length > 40_000 ? 70 : 180;
      for (let iter = 0; iter < deltaIters; iter++) {
        for (const i of maskPts) {
          const x = i % width, y = (i - x) / width;
          let ar = 0, ag = 0, ab = 0, deg = 0;
          if (x > 0 && (alpha[i - 1]! >= 128 || bndValid[i - 1])) {
            ar += dR[i - 1]!; ag += dG[i - 1]!; ab += dB[i - 1]!; deg++;
          }
          if (x + 1 < width && (alpha[i + 1]! >= 128 || bndValid[i + 1])) {
            ar += dR[i + 1]!; ag += dG[i + 1]!; ab += dB[i + 1]!; deg++;
          }
          if (y > 0 && (alpha[i - width]! >= 128 || bndValid[i - width])) {
            ar += dR[i - width]!; ag += dG[i - width]!; ab += dB[i - width]!; deg++;
          }
          if (y + 1 < height && (alpha[i + width]! >= 128 || bndValid[i + width])) {
            ar += dR[i + width]!; ag += dG[i + width]!; ab += dB[i + width]!; deg++;
          }
          if (!deg) continue;
          dR[i] = dR[i]! + 1.85 * (ar / deg - dR[i]!);
          dG[i] = dG[i]! + 1.85 * (ag / deg - dG[i]!);
          dB[i] = dB[i]! + 1.85 * (ab / deg - dB[i]!);
        }
      }
      prior = data.slice();
      for (const i of maskPts) {
        const p = i * 4;
        prior[p] = Math.max(0, Math.min(255, Math.round(consR[i]! + dR[i]!)));
        prior[p + 1] = Math.max(0, Math.min(255, Math.round(consG[i]! + dG[i]!)));
        prior[p + 2] = Math.max(0, Math.min(255, Math.round(consB[i]! + dB[i]!)));
        prior[p + 3] = data[p + 3]!;
      }
    } else {
      prior = harmonicSolveSrgb(data, alpha, width, height, true);
    }
  }

  const unmixed = unmixBakedTranslucentOverlay(data, alpha, prior, width, height, priorIsCleanDonor);
  return { width, height, roi: { ...roi }, data: unmixed ?? prior };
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
