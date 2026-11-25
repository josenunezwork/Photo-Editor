import { prepareGeneralImageSinglePanePixels } from '@/lib/automation/generalImage/glassPaneMask';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';

/** Narrows the already permitted region before either adapter can send it. */
export function prepareSinglePaneImageMask(mask: GeneralImagePixels | null): GeneralImagePixels | null {
  if (!mask) return null;
  const rgba = prepareGeneralImageSinglePanePixels(mask);
  return rgba ? encodeGeneralImagePixels(mask.width, mask.height, rgba) : null;
}
