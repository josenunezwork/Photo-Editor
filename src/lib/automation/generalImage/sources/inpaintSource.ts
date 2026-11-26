import { maskBoundingBox } from '@/lib/automation/generalImage/sceneModelAnalysis';
import type { RgbaImage } from '@/lib/marketplace/types';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { fillMatchRing } from './fillSource';
import { SourceUnavailableError, type SourceExecutionContext, type SourcePlugin } from './types';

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
    return fillMatchRing(rgbCrop, alpha, ring);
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
      return runDeviceDonorInpaint(rgbCrop, alpha, ring, ctx.fullPhoto);
    }
    if (!ctx.runWorkerLamaInpaint) {
      throw new SourceUnavailableError('inpaint:lama', 'Paired local worker LaMa inpainting is unavailable.');
    }
    return ctx.runWorkerLamaInpaint({ rgbCrop, alpha });
  },
});
