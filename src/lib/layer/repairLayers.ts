import { addAdjustments, type AdjustmentsAdded } from '@/model/AdjustmentArea';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, type Layer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';

/** The layers that lie over a photo and hold repaired pieces of it, by the names the app gives them. */
export const REPAIR_LAYER_NAMES = {
  dust: 'Dust and specks', lines: 'Scratches and folds', faintLines: 'Faint lines', torn: 'Torn corner', stainEdges: 'Stain Edges', removal: 'Mark Removal',
} as const;

const NAMES: ReadonlySet<string> = new Set(Object.values(REPAIR_LAYER_NAMES));
const isRepair = (layer: Layer): boolean => layer.type === 'raster' && !layer.text && !layer.vector && NAMES.has(layer.name);

/**
 * The highest repair that lies over this photo. A repair keeps the colors its photo had: an adjustment below it would
 * show every mended scratch again. Null for what is no photo, or has another picture between it and the repairs.
 */
export function topRepairOver({ layers }: Document, photo: Layer | null | undefined): Layer | null {
  if (photo?.type !== 'raster' || isRepair(photo)) return null;
  let top: Layer | null = null;
  for (const layer of layers.slice(layers.indexOf(photo) + 1)) {
    if (layer.type !== 'raster') continue;
    if (!isRepair(layer)) break;
    if (layer.visible) top = layer;
  }
  return top;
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
