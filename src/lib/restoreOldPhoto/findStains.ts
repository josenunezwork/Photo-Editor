import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { liftOf, liftStainsInPlace, measureStain } from './measureStain';
import type { RestoreImage, Stain } from './restoreTypes';

/**
 * Finds translucent age stains (coffee/tea rings, water marks, amber damp blotches) on an old print without painting
 * over anything: a stain obeys Beer-Lambert optical absorption (absorbs blue strongly, green moderately, red slightly,
 * and darkens proportionally to its amber shift while keeping the photo's texture underneath intact).
 *
 * After component discovery and confirmation at 320 px, each confirmed stain is measured by `measureStain` in polar
 * coordinates round its middle before turning density and absorption into channel-mixer gains and coverage via `liftOf`.
 */

const STAIN_DETECT_EDGE = 320;
/** At most this share of the brown may be left after the lift. */
const GONE = 0.45;
const LOG_LUT = Float32Array.from({ length: 256 }, (_, i) => Math.log(Math.max(10, i)));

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
  // Three luminance-sliced chroma backgrounds prevent dark warm objects (baskets, mountains, hair) from inflating
  // bgGB/bgRG on adjacent bright neutral surfaces (white walls, sky, garage doors).
  const bgRG = new Float32Array(total), bgGB = new Float32Array(total), wSum = new Float32Array(total);
  const tmpW = new Float32Array(total), tmpV = new Float32Array(total);
  const blur = (src: Float32Array) => boxBlur(boxBlur(src, w, h, bgRadius), w, h, bgRadius);
  for (const lc of [4.0, 4.75, 5.35] as const) {
    for (let i = 0; i < total; i += 1) { const d = logY[i]! - lc; tmpW[i] = Math.exp(-d * d * 2.8); }
    const bw = blur(tmpW);
    for (let i = 0; i < total; i += 1) tmpV[i] = rg[i]! * tmpW[i]!;
    const brg = blur(tmpV);
    for (let i = 0; i < total; i += 1) tmpV[i] = gb[i]! * tmpW[i]!;
    const bgb = blur(tmpV);
    for (let i = 0; i < total; i += 1) {
      const denom = bw[i]!;
      if (denom < 1e-4) continue;
      const d = logY[i]! + 0.14 - lc, g = Math.exp(-d * d * 2.8);
      wSum[i] = wSum[i]! + g;
      bgRG[i] = bgRG[i]! + (brg[i]! / denom) * g;
      bgGB[i] = bgGB[i]! + (bgb[i]! / denom) * g;
    }
  }

  const cand = new Uint8Array(total);
  for (let y = 2; y < h - 2; y += 1) {
    for (let x = 2; x < w - 2; x += 1) {
      const i = y * w + x;
      if (data[i * 4 + 3]! < 250 || wSum[i]! < 1e-4) continue;
      if (data[i * 4]! < 38 && data[i * 4 + 1]! < 38 && data[i * 4 + 2]! < 38) continue;
      const invW = 1 / wSum[i]!, baseGB = bgGB[i]! * invW, baseRG = bgRG[i]! * invW;
      const dGB = gb[i]! - baseGB, dRG = rg[i]! - baseRG;
      if (dGB < minDGB || dRG < dGB * 0.16 || dRG > dGB * 1.02) continue;
      // On a neutral ground (B&W photo or white wall next to a dark object), plain bgY can be pulled down across a
      // horizon or baseboard, so allow a strong amber film even when local logY is above the blurred luminance.
      const neutralGround = baseGB < 0.08 && Math.abs(baseRG) < 0.06 && dGB >= 0.095;
      const dY = logY[i]! - bgY[i]!;
      if (!neutralGround && (dY > -dGB * 0.28 || dY < -dGB * 2.15)) continue;
      cand[i] = 1;
    }
  }
  return cand;
}

