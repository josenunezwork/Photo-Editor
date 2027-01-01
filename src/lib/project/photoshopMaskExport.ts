import type { LayerMaskData, PixelData } from 'ag-psd';

import type { Layer } from '@/model/Layer';

export function hasNonDefaultMaskProperties(maskProperties: Layer['maskProperties']): boolean {
  if (!maskProperties) {
    return false;
  }

  if (maskProperties.inverted === true) {
    return true;
  }

  if (typeof maskProperties.feather === 'number' && Number.isFinite(maskProperties.feather) && maskProperties.feather > 1e-6) {
    return true;
  }

  if (typeof maskProperties.density === 'number' && Number.isFinite(maskProperties.density) && maskProperties.density < 1 - 1e-6) {
    return true;
  }

  const offset = maskProperties.offset;
  return Boolean(
    offset
    && (
      (Number.isFinite(offset.x) && Math.abs(offset.x) > 1e-6)
      || (Number.isFinite(offset.y) && Math.abs(offset.y) > 1e-6)
    ),
  );
}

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
