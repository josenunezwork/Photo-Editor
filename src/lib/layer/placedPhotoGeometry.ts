import { measureContactShadow, type ContactShadow } from '@/lib/layer/contactShadow';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { createId, layerSourceSize, type Layer } from '@/model/Layer';
import type { Size } from '@/model/types';
import { shapePathFromRect, validateVectorContent, type VectorContent } from '@/model/VectorContent';

import type { RectBox, RgbPixels } from './placedPhotoLight';

export interface PlacedThingGeometry {
  /** Destination offset (top-left of the full source layer) in document pixels. */
  readonly offset: { readonly x: number; readonly y: number };
  /** Destination size of the full source layer (`sourceSize * scale`) in document pixels. */
  readonly size: { readonly w: number; readonly h: number };
  /** Uniform scale factor (`size.w / sourceSize.w`). */
  readonly scale: number;
  /** Visible object's bounding box in destination document coordinates. */
  readonly visibleRect: RectBox;
}

export interface GroundShadowPlan {
  readonly content: VectorContent;
  readonly blur: number;
  readonly opacity: number;
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Tight bounding box of pixels with mask >= `threshold` (0..255), or null when empty. */
export function maskPixelBounds(mask: Uint8Array, width: number, height: number, threshold = 64): RectBox | null {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x]! < threshold) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/**
 * Maps a placed layer's visible masked region (or its unmasked content bounds) through move, scale,
 * and rotation into clamped `sampleSize` coordinates, returning null if completely outside the canvas.
 */
export function placedLayerSampleRect(
  layer: Layer,
  maskBounds: RectBox | null,
  maskSize: { readonly width: number; readonly height: number } | null,
  documentSize: Size,
  sampleSize: { readonly width: number; readonly height: number },
): RectBox | null {
  let docX0: number;
  let docY0: number;
  let docX1: number;
  let docY1: number;

  if (maskBounds && maskSize && maskSize.width > 0 && maskSize.height > 0) {
    const src = layerSourceSize(layer);
    const sxMask = src.w / maskSize.width;
    const syMask = src.h / maskSize.height;
    const left = maskBounds.x * sxMask;
    const top = maskBounds.y * syMask;
    const right = (maskBounds.x + maskBounds.w) * sxMask;
    const bottom = (maskBounds.y + maskBounds.h) * syMask;
    const projected = [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ].map((pt) => trySourceToDocumentPoint(layer, pt));

    if (projected.every((pt) => pt !== null)) {
      const pts = projected as readonly { readonly x: number; readonly y: number }[];
      docX0 = Math.min(pts[0]!.x, pts[1]!.x, pts[2]!.x, pts[3]!.x);
      docY0 = Math.min(pts[0]!.y, pts[1]!.y, pts[2]!.y, pts[3]!.y);
      docX1 = Math.max(pts[0]!.x, pts[1]!.x, pts[2]!.x, pts[3]!.x);
      docY1 = Math.max(pts[0]!.y, pts[1]!.y, pts[2]!.y, pts[3]!.y);
    } else {
      const fallback = layerContentBounds(layer);
      docX0 = fallback.x;
      docY0 = fallback.y;
      docX1 = fallback.x + fallback.w;
      docY1 = fallback.y + fallback.h;
    }
  } else {
    const fallback = layerContentBounds(layer);
    docX0 = fallback.x;
    docY0 = fallback.y;
    docX1 = fallback.x + fallback.w;
    docY1 = fallback.y + fallback.h;
  }

  const sx = sampleSize.width / Math.max(1, documentSize.w);
  const sy = sampleSize.height / Math.max(1, documentSize.h);
  const x0 = clamp(docX0 * sx, 0, sampleSize.width);
  const y0 = clamp(docY0 * sy, 0, sampleSize.height);
  const x1 = clamp(docX1 * sx, 0, sampleSize.width);
  const y1 = clamp(docY1 * sy, 0, sampleSize.height);
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w >= 1 && h >= 1)) return null;
  return { x: x0, y: y0, w, h };
}

/**
 * Finds the horizontal center in the lower half of the destination photo that has the calmest/most open
 * surface (like a sofa cushion, table top, or floor patch) without pushing the object into the edges.
 */
