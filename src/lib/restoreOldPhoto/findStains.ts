import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { liftOf, liftStainsInPlace, measureStain } from './measureStain';
import type { RestoreImage, Stain } from './restoreTypes';

/**
 * Finds translucent age stains (coffee/tea rings, water marks, amber damp blotches) on an old print without painting
 * over anything: a stain obeys Beer-Lambert optical absorption while keeping the photo's texture underneath intact.
 */

const STAIN_DETECT_EDGE = 320, GONE = 0.45;
const LOG_LUT = Float32Array.from({ length: 256 }, (_, i) => Math.log(Math.max(10, i)));

function boxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(1, Math.min(radius, Math.min(w, h) >> 1));
  let now = src;
  for (let pass = 0; pass < 2; pass += 1) for (const [step, count, lines, stride] of [[1, w, h, w], [w, h, w, 1]] as const) {
    const out = new Float32Array(w * h);
    for (let line = 0; line < lines; line += 1) {
      let sum = 0, n = 0;
      for (let i = -r; i < count; i += 1) {
        if (i + r < count) { sum += now[line * stride + (i + r) * step]!; n += 1; }
        if (i - r - 1 >= 0) { sum -= now[line * stride + (i - r - 1) * step]!; n -= 1; }
        if (i >= 0) out[line * stride + i * step] = sum / n;
      }
    }
    now = out;
  }
  return now;
}

function collectStainCandidates(
  w: number, h: number, data: Uint8Array | Uint8ClampedArray,
  logY: Float32Array, rg: Float32Array, gb: Float32Array, bgRadius: number, minDGB: number,
): Uint8Array {
  const bgY = boxBlur(logY, w, h, bgRadius), bgRG = boxBlur(rg, w, h, bgRadius), bgGB = boxBlur(gb, w, h, bgRadius), cand = new Uint8Array(w * h);
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const i = y * w + x;
    if (data[i * 4 + 3]! < 250 || (data[i * 4]! < 38 && data[i * 4 + 1]! < 38 && data[i * 4 + 2]! < 38)) continue;
    const dGB = gb[i]! - bgGB[i]!, dRG = rg[i]! - bgRG[i]!, dY = logY[i]! - bgY[i]!;
    if (dGB < minDGB || dRG < dGB * 0.16 || dRG > dGB * 1.02) continue;
    if (!(bgGB[i]! < 0.08 && Math.abs(bgRG[i]!) < 0.06 && dGB >= 0.095) && (dY > -dGB * 0.28 || dY < -dGB * 2.15)) continue;
    cand[i] = 1;
  }
  return cand;
}

