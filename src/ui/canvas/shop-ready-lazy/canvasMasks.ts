import { sourceSelectionToDocument } from '@/lib/layer/layerTransform';
import type { ShopReadyMaskCut } from '@/lib/layer/shopReadyPlan';
import type { Layer } from '@/model/Layer';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

export type MaskBridge = Pick<LayerResourceBridge, 'createMask' | 'readMaskPixels' | 'uploadMask' | 'uploadMaskTopDown'>;

/** A mask as it was before the frame cut it, one byte a pixel. */
export interface MaskBefore { readonly layer: Layer; readonly width: number; readonly height: number; readonly bytes: Uint8Array }

export function readCanvasMask(layer: Layer, bridge: MaskBridge): MaskBefore {
  const read = bridge.readMaskPixels?.(layer);
  if (!read) throw new Error(`The mask of “${layer.name}” cannot be read.`);
  const bytes = new Uint8Array(read.width * read.height);
  for (let at = 0; at < bytes.length; at += 1) bytes[at] = read.data[at * 4]!;
  return { layer, width: read.width, height: read.height, bytes };
}

function coverageOf({ bytes }: MaskBefore): Float32Array {
  const coverage = new Float32Array(bytes.length);
  for (let at = 0; at < bytes.length; at += 1) coverage[at] = bytes[at]! / 255;
  return coverage;
}

/** Gives the layer a mask of its own size; a project whose mask has another size does not open again. */
function putCanvasMask(layer: Layer, width: number, height: number, coverage: Float32Array, bridge: MaskBridge): void {
  bridge.createMask(layer, 1);
  (bridge.uploadMaskTopDown ?? bridge.uploadMask)(layer.id, width, height, coverage);
}

export function restoreCanvasMask(mask: MaskBefore, bridge: MaskBridge): void {
  putCanvasMask(mask.layer, mask.width, mask.height, coverageOf(mask), bridge);
}

/** Cuts and turns the mask with the photo; what lies past the photo's old edges is hidden, as after a crop. */
export function cutCanvasMask(mask: MaskBefore, { after, crop }: ShopReadyMaskCut, bridge: MaskBridge): void {
  const size = { w: mask.width, h: mask.height };
  const cut = sourceSelectionToDocument(createSelectionFromNormalizedMask(mask.width, mask.height, coverageOf(mask)),
    { size, sourceSize: size, offset: { x: -crop.x, y: -crop.y }, rotation: crop.angle ?? 0 }, crop);
  putCanvasMask(after, cut.width, cut.height, cut.data, bridge);
}
