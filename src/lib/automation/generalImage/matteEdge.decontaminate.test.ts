import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Rgb, RgbCrop } from './layerProgramTypes';
import {
  decontaminateMatteRim,
  type MatteDecontaminationOptions,
  type MatteDecontaminationResult,
} from './matteEdge';

const REF_MIN_SEPARATION_SQUARED = 0.0025;
const REF_DT_INF = 1e18;
const REF_RIM_SEG_CELL = 16;

function refDt1d(
  f: Float32Array,
  n: number,
  outD: Float32Array,
  outIdx: Int32Array,
  v: Int32Array,
  z: Float32Array,
): void {
  let k = 0;
  let hasSeed = false;
  for (let q = 0; q < n; q++) {
    const fq = f[q]!;
    if (fq >= REF_DT_INF * 0.5) continue;
    if (!hasSeed) {
      v[0] = q;
      z[0] = -Infinity;
      z[1] = Infinity;
      hasSeed = true;
      continue;
    }
    while (true) {
      const vk = v[k]!;
      const s = ((fq + q * q) - (f[vk]! + vk * vk)) / (2 * (q - vk));
      if (s > z[k]!) {
        k++;
        v[k] = q;
        z[k] = s;
        z[k + 1] = Infinity;
        break;
      }
      if (k === 0) {
        v[0] = q;
        z[0] = -Infinity;
        z[1] = Infinity;
        break;
      }
      k--;
    }
  }
  if (!hasSeed) {
    outD.fill(REF_DT_INF, 0, n);
    outIdx.fill(-1, 0, n);
    return;
  }
  let idx = 0;
  for (let q = 0; q < n; q++) {
    while (z[idx + 1]! < q) idx++;
    const best = v[idx]!;
    const dq = q - best;
    outD[q] = dq * dq + f[best]!;
    outIdx[q] = best;
  }
}

function refEuclideanDistanceAndNearest(
  seeds: Uint8Array,
  width: number,
  height: number,
): { readonly dist: Float32Array; readonly nearest: Int32Array } {
  const count = width * height;
  const maxDim = Math.max(width, height);
  const f = new Float32Array(maxDim);
  const dTmp = new Float32Array(maxDim);
  const idxTmp = new Int32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float32Array(maxDim + 1);
  const colDist = new Float32Array(count);
  const colSeedY = new Int32Array(count);

  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      f[y] = seeds[y * width + x]! ? 0 : REF_DT_INF;
    }
    refDt1d(f, height, dTmp, idxTmp, v, z);
    for (let y = 0; y < height; y++) {
      const i = y * width + x;
      colDist[i] = dTmp[y]!;
      colSeedY[i] = idxTmp[y]!;
    }
  }

  const dist = new Float32Array(count);
  const nearest = new Int32Array(count);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) f[x] = colDist[row + x]!;
    refDt1d(f, width, dTmp, idxTmp, v, z);
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const sx = idxTmp[x]!;
      const sy = sx >= 0 ? colSeedY[row + sx]! : -1;
      dist[i] = sx >= 0 && sy >= 0 ? Math.sqrt(dTmp[x]!) : REF_DT_INF;
      nearest[i] = sx >= 0 && sy >= 0 ? sy * width + sx : -1;
    }
  }
  return { dist, nearest };
}

function refSampleCleanLinear(
  lin: Float32Array,
  known: Uint8Array,
  width: number,
  height: number,
  index: number,
  out: Float64Array,
): void {
  const x = index % width;
  const y = Math.floor(index / width);
  let sr = 0, sg = 0, sb = 0, count = 0;
  for (let dy = -1; dy <= 1; dy++) {
    const yy = y + dy;
    if (yy < 0 || yy >= height) continue;
    const row = yy * width;
    for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx;
      if (xx < 0 || xx >= width) continue;
      const j = row + xx;
      if (!known[j]) continue;
      const p = j * 3;
      sr += lin[p]!;
      sg += lin[p + 1]!;
      sb += lin[p + 2]!;
      count++;
    }
  }
  if (count > 0) {
    out[0] = sr / count;
    out[1] = sg / count;
    out[2] = sb / count;
  } else {
    const p = index * 3;
    out[0] = lin[p]!;
    out[1] = lin[p + 1]!;
    out[2] = lin[p + 2]!;
  }
}

