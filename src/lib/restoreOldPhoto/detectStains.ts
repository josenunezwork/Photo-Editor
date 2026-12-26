import { applyHomography, type Homography } from '@/lib/homography';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { Point } from '@/model/types';

import type { DetectedStain, RestoreImage } from './restoreTypes';

/**
 * Finds translucent age stains (coffee/tea rings, water marks, amber damp blotches) on an old print without painting
 * over anything: a stain obeys Beer-Lambert optical absorption (absorbs blue strongly, green moderately, red slightly,
 * and darkens proportionally to its amber shift while keeping the photo's texture underneath intact).
 *
 * After component discovery at 320 px, each confirmed stain estimates its clean background locally by harmonic
 * (Laplace) interpolation from its outer surround ring and refines optical density at ~800 px with only light
 * 3×3 smoothing — preserving sharp narrow coffee-ring rims and full outer rim skirts without cross-contaminating
 * adjacent scene zones (e.g. blue sky vs brown mountain).
 */

const STAIN_DETECT_EDGE = 320;
const STAIN_REFINE_EDGE = 800;
const LOG_LUT = Float32Array.from({ length: 256 }, (_, i) => Math.log(Math.max(10, i)));

function downscaleForStains(source: RestoreImage, maxEdge: number): RestoreImage {
  const longest = Math.max(source.width, source.height);
  if (longest <= maxEdge) return source;
  const scale = maxEdge / longest;
  const width = Math.max(48, Math.round(source.width * scale));
  const height = Math.max(48, Math.round(source.height * scale));
  const data = new Uint8Array(width * height * 4);
  const sx = source.width / width;
  const sy = source.height / height;
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.min(source.height, Math.max(y0 + 1, Math.floor((y + 1) * sy)));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.min(source.width, Math.max(x0 + 1, Math.floor((x + 1) * sx)));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let py = y0; py < y1; py += 1) {
        for (let px = x0; px < x1; px += 1) {
          const at = (py * source.width + px) * 4;
          r += source.data[at]!;
          g += source.data[at + 1]!;
          b += source.data[at + 2]!;
          a += source.data[at + 3]!;
          n += 1;
        }
      }
      const dst = (y * width + x) * 4;
      data[dst] = Math.round(r / n);
      data[dst + 1] = Math.round(g / n);
      data[dst + 2] = Math.round(b / n);
      data[dst + 3] = Math.round(a / n);
    }
  }
  return { width, height, data };
}

function boxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const r = Math.max(1, Math.min(radius, Math.min(w, h) >> 1));
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= r; x += 1) { sum += src[row + x]!; count += 1; }
    for (let x = 0; x < w; x += 1) {
      tmp[row + x] = sum / count;
      if (x + r + 1 < w) { sum += src[row + x + r + 1]!; count += 1; }
      if (x - r >= 0) { sum -= src[row + x - r]!; count -= 1; }
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= r; y += 1) { sum += tmp[y * w + x]!; count += 1; }
    for (let y = 0; y < h; y += 1) {
      out[y * w + x] = sum / count;
      if (y + r + 1 < h) { sum += tmp[(y + r + 1) * w + x]!; count += 1; }
      if (y - r >= 0) { sum -= tmp[(y - r) * w + x]!; count -= 1; }
    }
  }
  return out;
}

/** Light 3×3 [1, 4, 1] separable Gaussian smoothing (preserves sharp narrow coffee-ring rim peaks!). */
function smooth3x3(src: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const l = x > 0 ? src[row + x - 1]! : src[row + x]!;
      const r = x + 1 < w ? src[row + x + 1]! : src[row + x]!;
      tmp[row + x] = (l + 4 * src[row + x]! + r) / 6;
    }
  }
  for (let y = 0; y < h; y += 1) {
    const y0 = y > 0 ? y - 1 : y;
    const y1 = y + 1 < h ? y + 1 : y;
    for (let x = 0; x < w; x += 1) {
      out[y * w + x] = (tmp[y0 * w + x]! + 4 * tmp[y * w + x]! + tmp[y1 * w + x]!) / 6;
    }
  }
  return out;
}

/**
 * Luminance-compatible bilateral background interpolation from clean outer-ring pixels:
 * because a Beer-Lambert stain only absorbs light (darkens), a sky pixel inside the stain matches bright clean sky
 * around the ring and rejects dark brown mountain pixels below it (and vice versa), preventing cross-horizon bleed!
 */
