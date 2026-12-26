/**
 * Isolated skin-spot detection and Healing Brush (Poisson gradient-domain) spot repair
 * for Filter ▸ Touch Up Portrait.
 *
 * Moles and freckles that belong to a person are not marked automatically:
 * only small, isolated marks that are noticeably redder or slightly darker than
 * the clean skin surrounding them. Every mark can be toggled off or added manually
 * by clicking on the photo.
 */
import { blendHealPixelOver, healRegion } from '@/tools/paint/heal';
import { findSpotHealSource, spotHealBoundary } from '@/tools/paint/spotHeal';

import {
  clamp01,
  gaussianBlurApprox,
  skinRedness,
  smoothstep,
  srgb8ToOklab,
  weightedGaussianMean,
} from './portraitColor';
import type { PortraitImage, PortraitSkinAnalysis } from './portraitSkin';
import {
  PORTRAIT_MANUAL_SPOT_RADIUS,
  PORTRAIT_SPOTS_DEFAULT_STRENGTH,
  type PortraitPatch,
  type PortraitRegionOffset,
  type PortraitSpotMark,
} from './touchUpPortraitProtocol';

export { PORTRAIT_MANUAL_SPOT_RADIUS, PORTRAIT_SPOTS_DEFAULT_STRENGTH };
export type { PortraitPatch, PortraitSpotMark };

const MAX_AUTO_SPOTS = 12;

interface RawCandidate {
  readonly x: number;
  readonly y: number;
  readonly redExcess: number;
  readonly darkDip: number;
  readonly isRed: boolean;
}

/**
 * Finds small, isolated spots on skin without a face detector.
 * Works identically on light, medium and dark skin by normalizing lightness contrast
 * against `L_surround + 0.14` and using Smooth Skin's redness-beyond-yellow metric.
 */