/** The see-through brown stains on a print: rings of a cup, blotches of damp. */
export function findStains(photo: RestoreImage): Stain[] {
  const img = downsamplePixelBuffer({ width: photo.width, height: photo.height, data: photo.data as Uint8Array }, STAIN_DETECT_EDGE);
  const { width: w, height: h, data } = img;
  if (Math.min(w, h) < 64) return [];
  const total = w * h;
  const logR = new Float32Array(total), logG = new Float32Array(total), logB = new Float32Array(total);
  const logY = new Float32Array(total), rg = new Float32Array(total), gb = new Float32Array(total);
  const fillLogs = () => {
    for (let i = 0; i < total; i += 1) {
      const lr = LOG_LUT[data[i * 4]!]!, lg = LOG_LUT[data[i * 4 + 1]!]!, lb = LOG_LUT[data[i * 4 + 2]!]!;
      logR[i] = lr; logG[i] = lg; logB[i] = lb; logY[i] = (lr + lg + lb) / 3; rg[i] = lr - lg; gb[i] = lg - lb;
    }
  };
  fillLogs();

  const minDim = Math.min(w, h), stains: Stain[] = [], centers: { cx: number; cy: number; rx: number; ry: number }[] = [];
  const minPixels = Math.max(90, Math.round(total * 0.003)), maxPixels = Math.round(total * 0.24);
  const toSmallX = w / photo.width, toSmallY = h / photo.height;
  const onSmall = (s: Stain): Stain => ({ ...s, x: s.x * toSmallX, y: s.y * toSmallY, width: s.width * toSmallX, height: s.height * toSmallY });
  const evaluateMap = (cand: Uint8Array, ringPass: boolean) => {
    const { components, labels } = labelComponents(cand, w, h, 8);
    for (const comp of components) {
      if (comp.pixels < minPixels || comp.pixels > maxPixels) continue;
      const { x: bx, y: by, width: bw, height: bh } = comp.box;
      const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
      if (aspect > 2.6 || bw > w * 0.52 || bh > h * 0.52) continue;

      const touchesEdge = bx <= 4 || by <= 4 || bx + bw >= w - 4 || by + bh >= h - 4;
      const pad = Math.max(14, Math.round(Math.max(bw, bh) * 0.30));
      const x0 = Math.max(0, bx - pad), y0 = Math.max(0, by - pad), x1 = Math.min(w, bx + bw + pad), y1 = Math.min(h, by + bh + pad);
      const pw = x1 - x0, ph = y1 - y0, region = new Uint8Array(pw * ph);
      const cxLocal = bx - x0 + bw * 0.5, cyLocal = by - y0 + bh * 0.5, SECTORS = 24;
      const sectorMaxR = new Float32Array(SECTORS), sectorMinR = new Float32Array(SECTORS).fill(1e6);
      const secOf = (dx: number, dy: number) => Math.min(SECTORS - 1, Math.floor(((Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI)) * SECTORS));
      for (let y = 0; y < ph; y += 1) for (let x = 0; x < pw; x += 1) if (labels[(y0 + y) * w + x0 + x] === comp.id) {
        region[y * pw + x] = 1;
        const dx = x - cxLocal, dy = y - cyLocal, r = Math.hypot(dx, dy), sec = secOf(dx, dy);
        if (r > sectorMaxR[sec]!) sectorMaxR[sec] = r;
        if (r < sectorMinR[sec]!) sectorMinR[sec] = r;
      }
      let coveredSectors = 0, hollowSectors = 0;
      for (let s = 0; s < SECTORS; s += 1) if (sectorMaxR[s]! > 0) { coveredSectors += 1; if (sectorMinR[s]! >= Math.min(bw, bh) * 0.22) hollowSectors += 1; }

      const filled = new Uint8Array(region);
      let holePixels = 0;
      if (coveredSectors >= 14 && hollowSectors >= 11 && comp.pixels < bw * bh * 0.55) {
        const avgR = sectorMaxR.reduce((a, v) => a + v, 0) / coveredSectors;
        for (let y = 0; y < ph; y += 1) for (let x = 0; x < pw; x += 1) if (!filled[y * pw + x]) {
          const dx = x - cxLocal, dy = y - cyLocal;
          if (Math.hypot(dx, dy) <= Math.max(sectorMaxR[secOf(dx, dy)]!, avgR * 0.98)) { filled[y * pw + x] = 1; holePixels += 1; }
        }
      }

      const distOut = Uint16Array.from(filled, (v) => (v ? 0 : 65000));
      for (let y = 0; y < ph; y += 1) for (let x = 0; x < pw; x += 1) { const i = y * pw + x; if (x) distOut[i] = Math.min(distOut[i]!, distOut[i - 1]! + 1); if (y) distOut[i] = Math.min(distOut[i]!, distOut[i - pw]! + 1); }
      for (let y = ph - 1; y >= 0; y -= 1) for (let x = pw - 1; x >= 0; x -= 1) { const i = y * pw + x; if (x + 1 < pw) distOut[i] = Math.min(distOut[i]!, distOut[i + 1]! + 1); if (y + 1 < ph) distOut[i] = Math.min(distOut[i]!, distOut[i + pw]! + 1); }

      let nRing = 0, ringSumRG = 0, ringSumGB = 0, ringSumRG2 = 0, ringSumGB2 = 0, ringRoughSum = 0;
      const quad = new Float64Array(12), ringIdx: number[] = [];
      for (let y = 2; y < ph - 2; y += 1) for (let x = 2; x < pw - 2; x += 1) {
        const i = y * pw + x, d = distOut[i]!, gi = (y0 + y) * w + x0 + x;
        if (d < 6 || d > Math.max(12, pad - 2) || data[gi * 4 + 3]! < 250) continue;
        ringIdx.push(i); nRing += 1;
        ringSumRG += rg[gi]!; ringSumGB += gb[gi]!; ringSumRG2 += rg[gi]! ** 2; ringSumGB2 += gb[gi]! ** 2;
        ringRoughSum += Math.hypot(logY[gi + 1]! - logY[gi - 1]!, logY[gi + w]! - logY[gi - w]!);
        const q = ((y >= ph * 0.5 ? 2 : 0) + (x >= pw * 0.5 ? 1 : 0)) * 3;
        quad[q]! += 1; quad[q + 1]! += gb[gi]!; quad[q + 2]! += rg[gi]!;
      }
      if (nRing < 48) continue;

      const isHollow = holePixels > comp.pixels * 0.22;
      let activeQ = 0, minGB = 1e9, maxGB = -1e9, minRG = 1e9, maxRG = -1e9;
      for (let q = 0; q < 12; q += 3) if (quad[q]! >= 10) {
        activeQ += 1;
        const mGB = quad[q + 1]! / quad[q]!, mRG = quad[q + 2]! / quad[q]!;
        if (mGB < minGB) minGB = mGB; if (mGB > maxGB) maxGB = mGB;
        if (mRG < minRG) minRG = mRG; if (mRG > maxRG) maxRG = mRG;
      }
      if (activeQ < (touchesEdge ? 2 : 3) || maxGB - minGB > (isHollow ? 0.34 : touchesEdge ? 0.22 : 0.14) || maxRG - minRG > (isHollow ? 0.26 : touchesEdge ? 0.16 : 0.12)) continue;

      const meanRG = ringSumRG / nRing, meanGB = ringSumGB / nRing, ringRough = ringRoughSum / nRing;
      if (Math.sqrt(Math.max(0, ringSumRG2 / nRing - meanRG * meanRG + ringSumGB2 / nRing - meanGB * meanGB)) > (isHollow ? 0.26 : touchesEdge ? 0.19 : 0.15)) continue;

      const foreignStep = (a: number, b: number) => {
        const dr = logR[a]! - logR[b]!, dg = logG[a]! - logG[b]!, db = logB[a]! - logB[b]!, t = (dr * 0.24 + dg * 0.50 + db) / 1.3076;
        return Math.hypot(dr - t * 0.24, dg - t * 0.50, db - t);
      };
      const stride = Math.max(1, Math.floor(nRing / 180)), sigmaS2 = Math.max(25, (Math.max(bw, bh) * 0.26) ** 2);
      let insideCount = 0, insideRoughSum = 0, sumDGB = 0, sumDRG = 0, sumDY = 0, sumDGB2 = 0, sumDY2 = 0, sumDGB_DY = 0;
      let maxDens = 0, rimDensSum = 0, rimDensCount = 0, holeDensSum = 0, holeDensCount = 0, borderGradSum = 0, borderGradCount = 0;
      for (let y = 2; y < ph - 2; y += 1) for (let x = 2; x < pw - 2; x += 1) {
        const i = y * pw + x;
        if (!filled[i]) continue;
        const gi = (y0 + y) * w + x0 + x, pLum = logY[gi]!;
        let sumW = 0, bR = 0, bG = 0, bB = 0;
        for (let k = 0; k < nRing; k += stride) {
          const idx = ringIdx[k]!, rx = idx % pw, ry = (idx - rx) / pw, rgi = (y0 + ry) * w + x0 + rx;
          const dL = logY[rgi]! - pLum, sigL = dL >= -0.05 && dL <= 0.48 ? 0.28 : 0.11;
          const wt = Math.exp(-((dL - 0.14) ** 2) / (2 * sigL * sigL)) / ((x - rx) ** 2 + (y - ry) ** 2 + sigmaS2);
          sumW += wt; bR += logR[rgi]! * wt; bG += logG[rgi]! * wt; bB += logB[rgi]! * wt;
        }
        const dR = sumW > 1e-12 ? logR[gi]! - bR / sumW : 0, dG = sumW > 1e-12 ? logG[gi]! - bG / sumW : 0, dB = sumW > 1e-12 ? logB[gi]! - bB / sumW : 0;
        const dRG = dR - dG, dGB = dG - dB, dY = (dR + dG + dB) / 3;
        const dens = Math.max(0, dGB * 0.89 + dRG * 0.45 - Math.abs(dRG * 0.89 - dGB * 0.45) * 0.72);
        if (dens > maxDens) maxDens = dens;
        insideCount += 1;
        insideRoughSum += Math.hypot(logY[gi + 1]! - logY[gi - 1]!, logY[gi + w]! - logY[gi - w]!);
        sumDGB += dGB; sumDRG += dRG; sumDY += dY; sumDGB2 += dGB * dGB; sumDY2 += dY * dY; sumDGB_DY += dGB * (-dY);
        if (region[i]) { rimDensSum += dens; rimDensCount += 1; } else { holeDensSum += dens; holeDensCount += 1; }
        if (distOut[i + 1] === 1 || distOut[i - 1] === 1 || distOut[i + pw] === 1 || distOut[i - pw] === 1) {
          borderGradSum += Math.hypot(foreignStep(gi + 1, gi - 1), foreignStep(gi + w, gi - w));
          borderGradCount += 1;
        }
      }
      if (insideCount < minPixels || maxDens < 0.14) continue;

      const meanDGB = sumDGB / insideCount, meanDRG = sumDRG / insideCount, meanDY = sumDY / insideCount;
      if (meanDGB < (isHollow ? 0.045 : 0.072) || meanDRG < meanDGB * 0.16 || meanDRG > meanDGB * 0.76 || meanDY > -0.020) continue;

      const rimAvg = rimDensSum / Math.max(1, rimDensCount), holeAvg = holeDensSum / Math.max(1, holeDensCount);
      const isRing = holePixels > comp.pixels * 0.18 && holeDensCount > 20 && rimAvg > holeAvg * 1.18 && holeAvg > 0.025;
      const borderGrad = borderGradSum / Math.max(1, borderGradCount), roughRatio = insideRoughSum / insideCount / Math.max(0.045, ringRough);

      if (isRing) { if (-meanDY > 0.48 || borderGrad > 0.36) continue; }
      else {
        if (ringPass || aspect > 2.15 || borderGrad > 0.36 || roughRatio > 2.1 || (ringRough > 0.045 && roughRatio < 0.30)) continue;
        const corr = (sumDGB_DY / insideCount - meanDGB * (-meanDY)) / Math.sqrt(Math.max(1e-7, sumDGB2 / insideCount - meanDGB * meanDGB) * Math.max(1e-7, sumDY2 / insideCount - meanDY * meanDY));
        if (!(meanDGB >= 0.11 && meanDY <= -0.06) && corr < 0.42) continue;
        if (-meanDY / meanDGB > 2.1) continue;
      }

      const sx = photo.width / w, sy = photo.height / h, radius = Math.max(bw * sx, bh * sy) * 0.5;
      const priorR = Float32Array.from({ length: SECTORS }, (_, s) => sectorMaxR[(s + 12) % SECTORS]! * sx || radius);
      const measured = measureStain(photo, { cx: (x0 + cxLocal + 0.5) * sx, cy: (y0 + cyLocal + 0.5) * sy, radius, isRing, sectorR: priorR }, stains);
      if (!measured) continue;
      const place = { cx: (measured.x + measured.width * 0.5) / photo.width, cy: (measured.y + measured.height * 0.5) / photo.height, rx: (measured.width * 0.52) / photo.width, ry: (measured.height * 0.52) / photo.height };
      if (centers.some((o) => Math.hypot((o.cx - place.cx) / Math.max(o.rx, place.rx), (o.cy - place.cy) / Math.max(o.ry, place.ry)) < 0.6)) continue;
      const [first, ...rest] = measured.passes.map(({ density, absorption }) => liftOf(density, absorption));
      if (!first) continue;
      const { x, y, width, height, columns, rows } = measured;
      const stain: Stain = { x, y, width, height, columns, rows, ...first, ...(rest.length ? { extra: rest } : {}) };
      const small = onSmall(stain), lifted = { width: w, height: h, data: new Uint8Array(data) };
      liftStainsInPlace(lifted, [small]);
      let was = 0, left = 0, seen = 0;
      for (let i = 0; i < pw * ph; i += 1) if (region[i]) {
        const gx = x0 + (i % pw), gy = y0 + Math.floor(i / pw), gi = gy * w + gx;
        if (gx < small.x || gy < small.y || gx > small.x + small.width || gy > small.y + small.height) continue;
        seen += 1; was += gb[gi]! - meanGB; left += LOG_LUT[lifted.data[gi * 4 + 1]!]! - LOG_LUT[lifted.data[gi * 4 + 2]!]! - meanGB;
      }
      if (seen < comp.pixels * 0.35 || left > was * GONE) continue;
      centers.push(place);
      stains.push(stain);
    }
  };

  let peeled = 0;
  for (const [minRad, frac, minDGB, ring] of [[12, 0.10, 0.085, true], [24, 0.26, 0.075, false]] as const) {
    for (let pass = 0; pass < 2 && stains.length < 8; pass += 1) {
      if (pass > 0 && stains.length === peeled) break;
      if (stains.length > peeled) { liftStainsInPlace(img, stains.slice(peeled).map(onSmall)); fillLogs(); peeled = stains.length; }
      evaluateMap(collectStainCandidates(w, h, data, logY, rg, gb, Math.max(minRad, Math.round(minDim * frac)), minDGB), ring);
    }
  }
  return stains.slice(0, 8);
}