/** Exact pre-optimization column-major reference implementation for bit-identical parity testing. */
function referenceDecontaminateMatteRim(
  crop: RgbCrop,
  subjectAlpha: Uint8Array,
  options: MatteDecontaminationOptions = {},
): MatteDecontaminationResult {
  const { width, height, data } = crop;
  const count = width * height;
  const rimRadius = Math.max(2, Math.min(5, Math.round(options.rimRadiusPx ?? 5)));
  const chromaRadius = Math.max(2, Math.min(4, Math.round(options.chromaPullbackPx ?? 4)));
  const permission = options.permission;
  const runColorLine = options.colorLineUnmix !== false;
  const runChroma = options.chromaPullback !== false;

  const outData = data.slice();
  const fgData = data.slice();
  const alphaHat = subjectAlpha.slice();
  let reached = 0, triggered = 0, colorLineUnmixed = 0, chromaPulledBack = 0, adversarialRejected = 0;

  const inside = new Uint8Array(count);
  const outside = new Uint8Array(count);
  let insideCount = 0, softCount = 0;
  for (let i = 0; i < count; i++) {
    const a = subjectAlpha[i]!;
    if (a >= 128) {
      inside[i] = 1;
      insideCount++;
    } else {
      outside[i] = 1;
    }
    if (a > 5 && a < 250) softCount++;
  }
  const hasSoft = softCount > 0;
  if (insideCount === 0 || insideCount === count) {
    return {
      raster: { width, height, data: outData },
      alpha: alphaHat,
      foreground: { ...crop, data: fgData },
      counters: { reached, triggered, colorLineUnmixed, chromaPulledBack, adversarialRejected },
    };
  }

  const { dist: dIn, nearest: nearOutside } = refEuclideanDistanceAndNearest(outside, width, height);
  const { dist: dOut } = refEuclideanDistanceAndNearest(inside, width, height);

  const lin = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const p4 = i * 4, p3 = i * 3;
    lin[p3] = SRGB8_TO_LINEAR[data[p4]!]!;
    lin[p3 + 1] = SRGB8_TO_LINEAR[data[p4 + 1]!]!;
    lin[p3 + 2] = SRGB8_TO_LINEAR[data[p4 + 2]!]!;
  }

  const coarseFg = new Uint8Array(count);
  const knownBg = new Uint8Array(count);
  let coarseFgCount = 0, knownBgCount = 0;
  for (let i = 0; i < count; i++) {
    if (data[i * 4 + 3] !== 255) continue;
    if (inside[i] && dIn[i]! > rimRadius + 0.5) {
      coarseFg[i] = 1;
      coarseFgCount++;
    } else if (!inside[i] && dOut[i]! > 2.0) {
      knownBg[i] = 1;
      knownBgCount++;
    }
  }
  if (coarseFgCount < 16) {
    for (let i = 0; i < count; i++) {
      if (inside[i] && dIn[i]! > 2.5 && data[i * 4 + 3] === 255) {
        coarseFg[i] = 1;
        coarseFgCount++;
      }
    }
  }
  if (knownBgCount < 16) {
    for (let i = 0; i < count; i++) {
      if (!inside[i] && data[i * 4 + 3] === 255) {
        knownBg[i] = 1;
        knownBgCount++;
      }
    }
  }
  if (coarseFgCount === 0 || knownBgCount === 0) {
    return {
      raster: { width, height, data: outData },
      alpha: alphaHat,
      foreground: { ...crop, data: fgData },
      counters: { reached, triggered, colorLineUnmixed, chromaPulledBack, adversarialRejected },
    };
  }

  const { nearest: nearCoarseFg } = refEuclideanDistanceAndNearest(coarseFg, width, height);
  const { nearest: nearBg } = refEuclideanDistanceAndNearest(knownBg, width, height);
  const fBuf = new Float64Array(3);
  const bBuf = new Float64Array(3);
  const modified = new Uint8Array(count);

  if (runChroma) {
    const linNext = lin.slice();
    for (let i = 0; i < count; i++) {
      if (!inside[i] || dIn[i]! > chromaRadius + 0.25) continue;
      if (permission && !permission[i]) continue;
      if (data[i * 4 + 3] !== 255) continue;
      const nf = nearCoarseFg[i]!, nb = nearBg[i]!;
      if (nf < 0 || nb < 0) continue;
      reached++;
      refSampleCleanLinear(lin, coarseFg, width, height, nf, fBuf);
      refSampleCleanLinear(lin, knownBg, width, height, nb, bBuf);
      const fr = fBuf[0]!, fg = fBuf[1]!, fb = fBuf[2]!;
      const br = bBuf[0]!, bg = bBuf[1]!, bb = bBuf[2]!;
      const p3 = i * 3;
      const ir = lin[p3]!, ig = lin[p3 + 1]!, ib = lin[p3 + 2]!;

      const yF = 0.2126 * fr + 0.7152 * fg + 0.0722 * fb;
      const yB = 0.2126 * br + 0.7152 * bg + 0.0722 * bb;
      const yI = 0.2126 * ir + 0.7152 * ig + 0.0722 * ib;
      const dcr = (fr - yF) - (br - yB), dcg = (fg - yF) - (bg - yB), dcb = (fb - yF) - (bb - yB);
      const cSep = dcr * dcr + dcg * dcg + dcb * dcb;
      if (cSep < REF_MIN_SEPARATION_SQUARED) continue;

      const cir = (ir - yI) - (fr - yF), cig = (ig - yI) - (fg - yF), cib = (ib - yI) - (fb - yF);
      const beta = (cir * -dcr + cig * -dcg + cib * -dcb) / cSep;
      const betaClamped = Math.max(0, Math.min(1, beta));
      const cPerp = Math.hypot(cir + betaClamped * dcr, cig + betaClamped * dcg, cib + betaClamped * dcb);
      const lumaSep = Math.abs(yF - yB);
      const lumaSpill = lumaSep >= 0.04 ? Math.abs(yI - yF) / Math.max(lumaSep, 0.08) : 0;
      const aTarget = hasSoft ? subjectAlpha[i]! / 255 : 1;
      const betaExcess = beta - (1 - aTarget);
      const onChromaLine = cPerp <= Math.min(0.035, 0.35 * Math.sqrt(cSep));
      const widerThanLuma = beta > lumaSpill + 0.12 || lumaSep < 0.05;
      if (!onChromaLine || !widerThanLuma) {
        adversarialRejected++;
        continue;
      }
      if (betaExcess < 0.08 || beta > 0.90) continue;

      const pull = Math.min(0.85, betaExcess);
      linNext[p3] = Math.max(0, Math.min(1, ir + pull * dcr));
      linNext[p3 + 1] = Math.max(0, Math.min(1, ig + pull * dcg));
      linNext[p3 + 2] = Math.max(0, Math.min(1, ib + pull * dcb));
      modified[i] = 1;
      chromaPulledBack++;
      triggered++;
    }
    if (chromaPulledBack > 0) lin.set(linNext);
  }

  if (runColorLine) {
    const segCols = Math.ceil(width / REF_RIM_SEG_CELL);
    const segRows = Math.ceil(height / REF_RIM_SEG_CELL);
    const nSeg = segCols * segRows;
    const maxProbe = rimRadius + 4;
    const stride = maxProbe + 1;
    const tSum = new Float64Array(nSeg * stride);
    const tCnt = new Int32Array(nSeg * stride);

    const segOf = (i: number): number => {
      const nb = nearOutside[i]!;
      const idx = nb >= 0 ? nb : i;
      const sx = Math.floor((idx % width) / REF_RIM_SEG_CELL);
      const sy = Math.floor(Math.floor(idx / width) / REF_RIM_SEG_CELL);
      return sy * segCols + sx;
    };

    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const i = row + x;
        const di = dIn[i]!;
        if (!inside[i] || di > maxProbe + 0.5 || data[i * 4 + 3] !== 255) continue;
        const nf = nearCoarseFg[i]!, nb = nearBg[i]!;
        if (nf < 0 || nb < 0) continue;
        refSampleCleanLinear(lin, coarseFg, width, height, nf, fBuf);
        refSampleCleanLinear(lin, knownBg, width, height, nb, bBuf);
        const dr = fBuf[0]! - bBuf[0]!, dg = fBuf[1]! - bBuf[1]!, db = fBuf[2]! - bBuf[2]!;
        const sep = dr * dr + dg * dg + db * db;
        if (sep < REF_MIN_SEPARATION_SQUARED) continue;
        const p3 = i * 3;
        const cr = lin[p3]! - bBuf[0]!, cg = lin[p3 + 1]! - bBuf[1]!, cb = lin[p3 + 2]! - bBuf[2]!;
        const aRaw = (cr * dr + cg * dg + cb * db) / sep;
        const aObs = Math.max(0, Math.min(1, aRaw));
        const perpSq = (cr - aObs * dr) ** 2 + (cg - aObs * dg) ** 2 + (cb - aObs * db) ** 2;
        if (aRaw < -0.08 || aRaw > 1.08 || perpSq > Math.min(0.005, sep * 0.08)) continue;
        const aTarget = hasSoft ? subjectAlpha[i]! / 255 : 1;
        if (aTarget < 0.08) continue;
        const spill = Math.max(0.12, Math.min(1, aObs / aTarget));
        const dBin = Math.max(1, Math.min(maxProbe, Math.ceil(di - 1e-6)));
        const key = segOf(i) * stride + dBin;
        tSum[key]! += spill;
        tCnt[key]! += 1;
      }
    }

    const activeDepth = new Uint8Array(nSeg);
    for (let s = 0; s < nSeg; s++) {
      const base = s * stride;
      let nClean = 0, sumX = 0, sumY = 0, firstD = rimRadius + 1, firstT = 1;
      for (let d = rimRadius + 1; d <= maxProbe; d++) {
        if (tCnt[base + d]! <= 0) continue;
        const tVal = tSum[base + d]! / tCnt[base + d]!;
        if (nClean === 0) { firstD = d; firstT = tVal; }
        sumX += d;
        sumY += tVal;
        nClean++;
      }
      let slope = 0;
      if (nClean >= 3) {
        const mx = sumX / nClean, my = sumY / nClean;
        let xx = 0, xy = 0;
        for (let d = rimRadius + 1; d <= maxProbe; d++) {
          if (tCnt[base + d]! <= 0) continue;
          const dx = d - mx;
          xx += dx * dx;
          xy += dx * (tSum[base + d]! / tCnt[base + d]! - my);
        }
        if (xx > 1e-6) slope = xy / xx;
      }
      const rampStep = Math.max(0, slope);
      const steepRamp = rampStep >= 0.03;
      let depthHit = 0;
      for (let k = 1; k <= rimRadius; k++) {
        if (tCnt[base + k]! <= 0) {
          if (k > 1) break;
          continue;
        }
        const tk = tSum[base + k]! / tCnt[base + k]!;
        const expected = Math.max(0, Math.min(1, firstT - rampStep * Math.max(0, firstD - k) * 1.35));
        const drop = expected - tk;
        if (tk < 0.94 && (drop >= (steepRamp ? 0.09 : 0.06) || (!steepRamp && k === 1 && tk < 0.92))) {
          depthHit = k;
        } else if (k > 1) {
          break;
        }
      }
      activeDepth[s] = depthHit;
    }

    const guardDepth = new Uint8Array(nSeg);
    for (let sy = 0; sy < segRows; sy++) {
      for (let sx = 0; sx < segCols; sx++) {
        let maxD = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = sy + dy;
          if (ny < 0 || ny >= segRows) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = sx + dx;
            if (nx < 0 || nx >= segCols) continue;
            const d = activeDepth[ny * segCols + nx]!;
            if (d > maxD) maxD = d;
          }
        }
        guardDepth[sy * segCols + sx] = maxD;
      }
    }

    const tightFg = new Uint8Array(count);
    let tightFgCount = 0;
    for (let i = 0; i < count; i++) {
      if (!inside[i] || data[i * 4 + 3] !== 255) continue;
      const guard = Math.max(1, guardDepth[segOf(i)]!);
      if (dIn[i]! > guard + 1e-6) {
        tightFg[i] = 1;
        tightFgCount++;
      }
    }
    const useTight = tightFgCount >= 16;
    const fgSeeds = useTight ? tightFg : coarseFg;
    const nearTightFg = useTight ? refEuclideanDistanceAndNearest(tightFg, width, height).nearest : nearCoarseFg;

    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const i = row + x;
        if (data[i * 4 + 3] !== 255) continue;
        const isIn = inside[i] === 1;
        const segDepth = activeDepth[segOf(i)]!;
        const inSpillRim = isIn && segDepth > 0 && dIn[i]! <= segDepth + 1e-6;
        const inBoundary = (isIn && dIn[i]! <= 2.0) || (!isIn && dOut[i]! <= 2.0);
        if (!inSpillRim && !inBoundary) continue;
        const nf = nearTightFg[i]!, nb = nearBg[i]!;
        if (nf < 0 || nb < 0) continue;
        reached++;
        refSampleCleanLinear(lin, fgSeeds, width, height, nf, fBuf);
        refSampleCleanLinear(lin, knownBg, width, height, nb, bBuf);
        const fr = fBuf[0]!, fg = fBuf[1]!, fb = fBuf[2]!;
        const br = bBuf[0]!, bg = bBuf[1]!, bb = bBuf[2]!;
        const dr = fr - br, dg = fg - bg, db = fb - bb;
        const sep = dr * dr + dg * dg + db * db;
        if (sep < REF_MIN_SEPARATION_SQUARED) continue;

        const p3 = i * 3;
        const ir = lin[p3]!, ig = lin[p3 + 1]!, ib = lin[p3 + 2]!;
        const cr = ir - br, cg = ig - bg, cb = ib - bb;
        const aRaw = (cr * dr + cg * dg + cb * db) / sep;
        const aObs = Math.max(0, Math.min(1, aRaw));
        const er = cr - aObs * dr, eg = cg - aObs * dg, eb = cb - aObs * db;
        const perpSq = er * er + eg * eg + eb * eb;
        if (aRaw < -0.08 || aRaw > 1.08 || perpSq > Math.min(0.005, sep * 0.08)) {
          adversarialRejected++;
          continue;
        }
        if (permission && !permission[i]) {
          adversarialRejected++;
          continue;
        }
        if (!hasSoft && !isIn && inBoundary) {
          const bgEnergy = br * br + bg * bg + bb * bb;
          const transmission = (ir * br + ig * bg + ib * bb) / bgEnergy;
          const shadowResidual = (ir - transmission * br) ** 2 + (ig - transmission * bg) ** 2 + (ib - transmission * bb) ** 2;
          if (transmission < 0.99 && shadowResidual <= Math.min(0.0001, perpSq + 0.00002)) {
            adversarialRejected++;
            continue;
          }
        }
        if (inBoundary && !hasSoft) {
          const snapped = aObs < 0.015 ? 0 : aObs > 0.985 ? 1 : aObs;
          alphaHat[i] = Math.round(snapped * 255);
        }
        const aTarget = hasSoft ? subjectAlpha[i]! / 255 : (isIn ? 1 : 0);
        if (aTarget < 0.08) continue;
        if (!inSpillRim && !(hasSoft && subjectAlpha[i]! > 5 && subjectAlpha[i]! < 250)) continue;
        const spill = Math.max(0.12, Math.min(1, aObs / aTarget));
        if (spill >= 0.95) continue;

        triggered++;
        const aEff = Math.max(0.08, Math.min(1, aObs));
        const gain = (aEff * aEff) / (aEff * aEff + 1.5 * (1 - aEff) ** 2);
        const fhr = Math.max(0, Math.min(1, fr + gain * er));
        const fhg = Math.max(0, Math.min(1, fg + gain * eg));
        const fhb = Math.max(0, Math.min(1, fb + gain * eb));
        const rr = Math.max(0, Math.min(1, aTarget * fhr + (1 - aTarget) * br));
        const rg = Math.max(0, Math.min(1, aTarget * fhg + (1 - aTarget) * bg));
        const rb = Math.max(0, Math.min(1, aTarget * fhb + (1 - aTarget) * bb));

        const idealR = aTarget * fr + (1 - aTarget) * br;
        const idealG = aTarget * fg + (1 - aTarget) * bg;
        const idealB = aTarget * fb + (1 - aTarget) * bb;
        const dBefore = (ir - idealR) ** 2 + (ig - idealG) ** 2 + (ib - idealB) ** 2;
        const dAfter = (rr - idealR) ** 2 + (rg - idealG) ** 2 + (rb - idealB) ** 2;
        if (dAfter >= dBefore) continue;

        lin[p3] = rr;
        lin[p3 + 1] = rg;
        lin[p3 + 2] = rb;
        const p4 = i * 4;
        fgData[p4] = encodeLinear(fhr);
        fgData[p4 + 1] = encodeLinear(fhg);
        fgData[p4 + 2] = encodeLinear(fhb);
        modified[i] = 1;
        colorLineUnmixed++;
      }
    }
  }

  for (let i = 0; i < count; i++) {
    if (!modified[i]) continue;
    const p4 = i * 4, p3 = i * 3;
    outData[p4] = encodeLinear(lin[p3]!);
    outData[p4 + 1] = encodeLinear(lin[p3 + 1]!);
    outData[p4 + 2] = encodeLinear(lin[p3 + 2]!);
  }

  return {
    raster: { width, height, data: outData },
    alpha: alphaHat,
    foreground: { ...crop, data: fgData },
    counters: { reached, triggered, colorLineUnmixed, chromaPulledBack, adversarialRejected },
  };
}

