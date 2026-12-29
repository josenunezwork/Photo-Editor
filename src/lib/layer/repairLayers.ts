import { addAdjustments, type AdjustmentsAdded } from '@/model/AdjustmentArea';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, type Layer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';

import { REPAIR_LAYER_NAMES } from './repairLayerNames';

const NAMES: ReadonlySet<string> = new Set(Object.values(REPAIR_LAYER_NAMES));
const isRepair = (layer: Layer): boolean => layer.type === 'raster' && !layer.text && !layer.vector && NAMES.has(layer.name);

/** What an adjustment over the repairs must not reach: another picture, or the white background Ask lays round the product. */
const isGround = ({ effects, type, visible }: Layer): boolean => visible && (type === 'raster'
  || effects.some(({ enabled, params, type: op }) => op === 'color-fill' && enabled && params.transparent !== true));

/** The highest repair that lies over this photo. Null for what is no photo, or has another picture or a new background between it and the repairs. */
export function repairOver({ layers }: Document, photo: Layer | null | undefined): Layer | null {
  if (photo?.type !== 'raster' || isRepair(photo)) return null;
  let top: Layer | null = null;
  for (const layer of layers.slice(layers.indexOf(photo) + 1)) {
    if (!isRepair(layer)) {
      if (layer.type === 'raster' || isGround(layer)) break;
    } else if (layer.visible) top = layer;
  }
  return top;
}

/**
 * The repair a new adjustment of this photo goes over. A repair keeps the colors its photo had: an adjustment below it
 * would show every mended scratch again. Null where one above it would gray the white under a cut-out photo, or would
 * lie unseen in the hidden group of the repairs: it goes on the photo itself then.
 */
export function topRepairOver(document: Document, photo: Layer | null | undefined): Layer | null {
  const { layers } = document, top = repairOver(document, photo);
  if (!top || layers.slice(0, layers.indexOf(photo!)).some(isGround)) return null;
  return layers.some(({ id, visible }) => id === top.parentId && !visible) ? null : top;
}

/** Adds the adjustments to the layer or, where repairs lie over it, to a new adjustment layer right above them, which becomes the current one. */
export function addAdjustmentsOverRepairs(document: Document, layer: Layer, nodes: readonly AdjustmentNode[], name: string): AdjustmentsAdded {
  const repair = topRepairOver(document, layer);
  if (!repair) return addAdjustments(document, layer.id, nodes);
  const over = createAdjustmentLayer({ name, width: document.width, height: document.height, effects: [], parentId: repair.parentId });
  const layers = [...document.layers];
  layers.splice(insertionIndexAboveClippingRun(layers, repair.id, repair.parentId), 0, over);
  return addAdjustments({ ...document, layers, activeLayerId: over.id }, over.id, nodes);
}
