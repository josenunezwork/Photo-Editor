import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import type { PixelBuffer } from './exportFormats';
import {
  computePassportSheetLayout,
  orientedDimensions,
  PASSPORT_PPI,
  passportOutputPixels,
  rotatePointAroundCenter,
  type PassportCropRect,
  type PassportRule,
  type PassportSheetPaperId,
} from './passportRules';
import { MM_PER_INCH } from './printLayout';
import { preloadExportResizeWasm, resizeExportPixels } from './resize';

const SRGB8_TO_LINEAR = Float64Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));
/** 16384-entry linear->sRGB8 lookup table (max quantization step < 0.25/255 across the full [0, 1] curve). */
const LINEAR_LUT_MAX = 16383;
let linearToSrgb8Lut: Uint8Array | null = null;
function getLinearToSrgb8Lut(): Uint8Array {
  if (linearToSrgb8Lut) return linearToSrgb8Lut;
  const lut = new Uint8Array(LINEAR_LUT_MAX + 1);
  for (let i = 0; i <= LINEAR_LUT_MAX; i += 1) {
    lut[i] = Math.round(linearToSrgbChannel(i / LINEAR_LUT_MAX) * 255);
  }
  return (linearToSrgb8Lut = lut);
}

export interface PassportRenderJob {
  /** Offset of `sourcePixels` inside the full original document (supports fast region readback). */
  readonly sourceOffsetX: number;
  readonly sourceOffsetY: number;
  readonly fullSourceWidth: number;
  readonly fullSourceHeight: number;
  /** Clockwise quarter-turns (0, 1, 2, 3) applied before `crop`. */
  readonly quarterTurns: number;
  /** Small straighten rotation in degrees (-10..+10). */
  readonly straightenDeg: number;
  /** Crop rectangle in upright (quarter-turned) full-photo pixel coordinates. */
  readonly crop: PassportCropRect;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly ppi?: number;
  /** When set, tiles the rendered passport photo onto this print sheet with thin cutting lines. */
  readonly sheet?: {
    readonly paper: PassportSheetPaperId;
    readonly cutLines: boolean;
  };
}

/** Rotates a tight 1-channel mask or 4-channel RGBA8 buffer clockwise by `quarterTurns` (0..3) without loss. */
export function rotateBufferQuarterTurns(
  src: Uint8Array,
  width: number,
  height: number,
  channels: 1 | 4,
  quarterTurns: number,
): { readonly width: number; readonly height: number; readonly data: Uint8Array } {
  const turns = ((quarterTurns % 4) + 4) % 4;
  if (turns === 0) return { width, height, data: src };
  const dw = turns % 2 === 1 ? height : width;
  const dh = turns % 2 === 1 ? width : height;
  const byteLength = channels === 4
    ? checkedRgba8BufferByteLength(dw, dh, 'Rotated passport photo')
    : dw * dh;
  const dst = new Uint8Array(byteLength);

  if (channels === 1) {
    for (let sy = 0; sy < height; sy += 1) {
      const sRow = sy * width;
      for (let sx = 0; sx < width; sx += 1) {
        const dx = turns === 1 ? height - 1 - sy : turns === 2 ? width - 1 - sx : sy;
        const dy = turns === 1 ? sx : turns === 2 ? height - 1 - sy : width - 1 - sx;
        dst[dy * dw + dx] = src[sRow + sx]!;
      }
    }
  } else {
    for (let sy = 0; sy < height; sy += 1) {
      const sRow = sy * width;
      for (let sx = 0; sx < width; sx += 1) {
        const dx = turns === 1 ? height - 1 - sy : turns === 2 ? width - 1 - sx : sy;
        const dy = turns === 1 ? sx : turns === 2 ? height - 1 - sy : width - 1 - sx;
        const sOff = (sRow + sx) * 4;
        const dOff = (dy * dw + dx) * 4;
        dst[dOff] = src[sOff]!;
        dst[dOff + 1] = src[sOff + 1]!;
        dst[dOff + 2] = src[sOff + 2]!;
        dst[dOff + 3] = src[sOff + 3]!;
      }
    }
  }
  return { width: dw, height: dh, data: dst };
}