function interpolateBackgroundBilateral(
  patchLogR: Float32Array,
  patchLogG: Float32Array,
  patchLogB: Float32Array,
  distOut: Uint16Array,
  ringIdx: readonly number[],
  pw: number,
  ph: number,
  innerMargin: number,
  spatialScale: number,
): { readonly bgR: Float32Array; readonly bgG: Float32Array; readonly bgB: Float32Array } {
  const bgR = new Float32Array(patchLogR);
  const bgG = new Float32Array(patchLogG);
  const bgB = new Float32Array(patchLogB);

  const stride = Math.max(1, Math.floor(ringIdx.length / 180));
  const samples: { readonly x: number; readonly y: number; readonly r: number; readonly g: number; readonly b: number; readonly lum: number }[] = [];
  for (let k = 0; k < ringIdx.length; k += stride) {
    const idx = ringIdx[k]!;
    const x = idx % pw;
    const y = (idx - x) / pw;
    const r = patchLogR[idx]!;
    const g = patchLogG[idx]!;
    const b = patchLogB[idx]!;
    samples.push({ x, y, r, g, b, lum: (r + g + b) / 3 });
  }
  if (samples.length === 0) return { bgR, bgG, bgB };

  const sigmaS2 = Math.max(25, spatialScale * spatialScale);
  for (let y = 0; y < ph; y += 1) {
    const row = y * pw;
    for (let x = 0; x < pw; x += 1) {
      const i = row + x;
      if (distOut[i]! >= innerMargin) continue;
      const pLum = (patchLogR[i]! + patchLogG[i]! + patchLogB[i]!) / 3;
      let sumW = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      for (let s = 0; s < samples.length; s += 1) {
        const q = samples[s]!;
        const dx = x - q.x;
        const dy = y - q.y;
        const ws = 1 / (dx * dx + dy * dy + sigmaS2);
        // A translucent stain darkens by ~0..0.45 log units: favor outer samples slightly brighter than the stained pixel
        // and strongly penalize outer samples that are much darker (e.g. mountain rock beneath stained sky) or much brighter.
        const dL = q.lum - pLum;
        const sigL = dL >= -0.05 && dL <= 0.48 ? 0.28 : 0.11;
        const wl = Math.exp(-((dL - 0.14) * (dL - 0.14)) / (2 * sigL * sigL));
        const wt = ws * wl;
        sumW += wt;
        sumR += q.r * wt;
        sumG += q.g * wt;
        sumB += q.b * wt;
      }
      if (sumW > 1e-12) {
        bgR[i] = sumR / sumW;
        bgG[i] = sumG / sumW;
        bgB[i] = sumB / sumW;
      }
    }
  }
  return { bgR, bgG, bgB };
}

function collectStainCandidates(
  w: number,
  h: number,
  data: Uint8Array | Uint8ClampedArray,
  logY: Float32Array,
  rg: Float32Array,
  gb: Float32Array,
  bgRadius: number,
  minDGB: number,
): Uint8Array {
  const total = w * h;
  const bgY = boxBlur(boxBlur(logY, w, h, bgRadius), w, h, bgRadius);
  const bgRG = boxBlur(boxBlur(rg, w, h, bgRadius), w, h, bgRadius);
  const bgGB = boxBlur(boxBlur(gb, w, h, bgRadius), w, h, bgRadius);

  const cand = new Uint8Array(total);
  for (let y = 2; y < h - 2; y += 1) {
    for (let x = 2; x < w - 2; x += 1) {
      const i = y * w + x;
      if (data[i * 4 + 3]! < 250) continue;
      if (data[i * 4]! < 38 && data[i * 4 + 1]! < 38 && data[i * 4 + 2]! < 38) continue;
      const dGB = gb[i]! - bgGB[i]!;
      const dRG = rg[i]! - bgRG[i]!;
      const dY = logY[i]! - bgY[i]!;
      if (dGB < minDGB) continue;
      // Amber / tea / coffee / damp film absorbs blue > green > red: dRG is positive and <= dGB.
      if (dRG < dGB * 0.16 || dRG > dGB * 1.02) continue;
      if (dY > -dGB * 0.28 || dY < -dGB * 2.15) continue;
      cand[i] = 1;
    }
  }
  return cand;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const copy = values.slice().sort((a, b) => a - b);
  return copy[copy.length >> 1]!;
}

