import type { Compositor } from '@/engine/Compositor';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { unpackDeepHalfPixelsFromRgba8 } from '@/lib/library/deepHalfPixelPack';
import type { ProjectDocumentSnapshotHeader } from '@/lib/library/projectDocuments';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';

/** Minimal resource seam shared by editable Library snapshot hydration. */
export interface SnapshotMaskResourceManager {
  ensureLayerSourceTexture(layer: Layer): unknown;
}

export interface UploadSnapshotLayersResult {
  /** Snapshot declared 16-bit depth, but this device/compositor edits in 8-bit. */
  readonly deviceEditsIn8Bit: boolean;
  /** Number of 16-bit raster layers whose deep resource was missing or corrupt and fell back to 8-bit. */
  readonly unusableDepthLayers: number;
  /** True when at least one raster layer uploaded 16-bit half-float pixels. */
  readonly uploadedDeepLayers: boolean;
}

/**
 * Strips `bitDepth: 16` when no 16-bit pixels could be uploaded (8-bit device or every deep resource
 * failed to decode/unpack), so the editor never claims 16-bit on 8-bit textures.
 */
export function hydratedSnapshotDocument(document: Document, result: UploadSnapshotLayersResult): Document {
  if (document.bitDepth !== 16) return document;
  if (result.deviceEditsIn8Bit || (result.unusableDepthLayers > 0 && !result.uploadedDeepLayers)) {
    const { bitDepth: _dropped, ...eightBit } = document;
    return eightBit;
  }
  return document;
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

/**
 * Uploads one Library snapshot's layers under the remapped document's ids, serially: a large layered document keeps
 * only one tile-assembled RGBA buffer live. `onCreated` names each resource as it lands, so a caller can free a
 * partial upload.
 */
export async function uploadSnapshotLayers(
  compositor: Pick<Compositor, 'resources' | 'uploadPixelsToLayer'> & Partial<Pick<Compositor, 'caps' | 'uploadDeepPixelsToLayer'>>,
  header: Pick<ProjectDocumentSnapshotHeader, 'layerSourceResourceIds' | 'layerDeepResourceIds' | 'layerMaskResourceIds'>,
  runtime: { readonly document: Document; readonly sourceLayerIdByRuntimeId: ReadonlyMap<string, string> },
  readResource: (resourceId: string) => Promise<PixelBuffer | null>,
  pixels: {
    readonly assertSize: (pixels: PixelBuffer, width: number, height: number, label: string) => void;
    readonly toMask: (pixels: Uint8Array, width: number, height: number) => Float32Array;
  },
  onCreated: (layerId: string) => void,
): Promise<UploadSnapshotLayersResult> {
  let deviceEditsIn8Bit = runtime.document.bitDepth === 16 && !compositor.caps?.colorBufferFloat;
  let unusableDepthLayers = 0;
  let uploadedDeepLayers = false;
  for (const layer of runtime.document.layers) {
    const sourceLayerId = runtime.sourceLayerIdByRuntimeId.get(layer.id);
    const sourceSize = layerSourceSize(layer);
    if (layer.type === 'raster') {
      const sourceResourceId = sourceLayerId ? header.layerSourceResourceIds.get(sourceLayerId) : undefined;
      if (!sourceResourceId) {
        throw new Error(`Library snapshot is corrupt: raster layer “${layer.name}” has no source resource.`);
      }
      const source = await readResource(sourceResourceId);
      if (!source) {
        throw new Error(`Library snapshot is corrupt: source pixels for “${layer.name}” are unavailable.`);
      }
      pixels.assertSize(source, sourceSize.w, sourceSize.h, `source for “${layer.name}”`);
      compositor.uploadPixelsToLayer(layer.id, source.width, source.height, source.data);
      onCreated(layer.id);
      const deepResourceId = sourceLayerId ? header.layerDeepResourceIds?.get(sourceLayerId) : undefined;
      if (deepResourceId) {
        if (!compositor.caps?.colorBufferFloat || !compositor.uploadDeepPixelsToLayer) {
          deviceEditsIn8Bit = true;
        } else {
          const deepBuffer = await readResource(deepResourceId);
          const deep = deepBuffer ? unpackDeepHalfPixelsFromRgba8(deepBuffer, sourceSize.w, sourceSize.h) : null;
          if (deep) {
            compositor.uploadDeepPixelsToLayer(layer.id, deep);
            uploadedDeepLayers = true;
          } else {
            unusableDepthLayers += 1;
          }
        }
      }
    } else if (ensureSnapshotMaskLayerResource(compositor.resources, layer)) {
      // Masks belong to every layer kind, but groups and adjustments have
      // no raster source upload to allocate their ResourceManager entry.
      // Allocate the backing source texture before upload, exactly as
      // tiled crash recovery does for a mask-only layer.
      onCreated(layer.id);
    }

    if (!layer.hasMask) continue;
    const maskResourceId = sourceLayerId ? header.layerMaskResourceIds.get(sourceLayerId) : undefined;
    const mask = maskResourceId ? await readResource(maskResourceId) : null;
    if (!mask) {
      throw new Error(`Library snapshot is corrupt: layer mask for “${layer.name}” is unavailable.`);
    }
    pixels.assertSize(mask, sourceSize.w, sourceSize.h, `mask for “${layer.name}”`);
    compositor.resources.uploadMaskDataTopDown(layer.id, mask.width, mask.height, pixels.toMask(mask.data, mask.width, mask.height));
  }
  return { deviceEditsIn8Bit, unusableDepthLayers, uploadedDeepLayers };
}