/** Rotates a PixelBuffer clockwise by `quarterTurns` (0..3) without loss. */
export function rotatePixelBufferQuarterTurns(source: PixelBuffer, quarterTurns: number): PixelBuffer {
  const turns = ((quarterTurns % 4) + 4) % 4;
  if (turns === 0) return source;
  return rotateBufferQuarterTurns(source.data, source.width, source.height, 4, turns);
}

/** Flattens any transparent pixels over opaque white in linear light so passport exports and sheet cut lines never blend over black. */
function flattenOverWhiteLinear(source: PixelBuffer): PixelBuffer {
  const { data, height, width } = source;
  let hasAlpha = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i]! < 255) {
      hasAlpha = true;
      break;
    }
  }
  if (!hasAlpha) return source;
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const aByte = data[i + 3]!;
    if (aByte === 255) {
      out[i] = data[i]!;
      out[i + 1] = data[i + 1]!;
      out[i + 2] = data[i + 2]!;
      out[i + 3] = 255;
    } else if (aByte === 0) {
      out[i] = 255;
      out[i + 1] = 255;
      out[i + 2] = 255;
      out[i + 3] = 255;
    } else {
      const a = aByte / 255;
      const inv = 1 - a;
      out[i] = Math.round(linearToSrgbChannel(SRGB8_TO_LINEAR[data[i]!]! * a + inv) * 255);
      out[i + 1] = Math.round(linearToSrgbChannel(SRGB8_TO_LINEAR[data[i + 1]!]! * a + inv) * 255);
      out[i + 2] = Math.round(linearToSrgbChannel(SRGB8_TO_LINEAR[data[i + 2]!]! * a + inv) * 255);
      out[i + 3] = 255;
    }
  }
  return { width, height, data: out };
}

/** Maps an upright-space coordinate back to original document coordinates (before quarter-turns). */
function uprightToOriginal(
  ux: number,
  uy: number,
  fullSourceWidth: number,
  fullSourceHeight: number,
  turns: number,
): { readonly x: number; readonly y: number } {
  if (turns === 0) return { x: ux, y: uy };
  if (turns === 1) return { x: uy, y: fullSourceHeight - ux };
  if (turns === 2) return { x: fullSourceWidth - ux, y: fullSourceHeight - uy };
  return { x: fullSourceWidth - uy, y: ux };
}

/**
 * Extracts, straightens and resamples the single passport photo in linear light to exact target pixels.
 * Uses WASM/Lanczos linear-light resampling for all straight crops (including 90°/180°/270° turns), and
 * pre-downscales oversized tilted crops with Lanczos before an allocation-free linear-light affine warp.
 */