/** Detect translucent brownish/amber stains (water/coffee rings and damp blotches). */
export function detectStains(source: RestoreImage): DetectedStain[] {
  const img = downscaleForStains(source, STAIN_DETECT_EDGE);
  const { width: w, height: h, data } = img;
  if (Math.min(w, h) < 64) return [];
  const total = w * h;

  const logR = new Float32Array(total);
  const logG = new Float32Array(total);
  const logB = new Float32Array(total);
  const logY = new Float32Array(total);
  const rg = new Float32Array(total);
  const gb = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const lr = LOG_LUT[data[i * 4]!]!;
    const lg = LOG_LUT[data[i * 4 + 1]!]!;
    const lb = LOG_LUT[data[i * 4 + 2]!]!;
    logR[i] = lr;
    logG[i] = lg;
    logB[i] = lb;
    logY[i] = (lr + lg + lb) / 3;
    rg[i] = lr - lg;
    gb[i] = lg - lb;
  }

  // Prepare higher-resolution refinement image lazily only if a stain is actually confirmed.
  let refineImg: RestoreImage | null = null;
  const getRefineImage = (): RestoreImage => {
    if (!refineImg) refineImg = downscaleForStains(source, STAIN_REFINE_EDGE);
    return refineImg;
  };

  // Dual-scale candidates: ring rims (radius ~10% of min dim) + wide blotches (radius ~26% of min dim).
  const minDim = Math.min(w, h);
  const candRing = collectStainCandidates(w, h, data, logY, rg, gb, Math.max(12, Math.round(minDim * 0.10)), 0.085);
  const candWide = collectStainCandidates(w, h, data, logY, rg, gb, Math.max(24, Math.round(minDim * 0.26)), 0.075);

  const stains: DetectedStain[] = [];
  const minPixels = Math.max(90, Math.round(total * 0.003));
  const maxPixels = Math.round(total * 0.24);

  const evaluateMap = (cand: Uint8Array, ringPass: boolean) => {
    const { components, labels } = labelComponents(cand, w, h, 8);
    for (const comp of components) {
      if (comp.pixels < minPixels || comp.pixels > maxPixels) continue;
      const { x: bx, y: by, width: bw, height: bh } = comp.box;
      const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
      if (aspect > 2.6) continue;
      if (bw > w * 0.52 || bh > h * 0.52) continue;

      const cxN = (bx + bw * 0.5) / w;
      const cyN = (by + bh * 0.5) / h;
      if (stains.some((existing) => Math.hypot(existing.cx - cxN, existing.cy - cyN) < Math.max(existing.rx, existing.ry) * 0.9)) {
        continue;
      }

      const touchesEdge = bx <= 4 || by <= 4 || bx + bw >= w - 4 || by + bh >= h - 4;
      if (touchesEdge && !ringPass) continue;

      const pad = Math.max(14, Math.round(Math.max(bw, bh) * 0.30));
      const x0 = Math.max(0, bx - pad);
      const y0 = Math.max(0, by - pad);
      const x1 = Math.min(w, bx + bw + pad);
      const y1 = Math.min(h, by + bh + pad);
      const pw = x1 - x0;
      const ph = y1 - y0;

      const region = new Uint8Array(pw * ph);
      for (let y = 0; y < ph; y += 1) {
        for (let x = 0; x < pw; x += 1) {
          if (labels[(y0 + y) * w + (x0 + x)] === comp.id) region[y * pw + x] = 1;
        }
      }

      // Detect closed or open C-shaped coffee/water rings by angular coverage around the component center.
      const cxLocal = bx - x0 + bw * 0.5;
      const cyLocal = by - y0 + bh * 0.5;
      const SECTORS = 24;
      const sectorMaxR = new Float32Array(SECTORS);
      const sectorMinR = new Float32Array(SECTORS).fill(1e6);
      for (let y = 0; y < ph; y += 1) {
        for (let x = 0; x < pw; x += 1) {
          if (!region[y * pw + x]) continue;
          const dx = x - cxLocal;
          const dy = y - cyLocal;
          const r = Math.hypot(dx, dy);
          const sec = Math.min(SECTORS - 1, Math.floor(((Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI)) * SECTORS));
          if (r > sectorMaxR[sec]!) sectorMaxR[sec] = r;
          if (r < sectorMinR[sec]!) sectorMinR[sec] = r;
        }
      }
      let coveredSectors = 0;
      let hollowSectors = 0;
      const minRingR = Math.min(bw, bh) * 0.22;
      for (let s = 0; s < SECTORS; s += 1) {
        if (sectorMaxR[s]! > 0) {
          coveredSectors += 1;
          if (sectorMinR[s]! >= minRingR) hollowSectors += 1;
        }
      }
      const isHollowRingShape = coveredSectors >= 14 && hollowSectors >= 11 && comp.pixels < bw * bh * 0.55;

      let holePixels = 0;
      const filled = new Uint8Array(region);
      if (isHollowRingShape) {
        const avgR = sectorMaxR.reduce((acc, v) => acc + v, 0) / Math.max(1, coveredSectors);
        for (let y = 0; y < ph; y += 1) {
          for (let x = 0; x < pw; x += 1) {
            if (filled[y * pw + x]) continue;
            const dx = x - cxLocal;
            const dy = y - cyLocal;
            const r = Math.hypot(dx, dy);
            const sec = Math.min(SECTORS - 1, Math.floor(((Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI)) * SECTORS));
            const lim = Math.max(sectorMaxR[sec]!, avgR * 0.98);
            if (r <= lim) {
              filled[y * pw + x] = 1;
              holePixels += 1;
            }
          }
        }
      }

      const distOut = new Uint16Array(pw * ph).fill(65000);
      for (let i = 0; i < pw * ph; i += 1) if (filled[i]) distOut[i] = 0;
      for (let y = 0; y < ph; y += 1) {
        for (let x = 0; x < pw; x += 1) {
          const i = y * pw + x;
          let d = distOut[i]!;
          if (x > 0) d = Math.min(d, distOut[i - 1]! + 1);
          if (y > 0) d = Math.min(d, distOut[i - pw]! + 1);
          distOut[i] = d;
        }
      }
      for (let y = ph - 1; y >= 0; y -= 1) {
        for (let x = pw - 1; x >= 0; x -= 1) {
          const i = y * pw + x;
          let d = distOut[i]!;
          if (x + 1 < pw) d = Math.min(d, distOut[i + 1]! + 1);
          if (y + 1 < ph) d = Math.min(d, distOut[i + pw]! + 1);
          distOut[i] = d;
        }
      }

      // Sample outer clean surround ring (starting at d >= 6 so soft outer rim skirts never pollute the background!).
      const outerMinDist = 6;
      const midX = pw * 0.5;
      const midY = ph * 0.5;
      const quadCount = [0, 0, 0, 0];
      const quadGB = [0, 0, 0, 0];
      const quadRG = [0, 0, 0, 0];
      const ringIdx: number[] = [];
      let ringSumRG = 0;
      let ringSumGB = 0;
      let ringRoughSum = 0;
      for (let y = 2; y < ph - 2; y += 1) {
        for (let x = 2; x < pw - 2; x += 1) {
          const i = y * pw + x;
          const d = distOut[i]!;
          if (d < outerMinDist || d > Math.max(12, pad - 2)) continue;
          const gi = (y0 + y) * w + (x0 + x);
          if (data[gi * 4 + 3]! < 250) continue;
          ringIdx.push(i);
          ringSumRG += rg[gi]!;
          ringSumGB += gb[gi]!;
          ringRoughSum += Math.hypot(logY[gi + 1]! - logY[gi - 1]!, logY[gi + w]! - logY[gi - w]!);
          const q = (y >= midY ? 2 : 0) + (x >= midX ? 1 : 0);
          quadCount[q] = quadCount[q]! + 1;
          quadGB[q] = quadGB[q]! + gb[gi]!;
          quadRG[q] = quadRG[q]! + rg[gi]!;
        }
      }
      if (ringIdx.length < 48) continue;

      const isHollowCandidate = holePixels > comp.pixels * 0.22;
      const activeQuads = [0, 1, 2, 3].filter((q) => quadCount[q]! >= 10);
      if (activeQuads.length < 3) continue;
      const qGBs = activeQuads.map((q) => quadGB[q]! / quadCount[q]!);
      const qRGs = activeQuads.map((q) => quadRG[q]! / quadCount[q]!);
      const quadSpanGB = Math.max(...qGBs) - Math.min(...qGBs);
      const quadSpanRG = Math.max(...qRGs) - Math.min(...qRGs);
      if (!isHollowCandidate && (quadSpanGB > 0.14 || quadSpanRG > 0.12)) continue;
      if (isHollowCandidate && (quadSpanGB > 0.34 || quadSpanRG > 0.26)) continue;

      const meanRG = ringSumRG / ringIdx.length;
      const meanGB = ringSumGB / ringIdx.length;
      const ringRough = ringRoughSum / ringIdx.length;

      let ringVarC = 0;
      for (const i of ringIdx) {
        const x = i % pw;
        const y = (i - x) / pw;
        const gi = (y0 + y) * w + (x0 + x);
        ringVarC += (rg[gi]! - meanRG) ** 2 + (gb[gi]! - meanGB) ** 2;
      }
      if (Math.sqrt(ringVarC / ringIdx.length) > (isHollowCandidate ? 0.26 : 0.15)) continue;

      // Interpolate clean local background across the stain box using luminance-compatible bilateral sampling from the
      // clean outer ring (so dark mountain rock never bleeds up into stained blue sky!).
      const patchLogR = new Float32Array(pw * ph);
      const patchLogG = new Float32Array(pw * ph);
      const patchLogB = new Float32Array(pw * ph);
      for (let y = 0; y < ph; y += 1) {
        for (let x = 0; x < pw; x += 1) {
          const gi = (y0 + y) * w + (x0 + x);
          const i = y * pw + x;
          patchLogR[i] = logR[gi]!;
          patchLogG[i] = logG[gi]!;
          patchLogB[i] = logB[gi]!;
        }
      }
      const { bgR, bgG, bgB } = interpolateBackgroundBilateral(
        patchLogR,
        patchLogG,
        patchLogB,
        distOut,
        ringIdx,
        pw,
        ph,
        outerMinDist,
        Math.max(bw, bh) * 0.26,
      );

      // Evaluate inside pixels against the LOCAL clean background (not one global mean!).
      let insideCount = 0;
      let insideRoughSum = 0;
      let sumDGB = 0;
      let sumDRG = 0;
      let sumDY = 0;
      let sumDGB2 = 0;
      let sumDY2 = 0;
      let sumDGB_DY = 0;
      let maxDens = 0;
      let rimDensSum = 0;
      let rimDensCount = 0;
      let holeDensSum = 0;
      let holeDensCount = 0;
      let borderGradSum = 0;
      let borderGradCount = 0;

      for (let y = 2; y < ph - 2; y += 1) {
        for (let x = 2; x < pw - 2; x += 1) {
          const i = y * pw + x;
          if (!filled[i]) continue;
          const gi = (y0 + y) * w + (x0 + x);
          const dR = patchLogR[i]! - bgR[i]!;
          const dG = patchLogG[i]! - bgG[i]!;
          const dB = patchLogB[i]! - bgB[i]!;
          const dRG = dR - dG;
          const dGB = dG - dB;
          const dY = (dR + dG + dB) / 3;
          const amberProj = dGB * 0.89 + dRG * 0.45;
          const ortho = Math.abs(dRG * 0.89 - dGB * 0.45);
          const dens = Math.max(0, amberProj - ortho * 0.72);
          if (dens > maxDens) maxDens = dens;
          insideCount += 1;
          insideRoughSum += Math.hypot(logY[gi + 1]! - logY[gi - 1]!, logY[gi + w]! - logY[gi - w]!);
          sumDGB += dGB;
          sumDRG += dRG;
          sumDY += dY;
          sumDGB2 += dGB * dGB;
          sumDY2 += dY * dY;
          sumDGB_DY += dGB * (-dY);
          if (region[i]) { rimDensSum += dens; rimDensCount += 1; }
          else { holeDensSum += dens; holeDensCount += 1; }
          if (distOut[i + 1] === 1 || distOut[i - 1] === 1 || distOut[i + pw] === 1 || distOut[i - pw] === 1) {
            borderGradSum += Math.hypot(logY[gi + 1]! - logY[gi - 1]!, logY[gi + w]! - logY[gi - w]!);
            borderGradCount += 1;
          }
        }
      }

      if (insideCount < minPixels || maxDens < 0.14) continue;
      const meanDGB = sumDGB / insideCount;
      const meanDRG = sumDRG / insideCount;
      const meanDY = sumDY / insideCount;

      const minDGB = isHollowCandidate ? 0.045 : 0.072;
      if (meanDGB < minDGB || meanDRG < meanDGB * 0.16 || meanDRG > meanDGB * 0.76) continue;
      if (meanDY > -0.020) continue;

      const rimAvg = rimDensSum / Math.max(1, rimDensCount);
      const holeAvg = holeDensSum / Math.max(1, holeDensCount);
      const isRing = holePixels > comp.pixels * 0.18 && holeDensCount > 20 && rimAvg > holeAvg * 1.18 && holeAvg > 0.025;

      const borderGrad = borderGradSum / Math.max(1, borderGradCount);
      const insideRough = insideRoughSum / insideCount;
      const roughRatio = insideRough / Math.max(0.045, ringRough);

      if (isRing) {
        if (-meanDY > 0.48 || borderGrad > 0.28) continue;
      } else {
        // Non-ring blotch must be compact (rejects flat drop shadows like lamp bases on beige tables!),
        // interior, smooth-edged, and follow Beer-Lambert amber darkening.
        if (touchesEdge) continue;
        if (aspect > 2.15) continue;
        if (borderGrad > 0.20) continue;
        if (roughRatio > 1.85 || roughRatio < 0.35) continue;
        const cov = sumDGB_DY / insideCount - meanDGB * (-meanDY);
        const varGB = Math.max(1e-7, sumDGB2 / insideCount - meanDGB * meanDGB);
        const varY = Math.max(1e-7, sumDY2 / insideCount - meanDY * meanDY);
        const corr = cov / Math.sqrt(varGB * varY);
        const strongAmberFilm = meanDGB >= 0.12 && meanDY <= -0.10 && borderGrad <= 0.16;
        if (!strongAmberFilm && corr < 0.42) continue;
        if (strongAmberFilm && corr < 0.12) continue;
        if (-meanDY / meanDGB > 1.32) continue;
      }

      // Refine density & Beer-Lambert absorption at ~800 px resolution using the smooth harmonic local background!
      const ref = getRefineImage();
      const rsx = ref.width / w;
      const rsy = ref.height / h;
      const rx0 = Math.max(0, Math.floor(x0 * rsx));
      const ry0 = Math.max(0, Math.floor(y0 * rsy));
      const rx1 = Math.min(ref.width, Math.ceil(x1 * rsx));
      const ry1 = Math.min(ref.height, Math.ceil(y1 * rsy));
      const rpw = rx1 - rx0;
      const rph = ry1 - ry0;
      if (rpw < 12 || rph < 12) continue;

      const rawRefDens = new Float32Array(rpw * rph);
      const dRMap = new Float32Array(rpw * rph);
      const dGMap = new Float32Array(rpw * rph);
      const dBMap = new Float32Array(rpw * rph);

      const samplePatch = (arr: Float32Array, fx: number, fy: number): number => {
        const ix0 = Math.max(0, Math.min(pw - 1, Math.floor(fx)));
        const iy0 = Math.max(0, Math.min(ph - 1, Math.floor(fy)));
        const ix1 = Math.min(pw - 1, ix0 + 1);
        const iy1 = Math.min(ph - 1, iy0 + 1);
        const wx = Math.max(0, Math.min(1, fx - ix0));
        const wy = Math.max(0, Math.min(1, fy - iy0));
        const v00 = arr[iy0 * pw + ix0]!;
        const v10 = arr[iy0 * pw + ix1]!;
        const v01 = arr[iy1 * pw + ix0]!;
        const v11 = arr[iy1 * pw + ix1]!;
        return (v00 * (1 - wx) + v10 * wx) * (1 - wy) + (v01 * (1 - wx) + v11 * wx) * wy;
      };

      // Extend soft spatial envelope 4 px outside `filled` (at 320 px -> ~10 px at 800 px), tapering smoothly to 0
      // at `outerMinDist + 1` so the outer dark-orange border of a coffee ring rim is 100% included with zero halo!
      const envFull = 3.2;
      const envZero = outerMinDist + 1.2;

      for (let y = 0; y < rph; y += 1) {
        const fy = (ry0 + y + 0.5) / rsy - y0 - 0.5;
        const iy = Math.max(0, Math.min(ph - 1, Math.round(fy)));
        for (let x = 0; x < rpw; x += 1) {
          const fx = (rx0 + x + 0.5) / rsx - x0 - 0.5;
          const ix = Math.max(0, Math.min(pw - 1, Math.round(fx)));
          const dist = distOut[iy * pw + ix]!;
          if (dist >= envZero) continue;

          const ri = y * rpw + x;
          const gi = ((ry0 + y) * ref.width + (rx0 + x)) * 4;
          if (ref.data[gi + 3]! < 250) continue;

          const pLR = LOG_LUT[ref.data[gi]!]!;
          const pLG = LOG_LUT[ref.data[gi + 1]!]!;
          const pLB = LOG_LUT[ref.data[gi + 2]!]!;
          const bLR = samplePatch(bgR, fx, fy);
          const bLG = samplePatch(bgG, fx, fy);
          const bLB = samplePatch(bgB, fx, fy);

          const dR = pLR - bLR;
          const dG = pLG - bLG;
          const dB = pLB - bLB;
          const dRG = dR - dG;
          const dGB = dG - dB;
          const dY = (dR + dG + dB) / 3;
          // Ignore bright clouds/snow or non-amber pixels inside the box.
          if (dY > 0.04 || dGB <= 0.015) continue;
          const amberProj = dGB * 0.89 + dRG * 0.45;
          const ortho = Math.abs(dRG * 0.89 - dGB * 0.45);
          const rawFilm = Math.max(0, amberProj - ortho * 0.65);
          const env = dist <= envFull ? 1 : Math.max(0, 1 - (dist - envFull) / (envZero - envFull));
          rawRefDens[ri] = rawFilm * env;
          dRMap[ri] = dR;
          dGMap[ri] = dG;
          dBMap[ri] = dB;
        }
      }

      // Very light 3×3 [1, 4, 1] smoothing at 800 px removes grain without blunting the sharp ring-rim peak!
      const smoothDens = smooth3x3(rawRefDens, rpw, rph);
      const nonZero: number[] = [];
      for (let i = 0; i < smoothDens.length; i += 1) {
        if (smoothDens[i]! > 0.02) nonZero.push(smoothDens[i]!);
      }
      if (nonZero.length < 40) continue;
      nonZero.sort((a, b) => a - b);
      // Normalize against the 99th percentile so single noise spikes don't under-scale the real rim peak.
      const peak = nonZero[Math.min(nonZero.length - 1, Math.floor(nonZero.length * 0.99))]!;
      if (peak < 0.09) continue;

      const rRatios: number[] = [];
      const gRatios: number[] = [];
      const bRatios: number[] = [];
      for (let i = 0; i < smoothDens.length; i += 1) {
        const v = smoothDens[i]! / peak;
        const norm = v < 0.04 ? 0 : Math.min(1.12, (v - 0.04) / 0.96);
        smoothDens[i] = norm;
        if (norm >= 0.45 && dBMap[i]! < -0.05) {
          rRatios.push(-dRMap[i]! / norm);
          gRatios.push(-dGMap[i]! / norm);
          bRatios.push(-dBMap[i]! / norm);
        }
      }
      if (bRatios.length < 20) continue;

      const kR = Math.max(0, Math.min(0.75, medianOf(rRatios)));
      const kG = Math.max(0, Math.min(1.05, medianOf(gRatios)));
      const kB = Math.max(0.08, Math.min(1.75, medianOf(bRatios)));
      // True tea/coffee/amber film absorbs blue significantly stronger than green; rejects neutral/warm drop shadows!
      if (kB <= kG * (isRing ? 1.35 : 1.65)) continue;
      if (!isRing && kB < 0.42) continue;

      stains.push({
        left: rx0,
        top: ry0,
        width: rpw,
        height: rph,
        workingWidth: ref.width,
        workingHeight: ref.height,
        density: smoothDens,
        absorption: [kR, kG, kB],
        cx: cxN,
        cy: cyN,
        rx: (bw * 0.56) / w,
        ry: (bh * 0.56) / h,
      });
    }
  };

  evaluateMap(candRing, true);
  evaluateMap(candWide, false);
  return stains.slice(0, 8);
}

