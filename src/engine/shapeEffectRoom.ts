import { canvasInLayerPixels, placedOnPixelRect } from '@/lib/layer/layerOnPixelRect';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { Size } from '@/model/types';

import type { FboPool } from './gl/fboPool';
import type { Framebuffer } from './gl/framebuffer';
import type { Texture } from './gl/texture';
import { continueMaskPastEdges } from './gl/widenedMask';

/**
 * A shape's layer is as large as the shape, and effects run in a layer's own pixels: a blur would stop at the box, and
 * a vignette would centre on it. While such a layer has effects it is therefore drawn on the photo's area.
 */
export interface ShapeEffectRoom {
  readonly layer: Layer;
  /** The photo's area in the layer's own pixels. */
  readonly rect: RectShape;
}

/** Whether a layer needs that room. One as large as the photo has it, wherever it was moved to. */
export function needsEffectRoom(layer: Layer, own: Size, photo: Size): boolean {
  return layer.type === 'raster' && Boolean(layer.vector) && layer.effects.some((effect) => effect.enabled)
    && (own.w < photo.w || own.h < photo.h);
}

export function shapeEffectRoom(layer: Layer, own: Size, photo: Size, shown: Pick<Document, 'width' | 'height'>, maxTextureSize: number): ShapeEffectRoom | null {
  if (!needsEffectRoom(layer, own, photo)) return null;
  const sized: Layer = { ...layer, sourceSize: { w: own.w, h: own.h } };
  const canvas = canvasInLayerPixels(sized, shown);
  const { width: w, height: h } = shown;
  // A shape drawn much smaller than its pixels would need far more than the photo has; it gets as much as the photo.
  const rect = canvas && canvas.w * canvas.h <= 4 * w * h ? canvas : { x: Math.round((own.w - w) / 2), y: Math.round((own.h - h) / 2), w, h };
  if (rect.w < 1 || rect.h < 1 || rect.w > maxTextureSize || rect.h > maxTextureSize) return null;
  const placed = placedOnPixelRect(sized, rect);
  return placed && { layer: placed, rect };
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