export async function renderSinglePassportPixels(
  source: PixelBuffer,
  job: PassportRenderJob,
): Promise<PixelBuffer> {
  const ppi = job.ppi ?? PASSPORT_PPI;
  const { width: outW, height: outH } = passportOutputPixels({ widthMm: job.widthMm, heightMm: job.heightMm }, ppi);
  const turns = ((job.quarterTurns % 4) + 4) % 4;
  const { width: uprightW, height: uprightH } = orientedDimensions(job.fullSourceWidth, job.fullSourceHeight, turns);
  const straight = Math.abs(job.straightenDeg) < 1e-4;

  // Fast exact Lanczos path when straightenDeg === 0 (works for 0°, 90°, 180°, and 270° quarter-turns).
  if (straight) {
    let origX0: number;
    let origY0: number;
    let origW: number;
    let origH: number;
    if (turns === 0) {
      origX0 = job.crop.x;
      origY0 = job.crop.y;
      origW = job.crop.width;
      origH = job.crop.height;
    } else if (turns === 1) {
      origX0 = job.crop.y;
      origY0 = job.fullSourceHeight - (job.crop.x + job.crop.width);
      origW = job.crop.height;
      origH = job.crop.width;
    } else if (turns === 2) {
      origX0 = job.fullSourceWidth - (job.crop.x + job.crop.width);
      origY0 = job.fullSourceHeight - (job.crop.y + job.crop.height);
      origW = job.crop.width;
      origH = job.crop.height;
    } else {
      origX0 = job.fullSourceWidth - (job.crop.y + job.crop.height);
      origY0 = job.crop.x;
      origW = job.crop.height;
      origH = job.crop.width;
    }

    const sx0 = Math.max(0, Math.min(source.width - 1, Math.round(origX0 - job.sourceOffsetX)));
    const sy0 = Math.max(0, Math.min(source.height - 1, Math.round(origY0 - job.sourceOffsetY)));
    const sw = Math.max(1, Math.min(source.width - sx0, Math.round(origW)));
    const sh = Math.max(1, Math.min(source.height - sy0, Math.round(origH)));
    const croppedData = new Uint8Array(checkedRgba8BufferByteLength(sw, sh, 'Passport crop'));
    for (let y = 0; y < sh; y += 1) {
      const srcStart = ((sy0 + y) * source.width + sx0) * 4;
      croppedData.set(source.data.subarray(srcStart, srcStart + sw * 4), y * sw * 4);
    }
    const flatCropped = flattenOverWhiteLinear({ width: sw, height: sh, data: croppedData });
    const oriented = rotatePixelBufferQuarterTurns(flatCropped, turns);
    if (oriented.width !== outW || oriented.height !== outH) {
      await preloadExportResizeWasm();
      return resizeExportPixels(oriented, outW, outH);
    }
    return oriented;
  }

  // Tilted path: flatten transparency over white once and pre-downscale oversized crops with linear-light
  // Lanczos so large 24+ MP crops stay fast and alias-free before affine rotation sampling.
  let workSrc = flattenOverWhiteLinear(source);
  const scaleRatio = Math.max(job.crop.width / outW, job.crop.height / outH);
  let fxScale = 1;
  let fyScale = 1;
  if (scaleRatio > 2.2) {
    const preScale = 2.0 / scaleRatio;
    const preW = Math.max(2, Math.round(workSrc.width * preScale));
    const preH = Math.max(2, Math.round(workSrc.height * preScale));
    if (preW < workSrc.width || preH < workSrc.height) {
      await preloadExportResizeWasm();
      fxScale = preW / workSrc.width;
      fyScale = preH / workSrc.height;
      workSrc = resizeExportPixels(workSrc, preW, preH);
    }
  }

  // Hoist the full (crop -> unrotate -> quarter-turn -> source offset -> pre-scale) affine transform once.
  const mapOutToWork = (u: number, v: number) => {
    const ux = job.crop.x + (u / outW) * job.crop.width;
    const uy = job.crop.y + (v / outH) * job.crop.height;
    const unrot = rotatePointAroundCenter(ux, uy, uprightW * 0.5, uprightH * 0.5, -job.straightenDeg);
    const orig = uprightToOriginal(unrot.x, unrot.y, job.fullSourceWidth, job.fullSourceHeight, turns);
    return {
      x: (orig.x - job.sourceOffsetX) * fxScale - 0.5,
      y: (orig.y - job.sourceOffsetY) * fyScale - 0.5,
    };
  };
  const p0 = mapOutToWork(0, 0);
  const pX = mapOutToWork(1, 0);
  const pY = mapOutToWork(0, 1);
  const tx = p0.x;
  const ty = p0.y;
  const a00 = pX.x - tx;
  const a10 = pX.y - ty;
  const a01 = pY.x - tx;
  const a11 = pY.y - ty;

  const effectiveRatio = Math.max((job.crop.width * fxScale) / outW, (job.crop.height * fyScale) / outH);
  const sub = effectiveRatio > 1.25 ? 2 : 1;
  const invSub = 1 / sub;
  const invCount = 1 / (sub * sub);
  const stepSubXx = a00 * invSub;
  const stepSubXy = a10 * invSub;
  const stepSubYx = a01 * invSub;
  const stepSubYy = a11 * invSub;
  const halfSubX = (a00 + a01) * (0.5 * invSub);
  const halfSubY = (a10 + a11) * (0.5 * invSub);

  const out = new Uint8Array(checkedRgba8BufferByteLength(outW, outH, 'Passport photo'));
  const d = workSrc.data;
  const srcW = workSrc.width;
  const maxX = srcW - 1;
  const maxY = workSrc.height - 1;
  const lut = SRGB8_TO_LINEAR;
  const encodeLut = getLinearToSrgb8Lut();

  for (let y = 0; y < outH; y += 1) {
    const rowBaseX = tx + a01 * y + halfSubX;
    const rowBaseY = ty + a11 * y + halfSubY;
    const outRow = y * outW;
    for (let x = 0; x < outW; x += 1) {
      let lr = 0;
      let lg = 0;
      let lb = 0;
      let tapRowX = rowBaseX + a00 * x;
      let tapRowY = rowBaseY + a10 * x;
      for (let sy = 0; sy < sub; sy += 1) {
        let wx = tapRowX;
        let wy = tapRowY;
        for (let sx = 0; sx < sub; sx += 1) {
          const cx = wx < 0 ? 0 : wx > maxX ? maxX : wx;
          const cy = wy < 0 ? 0 : wy > maxY ? maxY : wy;
          const x0 = cx | 0;
          const y0 = cy | 0;
          const x1 = x0 < maxX ? x0 + 1 : maxX;
          const y1 = y0 < maxY ? y0 + 1 : maxY;
          const fx = cx - x0;
          const fy = cy - y0;
          const omx = 1 - fx;
          const omy = 1 - fy;
          const w00 = omx * omy;
          const w10 = fx * omy;
          const w01 = omx * fy;
          const w11 = fx * fy;

          const r0 = y0 * srcW;
          const r1 = y1 * srcW;
          const i00 = (r0 + x0) * 4;
          const i10 = (r0 + x1) * 4;
          const i01 = (r1 + x0) * 4;
          const i11 = (r1 + x1) * 4;

          lr += lut[d[i00]!]! * w00 + lut[d[i10]!]! * w10 + lut[d[i01]!]! * w01 + lut[d[i11]!]! * w11;
          lg += lut[d[i00 + 1]!]! * w00 + lut[d[i10 + 1]!]! * w10 + lut[d[i01 + 1]!]! * w01 + lut[d[i11 + 1]!]! * w11;
          lb += lut[d[i00 + 2]!]! * w00 + lut[d[i10 + 2]!]! * w10 + lut[d[i01 + 2]!]! * w01 + lut[d[i11 + 2]!]! * w11;

          wx += stepSubXx;
          wy += stepSubXy;
        }
        tapRowX += stepSubYx;
        tapRowY += stepSubYy;
      }
      const rNorm = lr * invCount;
      const gNorm = lg * invCount;
      const bNorm = lb * invCount;
      const off = (outRow + x) * 4;
      out[off] = encodeLut[rNorm <= 0 ? 0 : rNorm >= 1 ? LINEAR_LUT_MAX : (rNorm * LINEAR_LUT_MAX + 0.5) | 0]!;
      out[off + 1] = encodeLut[gNorm <= 0 ? 0 : gNorm >= 1 ? LINEAR_LUT_MAX : (gNorm * LINEAR_LUT_MAX + 0.5) | 0]!;
      out[off + 2] = encodeLut[bNorm <= 0 ? 0 : bNorm >= 1 ? LINEAR_LUT_MAX : (bNorm * LINEAR_LUT_MAX + 0.5) | 0]!;
      out[off + 3] = 255;
    }
  }
  return { width: outW, height: outH, data: out };
}

