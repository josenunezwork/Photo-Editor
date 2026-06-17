import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import type { ResourceManager } from '@/engine/ResourceManager';

export interface OpenedImage {
  bitmap: TexImageSource;
  width: number;
  height: number;
  name: string;
}

export type LayerUploader = (layerId: string, source: TexImageSource) => void;

export async function openImageFile(file: File): Promise<OpenedImage> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file, {
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    });

    return {
      bitmap,
      width: bitmap.width,
      height: bitmap.height,
      name: file.name.replace(/\.[^.]+$/, '') || 'Imported image',
    };
  }

  return loadWithImageElement(file);
}

export async function decodeToDocument(
  file: File,
  resources: ResourceManager,
  uploadToLayer: LayerUploader,
) {
  const opened = await openImageFile(file);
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

  resources.createLayerTexture(layer.id, opened.width, opened.height);
  uploadToLayer(layer.id, opened.bitmap);
  closeBitmap(opened.bitmap);

  return document;
}

function closeBitmap(source: TexImageSource): void {
  if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
    source.close();
  }
}

async function loadWithImageElement(file: File): Promise<OpenedImage> {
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
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d', { alpha: true });

    if (!context) {
      throw new Error('Canvas 2D is unavailable for image decode fallback.');
    }

    context.drawImage(image, 0, 0);

    return {
      bitmap: canvas,
      width: canvas.width,
      height: canvas.height,
      name: file.name.replace(/\.[^.]+$/, '') || 'Imported image',
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
