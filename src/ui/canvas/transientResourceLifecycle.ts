import type { Layer } from '@/model/Layer';
import type { LayerResourceBridge } from '@/state/editorStore';
import type { TransientLayerResourceRequestV1 } from '@/lib/shell/transientResourcePlane';

export interface InstalledTransientResource {
  readonly layerId: string;
  readonly release: 'layer' | 'mask';
}

/** Release only the exact resources recorded by this installation, in reverse order. */
export function releaseTransientResources(
  bridge: Pick<LayerResourceBridge, 'deleteMask' | 'disposeLayer'>,
  installed: readonly InstalledTransientResource[],
): void {
  for (let index = installed.length - 1; index >= 0; index -= 1) {
    const entry = installed[index]!;
    try {
      if (entry.release === 'mask') bridge.deleteMask(entry.layerId);
      else bridge.disposeLayer(entry.layerId);
    } catch { /* Continue freeing the other owned entries; callers verify actual absence. */ }
  }
}

/** The document/lease planner must admit these entries before this GPU-only lifecycle runs. */
export function installTransientResources(options: Readonly<{
  bridge: Pick<LayerResourceBridge, 'duplicateLayer' | 'createMask' | 'uploadMask' | 'deleteMask' | 'disposeLayer'>;
  resources: readonly TransientLayerResourceRequestV1[];
  findLayer: (id: string) => Layer | undefined;
  resourceAbsent: (id: string) => boolean;
  isCurrent: () => boolean;
}>): readonly InstalledTransientResource[] | null {
  const installed: InstalledTransientResource[] = [];
  const ownedLayers = new Set<string>();
  try {
    for (const resource of options.resources) {
      if (!options.isCurrent()) throw new Error('Transient resource lease changed.');
      const layer = options.findLayer(resource.layerId);
      if (!layer) throw new Error('Transient layer is unavailable.');
      const ownsLayer = ownedLayers.has(resource.layerId);
      // A previously uncommitted id can still name another GPU resource. Never overwrite it.
      if (!ownsLayer && !options.resourceAbsent(resource.layerId)) throw new Error('Transient resource id is occupied.');
      if (resource.kind === 'duplicate-raster' && ownsLayer) throw new Error('Transient raster must precede its mask.');
      // Record responsibility BEFORE allocation: createMask/duplicateLayer can partially allocate then throw.
      installed.push({ layerId: resource.layerId, release: ownsLayer ? 'mask' : 'layer' });
      ownedLayers.add(resource.layerId);
      if (resource.kind === 'duplicate-raster') options.bridge.duplicateLayer(resource.sourceLayerId, layer);
      else {
        options.bridge.createMask(layer, 0);
        options.bridge.uploadMask(resource.layerId, resource.width, resource.height, resource.data);
      }
      if (!options.isCurrent()) throw new Error('Transient resource lease changed.');
    }
    return Object.freeze(installed.map(entry => Object.freeze(entry)));
  } catch {
    releaseTransientResources(options.bridge, installed);
    return null;
  }
}
