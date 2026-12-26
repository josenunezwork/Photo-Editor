import { canvasInLayerPixels, layerOnPixelRect, placedOnPixelRect } from '@/lib/layer/layerOnPixelRect';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { Size } from '@/model/types';

import { getBlendModeDefinition } from './blendModes';
import type { FboPool } from './gl/fboPool';
import type { Framebuffer } from './gl/framebuffer';
import type { Texture } from './gl/texture';
import { continueMaskPastEdges } from './gl/widenedMask';
import { layerPhotoPart } from './layerPhotoPart';
import { drawsPartAlike, effectStackSpatialPadPx } from './ops/opSpatialClass';

/**
 * A layer of a shape or of words is as large as those, and effects run in a layer's own pixels: a blur would stop at the
 * box, and a vignette would centre on it. While such a layer has effects it is therefore drawn on the photo's area, or,
 * where the effects give the same there, on the part of it they reach.
 */
export interface ShapeEffectRoom {
  readonly layer: Layer;
  /** The photo's area, or that part of it, in the layer's own pixels. */
  readonly rect: RectShape;
  /** The photo, when the room is only a part of it. */
  readonly partOf: Pick<Document, 'width' | 'height'> | null;
}

/** How many pixels effects reach past what they are given; as many as the photo has when they take all of it. */
export function effectReach(effects: Layer['effects'], { width, height }: Pick<Document, 'width' | 'height'>): number {
  return effectStackSpatialPadPx(effects, { w: width, h: height }) ?? Math.max(width, height);
}

/** Whether a layer needs that room. One as large as the photo has it, wherever it was moved to. */
export function needsEffectRoom(layer: Layer, own: Size, photo: Size): boolean {
  return layer.type === 'raster' && Boolean(layer.vector ?? layer.text) && layer.effects.some((effect) => effect.enabled)
    && (own.w < photo.w || own.h < photo.h);
}

export function shapeEffectRoom(layer: Layer, own: Size, photo: Size, shown: Pick<Document, 'width' | 'height'>, maxTextureSize: number): ShapeEffectRoom | null {
  if (!needsEffectRoom(layer, own, photo)) return null;
  const sized: Layer = { ...layer, sourceSize: { w: own.w, h: own.h } };
  const canvas = canvasInLayerPixels(sized, shown);
  const reached = reachedRect(sized, shown);
  if (reached) return { layer: layerOnPixelRect(sized, reached), rect: reached, partOf: { width: shown.width, height: shown.height } };
  const { width: w, height: h } = shown;
  // A shape drawn much smaller than its pixels would need far more than the photo has; it gets as much as the photo.
  const rect = canvas && canvas.w * canvas.h <= 4 * w * h ? canvas : { x: Math.round((own.w - w) / 2), y: Math.round((own.h - h) / 2), w, h };
  if (rect.w < 1 || rect.h < 1 || rect.w > maxTextureSize || rect.h > maxTextureSize) return null;
  const placed = placedOnPixelRect(sized, rect);
  return placed && { layer: placed, rect, partOf: null };
}

/** What the effects reach on the photo, in the layer's own pixels; null when only the whole photo gives the same picture. */
function reachedRect(layer: Layer, shown: Pick<Document, 'width' | 'height'>): RectShape | null {
  const { offset, size, sourceSize } = layer;
  // Turned, scaled or between two pixels, the layer is read through a filter whose rounding goes by the picture's size.
  const pixelForPixel = !layer.quad && layer.rotation === 0 && size.w === sourceSize.w && size.h === sourceSize.h
    && Number.isInteger(offset.x) && Number.isInteger(offset.y);
  // These also touch the photo where the layer is clear: a legacy mode by rounding, Dissolve by a stray pixel.
  const touchesClear = layer.blendMode === 'dissolve' || getBlendModeDefinition(layer.blendMode).family === 'legacy';
  if (!pixelForPixel || touchesClear || !drawsPartAlike(layer.effects)) return null;
  const reach = effectStackSpatialPadPx(layer.effects, { w: shown.width, h: shown.height });
  const part = reach === null ? null : layerPhotoPart(layer, reach, shown);
  return part && { x: part.x - offset.x, y: shown.height - part.y - part.height - offset.y, w: part.width, h: part.height };
}

/** The mask on the room's area, going on past its own edges as it is there. The caller lets it go. */
export function maskInRoom(gl: WebGL2RenderingContext, pool: FboPool, mask: Texture, { rect }: ShapeEffectRoom): Framebuffer {
  const wide = pool.acquire(rect.w, rect.h);
  try {
    continueMaskPastEdges(gl, mask, wide.texture, -rect.x, -rect.y);
  } catch (error) {
    pool.release(wide);
    throw error;
  }
  return wide;
}