function findCalmStandingCenterX(destination: RgbPixels | null | undefined, visibleW: number, destW: number): number {
  if (!destination || destination.width < 32 || destination.height < 32) return destW * 0.5;
  const { width, height, data } = destination;
  const y0 = Math.floor(height * 0.55);
  const y1 = Math.floor(height * 0.88);
  const halfFrac = clamp((visibleW / destW) * 0.45, 0.14, 0.34);
  const minFrac = clamp(0.28 + halfFrac * 0.35, 0.32, 0.46);
  const maxFrac = 1 - minFrac;

  let bestFrac = 0.5;
  let bestScore = Infinity;
  for (let step = 0; step <= 6; step += 1) {
    const frac = minFrac + ((maxFrac - minFrac) * step) / 6;
    const cx = Math.round(frac * width);
    const rx = Math.max(4, Math.round(width * 0.1));
    const xStart = Math.max(1, cx - rx);
    const xEnd = Math.min(width - 2, cx + rx);
    let edgeSum = 0, count = 0;
    for (let y = y0; y < y1; y += 2) {
      const row = y * width;
      for (let x = xStart; x < xEnd; x += 2) {
        const p = (row + x) * 4;
        const pr = (row + x + 1) * 4;
        const pd = ((y + 1) * width + x) * 4;
        edgeSum +=
          Math.abs(data[p]! - data[pr]!) + Math.abs(data[p + 1]! - data[pr + 1]!) + Math.abs(data[p + 2]! - data[pr + 2]!)
          + Math.abs(data[p]! - data[pd]!) + Math.abs(data[p + 1]! - data[pd + 1]!) + Math.abs(data[p + 2]! - data[pd + 2]!);
        count += 1;
      }
    }
    const busyness = count > 0 ? edgeSum / (count * 6) : 50;
    // Gentle preference for balanced placement while still stepping aside from a busy center subject.
    const centerBias = Math.abs(frac - 0.5) * 6;
    const score = busyness + centerBias;
    if (score < bestScore) {
      bestScore = score;
      bestFrac = frac;
    }
  }
  return destW * bestFrac;
}

/**
 * Sizes and positions the full source photo layer so its visible masked thing sits naturally in the
 * destination photo: big enough to read clearly beside what stands there, never towering over the frame,
 * and resting near the lower-middle surface with room underneath for a ground shadow.
 */
export function planPlacedThingGeometry(
  sourceSize: Size,
  maskBounds: RectBox,
  destinationSize: Size,
  destinationSample?: RgbPixels | null,
): PlacedThingGeometry {
  const destW = Math.max(1, destinationSize.w);
  const destH = Math.max(1, destinationSize.h);
  const objW = Math.max(1, maskBounds.w);
  const objH = Math.max(1, maskBounds.h);
  const aspect = objW / objH;

  // Natural target proportion based on object shape:
  // - Tall narrow objects (candles, vases, bottles): ~34% of scene height.
  // - Compact square-ish objects (mugs, plants, baskets): ~32% height / ~30% width.
  // - Wide low objects (dogs lying down, sneakers): ~36% width / ~32% height.
  const targetMaxH = destH * (aspect < 0.7 ? 0.36 : aspect > 1.35 ? 0.34 : 0.35);
  const targetMaxW = destW * (aspect > 1.35 ? 0.4 : 0.36);

  const fitScale = Math.min(targetMaxW / objW, targetMaxH / objH);
  // Avoid extreme upscaling of a tiny source cutout (keeps pixels believable); also keep a minimum visible size.
  const maxUpscale = Math.max(1.35, Math.min(destW, destH) / Math.max(1, Math.min(objW, objH)) * 0.24);
  const minScale = Math.min(destW, destH) * 0.14 / Math.max(objW, objH);
  const scale = clamp(fitScale, minScale, Math.max(minScale, Math.min(fitScale, maxUpscale)));

  const placedObjW = objW * scale;
  const placedObjH = objH * scale;

  // Rest the object's base around 79% down the frame (typical sofa/table/floor plane), with safe canvas margin.
  const marginX = destW * 0.06;
  const marginTop = destH * 0.08;
  const marginBottom = destH * 0.08;
  const preferredCenterX = findCalmStandingCenterX(destinationSample, placedObjW, destW);
  const visibleCenterX = clamp(preferredCenterX, marginX + placedObjW / 2, Math.max(marginX + placedObjW / 2, destW - marginX - placedObjW / 2));
  const preferredBottomY = clamp(destH * 0.79, marginTop + placedObjH, destH - marginBottom);
  const visibleX = visibleCenterX - placedObjW / 2;
  const visibleY = preferredBottomY - placedObjH;

  const offset = {
    x: visibleX - maskBounds.x * scale,
    y: visibleY - maskBounds.y * scale,
  };
  const size = {
    w: sourceSize.w * scale,
    h: sourceSize.h * scale,
  };

  return {
    offset,
    size,
    scale,
    visibleRect: { x: visibleX, y: visibleY, w: placedObjW, h: placedObjH },
  };
}

/**
 * Builds a realistic two-part grounded contact shadow (a tight dark occlusion core directly under the base
 * plus a softer, wider ambient pool) on a vector layer below the placed object.
 *
 * Uses `measureContactShadow` first for exact base/feet geometry, and falls back to measuring the mask's
 * lower contour directly when the object sits higher than `measureContactShadow`'s default floor threshold
 * (since the user explicitly turned Ground shadow on).
 */
