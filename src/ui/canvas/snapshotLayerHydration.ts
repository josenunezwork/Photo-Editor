import type { Layer } from '@/model/Layer';

/** Minimal resource seam shared by editable Library snapshot hydration. */
export interface SnapshotMaskResourceManager {
  ensureLayerSourceTexture(layer: Layer): unknown;
}

/**
 * Group and adjustment layers can carry masks but have no raster-source upload
 * to create their ResourceManager entry. Allocate that entry before their mask
 * is restored; raster layers already have one from their source upload.
 */
export function ensureSnapshotMaskLayerResource(
  resources: SnapshotMaskResourceManager,
  layer: Layer,
): boolean {
  if (layer.type === 'raster' || !layer.hasMask) return false;
  resources.ensureLayerSourceTexture(layer);
  return true;
}
