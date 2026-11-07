import type { Layer as PsdLayer, LevelsAdjustmentChannel } from 'ag-psd';

import { createAdjustmentNode, defaultLevelsMap } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

export const photoshopAdjustmentImportCopy = {
  rejected: (reason: string) => `Editable Levels could not be imported because ${reason}.`,
  fillDiscarded: (fill: number) => Number.isFinite(fill)
    ? `Photoshop Fill ${(fill * 100).toFixed(2)}% was not imported.`
    : 'Photoshop Fill is invalid and was not imported.',
};

type LevelsImport = { node: AdjustmentNode; reason?: never } | { node?: never; reason: string };

function identityChannel(channel: LevelsAdjustmentChannel | undefined): boolean {
  return !!channel && channel.shadowInput === 0 && channel.highlightInput === 255
    && channel.shadowOutput === 0 && channel.highlightOutput === 255 && channel.midtoneInput === 1;
}

function openRange(range: unknown): boolean {
  return Array.isArray(range) && range.length === 4 && range[0] === 0 && range[1] === 0 && range[2] === 255 && range[3] === 255;
}

export function importPhotoshopLevels(source: PsdLayer, colorMode: number, bitDepth: number): LevelsImport {
  const adjustment = source.adjustment;
  if (!adjustment || adjustment.type !== 'levels') return { reason: 'the adjustment is not Levels' };
  if (colorMode !== 3 || bitDepth !== 8) return { reason: 'only RGB 8-bit documents are supported' };
  if (source.clipping === true) return { reason: 'clipped Levels require additional compatibility support' };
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
  if (mask && (mask.defaultColor !== 255 || mask.top !== 0 || mask.left !== 0 || mask.bottom !== 0 || mask.right !== 0
    || mask.imageData || mask.canvas || mask.fromVectorData || mask.userMaskDensity !== undefined
    || mask.userMaskFeather !== undefined || mask.vectorMaskDensity !== undefined || mask.vectorMaskFeather !== undefined)) {
    return { reason: 'the mask is not an implicit white zero-bound mask' };
  }
  if (!identityChannel(adjustment.red) || !identityChannel(adjustment.green) || !identityChannel(adjustment.blue)) {
    return { reason: 'individual color channels are not identity' };
  }
  const rgb = adjustment.rgb;
  if (!rgb || ![rgb.shadowInput, rgb.highlightInput, rgb.shadowOutput, rgb.highlightOutput, rgb.midtoneInput].every(Number.isFinite)
    || rgb.shadowInput < 0 || rgb.highlightInput > 255 || rgb.shadowInput >= rgb.highlightInput
    || rgb.shadowOutput < 0 || rgb.highlightOutput > 255 || rgb.shadowOutput > rgb.highlightOutput
    || rgb.midtoneInput < 0.1 || rgb.midtoneInput > 10) {
    return { reason: 'the composite Levels values are outside the supported range' };
  }
  const levels = defaultLevelsMap();
  levels.value = {
    ...levels.value,
    lowInput: rgb.shadowInput / 255,
    highInput: rgb.highlightInput / 255,
    gamma: rgb.midtoneInput,
    lowOutput: rgb.shadowOutput / 255,
    highOutput: rgb.highlightOutput / 255,
  };
  const node = createAdjustmentNode('levels');
  node.params = { ...node.params, levels, space: 'perceptual' };
  return { node };
}