/**
 * Remove stains via Beer-Lambert optical inversion into a sparse RGBA layer:
 * alpha > 0 only where stain density > 0, preserving 100% of underlying grain, faces, and edges.
 * When `printToTarget` & `targetToPrint` are provided (angled print), maps stain density accurately into the
 * active `angleStrength` frame (including unrectified `angleStrength = 0`!).
 */
export function buildStainsRepairLayer(
  target: RestoreImage,
  stains: readonly DetectedStain[],
  onProgress?: (fraction: number) => void,
  printToTarget: Homography | null = null,
  targetToPrint: Homography | null = null,
): Uint8Array {
  const { width: w, height: h, data: src } = target;
  const out = new Uint8Array(w * h * 4);
  if (stains.length === 0) return out;

  const liftR = new Float32Array(w * h);
  const liftG = new Float32Array(w * h);
  const liftB = new Float32Array(w * h);
  const cover = new Float32Array(w * h);

  stains.forEach((stain, stainIdx) => {
    const [kR, kG, kB] = stain.absorption;
    if (printToTarget && targetToPrint) {
      const u0 = stain.left / stain.workingWidth;
      const v0 = stain.top / stain.workingHeight;
      const u1 = (stain.left + stain.width) / stain.workingWidth;
      const v1 = (stain.top + stain.height) / stain.workingHeight;
      const corners = [
        applyHomography(printToTarget, { x: u0, y: v0 }),
        applyHomography(printToTarget, { x: u1, y: v0 }),
        applyHomography(printToTarget, { x: u1, y: v1 }),
        applyHomography(printToTarget, { x: u0, y: v1 }),
      ].filter((pt): pt is Point => pt !== null);
      if (corners.length > 0) {
        let minX = w;
        let minY = h;
        let maxX = 0;
        let maxY = 0;
        for (const c of corners) {
          if (c.x < minX) minX = c.x;
          if (c.x > maxX) maxX = c.x;
          if (c.y < minY) minY = c.y;
          if (c.y > maxY) maxY = c.y;
        }
        const x0 = Math.max(0, Math.floor(minX));
        const y0 = Math.max(0, Math.floor(minY));
        const x1 = Math.min(w, Math.ceil(maxX));
        const y1 = Math.min(h, Math.ceil(maxY));
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const uv = applyHomography(targetToPrint, { x: x + 0.5, y: y + 0.5 });
            if (!uv) continue;
            const fx = uv.x * stain.workingWidth - stain.left - 0.5;
            const fy = uv.y * stain.workingHeight - stain.top - 0.5;
            if (fx < -0.5 || fy < -0.5 || fx > stain.width - 0.5 || fy > stain.height - 0.5) continue;
            const ix0 = Math.max(0, Math.min(stain.width - 1, Math.floor(fx)));
            const iy0 = Math.max(0, Math.min(stain.height - 1, Math.floor(fy)));
            const ix1 = Math.min(stain.width - 1, ix0 + 1);
            const iy1 = Math.min(stain.height - 1, iy0 + 1);
            const wx = Math.max(0, Math.min(1, fx - ix0));
            const wy = Math.max(0, Math.min(1, fy - iy0));
            const d00 = stain.density[iy0 * stain.width + ix0]!;
            const d10 = stain.density[iy0 * stain.width + ix1]!;
            const d01 = stain.density[iy1 * stain.width + ix0]!;
            const d11 = stain.density[iy1 * stain.width + ix1]!;
            const dens = (d00 * (1 - wx) + d10 * wx) * (1 - wy) + (d01 * (1 - wx) + d11 * wx) * wy;
            if (dens <= 0.004) continue;
            const idx = y * w + x;
            liftR[idx] = liftR[idx]! + kR * dens;
            liftG[idx] = liftG[idx]! + kG * dens;
            liftB[idx] = liftB[idx]! + kB * dens;
            // Smooth alpha ramp only on the ultra-faint outer feather (< 0.025) to avoid double-attenuating the rim skirt!
            cover[idx] = Math.max(cover[idx]!, Math.min(1, dens / 0.025));
          }
        }
      }
      onProgress?.((stainIdx + 1) / stains.length);
      return;
    }

    const sx = w / stain.workingWidth;
    const sy = h / stain.workingHeight;
    const x0 = Math.max(0, Math.floor(stain.left * sx));
    const y0 = Math.max(0, Math.floor(stain.top * sy));
    const x1 = Math.min(w, Math.ceil((stain.left + stain.width) * sx));
    const y1 = Math.min(h, Math.ceil((stain.top + stain.height) * sy));

    for (let y = y0; y < y1; y += 1) {
      const fy = (y + 0.5) / sy - stain.top - 0.5;
      const iy0 = Math.max(0, Math.min(stain.height - 1, Math.floor(fy)));
      const iy1 = Math.min(stain.height - 1, iy0 + 1);
      const wy = Math.max(0, Math.min(1, fy - iy0));
      for (let x = x0; x < x1; x += 1) {
        const fx = (x + 0.5) / sx - stain.left - 0.5;
        const ix0 = Math.max(0, Math.min(stain.width - 1, Math.floor(fx)));
        const ix1 = Math.min(stain.width - 1, ix0 + 1);
        const wx = Math.max(0, Math.min(1, fx - ix0));
        const d00 = stain.density[iy0 * stain.width + ix0]!;
        const d10 = stain.density[iy0 * stain.width + ix1]!;
        const d01 = stain.density[iy1 * stain.width + ix0]!;
        const d11 = stain.density[iy1 * stain.width + ix1]!;
        const dens = (d00 * (1 - wx) + d10 * wx) * (1 - wy) + (d01 * (1 - wx) + d11 * wx) * wy;
        if (dens <= 0.004) continue;
        const idx = y * w + x;
        liftR[idx] = liftR[idx]! + kR * dens;
        liftG[idx] = liftG[idx]! + kG * dens;
        liftB[idx] = liftB[idx]! + kB * dens;
        cover[idx] = Math.max(cover[idx]!, Math.min(1, dens / 0.025));
      }
    }
    onProgress?.((stainIdx + 1) / stains.length);
  });

  for (let i = 0; i < w * h; i += 1) {
    const cov = cover[i]!;
    if (cov <= 0.004) continue;
    const at = i * 4;
    if (src[at + 3]! < 250) continue;
    // Apply full optical lift into RGB (alpha fades gently only at the outer feather where dens < 0.16).
    out[at] = Math.min(255, Math.round(src[at]! * Math.exp(liftR[i]!)));
    out[at + 1] = Math.min(255, Math.round(src[at + 1]! * Math.exp(liftG[i]!)));
    out[at + 2] = Math.min(255, Math.round(src[at + 2]! * Math.exp(liftB[i]!)));
    out[at + 3] = Math.round(cov * 255);
  }
  return out;
}