export function detectPortraitSpots(image: PortraitImage, skin: PortraitSkinAnalysis): PortraitSpotMark[] {
  if (skin.skinFraction < 0.015) return [];
  const { width, height, data } = image;
  const n = width * height;
  const shortEdge = Math.min(width, height);

  const L = new Float32Array(n);
  const red = new Float32Array(n);
  const weight = new Float32Array(n);
  const lab = new Float32Array(3);

  for (let i = 0; i < n; i += 1) {
    const cov = skin.coverage[i]!;
    if (cov < 0.15) continue;
    const o = i * 4;
    if (data[o + 3]! < 200) continue;
    srgb8ToOklab(data[o]!, data[o + 1]!, data[o + 2]!, lab, 0);
    L[i] = lab[0]!;
    red[i] = skinRedness(lab[0]!, lab[1]!, lab[2]!);
    weight[i] = cov;
  }

  // Fine blur suppresses pores and camera grain while keeping small 4-12 px spots sharp;
  // surround blur captures clean local skin tone.
  const fineSigma = Math.max(0.9, shortEdge * 0.0014);
  const surroundSigma = Math.max(7, shortEdge * 0.02);

  const fineL = weightedGaussianMean(L, weight, width, height, fineSigma);
  const fineRed = weightedGaussianMean(red, weight, width, height, fineSigma);
  const surL = weightedGaussianMean(L, weight, width, height, surroundSigma);
  const surRed = weightedGaussianMean(red, weight, width, height, surroundSigma);

  const redExcess = new Float32Array(n);
  const darkDip = new Float32Array(n);
  const scoreMap = new Float32Array(n);

  for (let i = 0; i < n; i += 1) {
    if (!skin.spotSafe[i]) continue;
    const re = fineRed[i]! - surRed[i]!;
    const dd = (surL[i]! - fineL[i]!) / (surL[i]! + 0.14);
    redExcess[i] = re;
    darkDip[i] = dd;
    const rTerm = re > 0.008 ? re * 10 : 0;
    const dTerm = dd > 0.045 && dd < 0.28 ? dd * 2.2 : 0;
    scoreMap[i] = Math.max(rTerm, dTerm);
  }

  // Non-maximum suppression to find discrete peak centers (both blemishes and freckles, so we can measure crowding).
  const nmsR = Math.max(5, Math.round(shortEdge * 0.01));
  const peaks: RawCandidate[] = [];
  const pigmentPeaks: { x: number; y: number }[] = [];

  for (let y = nmsR; y < height - nmsR; y += 1) {
    const row = y * width;
    for (let x = nmsR; x < width - nmsR; x += 1) {
      const i = row + x;
      const sc = scoreMap[i]!;
      const dd = darkDip[i]!;
      const re = redExcess[i]!;
      if (sc <= 0 && dd <= 0.036) continue;

      let isMaxPigment = dd > 0.036;
      let isMaxScore = sc > 0;
      for (let dy = -nmsR; dy <= nmsR && (isMaxScore || isMaxPigment); dy += 1) {
        const ny = (y + dy) * width;
        for (let dx = -nmsR; dx <= nmsR; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const ni = ny + x + dx;
          if (isMaxScore && scoreMap[ni]! > sc) isMaxScore = false;
          if (isMaxPigment && darkDip[ni]! > dd) isMaxPigment = false;
        }
      }
      if (isMaxPigment) pigmentPeaks.push({ x, y });
      if (isMaxScore) {
        peaks.push({ x, y, redExcess: re, darkDip: dd, isRed: re > 0.011 });
      }
    }
  }

  const minR = Math.max(3, Math.round(shortEdge * 0.0035));
  const maxR = Math.max(8, Math.round(shortEdge * 0.018));
  const accepted: { x: number; y: number; radiusPx: number; salience: number }[] = [];

  for (const cand of peaks) {
    const { x: cx, y: cy } = cand;
    const peakSignal = cand.isRed ? cand.redExcess : cand.darkDip;
    const signalPlane = cand.isRed ? redExcess : darkDip;

    // 1. Measure spot extent & shape compactness (rejects creases, wrinkles, hairs, shadow bands).
    let sumW = 0;
    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumYY = 0;
    let sumXY = 0;
    let spotPixels = 0;
    const threshold = peakSignal * 0.45;
    const probeR = maxR;

    for (let dy = -probeR; dy <= probeR; dy += 1) {
      const py = cy + dy;
      if (py < 0 || py >= height) continue;
      for (let dx = -probeR; dx <= probeR; dx += 1) {
        const px = cx + dx;
        if (px < 0 || px >= width) continue;
        if (dx * dx + dy * dy > probeR * probeR) continue;
        const val = signalPlane[py * width + px]!;
        if (val >= threshold) {
          sumW += val;
          sumX += dx * val;
          sumY += dy * val;
          sumXX += dx * dx * val;
          sumYY += dy * dy * val;
          sumXY += dx * dy * val;
          spotPixels += 1;
        }
      }
    }

    if (spotPixels < 5 || sumW <= 0) continue;
    const mx = sumX / sumW;
    const my = sumY / sumW;
    const cxx = Math.max(0.25, sumXX / sumW - mx * mx);
    const cyy = Math.max(0.25, sumYY / sumW - my * my);
    const cxy = sumXY / sumW - mx * my;
    const trace = cxx + cyy;
    const disc = Math.sqrt(Math.max(0, (cxx - cyy) * (cxx - cyy) + 4 * cxy * cxy));
    const eigMax = (trace + disc) * 0.5;
    const eigMin = Math.max(0.25, (trace - disc) * 0.5);
    const elongation = Math.sqrt(eigMax / eigMin);
    if (elongation > (cand.isRed ? 2.9 : 2.15)) continue;

    const eqR = Math.sqrt(spotPixels / Math.PI) * 1.35;
    if (eqR < minR * 0.7 || eqR > maxR * 1.15) continue;
    const radiusPx = Math.max(minR, Math.min(maxR, Math.round(eqR)));

    // 2. Check surrounding ring: must be clean, uniform skin (excludes eyes, nostrils, lips, hairline).
    const rInner = Math.max(radiusPx + 2, Math.round(radiusPx * 1.45));
    const rOuter = Math.max(rInner + 3, Math.round(radiusPx * 2.6));
    let ringCount = 0;
    let ringSkin = 0;
    let ringLSum = 0;
    let ringL2Sum = 0;
    let ringRedSum = 0;
    let ringRed2Sum = 0;

    for (let dy = -rOuter; dy <= rOuter; dy += 2) {
      const py = cy + dy;
      if (py < 0 || py >= height) continue;
      for (let dx = -rOuter; dx <= rOuter; dx += 2) {
        const px = cx + dx;
        if (px < 0 || px >= width) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 < rInner * rInner || d2 > rOuter * rOuter) continue;
        const pi = py * width + px;
        ringCount += 1;
        if (skin.coverage[pi]! >= 0.55) ringSkin += 1;
        const lv = fineL[pi]!;
        const rv = fineRed[pi]!;
        ringLSum += lv;
        ringL2Sum += lv * lv;
        ringRedSum += rv;
        ringRed2Sum += rv * rv;
      }
    }

    if (ringCount < 8 || ringSkin / ringCount < 0.85) continue;
    const ringMeanL = ringLSum / ringCount;
    const ringStdL = Math.sqrt(Math.max(0, ringL2Sum / ringCount - ringMeanL * ringMeanL));
    const ringMeanRed = ringRedSum / ringCount;
    const ringStdRed = Math.sqrt(Math.max(0, ringRed2Sum / ringCount - ringMeanRed * ringMeanRed));

    const maxRingRelStdL = cand.isRed ? 0.115 : 0.072;
    if (ringStdL / (ringMeanL + 0.14) > maxRingRelStdL) continue;

    // 3. Freckle-cluster and permanent-mole guard.
    const crowdR = Math.max(radiusPx * 9, shortEdge * 0.09);
    const crowdR2 = crowdR * crowdR;
    const nearMinR2 = (radiusPx * 1.8) ** 2;
    let pigmentNeighbors = 0;
    for (const p of pigmentPeaks) {
      const d2 = (p.x - cx) ** 2 + (p.y - cy) ** 2;
      if (d2 >= nearMinR2 && d2 <= crowdR2) pigmentNeighbors += 1;
    }

    const localRedExcess = fineRed[cy * width + cx]! - ringMeanRed;
    const localDarkDip = (ringMeanL - fineL[cy * width + cx]!) / (ringMeanL + 0.14);

    // Permanent dark moles: deeply dark melanin spots with minimal excess redness.
    const looksLikeMole = localDarkDip > 0.20 && localRedExcess < 0.008;
    if (looksLikeMole) continue;

    // In a freckle field (many nearby pigment spots), only mark clearly redder blemishes.
    const inFreckleField = pigmentNeighbors >= 4;
    if (inFreckleField) {
      const clearlyRedder = localRedExcess > Math.max(0.012, ringStdRed * 2.4);
      if (!clearlyRedder) continue;
    } else {
      const redEnough = localRedExcess > Math.max(0.010, ringStdRed * 2.2);
      const darkEnough = localDarkDip > Math.max(0.068, (ringStdL / (ringMeanL + 0.14)) * 2.3)
        && localDarkDip < 0.21
        && pigmentNeighbors <= 2;
      if (!redEnough && !darkEnough) continue;
    }

    const salience = Math.max(localRedExcess * 24, localDarkDip * 3.5);
    accepted.push({ x: cx, y: cy, radiusPx, salience });
  }

  accepted.sort((a, b) => b.salience - a.salience);

  // Deduplicate overlapping rings so two marks never stack on the same blemish.
  const chosen: PortraitSpotMark[] = [];
  for (const item of accepted) {
    if (chosen.length >= MAX_AUTO_SPOTS) break;
    const tooClose = chosen.some((other) => {
      const ox = other.x * width;
      const oy = other.y * height;
      const or = other.radius * shortEdge;
      return Math.hypot(item.x - ox, item.y - oy) < (item.radiusPx + or) * 1.35;
    });
    if (tooClose) continue;
    chosen.push({
      id: `spot-auto-${chosen.length + 1}`,
      x: item.x / width,
      y: item.y / height,
      radius: Math.max(0.005, Math.min(0.022, (item.radiusPx * 1.15) / shortEdge)),
      auto: true,
    });
  }

  return chosen;
}

