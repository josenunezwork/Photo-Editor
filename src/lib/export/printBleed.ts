import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

import type { PixelBuffer } from './exportFormats';
import type { PrintPlacedCell } from './printPlan';

/**
 * Reflects an out-of-bounds pixel coordinate across the photo's edge so bleed
 * extends seamlessly without white bars, dark bars, or smeared streaks.
 * `-1 -> 0`, `-2 -> 1`, `len -> len - 1`, `len + 1 -> len - 2`, safe for any `len >= 1`.
 */
export function mirrorSampleIndex(index: number, length: number): number {
  if (length <= 1) return 0;
  const period = length * 2;
  let wrapped = index % period;
  if (wrapped < 0) wrapped += period;
  return wrapped < length ? wrapped : period - 1 - wrapped;
}

/**
 * Rotates an RGBA8 buffer 90 degrees clockwise when fewest-sheet packing turns a photo sideways.
 */
export function rotateRgba90Cw(source: PixelBuffer): PixelBuffer {
  const { width: sw, height: sh, data: src } = source;
  checkedRgba8BufferByteLength(sw, sh, 'Print rotate source');
  const dw = sh;
  const dh = sw;
  const dst = new Uint8Array(dw * dh * 4);
  for (let sy = 0; sy < sh; sy += 1) {
    const dx = sh - 1 - sy;
    const rowOff = sy * sw;
    for (let sx = 0; sx < sw; sx += 1) {
      const sOff = (rowOff + sx) * 4;
      const dOff = (sx * dw + dx) * 4;
      dst[dOff] = src[sOff]!;
      dst[dOff + 1] = src[sOff + 1]!;
      dst[dOff + 2] = src[sOff + 2]!;
      dst[dOff + 3] = src[sOff + 3]!;
    }
  }
  return { width: dw, height: dh, data: dst };
}

/**
 * Renders the exact RGBA8 bitmap for a placed print cell's `bleedRect` (including its 3 mm bleed ring
 * when bleed is enabled).
 *
 * Where the photo already has real overhang pixels beyond the trim line (for example, a 3:2 photo
 * cropped to a square), those real pixels fill the bleed. Wherever the photo ends, the photo's own
 * edge pixels are mirrored outward across the boundary.
 *
 * Uses area box filtering when downsampling (for crisp 24 MP -> print-resolution output) and
 * bilinear sampling when near 1:1. Always flattens transparency onto pure white paper.
 */
