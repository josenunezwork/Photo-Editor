import type { Layer as PsdLayer } from 'ag-psd';

import { photoshopAdjustmentEffects, type AdjustmentEffects } from './photoshopAdjustments';

export const photoshopAdjustmentImportCopy = {
  rejected: (reason: string) => `The adjustment could not be imported because ${reason}.`,
  opacityWorkedIn: 'Photoshop mixes see-through adjustments differently, so the opacity was worked into this one. It looks the same, and its opacity is now 100%.',
  softMask: 'Photoshop mixes differently where a mask is half see-through, so this adjustment can look different there.',
  fillDiscarded: (fill: number) => Number.isFinite(fill)
    ? `Photoshop Fill ${(fill * 100).toFixed(2)}% was not imported.`
    : 'Photoshop Fill is invalid and was not imported.',
};

function openRange(range: unknown): boolean {
  return Array.isArray(range) && range.length === 4 && range[0] === 0 && range[1] === 0 && range[2] === 255 && range[3] === 255;
}

/**
 * Null when the layer is no adjustment, or one of a kind that has no counterpart here. `hasClippingBase`: what a clipped layer
 * is clipped to comes in as pixels or a group; without it the adjustment would change everything below instead.
 */
export function importPhotoshopAdjustment(source: PsdLayer, colorMode: number, bitDepth: number, hasClippingBase: boolean): AdjustmentEffects | null {
  const opacity = Number.isFinite(source.opacity) ? Math.min(1, Math.max(0, source.opacity!)) : 1;
  const made = source.adjustment ? photoshopAdjustmentEffects(source.adjustment, opacity) : null;
  if (!made) return null;
  if (colorMode !== 3 || bitDepth !== 8) return { reason: 'only RGB 8-bit documents are supported' };
  if (source.clipping === true && !hasClippingBase) return { reason: 'the layer it is clipped to was left out' };
  if (source.blendMode !== undefined && source.blendMode !== 'normal') return { reason: 'the blend mode is not Normal' };
  if (source.opacity !== undefined && (!Number.isFinite(source.opacity) || source.opacity < 0 || source.opacity > 1)) {
    return { reason: 'the layer opacity is invalid' };
  }
  if (source.fillOpacity !== undefined && source.fillOpacity !== 1) return { reason: 'Fill is not 100%' };
  if (source.realMask || source.vectorMask || source.vectorFill || source.vectorStroke || source.vectorOrigination
    || source.placedLayer || source.text || source.effects || source.filterMask || source.filterEffectsMasks
    || source.userMask || source.patterns || source.artboard || source.pixelSource) {
    return { reason: 'the layer has unsupported masks, effects, or mixed features' };
  }
  if (source.knockout || source.blendInteriorElements || source.blendClippendElements === false
    || source.layerMaskAsGlobalMask || source.transparencyShapesLayer === false
    || (source.channelBlendingRestrictions && source.channelBlendingRestrictions.length > 0)) {
    return { reason: 'the layer uses advanced blending' };
  }
  const ranges = source.blendingRanges;
  if (ranges && (!openRange(ranges.compositeGrayBlendSource) || !openRange(ranges.compositeGraphBlendDestinationRange)
    || !Array.isArray(ranges.ranges) || !ranges.ranges.every((band) => band && openRange(band.sourceRange) && openRange(band.destRange)))) {
    return { reason: 'the layer uses Blend If ranges' };
  }
  const mask = source.mask;
  if (mask && (mask.fromVectorData || (mask.userMaskDensity ?? 1) !== 1 || (mask.userMaskFeather ?? 0) !== 0
    || (mask.vectorMaskDensity ?? 1) !== 1 || (mask.vectorMaskFeather ?? 0) !== 0)) {
    return { reason: 'the mask uses density, feather or a path' };
  }
  return made;
}
