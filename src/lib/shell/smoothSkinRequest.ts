import type { Layer } from '@/model/Layer';

/** What a repeat keeps. The spot size is not part of it: it is measured on each photo's own faces. */
export interface SmoothSkinSettings {
  readonly amount: number;
  readonly opacity: number;
}

/** A plain pixel layer (not text, vector, adjustment, or group): what photo-reading filters like Smooth Skin need. */
export function isPhotoLayer<T extends Pick<Layer, 'text' | 'type' | 'vector'>>(layer: T | null | undefined): layer is T {
  return Boolean(layer && layer.type === 'raster' && !layer.text && !layer.vector);
}

export const SELECT_PHOTO_LAYER_REASON = 'Select a photo layer first';

/**
 * Where every way of adding Smooth Skin and the canvas meet: it looks for the skin on the photo first, so it is not
 * added on the spot like other filters. Small, because the store loads it at start-up; the finder loads on first use.
 */
let run: ((settings?: SmoothSkinSettings) => void) | null = null;

export function registerSmoothSkin(next: (settings?: SmoothSkinSettings) => void): () => void {
  run = next;
  return () => { if (run === next) run = null; };
}

export const requestSmoothSkin = (settings?: SmoothSkinSettings): void => { run?.(settings); };
