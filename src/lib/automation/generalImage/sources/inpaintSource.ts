import { maskBoundingBox } from '@/lib/automation/generalImage/sceneModelAnalysis';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { RgbaImage } from '@/lib/marketplace/types';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { fillMatchRing } from './fillSource';
import { SourceUnavailableError, type SourceExecutionContext, type SourcePlugin } from './types';

function ringSpread(data: Uint8Array, alpha: Uint8Array, ring: Uint8Array): number {
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    if (ring[i]! < 128 || alpha[i]! >= 128) continue;
    const o = i * 4;
    if (data[o + 3]! < 240) continue;
    rs.push(data[o]!); gs.push(data[o + 1]!); bs.push(data[o + 2]!);
  }
  if (rs.length < 8) return 0;
  rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
  const pct = (arr: readonly number[], frac: number) => arr[Math.floor(arr.length * frac)]!;
  return Math.max(pct(rs, 0.85) - pct(rs, 0.15), pct(gs, 0.85) - pct(gs, 0.15), pct(bs, 0.85) - pct(bs, 0.15));
}

function harmonicInpaint(rgbCrop: RgbCrop, alpha: Uint8Array): RgbCrop {
  const { width, height, data, roi } = rgbCrop;
  const n = width * height;
  const r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n);
  const masked = new Uint8Array(n);
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    r[i] = SRGB8_TO_LINEAR[data[p]!]!;
    g[i] = SRGB8_TO_LINEAR[data[p + 1]!]!;
    b[i] = SRGB8_TO_LINEAR[data[p + 2]!]!;
    if (alpha[i]! >= 128) {
      masked[i] = 1;
      pts.push(i);
    }
  }
  let sr = 0, sg = 0, sb = 0, sc = 0;
  for (const i of pts) {
    const x = i % width, y = (i - x) / width;
    const neighbors = [
      x > 0 ? i - 1 : -1, x + 1 < width ? i + 1 : -1,
      y > 0 ? i - width : -1, y + 1 < height ? i + width : -1,
    ];
    for (const ni of neighbors) {
      if (ni >= 0 && !masked[ni] && data[ni * 4 + 3]! >= 240) {
        sr += r[ni]!; sg += g[ni]!; sb += b[ni]!; sc++;
      }
    }
  }
  if (sc === 0) return { width, height, roi: { ...roi }, data: data.slice() };
  const initR = sr / sc, initG = sg / sc, initB = sb / sc;
  for (const i of pts) { r[i] = initR; g[i] = initG; b[i] = initB; }
  const omega = 1.82;
  for (let iter = 0; iter < 140; iter++) {
    for (const i of pts) {
      const x = i % width, y = (i - x) / width;
      let accR = 0, accG = 0, accB = 0, deg = 0;
      if (x > 0) { accR += r[i - 1]!; accG += g[i - 1]!; accB += b[i - 1]!; deg++; }
      if (x + 1 < width) { accR += r[i + 1]!; accG += g[i + 1]!; accB += b[i + 1]!; deg++; }
      if (y > 0) { accR += r[i - width]!; accG += g[i - width]!; accB += b[i - width]!; deg++; }
      if (y + 1 < height) { accR += r[i + width]!; accG += g[i + width]!; accB += b[i + width]!; deg++; }
      if (!deg) continue;
      r[i] = r[i]! + omega * (accR / deg - r[i]!);
      g[i] = g[i]! + omega * (accG / deg - g[i]!);
      b[i] = b[i]! + omega * (accB / deg - b[i]!);
    }
  }
  const out = data.slice();
  for (const i of pts) {
    const p = i * 4;
    out[p] = encodeLinear(r[i]!);
    out[p + 1] = encodeLinear(g[i]!);
    out[p + 2] = encodeLinear(b[i]!);
  }
  return { width, height, roi: { ...roi }, data: out };
}

