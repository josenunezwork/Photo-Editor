import { layerSourceSize, type Layer } from '@/model/Layer';

import { noteTextureBox, textureBox } from './carriedPixelBox';
import type { RegionRect } from './compositeDirtyRegion';
import type { Texture } from './gl/texture';
import type { ResourceManager } from './ResourceManager';

export interface KnownPixelBounds { texture: Texture; revision: number; generation: number; box: RegionRect | null }

export interface LayerPixelBoxHost {
  readonly resources: Pick<ResourceManager, 'isLayerResourcePaged' | 'getTexture'>;
  readonly known: Map<string, KnownPixelBounds>;
  /** Disposed, or without its graphics context. */
  gone(): boolean;
  sourceRevision(id: string): number;
  /** The box in rows from the bottom up, as (min x, min y, max x, max y); undefined when the graphics card refused. */
  measure(texture: Texture): readonly [number, number, number, number] | null | undefined;
}

/** Whether {@link readLayerPixelBox} answers without asking the graphics card, which makes the page wait for it. */
export function layerPixelBoxIsKnown(host: LayerPixelBoxHost, layer: Layer): boolean {
  if (layer.type !== 'raster' || host.gone() || host.resources.isLayerResourcePaged(layer.id)) return true;
  const known = host.known.get(layer.id), texture = host.resources.getTexture(layer.id), { w, h } = layerSourceSize(layer);
  if (!texture || texture.width !== w || texture.height !== h) return true;
  return textureBox(texture) !== undefined
    || known?.texture === texture && known.revision === host.sourceRevision(layer.id) && known.generation === texture.storageMutationGeneration;
}

/**
 * The box of a raster layer's pixels with any opacity, in top-left source pixels, or null when it is empty or was
 * never measured. Measured on first ask and kept until the layer's pixels change. A layer put aside with its tab
 * answers with its last box: the options row and the canvas marks ask while they draw, where a throw ends the editor.
 */
export function readLayerPixelBox(host: LayerPixelBoxHost, layer: Layer): RegionRect | null {
  if (layer.type !== 'raster') return null;
  const revision = host.sourceRevision(layer.id), known = host.known.get(layer.id);
  if (host.resources.isLayerResourcePaged(layer.id)) return known?.revision === revision ? known.box : null;
  const texture = host.resources.getTexture(layer.id);
  const { w, h } = layerSourceSize(layer);
  if (!texture || texture.width !== w || texture.height !== h) return null;
  if (known?.texture === texture && known.revision === revision && known.generation === texture.storageMutationGeneration) return known.box;
  const carried = textureBox(texture);
  if (carried) {
    host.known.set(layer.id, { texture, revision, generation: texture.storageMutationGeneration, box: carried });
    return carried;
  }
  const read = host.gone() ? undefined : host.measure(texture);
  if (read === undefined) return null;
  // Texture rows run bottom up.
  const box = read && read[2] <= w && read[3] <= h
    ? { x: read[0], y: h - read[3], w: read[2] - read[0], h: read[3] - read[1] } : null;
  host.known.set(layer.id, { texture, revision, generation: texture.storageMutationGeneration, box });
  noteTextureBox(texture, box, () => host.sourceRevision(layer.id));
  return box;
}
