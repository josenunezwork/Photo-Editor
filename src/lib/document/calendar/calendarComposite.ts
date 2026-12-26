/**
 * Pure linear-light sRGB8 <-> linear float32 CPU compositor and real print-bleed
 * pixel builder for calendar pages.
 *
 * Obeys AGENTS.md rule 8: zero Canvas-2D compositing or filters. Every blend is
 * evaluated in linear-light space with exact sRGB transfer tables.
 */

import type { PixelBuffer } from '@/lib/export/exportFormats';
import { srgbToLinearChannel, linearToSrgbChannel } from '@/lib/color/color';
import type { Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';

// Exact 256-entry sRGB8 -> linear float32 lookup table.
const SRGB8_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  SRGB8_TO_LINEAR[i] = srgbToLinearChannel(i / 255);
}

// 4096-entry linear float32 -> sRGB8 lookup table (sub-0.2 LSB accuracy, zero per-pixel pow).
const LINEAR_LUT_SIZE = 4096;
const LINEAR_TO_SRGB8 = new Uint8Array(LINEAR_LUT_SIZE + 1);
for (let i = 0; i <= LINEAR_LUT_SIZE; i += 1) {
  LINEAR_TO_SRGB8[i] = Math.min(255, Math.max(0, Math.round(linearToSrgbChannel(i / LINEAR_LUT_SIZE) * 255)));
}

function linearToSrgbByte(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 255;
  return LINEAR_TO_SRGB8[Math.round(value * LINEAR_LUT_SIZE)]!;
}

function parseHexRgb(hex: string): readonly [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
    ];
  }
  return [255, 255, 255];
}

export interface CompositableLayerInput {
  readonly layer: Layer;
  readonly pixels: PixelBuffer;
}

/**
 * Composites an ordered layer stack (bottom-to-top) in linear-light space into
 * a full-document `width × height` RGBA8 buffer, honoring layer visibility,
 * opacity, `offset`, `size` (bilinear sampling when scaled), 180° rotation, and
 * `clipToBelow` clipping masks.
 */
