import type { Document } from '@/model/Document';
import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { layerSourceSize } from '@/model/Layer';
import { getOpDefinition } from './ops/registry';

const PIXEL_PARAMS: Partial<Record<AdjustmentNode['type'], readonly string[]>> = {
  'gaussian-blur': ['stdDevX', 'stdDevY'],
  'unsharp-mask': ['stdDev'],
  sharpen: ['stdDev'],
  'film-grain': ['size'],
  glow: ['radius'],
  'shadows-highlights': ['radius'],
  'box-blur': ['radiusX', 'radiusY'],
  'motion-blur': ['distance'],
  pixelize: ['sizeX', 'sizeY'],
  'high-pass': ['radius'],
  clarity: ['radius'],
  spread: ['radiusX', 'radiusY'],
  halftone: ['dotSize'],
  'oil-paint': ['radius'],
  scanlines: ['lineSize', 'rgbOffset'],
  waves: ['wavelength', 'amplitude'],
  ripple: ['wavelength', 'amplitude'],
  'tilt-shift': ['blur'],
};

export const ASK_STARTER_THUMBNAIL_CSS_PX = 160;

/** The preview grid tracks physical display pixels, up to the original image and device limit. */
export function askDraftPreviewScale(document: Pick<Document, 'width' | 'height'>, viewport: Viewport, canvas: CanvasSize, maxTextureSize: number): number {
  const requested = Math.max(0, viewport.zoom * canvas.dpr);
  return Math.min(1, Math.max(1 / Math.min(document.width, document.height), requested), maxTextureSize / Math.max(document.width, document.height));
}

/**
 * Thumbnail scale for Ask starting points: fits the longest document edge into
 * `longEdge` device pixels without upscaling small images or exceeding the GL limit.
 */
export function askStarterThumbnailScale(
  document: Pick<Document, 'width' | 'height'>,
  longEdge: number,
  maxTextureSize: number,
): number {
  const longest = Math.max(1, document.width, document.height);
  const shortest = Math.max(1, Math.min(document.width, document.height));
  const safeEdge = Number.isFinite(longEdge) && longEdge > 0 ? longEdge : ASK_STARTER_THUMBNAIL_CSS_PX;
  return Math.min(1, Math.max(1 / shortest, safeEdge / longest), maxTextureSize / longest);
}

export function scaleAskDraftDocument(document: Document, scale: number): Document {
  const width = Math.max(1, Math.round(document.width * scale));
  const height = Math.max(1, Math.round(document.height * scale));
  const selection = document.selection;
  let scaledSelection = null;
  if (selection) {
    const data = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      const sourceY = Math.min(selection.height - 1, Math.floor((y + 0.5) * selection.height / height));
      for (let x = 0; x < width; x += 1) {
        const sourceX = Math.min(selection.width - 1, Math.floor((x + 0.5) * selection.width / width));
        data[y * width + x] = selection.data[sourceY * selection.width + sourceX] ?? 0;
      }
    }
    scaledSelection = { ...selection, id: `${selection.id}:${width}:${height}`, width, height, data,
      bounds: selection.bounds ? { x: selection.bounds.x * scale, y: selection.bounds.y * scale, w: selection.bounds.w * scale, h: selection.bounds.h * scale } : null,
      feather: selection.feather * scale };
  }
  return {
    ...document, width, height, selection: scaledSelection,
    layers: document.layers.map(layer => ({
      ...layer,
      offset: { x: layer.offset.x * scale, y: layer.offset.y * scale },
      sourceSize: { w: Math.max(1, Math.round(layerSourceSize(layer).w * scale)), h: Math.max(1, Math.round(layerSourceSize(layer).h * scale)) },
      size: { w: layer.size.w * scale, h: layer.size.h * scale },
      ...(layer.quad ? { quad: { corners: layer.quad.corners.map(point => ({ x: point.x * scale, y: point.y * scale })) as unknown as typeof layer.quad.corners } } : {}),
      effects: layer.effects.map(effect => {
        const params = { ...effect.params };
        for (const key of PIXEL_PARAMS[effect.type] ?? []) {
          const value = params[key] ?? getOpDefinition(effect.type).params.find(spec => spec.name === key)?.defaultValue;
          if (typeof value === 'number') params[key] = value * scale;
        }
        return { ...effect, params };
      }),
      styles: layer.styles.map(style => {
        const params = { ...style.params };
        for (const key of ['size', 'distance', 'width']) if (typeof params[key] === 'number') params[key] *= scale;
        return { ...style, params };
      }),
    })),
  };
}