/**
 * Heals all active portrait spots into one tight-bbox transparent RGBA patch using
 * the editor's real Healing Brush kernels (`findSpotHealSource` + `healRegion`).
 *
 * Supports spots right up to the photo edge (`targetPastEdge: true` with transparent
 * out-of-bounds ring handled by `healRegion`), never clones the full image buffer, and
 * accepts an optional `regionOffset` so 24 MP Apply and 100% tiles work on compact crops.
 */
export function renderPortraitSpotsPatch(
  image: PortraitImage,
  spots: readonly PortraitSpotMark[],
  regionOffset?: PortraitRegionOffset,
): PortraitPatch | null {
  if (spots.length === 0) return null;
  const { width, height, data } = image;
  const rx = regionOffset?.x ?? 0;
  const ry = regionOffset?.y ?? 0;
  const fullW = regionOffset?.fullWidth ?? width;
  const fullH = regionOffset?.fullHeight ?? height;
  const shortEdge = Math.min(fullW, fullH);

  // Convert normalized marks to local pixel circles intersecting this region.
  const pixelSpots: { readonly x: number; readonly y: number; readonly r: number }[] = [];
  for (const s of spots) {
    const x = Math.round(s.x * fullW) - rx;
    const y = Math.round(s.y * fullH) - ry;
    const r = Math.max(3, Math.min(64, Math.round(s.radius * shortEdge)));
    if (x + r < 0 || y + r < 0 || x - r >= width || y - r >= height) continue;
    pixelSpots.push({ x, y, r });
  }
  if (pixelSpots.length === 0) return null;

  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  for (const s of pixelSpots) {
    const pad = s.r + 3;
    minX = Math.min(minX, Math.max(0, s.x - pad));
    minY = Math.min(minY, Math.max(0, s.y - pad));
    maxX = Math.max(maxX, Math.min(width, s.x + pad + 1));
    maxY = Math.max(maxY, Math.min(height, s.y + pad + 1));
  }
  const bw = maxX - minX;
  const bh = maxY - minY;
  if (bw <= 0 || bh <= 0) return null;

  const patchRgba = new Uint8Array(bw * bh * 4);
  const patchAlpha = new Float32Array(bw * bh);

  // Compact working copy covering ONLY the tight output bbox (never the whole 24 MP frame!).
  const workBox = new Uint8Array(bw * bh * 4);
  for (let y = 0; y < bh; y += 1) {
    const srcOff = ((minY + y) * width + minX) * 4;
    workBox.set(data.subarray(srcOff, srcOff + bw * 4), y * bw * 4);
  }

  for (let idx = 0; idx < pixelSpots.length; idx += 1) {
    const spot = pixelSpots[idx]!;
    const r = spot.r;
    const boundary = spotHealBoundary(r);
    const pad = r + boundary;
    const side = 2 * pad + 1;
    const tx0 = spot.x - pad;
    const ty0 = spot.y - pad;

    // Exclude other spots from donor search so we never paste another blemish over this one.
    const source = findSpotHealSource(
      image,
      { x: spot.x, y: spot.y },
      { radius: r, maxSearchRadius: Math.min(160, Math.max(r * 6, 36)), refine: true, targetPastEdge: true },
      (cx, cy, footprintR) => {
        for (let k = 0; k < pixelSpots.length; k += 1) {
          if (k === idx) continue;
          const other = pixelSpots[k]!;
          if (Math.hypot(cx - other.x, cy - other.y) < footprintR + other.r) return false;
        }
        return true;
      },
    );
    if (!source) continue;

    const sx0 = source.x - pad;
    const sy0 = source.y - pad;
    if (sx0 < 0 || sy0 < 0 || sx0 + side > width || sy0 + side > height) continue;

    const srcBuf = new Uint8Array(side * side * 4);
    const dstBuf = new Uint8Array(side * side * 4);
    const holeMask = new Uint8Array(side * side);

    for (let y = 0; y < side; y += 1) {
      const srcRow = ((sy0 + y) * width + sx0) * 4;
      srcBuf.set(data.subarray(srcRow, srcRow + side * 4), y * side * 4);

      const gy = ty0 + y;
      if (gy < 0 || gy >= height) continue; // Leave out-of-bounds pixels transparent (alpha = 0) for edge healing.
      const dy = y - pad;
      const inBoxY = gy >= minY && gy < maxY;
      for (let x = 0; x < side; x += 1) {
        const gx = tx0 + x;
        if (gx < 0 || gx >= width) continue;
        const doff = (y * side + x) * 4;
        if (inBoxY && gx >= minX && gx < maxX) {
          const woff = ((gy - minY) * bw + (gx - minX)) * 4;
          dstBuf[doff] = workBox[woff]!;
          dstBuf[doff + 1] = workBox[woff + 1]!;
          dstBuf[doff + 2] = workBox[woff + 2]!;
          dstBuf[doff + 3] = workBox[woff + 3]!;
        } else {
          const ioff = (gy * width + gx) * 4;
          dstBuf[doff] = data[ioff]!;
          dstBuf[doff + 1] = data[ioff + 1]!;
          dstBuf[doff + 2] = data[ioff + 2]!;
          dstBuf[doff + 3] = data[ioff + 3]!;
        }
        const dx = x - pad;
        if (dx * dx + dy * dy <= r * r) holeMask[y * side + x] = 1;
      }
    }

    const healed = healRegion(srcBuf, dstBuf, holeMask, side, side, { linearLight: true, multigrid: true });

    // Soft radial feather inside the circle (1 inside 0.58*r, smooth roll-off to 0 at r).
    const featherInner = r * 0.58;
    const featherOuter = r + 0.5;
    for (let y = 0; y < side; y += 1) {
      const dy = y - pad;
      const gy = ty0 + y;
      if (gy < minY || gy >= maxY) continue;
      for (let x = 0; x < side; x += 1) {
        const dx = x - pad;
        const dist = Math.hypot(dx, dy);
        if (dist > featherOuter) continue;
        const w = 1 - smoothstep(featherInner, featherOuter, dist);
        if (w <= 0.002) continue;

        const gx = tx0 + x;
        if (gx < minX || gx >= maxX) continue;
        const hi = (y * side + x) * 4;
        const pi = (gy - minY) * bw + (gx - minX);
        const po = pi * 4;
        const hr = healed[hi]!;
        const hg = healed[hi + 1]!;
        const hb = healed[hi + 2]!;

        // Update compact working bbox so overlapping spots compose cleanly.
        blendHealPixelOver(workBox[po]!, workBox[po + 1]!, workBox[po + 2]!, 255, hr, hg, hb, w, workBox, po);

        // Write straight-alpha healed color + feathered coverage into the tight output patch.
        const prevA = patchAlpha[pi]!;
        const nextA = clamp01(prevA + w * (1 - prevA));
        patchAlpha[pi] = nextA;
        blendHealPixelOver(
          patchRgba[po]!,
          patchRgba[po + 1]!,
          patchRgba[po + 2]!,
          Math.round(prevA * 255),
          hr,
          hg,
          hb,
          w,
          patchRgba,
          po,
        );
      }
    }
  }

  // Softly clean alpha edges on the patch so there is never a hard step.
  gaussianBlurApprox(patchAlpha, bw, bh, 0.6, 1);
  let anyVisible = false;
  for (let i = 0; i < bw * bh; i += 1) {
    const a = Math.round(clamp01(patchAlpha[i]!) * 255);
    patchRgba[i * 4 + 3] = a;
    if (a > 0) anyVisible = true;
  }

  return anyVisible ? { x: minX + rx, y: minY + ry, width: bw, height: bh, rgba: patchRgba } : null;
}

