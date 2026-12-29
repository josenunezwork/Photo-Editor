import type { LayerMaskData, PixelData } from 'ag-psd';

import type { Layer } from '@/model/Layer';

import { hasNonDefaultMaskProperties } from './photoshopShownLayers';

/** The mask of `layer`, a layer or a group, as Photoshop stores it. Beyond its pixels everything shows, as it does here. */
export function photoshopMask({ maskEnabled, maskProperties }: Pick<Layer, 'maskEnabled' | 'maskProperties'>, imageData: PixelData, left: number, top: number): LayerMaskData {
  const density = maskProperties?.density ?? 1;
  return {
    defaultColor: 255, disabled: !maskEnabled, fromVectorData: false, imageData, left, positionRelativeToLayer: false, top,
    ...(density < 1 ? { userMaskDensity: density } : {}),
  };
}

/** Density is the one setting of a mask that is written. */
export const losesMaskSettings = ({ maskProperties }: Pick<Layer, 'maskProperties'>): boolean =>
  hasNonDefaultMaskProperties(maskProperties && { ...maskProperties, density: 1 });
