import { layerSourceSize, type Layer } from '@/model/Layer';
import type { Document } from '@/model/Document';

export class TextureLimitError extends Error {
  override readonly name = 'TextureLimitError';
}

export interface TextureDimensions {
  height: number;
  width: number;
}

export function textureLimitError(
  dimensions: TextureDimensions,
  maxTextureSize: number,
  label = 'Image',
): string | null {
  const maximum = Math.max(1, Math.floor(maxTextureSize));

  if (dimensions.width <= maximum && dimensions.height <= maximum) {
    return null;
  }

  return `${label} is ${dimensions.width.toString()} × ${dimensions.height.toString()} px, above this GPU's ${maximum.toString()} px texture limit.`;
}

export function documentTextureLimitError(document: Document, maxTextureSize: number): string | null {
  const canvasError = textureLimitError(document, maxTextureSize, `Document “${document.name || 'Untitled'}”`);

  if (canvasError) {
    return canvasError;
  }

  for (const layer of document.layers) {
    if (layer.type === 'group' || layer.type === 'adjustment') {
      continue;
    }

    const sourceSize = layerSourceSize(layer);
    const error = textureLimitError(
      { width: sourceSize.w, height: sourceSize.h },
      maxTextureSize,
      `Layer “${layer.name}”`,
    );

    if (error) {
      return error;
    }
  }

  if (document.selection) {
    return textureLimitError(document.selection, maxTextureSize, 'Selection mask');
  }

  return null;
}

export function assertDocumentFitsTextureLimit(document: Document, maxTextureSize: number): void {
  const error = documentTextureLimitError(document, maxTextureSize);

  if (error) {
    throw new TextureLimitError(error);
  }
}

export function assertLayerAssetFitsTextureLimit(
  layer: Pick<Layer, 'name'>,
  dimensions: TextureDimensions,
  maxTextureSize: number,
  kind: 'mask' | 'pixels' = 'pixels',
): void {
  const error = textureLimitError(
    dimensions,
    maxTextureSize,
    kind === 'mask' ? `Mask for “${layer.name}”` : `Pixel asset for “${layer.name}”`,
  );

  if (error) {
    throw new TextureLimitError(error);
  }
}
