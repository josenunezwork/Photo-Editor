import type { Document } from '@/model/Document';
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

/** Smooth Skin finds the photo's own layer, so any will do, whichever is chosen. */
export const hasPhotoLayer = (document: Pick<Document, 'layers'> | null | undefined): boolean => document?.layers.some(isPhotoLayer) ?? false;

export const NO_PHOTO_LAYER_REASON = 'There is no photo layer here';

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
