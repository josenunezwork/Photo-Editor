import { linearLuma709, linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

import type { PixelBuffer } from './exportFormats';
import type { PrintPaperStock, PrintPlacedCell } from './printPlan';

export interface PaperStockProfile {
  readonly id: PrintPaperStock;
  readonly label: string;
  readonly sheetColorHex: string;
  readonly blackFloorLinear: number;
  readonly whiteCeilingLinear: number;
  readonly shadowCrush: number;
  readonly saturation: number;
  readonly paperTintLinear: readonly [number, number, number];
  readonly shadowLiftAmount: number;
}

export const PRINT_PAPER_PROFILES: Readonly<Record<PrintPaperStock, PaperStockProfile>> = {
  glossy: { id: 'glossy', label: 'Glossy', sheetColorHex: '#fcfbf9', blackFloorLinear: 0.004, whiteCeilingLinear: 0.965, shadowCrush: 0.05, saturation: 0.96, paperTintLinear: [1.0, 0.993, 0.978], shadowLiftAmount: 0.45 },
  matt: { id: 'matt', label: 'Matte', sheetColorHex: '#f6f4ef', blackFloorLinear: 0.01, whiteCeilingLinear: 0.925, shadowCrush: 0.14, saturation: 0.89, paperTintLinear: [0.988, 0.976, 0.948], shadowLiftAmount: 1.15 },
  plain: { id: 'plain', label: 'Plain', sheetColorHex: '#f0eee7', blackFloorLinear: 0.021, whiteCeilingLinear: 0.875, shadowCrush: 0.22, saturation: 0.78, paperTintLinear: [0.968, 0.954, 0.916], shadowLiftAmount: 2.5 },
};

const LINEAR_LUT_MAX = 16_384;
const SHADOW_LUT_MAX = 4096;
const S2L = Float32Array.from({ length: 256 }, (_, i) => srgbToLinearChannel(i / 255));
const L2S = Uint8Array.from({ length: LINEAR_LUT_MAX + 1 }, (_, i) =>
  Math.max(0, Math.min(255, Math.round(linearToSrgbChannel(i / LINEAR_LUT_MAX) * 255))),
);
const SHADOW_GAIN = Float32Array.from({ length: SHADOW_LUT_MAX + 1 }, (_, i) => {
  const lum = i / SHADOW_LUT_MAX, inv = 1 - lum;
  return ((lum / (lum + 0.003)) * inv * inv * inv) / (1 + lum / 0.055);
});
const toByte = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 255 : L2S[(v * LINEAR_LUT_MAX + 0.5) | 0]!);

/** Reflects an out-of-bounds pixel coordinate across the photo edge for seamless bleed. */
export function mirrorSampleIndex(index: number, length: number): number {
  if (length <= 1) return 0;
  const period = length * 2;
  let wrapped = index % period;
  if (wrapped < 0) wrapped += period;
  return wrapped < length ? wrapped : period - 1 - wrapped;
}

export function rotateRgba90Cw(source: PixelBuffer): PixelBuffer {
  const { width: sw, height: sh, data: src } = source;
  checkedRgba8BufferByteLength(sw, sh, 'Print rotate source');
  const dst = new Uint8Array(sw * sh * 4);
  for (let sy = 0; sy < sh; sy += 1) {
    const dx = sh - 1 - sy, rowOff = sy * sw;
    for (let sx = 0; sx < sw; sx += 1) {
      const s = (rowOff + sx) * 4, d = (sx * sh + dx) * 4;
      dst[d] = src[s]!; dst[d + 1] = src[s + 1]!; dst[d + 2] = src[s + 2]!; dst[d + 3] = src[s + 3]!;
    }
  }
  return { width: sh, height: sw, data: dst };
}

/**
 * Renders a cell's `bleedRect` RGBA8 bitmap: uses real photo overhang first, mirrors the photo's edge
 * wherever the photo ends, area-averages when downsampling, and flattens transparency onto white paper.
 */