/** The see-through brown stains on a print: rings of a cup, blotches of damp. */
export function findStains(photo: RestoreImage): Stain[] {
  const source = { width: photo.width, height: photo.height, data: photo.data as Uint8Array };
  const img = downsamplePixelBuffer(source, STAIN_DETECT_EDGE);
  const { width: w, height: h, data } = img;
  if (Math.min(w, h) < 64) return [];
  const total = w * h;

  const logR = new Float32Array(total);
  const logG = new Float32Array(total);
  const logB = new Float32Array(total);
  const logY = new Float32Array(total);
  const rg = new Float32Array(total);
  const gb = new Float32Array(total);
  const fillLogs = () => {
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
  };
  fillLogs();

  const minDim = Math.min(w, h);
  const stains: Stain[] = [], centers: { cx: number; cy: number; rx: number; ry: number }[] = [];
  const minPixels = Math.max(90, Math.round(total * 0.003));
  const maxPixels = Math.round(total * 0.24);

  const toSmallX = w / photo.width, toSmallY = h / photo.height;
  const onSmall = (stain: Stain): Stain => ({ ...stain, x: stain.x * toSmallX, y: stain.y * toSmallY, width: stain.width * toSmallX, height: stain.height * toSmallY });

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
      if (centers.some((existing) => Math.hypot(existing.cx - cxN, existing.cy - cyN) < Math.max(existing.rx, existing.ry) * 0.9)) {
        continue;
      }

      const touchesEdge = bx <= 4 || by <= 4 || bx + bw >= w - 4 || by + bh >= h - 4;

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
      if (activeQuads.length < (touchesEdge ? 2 : 3)) continue;
      const qGBs = activeQuads.map((q) => quadGB[q]! / quadCount[q]!);
      const qRGs = activeQuads.map((q) => quadRG[q]! / quadCount[q]!);
      const quadSpanGB = Math.max(...qGBs) - Math.min(...qGBs);
      const quadSpanRG = Math.max(...qRGs) - Math.min(...qRGs);
      const maxSpanGB = isHollowCandidate ? 0.34 : touchesEdge ? 0.22 : 0.14;
      const maxSpanRG = isHollowCandidate ? 0.26 : touchesEdge ? 0.16 : 0.12;
      if (quadSpanGB > maxSpanGB || quadSpanRG > maxSpanRG) continue;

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
      if (Math.sqrt(ringVarC / ringIdx.length) > (isHollowCandidate ? 0.26 : touchesEdge ? 0.19 : 0.15)) continue;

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
            // Measure only the non-amber (foreign) component of the border step so strong dried water rims are not
            // rejected while sharp opaque photo objects still fail.
            const foreign = (a: number, b: number) => {
              const dr = logR[a]! - logR[b]!, dg = logG[a]! - logG[b]!, db = logB[a]! - logB[b]!;
              const t = (dr * 0.24 + dg * 0.50 + db) / 1.3076;
              return Math.hypot(dr - t * 0.24, dg - t * 0.50, db - t);
            };
            borderGradSum += Math.hypot(foreign(gi + 1, gi - 1), foreign(gi + w, gi - w));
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
        if (-meanDY > 0.48 || borderGrad > 0.36) continue;
      } else {
        // The small-radius ring pass is only for hollow rings; solid blobs belong to the wider passes so fragments
        // on one side of a horizon or baseboard cannot truncate a full water stain.
        if (ringPass) continue;
        // Non-ring blotch must be compact (rejects flat drop shadows like lamp bases on beige tables!),
        // and follow Beer-Lambert amber darkening; borderGrad measures only the non-amber step so sharp dark rims pass.
        if (aspect > 2.15) continue;
        if (borderGrad > 0.36) continue;
        if (roughRatio > 2.1 || (ringRough > 0.045 && roughRatio < 0.30)) continue;
        const cov = sumDGB_DY / insideCount - meanDGB * (-meanDY);
        const varGB = Math.max(1e-7, sumDGB2 / insideCount - meanDGB * meanDGB);
        const varY = Math.max(1e-7, sumDY2 / insideCount - meanDY * meanDY);
        const corr = cov / Math.sqrt(varGB * varY);
        const clearAmberFilm = meanDGB >= 0.11 && meanDY <= -0.06;
        if (!clearAmberFilm && corr < 0.42) continue;
        if (-meanDY / meanDGB > 2.1) continue;
      }

      // Measure exact outer edge, per-color radial profile, absorption, and density in polar coordinates.
      const sx = photo.width / w, sy = photo.height / h;
      const cxPhoto = (x0 + cxLocal + 0.5) * sx, cyPhoto = (y0 + cyLocal + 0.5) * sy;
      const radius = Math.max(bw * sx, bh * sy) * 0.5;
      const priorR = Float32Array.from({ length: SECTORS }, (_, s) => {
        const r = sectorMaxR[(s + (SECTORS >> 1)) % SECTORS]!, ang = ((s + 0.5) * Math.PI * 2) / SECTORS;
        const ex = x0 + cxLocal + r * Math.cos(ang), ey = y0 + cyLocal + r * Math.sin(ang);
        return r > 0 && ex > 3 && ex < w - 4 && ey > 3 && ey < h - 4 ? r * sx : 0;
      });
      for (let s = 0; s < SECTORS; s += 1) if (!priorR[s]) {
        let dL = 1, dR = 1;
        while (dL < SECTORS && !priorR[(s - dL + SECTORS) % SECTORS]) dL += 1;
        while (dR < SECTORS && !priorR[(s + dR) % SECTORS]) dR += 1;
        priorR[s] = dL < SECTORS && dR < SECTORS ? (priorR[(s - dL + SECTORS) % SECTORS]! * dR + priorR[(s + dR) % SECTORS]! * dL) / (dL + dR) : radius;
      }
      const measured = measureStain(photo, { cx: cxPhoto, cy: cyPhoto, radius, isRing, sectorR: priorR }, stains);
      if (!measured) continue;
      const place = {
        cx: (measured.x + measured.width * 0.5) / photo.width,
        cy: (measured.y + measured.height * 0.5) / photo.height,
        rx: (measured.width * 0.52) / photo.width,
        ry: (measured.height * 0.52) / photo.height,
      };
      // What is left of a stain already lifted is not another one.
      if (centers.some((other) => Math.hypot((other.cx - place.cx) / Math.max(other.rx, place.rx), (other.cy - place.cy) / Math.max(other.ry, place.ry)) < 0.6)) continue;
      const [first, ...rest] = measured.passes.map(({ density, absorption }) => liftOf(density, absorption));
      if (!first) continue;
      const { x, y, width, height, columns, rows } = measured;
      const stain: Stain = { x, y, width, height, columns, rows, ...first, ...(rest.length ? { extra: rest } : {}) };
      // The brown that was seen here has to be gone afterwards; otherwise the outline followed something of the picture.
      const small = onSmall(stain), lifted = { width: w, height: h, data: new Uint8Array(data) };
      liftStainsInPlace(lifted, [small]);
      let was = 0, left = 0, seen = 0;
      for (let i = 0; i < pw * ph; i += 1) if (region[i]) {
        const gx = x0 + (i % pw), gy = y0 + Math.floor(i / pw), gi = gy * w + gx;
        if (gx < small.x || gy < small.y || gx > small.x + small.width || gy > small.y + small.height) continue;
        seen += 1;
        was += gb[gi]! - meanGB;
        left += LOG_LUT[lifted.data[gi * 4 + 1]!]! - LOG_LUT[lifted.data[gi * 4 + 2]!]! - meanGB;
      }
      if (seen < comp.pixels * 0.35 || left > was * GONE) continue;
      centers.push(place);
      stains.push(stain);
    }
  };

  const peelFound = (fromIndex: number) => {
    if (stains.length <= fromIndex) return;
    liftStainsInPlace(img, stains.slice(fromIndex).map(onSmall));
    fillLogs();
  };

  let peeled = 0;
  for (const [minRad, frac, minDGB, ring] of [
    [12, 0.10, 0.085, true],
    [24, 0.26, 0.075, false],
  ] as const) {
    for (let pass = 0; pass < 2 && stains.length < 8; pass += 1) {
      if (pass > 0 && stains.length === peeled) break;
      if (stains.length > peeled) { peelFound(peeled); peeled = stains.length; }
      evaluateMap(collectStainCandidates(w, h, data, logY, rg, gb, Math.max(minRad, Math.round(minDim * frac)), minDGB), ring);
    }
  }
  return stains.slice(0, 8);
}