export function compositeCalendarLayersLinear(
  width: number,
  height: number,
  paperColor: string,
  layers: readonly Layer[],
  pixelsByLayerId: ReadonlyMap<string, PixelBuffer>,
): PixelBuffer {
  const out = new Uint8Array(width * height * 4);
  const [pr, pg, pb] = parseHexRgb(paperColor);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = pr;
    out[i + 1] = pg;
    out[i + 2] = pb;
    out[i + 3] = 255;
  }

  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const isVisible = (layer: Layer): boolean => {
    let current: Layer | undefined = layer;
    const seen = new Set<string>();
    while (current) {
      if (!current.visible || current.opacity <= 0) return false;
      if (!current.parentId || seen.has(current.parentId)) break;
      seen.add(current.parentId);
      current = byId.get(current.parentId);
    }
    return true;
  };

  for (const layer of layers) {
    if (layer.type !== 'raster' || !isVisible(layer)) continue;
    const src = pixelsByLayerId.get(layer.id);
    if (!src || src.width < 1 || src.height < 1) continue;

    // Resolve clipping mask base if this layer is clipped to the frame below it.
    let clipLayer: Layer | null = null;
    let clipPixels: PixelBuffer | null = null;
    if (layer.clipToBelow) {
      clipLayer = clippingBaseForLayer(layers, layer.id);
      clipPixels = clipLayer ? pixelsByLayerId.get(clipLayer.id) ?? null : null;
      if (!clipLayer || !clipPixels) continue;
    }

    const dstX0 = Math.max(0, Math.floor(layer.offset.x));
    const dstY0 = Math.max(0, Math.floor(layer.offset.y));
    const dstX1 = Math.min(width, Math.ceil(layer.offset.x + layer.size.w));
    const dstY1 = Math.min(height, Math.ceil(layer.offset.y + layer.size.h));

    const clipX0 = clipLayer ? Math.max(dstX0, Math.floor(clipLayer.offset.x)) : dstX0;
    const clipY0 = clipLayer ? Math.max(dstY0, Math.floor(clipLayer.offset.y)) : dstY0;
    const clipX1 = clipLayer ? Math.min(dstX1, Math.ceil(clipLayer.offset.x + clipLayer.size.w)) : dstX1;
    const clipY1 = clipLayer ? Math.min(dstY1, Math.ceil(clipLayer.offset.y + clipLayer.size.h)) : dstY1;

    if (clipX1 <= clipX0 || clipY1 <= clipY0) continue;

    const srcW = src.width;
    const srcH = src.height;
    const srcData = src.data;
    const scaleX = srcW / Math.max(1e-6, layer.size.w);
    const scaleY = srcH / Math.max(1e-6, layer.size.h);
    const is180 = Math.abs(Math.abs(layer.rotation) - Math.PI) < 1e-3;
    const isIdentityScale = !is180 && Math.abs(scaleX - 1) < 1e-4 && Math.abs(scaleY - 1) < 1e-4;
    const layerOpacity = Math.min(1, Math.max(0, layer.opacity));
    const ox = layer.offset.x;
    const oy = layer.offset.y;

    const clipW = clipPixels?.width ?? 0;
    const clipH = clipPixels?.height ?? 0;
    const clipData = clipPixels?.data ?? null;
    const clipScaleX = clipLayer ? clipW / Math.max(1e-6, clipLayer.size.w) : 1;
    const clipScaleY = clipLayer ? clipH / Math.max(1e-6, clipLayer.size.h) : 1;
    const clipOx = clipLayer?.offset.x ?? 0;
    const clipOy = clipLayer?.offset.y ?? 0;

    for (let y = clipY0; y < clipY1; y += 1) {
      const syRaw = (y + 0.5 - oy) * scaleY - 0.5;
      const sy = is180 ? (srcH - 1 - syRaw) : syRaw;
      const sy0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
      const sy1 = Math.min(srcH - 1, sy0 + 1);
      const fy = isIdentityScale ? 0 : Math.max(0, Math.min(1, sy - sy0));

      const cyIdx = clipData
        ? Math.max(0, Math.min(clipH - 1, Math.floor((y + 0.5 - clipOy) * clipScaleY)))
        : 0;

      for (let x = clipX0; x < clipX1; x += 1) {
        let clipAlpha = 1;
        if (clipData) {
          const cxIdx = Math.max(0, Math.min(clipW - 1, Math.floor((x + 0.5 - clipOx) * clipScaleX)));
          clipAlpha = (clipData[(cyIdx * clipW + cxIdx) * 4 + 3] ?? 0) / 255;
          if (clipAlpha <= 0) continue;
        }

        let sr: number;
        let sg: number;
        let sb: number;
        let sa: number;

        if (isIdentityScale) {
          const ix = Math.max(0, Math.min(srcW - 1, Math.round(x - ox)));
          const iy = Math.max(0, Math.min(srcH - 1, Math.round(y - oy)));
          const si = (iy * srcW + ix) * 4;
          sa = ((srcData[si + 3] ?? 0) / 255) * layerOpacity * clipAlpha;
          if (sa <= 0) continue;
          sr = SRGB8_TO_LINEAR[srcData[si] ?? 0]!;
          sg = SRGB8_TO_LINEAR[srcData[si + 1] ?? 0]!;
          sb = SRGB8_TO_LINEAR[srcData[si + 2] ?? 0]!;
        } else {
          const sxRaw = (x + 0.5 - ox) * scaleX - 0.5;
          const sx = is180 ? (srcW - 1 - sxRaw) : sxRaw;
          const sx0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
          const sx1 = Math.min(srcW - 1, sx0 + 1);
          const fx = Math.max(0, Math.min(1, sx - sx0));

          const i00 = (sy0 * srcW + sx0) * 4;
          const i10 = (sy0 * srcW + sx1) * 4;
          const i01 = (sy1 * srcW + sx0) * 4;
          const i11 = (sy1 * srcW + sx1) * 4;

          const w00 = (1 - fx) * (1 - fy);
          const w10 = fx * (1 - fy);
          const w01 = (1 - fx) * fy;
          const w11 = fx * fy;

          const a00 = (srcData[i00 + 3] ?? 0) / 255;
          const a10 = (srcData[i10 + 3] ?? 0) / 255;
          const a01 = (srcData[i01 + 3] ?? 0) / 255;
          const a11 = (srcData[i11 + 3] ?? 0) / 255;
          const aMix = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
          sa = aMix * layerOpacity * clipAlpha;
          if (sa <= 1e-5) continue;

          // Premultiplied linear interpolation prevents dark halos around antialiased edges.
          const invA = aMix > 1e-5 ? 1 / aMix : 0;
          sr = (SRGB8_TO_LINEAR[srcData[i00] ?? 0]! * a00 * w00
            + SRGB8_TO_LINEAR[srcData[i10] ?? 0]! * a10 * w10
            + SRGB8_TO_LINEAR[srcData[i01] ?? 0]! * a01 * w01
            + SRGB8_TO_LINEAR[srcData[i11] ?? 0]! * a11 * w11) * invA;
          sg = (SRGB8_TO_LINEAR[srcData[i00 + 1] ?? 0]! * a00 * w00
            + SRGB8_TO_LINEAR[srcData[i10 + 1] ?? 0]! * a10 * w10
            + SRGB8_TO_LINEAR[srcData[i01 + 1] ?? 0]! * a01 * w01
            + SRGB8_TO_LINEAR[srcData[i11 + 1] ?? 0]! * a11 * w11) * invA;
          sb = (SRGB8_TO_LINEAR[srcData[i00 + 2] ?? 0]! * a00 * w00
            + SRGB8_TO_LINEAR[srcData[i10 + 2] ?? 0]! * a10 * w10
            + SRGB8_TO_LINEAR[srcData[i01 + 2] ?? 0]! * a01 * w01
            + SRGB8_TO_LINEAR[srcData[i11 + 2] ?? 0]! * a11 * w11) * invA;
        }

        const di = (y * width + x) * 4;
        if (sa >= 0.9999) {
          out[di] = linearToSrgbByte(sr);
          out[di + 1] = linearToSrgbByte(sg);
          out[di + 2] = linearToSrgbByte(sb);
          out[di + 3] = 255;
        } else {
          const dr = SRGB8_TO_LINEAR[out[di] ?? 0]!;
          const dg = SRGB8_TO_LINEAR[out[di + 1] ?? 0]!;
          const db = SRGB8_TO_LINEAR[out[di + 2] ?? 0]!;
          const inv = 1 - sa;
          out[di] = linearToSrgbByte(sr * sa + dr * inv);
          out[di + 1] = linearToSrgbByte(sg * sa + dg * inv);
          out[di + 2] = linearToSrgbByte(sb * sa + db * inv);
          out[di + 3] = 255;
        }
      }
    }
  }

  return { width, height, data: out };
}