/** Isophote-prioritized local patch exemplar inpainting for crossing photographic structures. */
function exemplarInpaint(rgbCrop: RgbCrop, alpha: Uint8Array, maskBox: { x: number; y: number; width: number; height: number }): RgbCrop | null {
  const { width, height, data, roi } = rgbCrop;
  const R = 4;
  const filled = Uint8Array.from(alpha, v => (v >= 128 ? 0 : 1));
  const conf = Float32Array.from(alpha, v => (v >= 128 ? 0 : 1));
  const out = data.slice();
  let remaining = 0;
  for (let i = 0; i < filled.length; i++) if (!filled[i]) remaining++;
  if (!remaining) return { width, height, roi: { ...roi }, data: out };

  const sx0 = Math.max(R, maskBox.x - 44), sy0 = Math.max(R, maskBox.y - 44);
  const sx1 = Math.min(width - R - 1, maskBox.x + maskBox.width + 44);
  const sy1 = Math.min(height - R - 1, maskBox.y + maskBox.height + 44);
  const validSrc: number[] = [];
  for (let y = sy0; y <= sy1; y += 2) {
    for (let x = sx0; x <= sx1; x += 2) {
      let ok = true;
      for (let dy = -R; dy <= R && ok; dy++) {
        const row = (y + dy) * width;
        for (let dx = -R; dx <= R; dx++) {
          const idx = row + x + dx;
          if (alpha[idx]! >= 128 || data[idx * 4 + 3]! < 240) { ok = false; break; }
        }
      }
      if (ok) validSrc.push(y * width + x);
    }
  }
  if (!validSrc.length) return null;

  const yStart = Math.max(1, maskBox.y), yEnd = Math.min(height - 1, maskBox.y + maskBox.height);
  const xStart = Math.max(1, maskBox.x), xEnd = Math.min(width - 1, maskBox.x + maskBox.width);
  const patchArea = (2 * R + 1) ** 2;
  const lumaAt = (idx: number) => 0.2126 * out[idx * 4]! + 0.7152 * out[idx * 4 + 1]! + 0.0722 * out[idx * 4 + 2]!;
  const maxSteps = Math.max(256, Math.ceil(remaining / 4) + 64);
  for (let step = 0; step < maxSteps && remaining > 0; step++) {
    let bestP = -1, bestPri = -1;
    for (let y = yStart; y < yEnd; y++) {
      const row = y * width;
      for (let x = xStart; x < xEnd; x++) {
        const idx = row + x;
        if (filled[idx]) continue;
        if (!(filled[idx - 1] || filled[idx + 1] || filled[idx - width] || filled[idx + width])) continue;
        let cSum = 0;
        for (let dy = -R; dy <= R; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          const nRow = ny * width;
          for (let dx = -R; dx <= R; dx++) {
            const nx = x + dx;
            if (nx >= 0 && nx < width) cSum += conf[nRow + nx]!;
          }
        }
        const C = cSum / patchArea;
        const nx = (filled[idx + 1]! - filled[idx - 1]!) * 0.5;
        const ny = (filled[idx + width]! - filled[idx - width]!) * 0.5;
        const nLen = Math.hypot(nx, ny) || 1;
        let gx = 0, gy = 0, gMag = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const py = y + dy, px = x + dx;
          if (py <= 0 || py >= height - 1 || px <= 0 || px >= width - 1) continue;
          const pi = py * width + px;
          if (!filled[pi] || !filled[pi - 1] || !filled[pi + 1] || !filled[pi - width] || !filled[pi + width]) continue;
          const lx = (lumaAt(pi + 1) - lumaAt(pi - 1)) * 0.5;
          const ly = (lumaAt(pi + width) - lumaAt(pi - width)) * 0.5;
          const m = lx * lx + ly * ly;
          if (m > gMag) { gMag = m; gx = lx; gy = ly; }
        }
        const D = (Math.abs(-gy * nx + gx * ny) / nLen) / 255 + 0.01;
        const pri = C * D;
        if (pri > bestPri) { bestPri = pri; bestP = idx; }
      }
    }
    if (bestP < 0) break;
    const ty = Math.floor(bestP / width), tx = bestP % width;
    const knownDx: number[] = [], knownDy: number[] = [];
    const knownR: number[] = [], knownG: number[] = [], knownB: number[] = [];
    let cSum = 0;
    for (let dy = -R; dy <= R; dy++) {
      const ny = ty + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -R; dx <= R; dx++) {
        const nx = tx + dx;
        if (nx < 0 || nx >= width) continue;
        const ni = ny * width + nx;
        cSum += conf[ni]!;
        if (!filled[ni]) continue;
        knownDx.push(dx); knownDy.push(dy);
        knownR.push(out[ni * 4]!); knownG.push(out[ni * 4 + 1]!); knownB.push(out[ni * 4 + 2]!);
      }
    }
    const kn = knownDx.length;
    if (!kn) break;
    let bestSrc = validSrc[0]!, bestCost = Infinity;
    for (let k = 0; k < validSrc.length; k++) {
      const sc = validSrc[k]!;
      const sy = Math.floor(sc / width), sx = sc % width;
      let cost = 0.05 * Math.hypot(sx - tx, sy - ty) * kn;
      for (let j = 0; j < kn; j++) {
        const si = ((sy + knownDy[j]!) * width + (sx + knownDx[j]!)) * 4;
        const dr = out[si]! - knownR[j]!, dg = out[si + 1]! - knownG[j]!, db = out[si + 2]! - knownB[j]!;
        cost += dr * dr + dg * dg + db * db;
        if (cost >= bestCost) break;
      }
      if (cost < bestCost) { bestCost = cost; bestSrc = sc; }
    }
    const fsy = Math.floor(bestSrc / width), fsx = bestSrc % width;
    const newC = cSum / patchArea;
    for (let dy = -R; dy <= R; dy++) {
      const ny = ty + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -R; dx <= R; dx++) {
        const nx = tx + dx;
        if (nx < 0 || nx >= width) continue;
        const ni = ny * width + nx;
        if (filled[ni]) continue;
        const si = ((fsy + dy) * width + (fsx + dx)) * 4;
        out[ni * 4] = out[si]!;
        out[ni * 4 + 1] = out[si + 1]!;
        out[ni * 4 + 2] = out[si + 2]!;
        filled[ni] = 1;
        conf[ni] = newC;
        remaining--;
      }
    }
  }
  return remaining === 0 ? { width, height, roi: { ...roi }, data: out } : null;
}

