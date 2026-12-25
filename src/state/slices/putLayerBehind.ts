import { projectLayerGrouping } from '@/lib/layer/layerGrouping';
import { putBehindRefusal } from '@/lib/shell/putBehindRequest';
import { getLayerAndDescendantIds, updateLayer, type Document } from '@/model/Document';
import { createGroupLayer, findLayerById, type Layer } from '@/model/Layer';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

/** What stands in front, as large as the photo, rows top down, 0 to 1. */
export interface InFrontCoverage { readonly width: number; readonly height: number; readonly data: Float32Array }

interface PutLayerBehindPorts {
  readonly get: () => { readonly document: Document | null; readonly resourceBridge: LayerResourceBridge | null };
  readonly settlePendingStroke: () => void;
  readonly commitDocumentChange: (
    label: string,
    buildNext: (document: Document) => Document,
    resourceDo?: () => void,
    resourceUndo?: () => void,
    backupIds?: string[],
    memoryBytes?: number,
  ) => void;
  readonly admitDocumentGrowthOrWarn: (before: Document, after: Document) => boolean;
}

/** The layer and those clipped to it, which lie directly over it. */
function layerWithItsClips(document: Document, layer: Layer): string[] {
  const siblings = document.layers.filter((other) => other.parentId === layer.parentId);
  const ids = [layer.id];
  for (let at = siblings.indexOf(layer) + 1; siblings[at]?.clipToBelow; at += 1) ids.push(siblings[at]!.id);
  return ids;
}

/** The group an earlier Put Behind made round exactly these layers, so a second thing in front joins its mask. */
function behindGroup(document: Document, layer: Layer, ids: readonly string[]): Layer | null {
  const group = findLayerById(document.layers, layer.parentId);
  if (group?.type !== 'group' || !group.hasMask || !group.maskEnabled || group.maskLinked || group.locked || group.maskProperties) return null;
  const children = document.layers.filter((other) => other.parentId === group.id);
  return children.length === ids.length && children.every((child) => ids.includes(child.id)) ? group : null;
}

/**
 * Lets something in the photo stand in front of a layer. The mask goes on a group round the layer: one on the layer
 * reaches no further than the layer did, and would show it in front again once it is moved, enlarged or turned.
 * One step in History. False when nothing changed.
 */
export function createPutLayerBehind({ admitDocumentGrowthOrWarn, commitDocumentChange, get, settlePendingStroke }: PutLayerBehindPorts) {
  return (layerId: string, inFront: InFrontCoverage): boolean => {
    settlePendingStroke();
    const { document: before, resourceBridge: bridge } = get();
    const layer = findLayerById(before?.layers, layerId);
    if (!before || !layer || !bridge || putBehindRefusal(before, layer)) return false;
    const { data, height, width } = inFront;
    if (width !== before.width || height !== before.height || data.length !== width * height) return false;

    const ids = layerWithItsClips(before, layer);
    const known = behindGroup(before, layer, ids);
    const previous = known ? bridge.readMaskPixels?.(known) ?? null : null;
    const joins = known && previous?.width === width && previous.height === height ? known : null;
    const earlier = joins && previous ? Float32Array.from({ length: data.length }, (_, at) => previous.data[at * 4]! / 255) : null;
    const mask = new Float32Array(data.length);
    for (let at = 0; at < mask.length; at += 1) mask[at] = (1 - data[at]!) * (earlier ? earlier[at]! : 1);

    const group = joins ?? { ...createGroupLayer({ name: `Behind: ${layer.name}`, width, height, parentId: layer.parentId }), hasMask: true, maskEnabled: true, maskLinked: false };
    const inside = new Set(ids.flatMap((id) => [...getLayerAndDescendantIds(before, id)]));
    let layerIndex = -1;
    before.layers.forEach((other, index) => { if (inside.has(other.id)) layerIndex = index; });
    const after: Document = joins
      ? updateLayer(before, group.id, (current) => ({ ...current }))
      : { ...projectLayerGrouping(before, { rootIds: ids, parentId: layer.parentId, layerIndex }, group), activeLayerId: before.activeLayerId };
    if (!admitDocumentGrowthOrWarn(before, after)) return false;

    const live = (): LayerResourceBridge => {
      const current = get().resourceBridge;
      if (!current) throw new Error('The canvas backing store is unavailable for putting a layer behind.');
      return current;
    };
    const upload = (target: LayerResourceBridge, coverage: Float32Array): void => { (target.uploadMaskTopDown ?? target.uploadMask)(group.id, width, height, coverage); };
    commitDocumentChange('Put layer behind', () => after, () => {
      const target = live();
      try {
        if (!joins) target.createMask(group, 1);
        upload(target, mask);
      } catch (error) {
        if (earlier) upload(target, earlier); else target.disposeLayer(group.id);
        throw error;
      }
    }, () => {
      if (earlier) upload(live(), earlier); else live().disposeLayer(group.id);
    }, undefined, mask.byteLength + (earlier?.byteLength ?? 0));
    return get().document !== before;
  };
}
