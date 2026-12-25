import { quadCorners } from '@/lib/layer/layerQuad';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { LayerSequenceEntry } from '@/model/LayerClipping';

import { effectsHash } from './ops/registry';
import { sharedRimKey } from './layerRim';
import type { ResourceManager } from './ResourceManager';

/** What a backdrop key reads from the renderer besides the document: the layer's textures and its source revision. */
export interface BackdropKeySources {
  readonly resources: Pick<ResourceManager, 'getTexture' | 'getMask'>;
  readonly sourceRevisions: ReadonlyMap<string, number>;
}

export function buildParentById(document: Document): Map<string, string | null> {
  const parentById = new Map<string, string | null>();
  for (const layer of document.layers) {
    parentById.set(layer.id, layer.parentId ?? null);
  }
  return parentById;
}

function describeSingleLayerForBackdrop(layer: Layer, document: Document, sources: BackdropKeySources): string {
  const corners = quadCorners(layer);
  const tex = sources.resources.getTexture(layer.id);
  const mask = layer.hasMask ? sources.resources.getMask(layer.id) : null;
  return [
    layer.id,
    layer.parentId ?? '',
    layer.type,
    layer.visible ? 1 : 0,
    layer.opacity,
    layer.blendMode,
    layer.clipToBelow ? 1 : 0,
    layer.adjustmentScope ?? '',
    layer.adjustmentSelection ?? '',
    layer.hasMask ? 1 : 0,
    layer.maskEnabled ? 1 : 0,
    JSON.stringify(layer.maskProperties ?? null),
    layer.offset.x,
    layer.offset.y,
    layer.size.w,
    layer.size.h,
    layer.rotation,
    corners ? corners.flatMap((corner) => [corner.x, corner.y]).join(',') : '',
    sources.sourceRevisions.get(layer.id) ?? 0,
    tex ? `${tex.width}x${tex.height}@${tex.storageMutationGeneration}` : 'notex',
    mask ? `${mask.width}x${mask.height}@${mask.storageMutationGeneration}` : 'nomask',
    effectsHash(layer.effects.filter((effect) => effect.enabled)),
    layer.styles.length > 0 ? JSON.stringify(layer.styles) : '',
    layer.blendIf ? JSON.stringify(layer.blendIf) : '',
    sharedRimKey(layer, document),
  ].join(':');
}

export function describeLayerTreeForBackdrop(
  layer: Layer,
  document: Document,
  parentById: ReadonlyMap<string, string | null>,
  sources: BackdropKeySources,
): string {
  if (layer.type !== 'group') {
    return describeSingleLayerForBackdrop(layer, document, sources);
  }
  const descendants = document.layers
    .filter((candidate) => candidate.id === layer.id || isGroupDescendant(candidate, layer.id, parentById))
    .map((candidate) => describeSingleLayerForBackdrop(candidate, document, sources));
  return `group(${descendants.join(';')})`;
}

export function describeSequenceEntry(
  entry: LayerSequenceEntry,
  document: Document,
  parentById: ReadonlyMap<string, string | null>,
  sources: BackdropKeySources,
): string {
  if (entry.kind === 'layer') {
    return describeLayerTreeForBackdrop(entry.layer, document, parentById, sources);
  }
  const clippedKeys = entry.clipped.map((clipped) => describeLayerTreeForBackdrop(clipped, document, parentById, sources));
  return `clip(${describeLayerTreeForBackdrop(entry.base, document, parentById, sources)}=>[${clippedKeys.join(',')}])`;
}

export function isGroupDescendant(layer: Layer, groupId: string, parentById: ReadonlyMap<string, string | null>): boolean {
  let parentId = layer.parentId;
  // A cyclic parentId from an untrusted project file would otherwise spin
  // here exactly as it would have with the previous `find` walk.
  const seen = new Set<string>([layer.id]);
  while (parentId !== null) {
    if (parentId === groupId) return true;
    if (seen.has(parentId)) return false;
    seen.add(parentId);
    parentId = parentById.get(parentId) ?? null;
  }
  return false;
}