/**
 * Pure-CPU on-device same-photo donor patcher for periodic/repeating surfaces (browser-safe $0 fallback
 * when the paired Python worker's FFT+Poisson `donorInpaint.py` solver is not attached).
 * Searches clean unmasked donor shifts inside `fullPhoto` (when supplied and larger than `rgbCrop`) or `rgbCrop`,
 * aligns the surround ring via illumination-compensated colour matching, and returns the exact `rgbCrop` ROI.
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

  // Build ring sample points (strided if large so CPU search stays fast).
  const ringPts: { readonly x: number; readonly y: number; readonly r: number; readonly g: number; readonly b: number }[] = [];
  const stride = maskBox.width * maskBox.height > 4096 ? 2 : 1;
  for (let y = 0; y < height; y += stride) {
    const row = y * width;
    for (let x = 0; x < width; x += stride) {
      const i = row + x;
      if (ring[i]! < 128 || alpha[i]! >= 128) continue;
      const o = i * 4;
      if (data[o + 3]! < 240) continue;
      ringPts.push({ x, y, r: data[o]!, g: data[o + 1]!, b: data[o + 2]! });
    }
  }
  if (ringPts.length < 8) return fillMatchRing(rgbCrop, alpha, ring);

  // Collect mask pixels for quick clean-donor check.
  const maskPts: number[] = [];
  for (let y = maskBox.y; y < maskBox.y + maskBox.height; y++) {
    const row = y * width;
    for (let x = maskBox.x; x < maskBox.x + maskBox.width; x++) {
      if (alpha[row + x]! >= 128) maskPts.push(y * width + x);
    }
  }
  const maskCheckStep = Math.max(1, Math.floor(maskPts.length / 256));

  const minDx = -maskBox.x;
  const maxDx = width - (maskBox.x + maskBox.width);
  const minDy = -maskBox.y;
  const maxDy = height - (maskBox.y + maskBox.height);

  const evalShift = (dx: number, dy: number): { readonly score: number; readonly dr: number; readonly dg: number; readonly db: number } | null => {
    if (dx === 0 && dy === 0) return null;
    if (dx < minDx || dx > maxDx || dy < minDy || dy > maxDy) return null;
    // Reject any shift whose shifted donor footprint overlaps the mask itself.
    for (let k = 0; k < maskPts.length; k += maskCheckStep) {
      const idx = maskPts[k]!;
      const mx = idx % width;
      const my = (idx - mx) / width;
      const sx = mx + dx;
      const sy = my + dy;
      if (sx < 0 || sx >= width || sy < 0 || sy >= height) return null;
      if (alpha[sy * width + sx]! >= 128) return null;
    }
    // Compute mean illumination offset on overlapping ring pixels, then evaluate illumination-compensated MAE.
    let sumDr = 0, sumDg = 0, sumDb = 0, cnt = 0;
    for (let k = 0; k < ringPts.length; k++) {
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
    if (cnt < Math.max(6, Math.floor(ringPts.length * 0.25))) return null;
    const dr = Math.max(-36, Math.min(36, sumDr / cnt));
    const dg = Math.max(-36, Math.min(36, sumDg / cnt));
    const db = Math.max(-36, Math.min(36, sumDb / cnt));
    let errSum = 0;
    for (let k = 0; k < ringPts.length; k++) {
      const p = ringPts[k]!;
      const sx = p.x + dx;
      const sy = p.y + dy;
      if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
      if (alpha[sy * width + sx]! >= 128) continue;
      const so = (sy * width + sx) * 4;
      if (data[so + 3]! < 240) continue;
      errSum += Math.abs(p.r - (data[so]! + dr))
        + Math.abs(p.g - (data[so + 1]! + dg))
        + Math.abs(p.b - (data[so + 2]! + db));
    }
    // Slight preference for smaller illumination offsets so identical-panel donors win over dark shadows.
    const score = errSum / (cnt * 3) + 0.12 * (Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3;
    return { score, dr, dg, db };
  };

  const fitsCleanDonor = (dx: number, dy: number): boolean => {
    if (Math.abs(dx) >= maskBox.width || Math.abs(dy) >= maskBox.height) return true;
    for (const idx of maskPts) {
      if (alpha[idx + dy * width + dx]! >= 128) return false;
    }
    return true;
  };

  // Verify an improving shift before accepting it. The sampled check can miss a
  // narrow spur in a grown hole, so one false match must not discard cleaner shifts.
  // Coarse search (step 2) followed by fine +-2 px refinement around the best shift.
  let bestDx = 0;
  let bestDy = 0;
  let best = { score: Infinity, dr: 0, dg: 0, db: 0 };
  const coarseStep = Math.max(1, Math.min(3, Math.floor(Math.max(width, height) / 96)));
  for (let dy = minDy; dy <= maxDy; dy += coarseStep) {
    for (let dx = minDx; dx <= maxDx; dx += coarseStep) {
      const res = evalShift(dx, dy);
      if (res && res.score < best.score && fitsCleanDonor(dx, dy)) {
        best = res;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }
  if (!Number.isFinite(best.score)) {
    const spread = ringSpread(data, alpha, ring);
    if (spread > 28) {
      const exemplar = exemplarInpaint(rgbCrop, alpha, maskBox);
      if (exemplar) return exemplar;
    }
    return harmonicInpaint(rgbCrop, alpha);
  }
  const refDx = bestDx;
  const refDy = bestDy;
  for (let dy = refDy - coarseStep; dy <= refDy + coarseStep; dy++) {
    for (let dx = refDx - coarseStep; dx <= refDx + coarseStep; dx++) {
      const res = evalShift(dx, dy);
      if (res && res.score < best.score && fitsCleanDonor(dx, dy)) {
        best = res;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  // When no rigid translation fits the surround ring cleanly, fall back to smooth
  // harmonic interpolation on low-contrast surfaces or exemplar propagation on crossing edges.
  if (best.score > 8) {
    const spread = ringSpread(data, alpha, ring);
    if (spread > 28) {
      const exemplar = exemplarInpaint(rgbCrop, alpha, maskBox);
      if (exemplar) return exemplar;
    }
    return harmonicInpaint(rgbCrop, alpha);
  }

  const out = data.slice();
  for (let k = 0; k < maskPts.length; k++) {
    const idx = maskPts[k]!;
    const mx = idx % width;
    const my = (idx - mx) / width;
    const so = ((my + bestDy) * width + (mx + bestDx)) * 4;
    const doff = idx * 4;
    out[doff] = Math.max(0, Math.min(255, Math.round(data[so]! + best.dr)));
    out[doff + 1] = Math.max(0, Math.min(255, Math.round(data[so + 1]! + best.dg)));
    out[doff + 2] = Math.max(0, Math.min(255, Math.round(data[so + 2]! + best.db)));
    out[doff + 3] = data[doff + 3]!;
  }
  return { width, height, roi: { ...roi }, data: out };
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