export function renderPrintCellPixels(source: PixelBuffer, cell: PrintPlacedCell): PixelBuffer {
  const { width: srcW, height: srcH, data: src } = cell.rotationDeg === 90 ? rotateRgba90Cw(source) : source;
  checkedRgba8BufferByteLength(srcW, srcH, 'Print cell source');
  const outW = Math.max(1, Math.round(cell.targetBleedPixels.width));
  const outH = Math.max(1, Math.round(cell.targetBleedPixels.height));
  checkedRgba8BufferByteLength(outW, outH, 'Print cell output');
  const out = new Uint8Array(outW * outH * 4);

  const { bleedRect, imgRect } = cell;
  // One scale for both axes: a file that changed shape since it was added is cropped evenly, never stretched.
  const pxPerMm = Math.min(srcW / Math.max(1e-6, imgRect.w), srcH / Math.max(1e-6, imgRect.h));
  const scaleX = (bleedRect.w / outW) * pxPerMm, scaleY = (bleedRect.h / outH) * pxPerMm;
  const startX = (bleedRect.x - imgRect.x) * pxPerMm + (srcW - imgRect.w * pxPerMm) / 2;
  const startY = (bleedRect.y - imgRect.y) * pxPerMm + (srcH - imgRect.h * pxPerMm) / 2;

  if (scaleX > 1.35 || scaleY > 1.35) {
    const radX = Math.max(0.5, scaleX * 0.5), radY = Math.max(0.5, scaleY * 0.5);
    const x0s = new Int32Array(outW), x1s = new Int32Array(outW);
    for (let ox = 0; ox < outW; ox += 1) {
      const cx = startX + (ox + 0.5) * scaleX;
      x0s[ox] = Math.floor(cx - radX); x1s[ox] = Math.ceil(cx + radX) - 1;
    }
    for (let oy = 0; oy < outH; oy += 1) {
      const cy = startY + (oy + 0.5) * scaleY, y0 = Math.floor(cy - radY), y1 = Math.ceil(cy + radY) - 1;
      for (let ox = 0; ox < outW; ox += 1) {
        const x0 = x0s[ox]!, x1 = x1s[ox]!;
        let r = 0, g = 0, b = 0, n = 0;
        for (let sy = y0; sy <= y1; sy += 1) {
          const row = mirrorSampleIndex(sy, srcH) * srcW;
          for (let sx = x0; sx <= x1; sx += 1) {
            const off = (row + mirrorSampleIndex(sx, srcW)) * 4, ab = src[off + 3]!;
            if (ab === 255) { r += src[off]!; g += src[off + 1]!; b += src[off + 2]!; }
            else { const a = ab / 255, inv = 255 * (1 - a); r += src[off]! * a + inv; g += src[off + 1]! * a + inv; b += src[off + 2]! * a + inv; }
            n += 1;
          }
        }
        const d = (oy * outW + ox) * 4, invN = 1 / Math.max(1, n);
        out[d] = (r * invN + 0.5) | 0; out[d + 1] = (g * invN + 0.5) | 0; out[d + 2] = (b * invN + 0.5) | 0; out[d + 3] = 255;
      }
    }
    return { width: outW, height: outH, data: out };
  }

  const mx0s = new Int32Array(outW), mx1s = new Int32Array(outW), txs = new Float32Array(outW);
  for (let ox = 0; ox < outW; ox += 1) {
    const sx = startX + (ox + 0.5) * scaleX - 0.5, ix = Math.floor(sx);
    txs[ox] = sx - ix; mx0s[ox] = mirrorSampleIndex(ix, srcW) * 4; mx1s[ox] = mirrorSampleIndex(ix + 1, srcW) * 4;
  }
  for (let oy = 0; oy < outH; oy += 1) {
    const sy = startY + (oy + 0.5) * scaleY - 0.5, iy = Math.floor(sy), ty = sy - iy, ity = 1 - ty;
    const row0 = mirrorSampleIndex(iy, srcH) * srcW * 4, row1 = mirrorSampleIndex(iy + 1, srcH) * srcW * 4;
    for (let ox = 0, d = oy * outW * 4; ox < outW; ox += 1, d += 4) {
      const tx = txs[ox]!, itx = 1 - tx, o00 = row0 + mx0s[ox]!, o10 = row0 + mx1s[ox]!, o01 = row1 + mx0s[ox]!, o11 = row1 + mx1s[ox]!;
      const w00 = itx * ity, w10 = tx * ity, w01 = itx * ty, w11 = tx * ty;
      const a00 = src[o00 + 3]!, a10 = src[o10 + 3]!, a01 = src[o01 + 3]!, a11 = src[o11 + 3]!;
      if ((a00 & a10 & a01 & a11) === 255) {
        for (let c = 0; c < 3; c += 1) out[d + c] = (src[o00 + c]! * w00 + src[o10 + c]! * w10 + src[o01 + c]! * w01 + src[o11 + c]! * w11 + 0.5) | 0;
      } else {
        const f00 = a00 / 255, f10 = a10 / 255, f01 = a01 / 255, f11 = a11 / 255;
        const b00 = 255 * (1 - f00), b10 = 255 * (1 - f10), b01 = 255 * (1 - f01), b11 = 255 * (1 - f11);
        for (let c = 0; c < 3; c += 1) {
          out[d + c] = ((src[o00 + c]! * f00 + b00) * w00 + (src[o10 + c]! * f10 + b10) * w10 + (src[o01 + c]! * f01 + b01) * w01 + (src[o11 + c]! * f11 + b11) * w11 + 0.5) | 0;
        }
      }
      out[d + 3] = 255;
    }
  }
  return { width: outW, height: outH, data: out };
}