/** Merges multiple disjoint spot-cluster patches into one tight-bbox RGBA patch. */
export function mergePortraitPatches(patches: readonly PortraitPatch[]): PortraitPatch | null {
  if (patches.length === 0) return null;
  if (patches.length === 1) return patches[0]!;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of patches) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x + p.width);
    maxY = Math.max(maxY, p.y + p.height);
  }
  const w = maxX - minX;
  const h = maxY - minY;
  if (w <= 0 || h <= 0) return null;
  const rgba = new Uint8Array(w * h * 4);
  for (const p of patches) {
    for (let py = 0; py < p.height; py += 1) {
      const dy = p.y + py - minY;
      for (let px = 0; px < p.width; px += 1) {
        const so = (py * p.width + px) * 4;
        const sa = p.rgba[so + 3]!;
        if (sa === 0) continue;
        const dx = p.x + px - minX;
        const doff = (dy * w + dx) * 4;
        if (sa > rgba[doff + 3]!) {
          rgba[doff] = p.rgba[so]!;
          rgba[doff + 1] = p.rgba[so + 1]!;
          rgba[doff + 2] = p.rgba[so + 2]!;
          rgba[doff + 3] = sa;
        }
      }
    }
  }
  return { x: minX, y: minY, width: w, height: h, rgba };
}
