import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import type { Point } from '@/model/types';

import type { ResourceManager } from '@/engine/ResourceManager';

export interface OpenedImage {
  bitmap: TexImageSource;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  name: string;
  resized: boolean;
}

export type LayerUploader = (layerId: string, source: TexImageSource) => void;

export interface OpenImageOptions {
  maxTextureSize?: number;
}

export interface ImportedLayer {
  layer: Layer;
  warning: string | null;
}

export function isSupportedImageFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return (
    file.type.startsWith('image/') ||
    name.endsWith('.png') ||
    name.endsWith('.jpg') ||
    name.endsWith('.jpeg') ||
    name.endsWith('.webp')
  );
}

export async function openImageFile(file: File, options: OpenImageOptions = {}): Promise<OpenedImage> {
  const dimensions = await probeImageDimensions(file);
  const target = fitWithinTextureLimit(dimensions.width, dimensions.height, options.maxTextureSize);

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file, {
      colorSpaceConversion: 'none',
      imageOrientation: 'from-image',
      premultiplyAlpha: 'none',
      resizeHeight: target.height,
      resizeQuality: 'high',
      resizeWidth: target.width,
    });

    return {
      bitmap,
      width: bitmap.width,
      height: bitmap.height,
      originalWidth: dimensions.width,
      originalHeight: dimensions.height,
      name: file.name.replace(/\.[^.]+$/, '') || 'Imported image',
      resized: target.resized,
    };
  }

  return loadWithImageElement(file, target);
}

export async function decodeToDocument(
  file: File,
  resources: ResourceManager,
  uploadToLayer: LayerUploader,
  options: OpenImageOptions = {},
) {
  const opened = await openImageFile(file, options);
  const layer = createRasterLayer({
    name: opened.name,
    width: opened.width,
    height: opened.height,
  });
  const document = createDocument({
    name: opened.name,
    width: opened.width,
    height: opened.height,
    layers: [layer],
    activeLayerId: layer.id,
  });

  try {
    resources.disposeAll();
    resources.createLayerTexture(layer.id, opened.width, opened.height);
    uploadToLayer(layer.id, opened.bitmap);
  } finally {
    closeBitmap(opened.bitmap);
  }

  return {
    document,
    warning: opened.resized
      ? imageResizeWarning(opened.name, opened.originalWidth, opened.originalHeight, opened.width, opened.height)
      : null,
  };
}

export async function decodeToLayer(
  file: File,
  resources: ResourceManager,
  uploadToLayer: LayerUploader,
  offset: Point,
  options: OpenImageOptions = {},
): Promise<ImportedLayer> {
  const opened = await openImageFile(file, options);
  const layer = createRasterLayer({
    name: opened.name,
    width: opened.width,
    height: opened.height,
    offset,
  });

  try {
    resources.createLayerTexture(layer.id, opened.width, opened.height);
    uploadToLayer(layer.id, opened.bitmap);
  } finally {
    closeBitmap(opened.bitmap);
  }

  return {
    layer,
    warning: opened.resized
      ? imageResizeWarning(opened.name, opened.originalWidth, opened.originalHeight, opened.width, opened.height)
      : null,
  };
}

function closeBitmap(source: TexImageSource): void {
  if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
    source.close();
  }
}

async function probeImageDimensions(file: File): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(file);

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Unable to decode image "${file.name}".`));
      img.src = url;
    });

    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadWithImageElement(
  file: File,
  target: { width: number; height: number; resized: boolean },
): Promise<OpenedImage> {
  const url = URL.createObjectURL(file);

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Unable to decode image "${file.name}".`));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const context = canvas.getContext('2d', { alpha: true });

    if (!context) {
      throw new Error('Canvas 2D is unavailable for image decode fallback.');
    }

    context.drawImage(image, 0, 0, target.width, target.height);

    return {
      bitmap: canvas,
      width: canvas.width,
      height: canvas.height,
      originalWidth: image.naturalWidth,
      originalHeight: image.naturalHeight,
      name: file.name.replace(/\.[^.]+$/, '') || 'Imported image',
      resized: target.resized,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function fitWithinTextureLimit(
  width: number,
  height: number,
  maxTextureSize: number | undefined,
): { width: number; height: number; resized: boolean } {
  if (!maxTextureSize || width <= maxTextureSize && height <= maxTextureSize) {
    return { width, height, resized: false };
  }

  const scale = Math.min(maxTextureSize / width, maxTextureSize / height);
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
    resized: true,
  };
}

function imageResizeWarning(name: string, originalWidth: number, originalHeight: number, width: number, height: number): string {
  return `${name} was resized from ${originalWidth} x ${originalHeight}px to ${width} x ${height}px to fit the GPU texture limit.`;
}