/** Draws a thin neutral-gray horizontal or vertical cutting line directly into an RGBA8 sheet buffer. */
function drawThinLine(
  sheet: PixelBuffer,
  x1Px: number,
  y1Px: number,
  x2Px: number,
  y2Px: number,
  gray = 128,
): void {
  const { data, height, width } = sheet;
  const setPixel = (x: number, y: number) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const off = (y * width + x) * 4;
    // Blend softly over photo edges if a shared border touches a photo.
    data[off] = Math.round(data[off]! * 0.35 + gray * 0.65);
    data[off + 1] = Math.round(data[off + 1]! * 0.35 + gray * 0.65);
    data[off + 2] = Math.round(data[off + 2]! * 0.35 + gray * 0.65);
    data[off + 3] = 255;
  };

  if (Math.abs(x2Px - x1Px) >= Math.abs(y2Px - y1Px)) {
    const y = Math.round((y1Px + y2Px) / 2);
    const start = Math.max(0, Math.round(Math.min(x1Px, x2Px)));
    const end = Math.min(width - 1, Math.round(Math.max(x1Px, x2Px)));
    for (let x = start; x <= end; x += 1) {
      setPixel(x, y);
      setPixel(x, y + 1);
    }
  } else {
    const x = Math.round((x1Px + x2Px) / 2);
    const start = Math.max(0, Math.round(Math.min(y1Px, y2Px)));
    const end = Math.min(height - 1, Math.round(Math.max(y1Px, y2Px)));
    for (let y = start; y <= end; y += 1) {
      setPixel(x, y);
      setPixel(x + 1, y);
    }
  }
}