export function buildPlacedGroundShadow(
  layer: Layer,
  maskSample: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  canvasSize: Size,
  sceneBrightness = 0.45,
): GroundShadowPlan | null {
  // Construct an RGBA sample carrying the mask in alpha so `measureContactShadow` measures the exact cut-out.
  const rgba = new Uint8Array(maskSample.width * maskSample.height * 4);
  for (let i = 0; i < maskSample.width * maskSample.height; i += 1) {
    rgba[i * 4 + 3] = maskSample.data[i]!;
  }
  const rgbaSample = { width: maskSample.width, height: maskSample.height, data: rgba };
  let shadow: ContactShadow | null = measureContactShadow(layer, rgbaSample, null, { width: canvasSize.w, height: canvasSize.h });

  // If the user explicitly left Ground shadow on but the object sits above the 40% floor line or right at the edge,
  // measure the lowest base span directly so the switch always honors the user's choice.
  if (!shadow) {
    shadow = fallbackBaseShadow(layer, maskSample, canvasSize);
  }
  if (!shadow) return null;

  const { rect, blur } = shadow;
  // Two-layer shadow: wider soft ambient pool + tighter darker contact occlusion core right where it touches ground.
  const poolRect = {
    x: rect.x - rect.w * 0.08,
    y: rect.y - rect.h * 0.05,
    w: rect.w * 1.16,
    h: rect.h * 1.15,
  };
  const coreW = Math.max(4, rect.w * 0.86);
  const coreH = Math.max(2, Math.min(rect.h * 0.48, coreW * 0.14));
  const coreRect = {
    x: rect.x + (rect.w - coreW) / 2,
    y: rect.y + (rect.h - coreH) * 0.56,
    w: coreW,
    h: coreH,
  };

  const content = validateVectorContent({
    shapes: [
      {
        id: createId('shape'),
        path: shapePathFromRect('ellipse', poolRect),
        fill: { color: '#000000', alpha: 0.55, enabled: true },
        stroke: { color: '#000000', alpha: 1, enabled: false, width: 0 },
      },
      {
        id: createId('shape'),
        path: shapePathFromRect('ellipse', coreRect),
        fill: { color: '#000000', alpha: 0.9, enabled: true },
        stroke: { color: '#000000', alpha: 1, enabled: false, width: 0 },
      },
    ],
  });
  if (!content) return null;

  // Adapt shadow opacity gently to scene brightness (slightly firmer in daylight, quieter in dim rooms).
  const opacity = clamp(0.32 + sceneBrightness * 0.2, 0.28, 0.52);
  const softBlur = clamp(blur * 1.15, 1.2, 180);

  return { content, blur: softBlur, opacity };
}

function fallbackBaseShadow(
  layer: Layer,
  maskSample: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  canvasSize: Size,
): ContactShadow | null {
  const { width, height, data } = maskSample;
  const occupied = new Uint8Array(width * height);
  for (let i = 0; i < occupied.length; i += 1) occupied[i] = data[i]! >= 128 ? 1 : 0;
  const { labels, components } = labelComponents(occupied, width, height);
  const largest = components.reduce<(typeof components)[number] | null>(
    (best, candidate) => (!best || candidate.pixels > best.pixels ? candidate : best),
    null,
  );
  if (!largest || largest.pixels < 4) return null;

  const bottomRow = largest.box.y + largest.box.height - 1;
  const bandTop = Math.max(largest.box.y, bottomRow - Math.max(2, Math.round(largest.box.height * 0.08)));
  let leftCol = width, rightCol = -1;
  for (let y = bandTop; y <= bottomRow; y += 1) {
    for (let x = largest.box.x; x < largest.box.x + largest.box.width; x += 1) {
      if (labels[y * width + x] === largest.id) {
        if (x < leftCol) leftCol = x;
        if (x > rightCol) rightCol = x;
      }
    }
  }
  if (rightCol < leftCol) return null;

  const sx = layer.size.w / width;
  const sy = layer.size.h / height;
  const docLeft = layer.offset.x + leftCol * sx;
  const docRight = layer.offset.x + (rightCol + 1) * sx;
  const docBottom = layer.offset.y + (bottomRow + 1) * sy;
  const docHeight = largest.box.height * sy;
  const w = Math.max(6, (docRight - docLeft) * 1.06);
  const h = clamp(Math.min(w * 0.22, docHeight * 0.09), 4, canvasSize.h * 0.16);
  return {
    rect: { x: (docLeft + docRight - w) / 2, y: docBottom - h * 0.45, w, h },
    blur: clamp(h * 0.45, 1.5, 140),
  };
}
