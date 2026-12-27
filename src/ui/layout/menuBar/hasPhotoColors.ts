import type { Layer } from '@/model/Layer';

/** Words and drawn shapes, a contact shadow among them, have no photo colors to match. */
export function hasPhotoColors(layer: Layer): boolean {
  return layer.type === 'raster' && !layer.text && !layer.vector;
}