/** Composes a 300-ppi white print sheet with exact-millimetre passport tiles and thin cutting lines. */
export function composePassportSheetPixels(
  photo: PixelBuffer,
  rule: Pick<PassportRule, 'widthMm' | 'heightMm'>,
  paper: PassportSheetPaperId,
  cutLines = true,
  ppi = PASSPORT_PPI,
): PixelBuffer {
  const layout = computePassportSheetLayout(rule, paper, cutLines, ppi);
  const { width: sheetW, height: sheetH } = layout.sheetPixels;
  const data = new Uint8Array(checkedRgba8BufferByteLength(sheetW, sheetH, 'Passport print sheet'));
  data.fill(255);

  for (const cell of layout.cells) {
    const dstX = Math.max(0, Math.round((cell.xMm / MM_PER_INCH) * ppi));
    const dstY = Math.max(0, Math.round((cell.yMm / MM_PER_INCH) * ppi));
    const copyW = Math.min(photo.width, sheetW - dstX);
    const copyH = Math.min(photo.height, sheetH - dstY);
    if (copyW <= 0 || copyH <= 0) continue;
    for (let y = 0; y < copyH; y += 1) {
      const srcRow = y * photo.width * 4;
      const dstRow = ((dstY + y) * sheetW + dstX) * 4;
      data.set(photo.data.subarray(srcRow, srcRow + copyW * 4), dstRow);
    }
  }

  const sheet: PixelBuffer = { width: sheetW, height: sheetH, data };
  for (const mark of layout.cutMarks) {
    drawThinLine(
      sheet,
      (mark.x1 / layout.sheetWidthMm) * sheetW,
      (mark.y1 / layout.sheetHeightMm) * sheetH,
      (mark.x2 / layout.sheetWidthMm) * sheetW,
      (mark.y2 / layout.sheetHeightMm) * sheetH,
    );
  }

  return sheet;
}

/** Full worker entry point: produces either one exact-size passport photo or a tiled print sheet. */
export async function renderPassportOutputPixels(
  source: PixelBuffer,
  job: PassportRenderJob,
): Promise<PixelBuffer> {
  const single = await renderSinglePassportPixels(source, job);
  if (!job.sheet) return single;
  return composePassportSheetPixels(
    single,
    { widthMm: job.widthMm, heightMm: job.heightMm },
    job.sheet.paper,
    job.sheet.cutLines,
    job.ppi ?? PASSPORT_PPI,
  );
}
