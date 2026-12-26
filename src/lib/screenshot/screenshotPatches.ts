import { hexToRgba, normalizeHexColor } from '@/lib/color/color';

import type {
  HideAnnotation,
  ScreenshotHideStyle,
  ScreenshotPixelBuffer,
  ScreenshotRect,
} from './screenshotTypes';

/**
 * Pure CPU pixel generators for irreversible Hide redaction, enlarged Magnify loupes,
 * and cover-fitted backdrop photos.
 * Zero DOM/engine imports so the Web Worker and unit tests call them directly.
 */

function clampInt(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function boxBlurPassH(src: Uint8Array, dst: Uint8Array, w: number, h: number, radius: number): void {
  const diam = radius * 2 + 1;
  for (let y = 0; y < h; y += 1) {
    const row = y * w * 4;
    let sumR = 0, sumG = 0, sumB = 0;
    for (let dx = -radius; dx <= radius; dx += 1) {
      const x = clampInt(dx, 0, w - 1);
      const at = row + x * 4;
      sumR += src[at]!; sumG += src[at + 1]!; sumB += src[at + 2]!;
    }
    for (let x = 0; x < w; x += 1) {
      const out = row + x * 4;
      dst[out] = Math.round(sumR / diam);
      dst[out + 1] = Math.round(sumG / diam);
      dst[out + 2] = Math.round(sumB / diam);
      dst[out + 3] = 255;
      const removeX = clampInt(x - radius, 0, w - 1);
      const addX = clampInt(x + radius + 1, 0, w - 1);
      const remAt = row + removeX * 4;
      const addAt = row + addX * 4;
      sumR += src[addAt]! - src[remAt]!;
      sumG += src[addAt + 1]! - src[remAt + 1]!;
      sumB += src[addAt + 2]! - src[remAt + 2]!;
    }
  }
}

function boxBlurPassV(src: Uint8Array, dst: Uint8Array, w: number, h: number, radius: number): void {
  const diam = radius * 2 + 1;
  for (let x = 0; x < w; x += 1) {
    let sumR = 0, sumG = 0, sumB = 0;
    for (let dy = -radius; dy <= radius; dy += 1) {
      const y = clampInt(dy, 0, h - 1);
      const at = (y * w + x) * 4;
      sumR += src[at]!; sumG += src[at + 1]!; sumB += src[at + 2]!;
    }
    for (let y = 0; y < h; y += 1) {
      const out = (y * w + x) * 4;
      dst[out] = Math.round(sumR / diam);
      dst[out + 1] = Math.round(sumG / diam);
      dst[out + 2] = Math.round(sumB / diam);
      dst[out + 3] = 255;
      const removeY = clampInt(y - radius, 0, h - 1);
      const addY = clampInt(y + radius + 1, 0, h - 1);
      const remAt = (removeY * w + x) * 4;
      const addAt = (addY * w + x) * 4;
      sumR += src[addAt]! - src[remAt]!;
      sumG += src[addAt + 1]! - src[remAt + 1]!;
      sumB += src[addAt + 2]! - src[remAt + 2]!;
    }
  }
}

/**
 * Produces 100% opaque pixels for a Hide redaction patch.
 * - `solid`: flat opaque color with zero source data surviving.
 * - `blur`: irreversible coarse block-averaging + quantization + multi-pass heavy blur so text,
 *   API keys, and faces cannot be deconvolved or recovered from exported pixels.
 */
export function renderIrreversibleHidePixels(
  source: ScreenshotPixelBuffer,
  srcRect: ScreenshotRect,
  outWidth: number,
  outHeight: number,
  style: ScreenshotHideStyle,
  solidColor: string,
): ScreenshotPixelBuffer {
  const w = Math.max(1, Math.round(outWidth));
  const h = Math.max(1, Math.round(outHeight));
  const data = new Uint8Array(w * h * 4);

  if (style === 'solid') {
    const rgba = hexToRgba(normalizeHexColor(solidColor) ?? '#18181b');
    const r = Math.round(rgba.r * 255);
    const g = Math.round(rgba.g * 255);
    const b = Math.round(rgba.b * 255);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
    return { width: w, height: h, data };
  }

  // Coarse irreversible decimation: collapse every block of >=14px (or >=35% of short side)
  // into one quantized average before heavy multi-pass blur so high-frequency glyphs vanish completely.
  const sx0 = clampInt(Math.floor(srcRect.x), 0, Math.max(0, source.width - 1));
  const sy0 = clampInt(Math.floor(srcRect.y), 0, Math.max(0, source.height - 1));
  const sx1 = clampInt(Math.ceil(srcRect.x + srcRect.w), sx0 + 1, source.width);
  const sy1 = clampInt(Math.ceil(srcRect.y + srcRect.h), sy0 + 1, source.height);
  const sw = Math.max(1, sx1 - sx0);
  const sh = Math.max(1, sy1 - sy0);

  const block = Math.max(14, Math.min(28, Math.round(Math.min(sw, sh) * 0.42), Math.round(Math.max(sw, sh) * 0.14)));
  const gridW = Math.max(1, Math.min(18, Math.ceil(sw / block)));
  const gridH = Math.max(1, Math.min(18, Math.ceil(sh / block)));
  const coarse = new Uint8Array(gridW * gridH * 4);

  for (let gy = 0; gy < gridH; gy += 1) {
    const yStart = sy0 + Math.floor((gy * sh) / gridH);
    const yEnd = Math.max(yStart + 1, sy0 + Math.floor(((gy + 1) * sh) / gridH));
    for (let gx = 0; gx < gridW; gx += 1) {
      const xStart = sx0 + Math.floor((gx * sw) / gridW);
      const xEnd = Math.max(xStart + 1, sx0 + Math.floor(((gx + 1) * sw) / gridW));
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = yStart; y < yEnd; y += 1) {
        const row = y * source.width * 4;
        for (let x = xStart; x < xEnd; x += 1) {
          const at = row + x * 4;
          r += source.data[at]!;
          g += source.data[at + 1]!;
          b += source.data[at + 2]!;
          n += 1;
        }
      }
      const out = (gy * gridW + gx) * 4;
      // Quantize to 8-level steps so subtle sub-pixel glyph luminance ratios are destroyed too.
      const q = (v: number) => Math.min(255, Math.round(v / Math.max(1, n) / 8) * 8);
      coarse[out] = q(r);
      coarse[out + 1] = q(g);
      coarse[out + 2] = q(b);
      coarse[out + 3] = 255;
    }
  }

  // Bilinearly expand the coarse grid to output size.
  for (let y = 0; y < h; y += 1) {
    const fy = gridH === 1 ? 0 : ((y + 0.5) / h) * gridH - 0.5;
    const y0 = clampInt(Math.floor(fy), 0, gridH - 1);
    const y1 = clampInt(y0 + 1, 0, gridH - 1);
    const ty = Math.max(0, Math.min(1, fy - y0));
    for (let x = 0; x < w; x += 1) {
      const fx = gridW === 1 ? 0 : ((x + 0.5) / w) * gridW - 0.5;
      const x0 = clampInt(Math.floor(fx), 0, gridW - 1);
      const x1 = clampInt(x0 + 1, 0, gridW - 1);
      const tx = Math.max(0, Math.min(1, fx - x0));
      const a = (y0 * gridW + x0) * 4;
      const b = (y0 * gridW + x1) * 4;
      const c = (y1 * gridW + x0) * 4;
      const d = (y1 * gridW + x1) * 4;
      const out = (y * w + x) * 4;
      for (let ch = 0; ch < 3; ch += 1) {
        const top = coarse[a + ch]! + (coarse[b + ch]! - coarse[a + ch]!) * tx;
        const bot = coarse[c + ch]! + (coarse[d + ch]! - coarse[c + ch]!) * tx;
        data[out + ch] = Math.round(top + (bot - top) * ty);
      }
      data[out + 3] = 255;
    }
  }

  // Two heavy separable blur passes smooth away block seams while keeping pixels irreversible.
  const radius = Math.max(6, Math.min(28, Math.round(Math.min(w, h) * 0.28)));
  const temp = new Uint8Array(data.length);
  boxBlurPassH(data, temp, w, h, radius);
  boxBlurPassV(temp, data, w, h, radius);
  boxBlurPassH(data, temp, w, h, Math.max(4, Math.round(radius * 0.7)));
  boxBlurPassV(temp, data, w, h, Math.max(4, Math.round(radius * 0.7)));

  return { width: w, height: h, data };
}

