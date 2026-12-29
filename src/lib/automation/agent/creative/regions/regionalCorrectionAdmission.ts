import type { Document } from '@/model/Document';
import { isDefaultBlendIf, type Layer } from '@/model/Layer';
import { CREATIVE_MAX_SOURCE_PIXELS_V1, CREATIVE_STREAMED_SOURCE_PIXELS_V1 } from './regionalPreservationBudget';

/**
 * The source-pixel bound is a parameter, not a constant, because the entry points below do not retain
 * remotely the same thing. Each caller passes the cap its own measured path bought; nothing here
 * raises a bound for a caller that did not ask for it.
 */
function eligibleGrid(document: Document, maximumPixels: number): boolean {
  return [document.width, document.height].every(value => Number.isSafeInteger(value) && value > 0)
    && document.width * document.height <= maximumPixels && document.selection === null;
}

function pristineSourceShape(document: Document, maximumPixels: number): boolean {
  try {
    return eligibleGrid(document, maximumPixels) && document.layers.length === 1
      && eligibleRaster(document.layers[0]!, document, false) && document.layers[0]!.effects.length === 0;
  } catch { return false; }
}

function eligibleRaster(layer: Layer, document: Document, masked: boolean): boolean {
  return layer.type === 'raster' && layer.visible && !layer.locked && layer.opacity === 1 && layer.blendMode === 'normal'
    && layer.parentId === null && !layer.clipToBelow && !layer.quad && !layer.smartObject && isDefaultBlendIf(layer.blendIf)
    && layer.offset.x === 0 && layer.offset.y === 0 && layer.rotation === 0
    && layer.size.w === document.width && layer.size.h === document.height
    && layer.sourceSize.w === document.width && layer.sourceSize.h === document.height
    && layer.styles.length === 0 && layer.hasMask === masked && (!masked || (layer.maskEnabled && layer.maskLinked));
}

/**
 * Cheap shape refusal BEFORE the host allocates its native alpha readback. Its callers all retain a
 * full-resolution frame, so this entry keeps the unchanged `CREATIVE_MAX_SOURCE_PIXELS_V1` bound.
 */
export function creativeInitialSourceShapeIsEligibleV1(document: Document): boolean {
  return pristineSourceShape(document, CREATIVE_MAX_SOURCE_PIXELS_V1);
}

/**
 * The same pristine shape, admitted to the streamed whole-photo source-pixel tier
 * (`CREATIVE_STREAMED_SOURCE_PIXELS_V1`). Only a caller that never holds a full-resolution carrier may
 * use it: today that is the owned-graph compiler's whole-photo streamed path, whose proof leases
 * bounded tiles. Splitting the bound rather than raising it is deliberate — a pristine raster above
 * 3 MP must be recognised as the pristine S0-shaped source it is instead of being reconstructed from
 * an already-edited `S2` topology, while every full-frame caller keeps refusing at 3 MP.
 */
export function creativeStreamedSourceShapeIsEligibleV1(document: Document, maximumPixels = CREATIVE_STREAMED_SOURCE_PIXELS_V1): boolean {
  return pristineSourceShape(document, maximumPixels);
}