/**
 * Expands a trimmed page buffer by `bleedPx` on every edge by repeating boundary
 * pixels outward so both solid paper grounds and full-bleed photos carry real ink
 * across the entire bleed zone. Never paints marks inside the printed bleed box
 * (crop and fold marks are drawn as PDF vector operators outside `BleedBox`).
 */
export function addBleedToPixelBuffer(
  page: PixelBuffer,
  bleedPx: number,
): PixelBuffer {
  if (bleedPx <= 0) return page;
  const srcW = page.width;
  const srcH = page.height;
  const dstW = srcW + bleedPx * 2;
  const dstH = srcH + bleedPx * 2;
  const out = new Uint8Array(dstW * dstH * 4);
  const src = page.data;

  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.max(0, Math.min(srcH - 1, y - bleedPx));
    const srcRow = sy * srcW * 4;
    const dstRow = y * dstW * 4;

    // Copy interior trim row directly.
    out.set(src.subarray(srcRow, srcRow + srcW * 4), dstRow + bleedPx * 4);

    // Extend left bleed from leftmost edge pixel.
    const lr = src[srcRow] ?? 255;
    const lg = src[srcRow + 1] ?? 255;
    const lb = src[srcRow + 2] ?? 255;
    const la = src[srcRow + 3] ?? 255;
    for (let x = 0; x < bleedPx; x += 1) {
      const i = dstRow + x * 4;
      out[i] = lr;
      out[i + 1] = lg;
      out[i + 2] = lb;
      out[i + 3] = la;
    }

    // Extend right bleed from rightmost edge pixel.
    const rightSrc = srcRow + (srcW - 1) * 4;
    const rr = src[rightSrc] ?? 255;
    const rg = src[rightSrc + 1] ?? 255;
    const rb = src[rightSrc + 2] ?? 255;
    const ra = src[rightSrc + 3] ?? 255;
    for (let x = bleedPx + srcW; x < dstW; x += 1) {
      const i = dstRow + x * 4;
      out[i] = rr;
      out[i + 1] = rg;
      out[i + 2] = rb;
      out[i + 3] = ra;
    }
  }

  return { width: dstW, height: dstH, data: out };
}

/**
 * Fits a resized or cropped page cleanly inside the calendar's uniform print trim
 * dimensions (`targetW × targetH`) in linear-light space on `paperColor`, without
 * distorting aspect ratio. Returns `page` unchanged when dimensions already match.
 */
