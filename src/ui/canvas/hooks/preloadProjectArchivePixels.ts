import type { Compositor } from '@/engine/Compositor';
import type { Document as EditorDocument } from '@/model/Document';

const ASYNC_SAVE_PRELOAD_PIXELS = 2_000_000;

export interface PreloadedArchivePixels {
  readonly layers: Map<string, ReturnType<Compositor['readLayerPixelsSrgb']>>;
  readonly masks: Map<string, ReturnType<Compositor['readMaskPixelsSrgb']>>;
}

/**
 * Pre-reads large raster layers and masks sequentially via async PBO + fence before building a project
 * archive, so Save avoids synchronous `gl.readPixels` stalls while keeping at most one layer/mask PBO
 * set resident on the GPU at a time.
 */
export async function preloadProjectArchivePixels(
  compositor: Compositor,
  document: EditorDocument,
  isCurrent?: () => boolean,
): Promise<PreloadedArchivePixels | null> {
  if (document.width * document.height < ASYNC_SAVE_PRELOAD_PIXELS) return null;
  if (typeof compositor.readLayerPixelsSrgbAsync !== 'function' || typeof compositor.readMaskPixelsSrgbAsync !== 'function') {
    return null;
  }
  const layers = new Map<string, ReturnType<Compositor['readLayerPixelsSrgb']>>();
  const masks = new Map<string, ReturnType<Compositor['readMaskPixelsSrgb']>>();
  for (const layer of document.layers) {
    if (isCurrent && !isCurrent()) return null;
    if (layer.type === 'raster') {
      layers.set(layer.id, await compositor.readLayerPixelsSrgbAsync(layer));
    }
    if (isCurrent && !isCurrent()) return null;
    if (layer.hasMask) {
      masks.set(layer.id, await compositor.readMaskPixelsSrgbAsync(layer));
    }
  }
  return { layers, masks };
}
