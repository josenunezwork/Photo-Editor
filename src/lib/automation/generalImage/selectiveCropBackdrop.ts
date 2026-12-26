import { type BackdropSampler, createBackdropSampler, fitBackdropEdges } from '@/lib/marketplace/backdropSampler';
import type { RgbaImage } from '@/lib/marketplace/types';
import type { NormRect, Rgb } from './layerProgramTypes';
import { GENERAL_IMAGE_REMOVAL_GRID } from './operationRemoval';

export type CropExteriorSampler = BackdropSampler;

/** The photo's own background around it, for a crop that goes past its edges; `bounds` and `protectedBoxes` are not background. */
export function createCropBackdropSampler(
  source: RgbaImage,
  bounds: NormRect,
  protectedBoxes: readonly NormRect[],
  fallback: Rgb,
  window: NormRect,
): CropExteriorSampler {
  const excluded = [bounds, ...protectedBoxes].map(box => ({
    left: Math.floor(box.left * source.width / GENERAL_IMAGE_REMOVAL_GRID),
    top: Math.floor(box.top * source.height / GENERAL_IMAGE_REMOVAL_GRID),
    right: Math.ceil(box.right * source.width / GENERAL_IMAGE_REMOVAL_GRID),
    bottom: Math.ceil(box.bottom * source.height / GENERAL_IMAGE_REMOVAL_GRID),
  }));
  return createBackdropSampler(source, fitBackdropEdges(source, excluded, fallback, window), fallback);
}