/** Lifts deep shadows in linear light for print only while keeping pure blacks grounded and highlights anchored. */
export function applyPrintShadowLift(source: PixelBuffer, stock: PrintPaperStock): PixelBuffer {
  const { width, height, data } = source;
  checkedRgba8BufferByteLength(width, height, 'Print shadow lift');
  const amount = PRINT_PAPER_PROFILES[stock].shadowLiftAmount;
  const out = new Uint8Array(data.byteLength);
  for (let i = 0; i < data.byteLength; i += 4) {
    const lr = S2L[data[i]!]!, lg = S2L[data[i + 1]!]!, lb = S2L[data[i + 2]!]!;
    const lum = linearLuma709(lr, lg, lb);
    if (lum <= 1e-6) { out[i] = data[i]!; out[i + 1] = data[i + 1]!; out[i + 2] = data[i + 2]!; out[i + 3] = data[i + 3]!; continue; }
    const ratio = 1 + amount * SHADOW_GAIN[lum >= 1 ? SHADOW_LUT_MAX : ((lum * SHADOW_LUT_MAX + 0.5) | 0)]!;
    const chroma = lum < 0.012 ? 0.85 + (lum / 0.012) * 0.15 : 1;
    const tLum = lum * ratio;
    out[i] = toByte(tLum + (lr * ratio - tLum) * chroma);
    out[i + 1] = toByte(tLum + (lg * ratio - tLum) * chroma);
    out[i + 2] = toByte(tLum + (lb * ratio - tLum) * chroma);
    out[i + 3] = data[i + 3]!;
  }
  return { width, height, data: out };
}

/** Preview-only linear-light simulation of glossy, matt, or plain paper reflectance and ink gamut. */
export function applyPaperSoftProof(source: PixelBuffer, stock: PrintPaperStock): PixelBuffer {
  const { width, height, data } = source;
  checkedRgba8BufferByteLength(width, height, 'Print paper proof');
  const { blackFloorLinear: bf, whiteCeilingLinear: wc, shadowCrush: crush, saturation: sat, paperTintLinear: [tr, tg, tb] } = PRINT_PAPER_PROFILES[stock];
  const span = Math.max(0.05, wc - bf);
  const out = new Uint8Array(data.byteLength);
  for (let i = 0; i < data.byteLength; i += 4) {
    const lr = S2L[data[i]!]!, lg = S2L[data[i + 1]!]!, lb = S2L[data[i + 2]!]!;
    const lum = linearLuma709(lr, lg, lb), inv = lum >= 1 ? 0 : 1 - Math.max(0, lum);
    const cf = 1 - crush * inv * inv * inv;
    const clamp = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
    out[i] = toByte((bf + clamp((lum + (lr - lum) * sat) * cf) * span) * tr);
    out[i + 1] = toByte((bf + clamp((lum + (lg - lum) * sat) * cf) * span) * tg);
    out[i + 2] = toByte((bf + clamp((lum + (lb - lum) * sat) * cf) * span) * tb);
    out[i + 3] = data[i + 3]!;
  }
  return { width, height, data: out };
}