function maxByteDiff(a: Uint8Array, b: Uint8Array): number {
  expect(a.length).toBe(b.length);
  let max = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d > max) max = d;
  }
  return max;
}

function expectBitIdentical(actual: MatteDecontaminationResult, expected: MatteDecontaminationResult): void {
  expect(maxByteDiff(actual.raster.data, expected.raster.data)).toBe(0);
  expect(maxByteDiff(actual.foreground.data, expected.foreground.data)).toBe(0);
  expect(maxByteDiff(actual.alpha, expected.alpha)).toBe(0);
  expect(actual.counters).toEqual(expected.counters);
}

describe('decontaminateMatteRim row-major EDT & sparse rim parity', () => {
  it('matches reference bit-identically across combined chroma bleed, linear spill, gradients, and options', () => {
    const width = 137, height = 113;
    const count = width * height;
    const data = new Uint8Array(count * 4);
    const soft = new Uint8Array(count);
    const hard = new Uint8Array(count);
    const permission = new Uint8Array(count);
    const cx = width * 0.48, cy = height * 0.52, radius = 34;

    const bg: Rgb = [28, 192, 64];
    const bLin = bg.map((v) => SRGB8_TO_LINEAR[v]!);
    const yB = 0.2126 * bLin[0]! + 0.7152 * bLin[1]! + 0.0722 * bLin[2]!;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const p = i * 4;
        permission[i] = x < width * 0.75 ? 255 : 0;
        const d = radius - Math.hypot(x - cx, y - cy);
        const a = Math.max(0, Math.min(1, (d + 1) / 2));
        soft[i] = Math.round(a * 255);
        hard[i] = a >= 0.5 ? 255 : 0;

        // Spatially varying foreground so EDT tie-breaking and encodeLinear thresholds are exercised broadly.
        const fg: Rgb = [
          40 + ((x * 3 + y) % 160),
          55 + ((x + y * 2) % 140),
          90 + ((x * 2 + y * 3) % 120),
        ];
        const fLin = fg.map((v) => SRGB8_TO_LINEAR[v]!);
        const yF = 0.2126 * fLin[0]! + 0.7152 * fLin[1]! + 0.0722 * fLin[2]!;

        const inBleed = a >= 0.5 && d <= 3.2;
        const inSpill = a >= 0.5 && d <= 4.5 && y > cy;
        const beta = inBleed ? Math.max(0.14, 0.52 - 0.12 * Math.max(0, d - 1)) : 0;
        const spill = inSpill ? 0.3 : 0;

        for (let c = 0; c < 3; c++) {
          const bledFg = Math.max(0, Math.min(1, fLin[c]! + beta * ((bLin[c]! - yB) - (fLin[c]! - yF))));
          const dirtyFg = (1 - spill) * bledFg + spill * bLin[c]!;
          data[p + c] = encodeLinear(a * dirtyFg + (1 - a) * bLin[c]!);
        }
        // Include a handful of non-opaque pixels inside and outside.
        data[p + 3] = (x === 3 && y === 3) || (x === Math.round(cx) && y === Math.round(cy)) ? 128 : 255;
      }
    }

    const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data };
    const optionMatrix: readonly MatteDecontaminationOptions[] = [
      {},
      { rimRadiusPx: 2, chromaPullbackPx: 4 },
      { rimRadiusPx: 5, chromaPullbackPx: 2, permission },
      { colorLineUnmix: false },
      { chromaPullback: false },
      { colorLineUnmix: false, chromaPullback: false },
    ];

    for (const mask of [soft, hard]) {
      for (const opts of optionMatrix) {
        const actual = decontaminateMatteRim(crop, mask, opts);
        const expected = referenceDecontaminateMatteRim(crop, mask, opts);
        expectBitIdentical(actual, expected);
      }
    }
  });

  it('matches reference bit-identically on equidistant tie-breaking, border-touching subjects, and <16 fallbacks', () => {
    // 1. Equidistant symmetric vertical and horizontal gaps (tests vertical & horizontal EDT tie-breaking)
    //    plus subject pixels touching all 4 edges (tests border radius-2 disk check).
    {
      const width = 41, height = 41;
      const data = new Uint8Array(width * height * 4);
      const mask = new Uint8Array(width * height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          const p = i * 4;
          // Two bands leaving an exact 1-px, 2-px, and 4-px symmetric corridor (even distances create exact ties)
          const isSubject = (x >= 0 && x <= 14 && y >= 0 && y <= 14)
            || (x >= 20 && x <= 40 && y >= 20 && y <= 40)
            || (x >= 16 && x <= 18 && y >= 16 && y <= 18);
          mask[i] = isSubject ? 255 : 0;
          const v = isSubject ? 60 + ((x + y) % 30) : 230 - ((x * 2 + y) % 20);
          data.set([v, isSubject ? 70 : 225, isSubject ? 140 : 220, 255], p);
        }
      }
      const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data };
      expectBitIdentical(decontaminateMatteRim(crop, mask), referenceDecontaminateMatteRim(crop, mask));
    }

    // 2. Small subject where initial coarseFgCount is 1..15 (triggers coarseFg fallback to >= 16)
    //    and tiny subject where coarseFgCount stays < 16, plus tiny background where knownBgCount < 16.
    for (const [w, h, subjectRect] of [
      [32, 32, { x0: 10, x1: 23, y0: 10, y1: 23 }], // initial coarseFgCount ~ 9 (< 16), fallback adds more (>= 16)
      [24, 24, { x0: 8, x1: 15, y0: 8, y1: 15 }], // coarseFgCount stays < 16 even after fallback
      [20, 20, { x0: 0, x1: 18, y0: 0, y1: 18 }], // knownBgCount < 16 fallback
      [3, 3, { x0: 1, x1: 2, y0: 1, y1: 2 }],
      [1, 16, { x0: 0, x1: 1, y0: 4, y1: 12 }],
      [16, 1, { x0: 4, x1: 12, y0: 0, y1: 1 }],
      [1, 1, { x0: 0, x1: 1, y0: 0, y1: 1 }],
    ] as const) {
      const data = new Uint8Array(w * h * 4);
      const mask = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const inside = x >= subjectRect.x0 && x < subjectRect.x1 && y >= subjectRect.y0 && y < subjectRect.y1;
          mask[i] = inside ? 255 : 0;
          const onRim = inside && (x === subjectRect.x0 || x === subjectRect.x1 - 1 || y === subjectRect.y0 || y === subjectRect.y1 - 1);
          data.set(onRim ? [120, 150, 175, 255] : inside ? [40, 65, 110, 255] : [240, 240, 235, 255], i * 4);
        }
      }
      const crop: RgbCrop = { width: w, height: h, roi: { x: 0, y: 0, width: w, height: h }, data };
      expectBitIdentical(decontaminateMatteRim(crop, mask), referenceDecontaminateMatteRim(crop, mask));
    }
  });

  it('falls back safely to Float64 EDT when (width-1)^2 + (height-1)^2 exceeds Int32 range', () => {
    // (46342 - 1)^2 = 46341^2 = 2,147,488,281 >= 2,147,483,647 (EDT_NO_SITE).
    for (const [width, height] of [[1, 46342], [46342, 1]] as const) {
      const count = width * height;
      const data = new Uint8Array(count * 4);
      const alpha = new Uint8Array(count);
      const fg: Rgb = [48, 62, 94];
      const bg: Rgb = [246, 246, 246];
      const fLin = fg.map((v) => SRGB8_TO_LINEAR[v]!);
      const bLin = bg.map((v) => SRGB8_TO_LINEAR[v]!);
      const spillRgb: Rgb = [
        encodeLinear(0.66 * fLin[0]! + 0.34 * bLin[0]!),
        encodeLinear(0.66 * fLin[1]! + 0.34 * bLin[1]!),
        encodeLinear(0.66 * fLin[2]! + 0.34 * bLin[2]!),
      ];

      for (let i = 0; i < count; i++) {
        const p = i * 4;
        const isInside = i >= 100 && i < 200;
        alpha[i] = isInside ? 255 : 0;
        const isSpill = isInside && (i < 103 || i >= 197);
        const rgb = isSpill ? spillRgb : isInside ? fg : bg;
        data[p] = rgb[0]!;
        data[p + 1] = rgb[1]!;
        data[p + 2] = rgb[2]!;
        data[p + 3] = 255;
      }

      const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data };
      const res = decontaminateMatteRim(crop, alpha, { rimRadiusPx: 5 });
      expect(res.counters.reached).toBeGreaterThan(0);
      expect(res.counters.colorLineUnmixed).toBeGreaterThan(0);
      // Exterior pixel far from the subject stays exact background.
      expect(Array.from(res.raster.data.subarray((count - 1) * 4, count * 4))).toEqual([...bg, 255]);
      // Spilled rim pixel at i = 101 moved closer to clean foreground than before.
      const beforeErr = Math.abs(spillRgb[0]! - fg[0]!) + Math.abs(spillRgb[1]! - fg[1]!) + Math.abs(spillRgb[2]! - fg[2]!);
      const afterErr = Math.abs(res.raster.data[101 * 4]! - fg[0]!)
        + Math.abs(res.raster.data[101 * 4 + 1]! - fg[1]!)
        + Math.abs(res.raster.data[101 * 4 + 2]! - fg[2]!);
      expect(afterErr).toBeLessThan(beforeErr * 0.25);
    }
  });
});