export function normalizePageToTrimSize(
  page: PixelBuffer,
  targetW: number,
  targetH: number,
  paperColor = '#ffffff',
): PixelBuffer {
  if (page.width === targetW && page.height === targetH) return page;
  const out = new Uint8Array(targetW * targetH * 4);
  const [pr, pg, pb] = parseHexRgb(paperColor);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = pr;
    out[i + 1] = pg;
    out[i + 2] = pb;
    out[i + 3] = 255;
  }

  const scale = Math.min(targetW / Math.max(1, page.width), targetH / Math.max(1, page.height));
  const drawW = Math.max(1, Math.round(page.width * scale));
  const drawH = Math.max(1, Math.round(page.height * scale));
  const ox = Math.floor((targetW - drawW) / 2);
  const oy = Math.floor((targetH - drawH) / 2);
  const srcW = page.width;
  const srcH = page.height;
  const src = page.data;
  const invX = srcW / drawW;
  const invY = srcH / drawH;

  for (let y = 0; y < drawH; y += 1) {
    const sy = (y + 0.5) * invY - 0.5;
    const sy0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
    const sy1 = Math.min(srcH - 1, sy0 + 1);
    const fy = Math.max(0, Math.min(1, sy - sy0));

    for (let x = 0; x < drawW; x += 1) {
      const sx = (x + 0.5) * invX - 0.5;
      const sx0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
      const sx1 = Math.min(srcW - 1, sx0 + 1);
      const fx = Math.max(0, Math.min(1, sx - sx0));

      const i00 = (sy0 * srcW + sx0) * 4;
      const i10 = (sy0 * srcW + sx1) * 4;
      const i01 = (sy1 * srcW + sx0) * 4;
      const i11 = (sy1 * srcW + sx1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const a00 = (src[i00 + 3] ?? 255) / 255;
      const a10 = (src[i10 + 3] ?? 255) / 255;
      const a01 = (src[i01 + 3] ?? 255) / 255;
      const a11 = (src[i11 + 3] ?? 255) / 255;
      const aMix = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
      if (aMix <= 1e-5) continue;
      const invA = 1 / aMix;

      const sr = (SRGB8_TO_LINEAR[src[i00] ?? 0]! * a00 * w00
        + SRGB8_TO_LINEAR[src[i10] ?? 0]! * a10 * w10
        + SRGB8_TO_LINEAR[src[i01] ?? 0]! * a01 * w01
        + SRGB8_TO_LINEAR[src[i11] ?? 0]! * a11 * w11) * invA;
      const sg = (SRGB8_TO_LINEAR[src[i00 + 1] ?? 0]! * a00 * w00
        + SRGB8_TO_LINEAR[src[i10 + 1] ?? 0]! * a10 * w10
        + SRGB8_TO_LINEAR[src[i01 + 1] ?? 0]! * a01 * w01
        + SRGB8_TO_LINEAR[src[i11 + 1] ?? 0]! * a11 * w11) * invA;
      const sb = (SRGB8_TO_LINEAR[src[i00 + 2] ?? 0]! * a00 * w00
        + SRGB8_TO_LINEAR[src[i10 + 2] ?? 0]! * a10 * w10
        + SRGB8_TO_LINEAR[src[i01 + 2] ?? 0]! * a01 * w01
        + SRGB8_TO_LINEAR[src[i11 + 2] ?? 0]! * a11 * w11) * invA;

      const di = ((oy + y) * targetW + (ox + x)) * 4;
      if (aMix >= 0.9999) {
        out[di] = linearToSrgbByte(sr);
        out[di + 1] = linearToSrgbByte(sg);
        out[di + 2] = linearToSrgbByte(sb);
        out[di + 3] = 255;
      } else {
        const dr = SRGB8_TO_LINEAR[out[di] ?? 0]!;
        const dg = SRGB8_TO_LINEAR[out[di + 1] ?? 0]!;
        const db = SRGB8_TO_LINEAR[out[di + 2] ?? 0]!;
        const inv = 1 - aMix;
        out[di] = linearToSrgbByte(sr * aMix + dr * inv);
        out[di + 1] = linearToSrgbByte(sg * aMix + dg * inv);
        out[di + 2] = linearToSrgbByte(sb * aMix + db * inv);
        out[di + 3] = 255;
      }
    }
  }

  return { width: targetW, height: targetH, data: out };
}