export function renderPrintCellPixels(source: PixelBuffer, cell: PrintPlacedCell): PixelBuffer {
  const oriented = cell.rotationDeg === 90 ? rotateRgba90Cw(source) : source;
  const { width: srcW, height: srcH, data: src } = oriented;
  checkedRgba8BufferByteLength(srcW, srcH, 'Print cell source');

  const outW = Math.max(1, Math.round(cell.targetBleedPixels.width));
  const outH = Math.max(1, Math.round(cell.targetBleedPixels.height));
  checkedRgba8BufferByteLength(outW, outH, 'Print cell output');
  const out = new Uint8Array(outW * outH * 4);

  const { bleedRect, imgRect } = cell;
  // Linear mapping from output pixel center `(ox + 0.5, oy + 0.5)` to oriented source pixel space.
  const mmPerOutX = bleedRect.w / outW;
  const mmPerOutY = bleedRect.h / outH;
  const srcPxPerMmX = srcW / Math.max(1e-6, imgRect.w);
  const srcPxPerMmY = srcH / Math.max(1e-6, imgRect.h);

  const scaleX = mmPerOutX * srcPxPerMmX;
  const scaleY = mmPerOutY * srcPxPerMmY;
  const startSrcX = (bleedRect.x - imgRect.x) * srcPxPerMmX;
  const startSrcY = (bleedRect.y - imgRect.y) * srcPxPerMmY;

  const downsample = scaleX > 1.35 || scaleY > 1.35;

  if (downsample) {
    // Area-averaged box filter with exact mirrored coordinates at the photo's edge.
    const radiusX = Math.max(0.5, scaleX * 0.5);
    const radiusY = Math.max(0.5, scaleY * 0.5);
    const xStarts = new Int32Array(outW);
    const xEnds = new Int32Array(outW);
    for (let ox = 0; ox < outW; ox += 1) {
      const cx = startSrcX + (ox + 0.5) * scaleX;
      xStarts[ox] = Math.floor(cx - radiusX);
      xEnds[ox] = Math.ceil(cx + radiusX) - 1;
    }

    for (let oy = 0; oy < outH; oy += 1) {
      const cy = startSrcY + (oy + 0.5) * scaleY;
      const y0 = Math.floor(cy - radiusY);
      const y1 = Math.ceil(cy + radiusY) - 1;
      const outRow = oy * outW;

      for (let ox = 0; ox < outW; ox += 1) {
        const x0 = xStarts[ox]!;
        const x1 = xEnds[ox]!;

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;

        for (let sy = y0; sy <= y1; sy += 1) {
          const my = mirrorSampleIndex(sy, srcH);
          const srcRow = my * srcW;
          for (let sx = x0; sx <= x1; sx += 1) {
            const mx = mirrorSampleIndex(sx, srcW);
            const off = (srcRow + mx) * 4;
            const alphaByte = src[off + 3]!;
            if (alphaByte === 255) {
              rSum += src[off]!;
              gSum += src[off + 1]!;
              bSum += src[off + 2]!;
            } else {
              const a = alphaByte / 255;
              const inv = 255 * (1 - a);
              rSum += src[off]! * a + inv;
              gSum += src[off + 1]! * a + inv;
              bSum += src[off + 2]! * a + inv;
            }
            count += 1;
          }
        }

        const dstOff = (outRow + ox) * 4;
        const invDenom = 1 / Math.max(1, count);
        out[dstOff] = (rSum * invDenom + 0.5) | 0;
        out[dstOff + 1] = (gSum * invDenom + 0.5) | 0;
        out[dstOff + 2] = (bSum * invDenom + 0.5) | 0;
        out[dstOff + 3] = 255;
      }
    }
    return { width: outW, height: outH, data: out };
  }

  // Bilinear sampling with edge reflection (precomputed horizontal lookup avoids per-pixel allocations).
  const mx0Table = new Int32Array(outW);
  const mx1Table = new Int32Array(outW);
  const txTable = new Float32Array(outW);
  for (let ox = 0; ox < outW; ox += 1) {
    const sx = startSrcX + (ox + 0.5) * scaleX - 0.5;
    const ix0 = Math.floor(sx);
    txTable[ox] = sx - ix0;
    mx0Table[ox] = mirrorSampleIndex(ix0, srcW) * 4;
    mx1Table[ox] = mirrorSampleIndex(ix0 + 1, srcW) * 4;
  }

  for (let oy = 0; oy < outH; oy += 1) {
    const sy = startSrcY + (oy + 0.5) * scaleY - 0.5;
    const iy0 = Math.floor(sy);
    const ty = sy - iy0;
    const invTy = 1 - ty;
    const row0 = mirrorSampleIndex(iy0, srcH) * srcW * 4;
    const row1 = mirrorSampleIndex(iy0 + 1, srcH) * srcW * 4;
    let dstOff = oy * outW * 4;

    for (let ox = 0; ox < outW; ox += 1) {
      const tx = txTable[ox]!;
      const invTx = 1 - tx;
      const mx0 = mx0Table[ox]!;
      const mx1 = mx1Table[ox]!;

      const o00 = row0 + mx0;
      const o10 = row0 + mx1;
      const o01 = row1 + mx0;
      const o11 = row1 + mx1;

      const w00 = invTx * invTy;
      const w10 = tx * invTy;
      const w01 = invTx * ty;
      const w11 = tx * ty;

      const a00 = src[o00 + 3]!;
      const a10 = src[o10 + 3]!;
      const a01 = src[o01 + 3]!;
      const a11 = src[o11 + 3]!;

      if ((a00 & a10 & a01 & a11) === 255) {
        out[dstOff] = (src[o00]! * w00 + src[o10]! * w10 + src[o01]! * w01 + src[o11]! * w11 + 0.5) | 0;
        out[dstOff + 1] = (src[o00 + 1]! * w00 + src[o10 + 1]! * w10 + src[o01 + 1]! * w01 + src[o11 + 1]! * w11 + 0.5) | 0;
        out[dstOff + 2] = (src[o00 + 2]! * w00 + src[o10 + 2]! * w10 + src[o01 + 2]! * w01 + src[o11 + 2]! * w11 + 0.5) | 0;
      } else {
        const f00 = a00 / 255;
        const f10 = a10 / 255;
        const f01 = a01 / 255;
        const f11 = a11 / 255;
        const b00 = 255 * (1 - f00);
        const b10 = 255 * (1 - f10);
        const b01 = 255 * (1 - f01);
        const b11 = 255 * (1 - f11);
        out[dstOff] = ((src[o00]! * f00 + b00) * w00 + (src[o10]! * f10 + b10) * w10 + (src[o01]! * f01 + b01) * w01 + (src[o11]! * f11 + b11) * w11 + 0.5) | 0;
        out[dstOff + 1] = ((src[o00 + 1]! * f00 + b00) * w00 + (src[o10 + 1]! * f10 + b10) * w10 + (src[o01 + 1]! * f01 + b01) * w01 + (src[o11 + 1]! * f11 + b11) * w11 + 0.5) | 0;
        out[dstOff + 2] = ((src[o00 + 2]! * f00 + b00) * w00 + (src[o10 + 2]! * f10 + b10) * w10 + (src[o01 + 2]! * f01 + b01) * w01 + (src[o11 + 2]! * f11 + b11) * w11 + 0.5) | 0;
      }
      out[dstOff + 3] = 255;
      dstOff += 4;
    }
  }

  return { width: outW, height: outH, data: out };
}