function sampleBilinear(source: ScreenshotPixelBuffer, fx: number, fy: number, out: Uint8Array, dstOffset: number): void {
  const x0 = clampInt(Math.floor(fx), 0, source.width - 1);
  const y0 = clampInt(Math.floor(fy), 0, source.height - 1);
  const x1 = clampInt(x0 + 1, 0, source.width - 1);
  const y1 = clampInt(y0 + 1, 0, source.height - 1);
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));
  const a = (y0 * source.width + x0) * 4;
  const b = (y0 * source.width + x1) * 4;
  const c = (y1 * source.width + x0) * 4;
  const d = (y1 * source.width + x1) * 4;
  for (let ch = 0; ch < 4; ch += 1) {
    const top = source.data[a + ch]! + (source.data[b + ch]! - source.data[a + ch]!) * tx;
    const bot = source.data[c + ch]! + (source.data[d + ch]! - source.data[c + ch]!) * tx;
    out[dstOffset + ch] = Math.round(top + (bot - top) * ty);
  }
}

/**
 * Creates a circular enlarged loupe of the screenshot. Any overlapping Hide annotations
 * are applied first so a Magnify circle can never leak hidden names, keys, or faces.
 */
export function renderMagnifyLoupePixels(
  source: ScreenshotPixelBuffer,
  activeRect: ScreenshotRect,
  targetU: number,
  targetV: number,
  sourceRadiusPx: number,
  loupeDiameterPx: number,
  hides: readonly HideAnnotation[],
  chromeTone: 'light' | 'dark',
): ScreenshotPixelBuffer {
  const size = Math.max(32, Math.round(loupeDiameterPx));
  const data = new Uint8Array(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const outerR = size / 2 - 1;
  const ringW = Math.max(2.5, Math.min(4.5, size * 0.022));
  const innerR = outerR - ringW;

  const srcCenterX = activeRect.x + targetU * activeRect.w;
  const srcCenterY = activeRect.y + targetV * activeRect.h;

  // Pre-compute redacted patches only for hides that actually intersect the magnified circle.
  const redacted: { readonly rect: ScreenshotRect; readonly patch: ScreenshotPixelBuffer }[] = [];
  for (const hide of hides) {
    const hx = activeRect.x + hide.x * activeRect.w;
    const hy = activeRect.y + hide.y * activeRect.h;
    const hw = Math.max(2, hide.w * activeRect.w);
    const hh = Math.max(2, hide.h * activeRect.h);
    const hit = hx <= srcCenterX + sourceRadiusPx && hx + hw >= srcCenterX - sourceRadiusPx
      && hy <= srcCenterY + sourceRadiusPx && hy + hh >= srcCenterY - sourceRadiusPx;
    if (!hit) continue;
    const rect: ScreenshotRect = { x: Math.floor(hx), y: Math.floor(hy), w: Math.max(1, Math.ceil(hw)), h: Math.max(1, Math.ceil(hh)) };
    redacted.push({
      rect,
      patch: renderIrreversibleHidePixels(source, rect, rect.w, rect.h, hide.style, hide.color),
    });
  }

  const ringRgb: readonly [number, number, number] = chromeTone === 'dark' ? [232, 232, 236] : [36, 36, 40];
  const rimRgb: readonly [number, number, number] = chromeTone === 'dark' ? [28, 28, 32] : [255, 255, 255];
  const samplePx = new Uint8Array(4);
  const smoothstep = (edge0: number, edge1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };

  for (let y = 0; y < size; y += 1) {
    const dy = y + 0.5 - cy;
    for (let x = 0; x < size; x += 1) {
      const dx = x + 0.5 - cx;
      const dist = Math.hypot(dx, dy);
      if (dist > outerR + 1.25) continue;

      const at = (y * size + x) * 4;
      const outerAlpha = 1 - smoothstep(outerR - 0.6, outerR + 0.7, dist);
      if (outerAlpha <= 0) continue;

      if (dist <= innerR + 0.75) {
        const sx = srcCenterX + (dx / Math.max(1, innerR)) * sourceRadiusPx;
        const sy = srcCenterY + (dy / Math.max(1, innerR)) * sourceRadiusPx;

        let drawnHide = false;
        for (const item of redacted) {
          if (sx >= item.rect.x && sx < item.rect.x + item.rect.w && sy >= item.rect.y && sy < item.rect.y + item.rect.h) {
            sampleBilinear(item.patch, sx - item.rect.x, sy - item.rect.y, samplePx, 0);
            drawnHide = true;
            break;
          }
        }
        if (!drawnHide) {
          sampleBilinear(source, sx, sy, samplePx, 0);
        }

        const ringMix = smoothstep(innerR - 0.75, innerR + 0.65, dist);
        data[at] = Math.round(samplePx[0]! * (1 - ringMix) + ringRgb[0] * ringMix);
        data[at + 1] = Math.round(samplePx[1]! * (1 - ringMix) + ringRgb[1] * ringMix);
        data[at + 2] = Math.round(samplePx[2]! * (1 - ringMix) + ringRgb[2] * ringMix);
        data[at + 3] = Math.round(255 * outerAlpha);
      } else {
        // Smooth anti-aliased dual-tone bezel so the loupe separates cleanly on both light and dark surfaces.
        const rimMix = 0.55 * smoothstep(outerR - 1.5, outerR - 0.3, dist);
        data[at] = Math.round(ringRgb[0] * (1 - rimMix) + rimRgb[0] * rimMix);
        data[at + 1] = Math.round(ringRgb[1] * (1 - rimMix) + rimRgb[1] * rimMix);
        data[at + 2] = Math.round(ringRgb[2] * (1 - rimMix) + rimRgb[2] * rimMix);
        data[at + 3] = Math.round(255 * outerAlpha);
      }
    }
  }

  return { width: size, height: size, data };
}

/** Cover-fits a user-chosen photo into a bounded texture for the blurred photo backdrop layer. */
export function renderBackdropCoverPixels(
  photo: ScreenshotPixelBuffer,
  targetW: number,
  targetH: number,
  maxEdge = 1600,
): ScreenshotPixelBuffer {
  const scaleOut = Math.min(1, maxEdge / Math.max(targetW, targetH));
  const outW = Math.max(16, Math.round(targetW * scaleOut));
  const outH = Math.max(16, Math.round(targetH * scaleOut));
  const data = new Uint8Array(outW * outH * 4);

  const photoAspect = photo.width / Math.max(1, photo.height);
  const targetAspect = outW / Math.max(1, outH);
  let cropW = photo.width;
  let cropH = photo.height;
  let cropX = 0;
  let cropY = 0;
  if (photoAspect > targetAspect) {
    cropW = photo.height * targetAspect;
    cropX = (photo.width - cropW) / 2;
  } else {
    cropH = photo.width / targetAspect;
    cropY = (photo.height - cropH) / 2;
  }

  const src = photo.data;
  const sw = photo.width;
  const sh = photo.height;
  const maxSx = sw - 1;
  const maxSy = sh - 1;

  for (let y = 0; y < outH; y += 1) {
    let sy = cropY + ((y + 0.5) / outH) * cropH - 0.5;
    if (sy < 0) sy = 0;
    else if (sy > maxSy) sy = maxSy;
    const y0 = sy | 0;
    const y1 = y0 < maxSy ? y0 + 1 : maxSy;
    const ty = sy - y0;
    const ity = 1 - ty;
    const row0 = y0 * sw;
    const row1 = y1 * sw;
    const dstRow = y * outW * 4;
    for (let x = 0; x < outW; x += 1) {
      let sx = cropX + ((x + 0.5) / outW) * cropW - 0.5;
      if (sx < 0) sx = 0;
      else if (sx > maxSx) sx = maxSx;
      const x0 = sx | 0;
      const x1 = x0 < maxSx ? x0 + 1 : maxSx;
      const tx = sx - x0;
      const itx = 1 - tx;
      const a = (row0 + x0) * 4;
      const b = (row0 + x1) * 4;
      const c = (row1 + x0) * 4;
      const d = (row1 + x1) * 4;
      const w00 = itx * ity;
      const w10 = tx * ity;
      const w01 = itx * ty;
      const w11 = tx * ty;
      const out = dstRow + x * 4;
      data[out] = (src[a]! * w00 + src[b]! * w10 + src[c]! * w01 + src[d]! * w11 + 0.5) | 0;
      data[out + 1] = (src[a + 1]! * w00 + src[b + 1]! * w10 + src[c + 1]! * w01 + src[d + 1]! * w11 + 0.5) | 0;
      data[out + 2] = (src[a + 2]! * w00 + src[b + 2]! * w10 + src[c + 2]! * w01 + src[d + 2]! * w11 + 0.5) | 0;
      data[out + 3] = 255;
    }
  }

  return { width: outW, height: outH, data };
}
