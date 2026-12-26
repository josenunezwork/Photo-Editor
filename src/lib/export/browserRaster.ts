import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

import { EXPORT_DELIVERY_COPY } from './exportDeliveryCopy';
import type { PixelBuffer } from './exportFormats';
import { MAX_WEBP_DIMENSION } from './resolution';

export interface ReadBrowserRasterOptions {
  readonly colorSpaceConversion?: ColorSpaceConversion;
  readonly maxEdge?: number;
  readonly premultiplyAlpha?: PremultiplyAlpha;
}

export function assertWebpSize({ width, height }: PixelBuffer): void {
  if (Math.max(width, height) > MAX_WEBP_DIMENSION) throw new Error(EXPORT_DELIVERY_COPY.webpTooLarge);
}

/**
 * Probe whether the browser can encode AVIF from a canvas. Canvases silently
 * fall back to PNG for unsupported MIME types, so we encode a 1x1 canvas and
 * inspect the returned blob's type rather than trusting the requested MIME.
 */
export async function canvasWritesAvif(): Promise<boolean> {
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(1, 1);
      const context = canvas.getContext('2d');

      if (!context) {
        return false;
      }

      const blob = await canvas.convertToBlob({ type: 'image/avif' });
      return blob.type === 'image/avif';
    }

    if (typeof document === 'undefined') {
      return false;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');

    if (!context) {
      return false;
    }

    return await new Promise<boolean>((resolve) => {
      canvas.toBlob(
        (blob) => resolve(blob?.type === 'image/avif'),
        'image/avif',
      );
    });
  } catch {
    return false;
  }
}

export async function encodeBrowserRaster(
  { data, width, height }: PixelBuffer,
  mimeType: string,
  quality: number | undefined,
  alpha: boolean,
): Promise<Blob> {
  // The browser would write a cropped picture and report success.
  if (mimeType === 'image/webp') assertWebpSize({ data, width, height });
  // putImageData consumes the bytes synchronously. A clamped view of an ordinary
  // buffer preserves the same RGBA bytes without allocating another full raster.
  const imageBytes = data.buffer instanceof ArrayBuffer
    ? new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8ClampedArray(data);
  const imageData = new ImageData(imageBytes, width, height);

  if (typeof OffscreenCanvas !== 'undefined') {
    const source = new OffscreenCanvas(width, height);
    const sourceContext = source.getContext('2d', { alpha });

    if (!sourceContext) {
      throw new Error('Unable to encode image: 2D canvas context is unavailable.');
    }

    sourceContext.putImageData(imageData, 0, 0);

    return source.convertToBlob({ type: mimeType, quality });
  }

  const source = document.createElement('canvas');
  source.width = width;
  source.height = height;
  const sourceContext = source.getContext('2d', { alpha });

  if (!sourceContext) {
    throw new Error('Unable to encode image: 2D canvas context is unavailable.');
  }

  sourceContext.putImageData(imageData, 0, 0);

  return new Promise<Blob>((resolve, reject) => {
    source.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('The browser could not encode the image.'));
        }
      },
      mimeType,
      quality,
    );
  });
}

export async function readBrowserRaster(blob: Blob, options?: ReadBrowserRasterOptions): Promise<ImageData> {
  const bitmapOptions: ImageBitmapOptions = {
    colorSpaceConversion: options?.colorSpaceConversion ?? 'none',
    imageOrientation: 'from-image',
    ...(options?.premultiplyAlpha !== undefined ? { premultiplyAlpha: options.premultiplyAlpha } : {}),
  };
  const source = typeof createImageBitmap === 'function'
    ? await createImageBitmap(blob, bitmapOptions)
    : await loadImageElement(blob);

  try {
    const sourceWidth = getImageSourceWidth(source);
    const sourceHeight = getImageSourceHeight(source);
    const longest = Math.max(sourceWidth, sourceHeight);
    const maxEdge = options?.maxEdge;
    const scale = maxEdge && maxEdge > 0 && longest > maxEdge ? maxEdge / longest : 1;
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    checkedRgba8BufferByteLength(width, height, 'Decoded image');

    let context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      context = canvas.getContext('2d', { alpha: true });
    } else if (typeof OffscreenCanvas !== 'undefined') {
      context = new OffscreenCanvas(width, height).getContext('2d', { alpha: true });
    }

    if (!context) {
      throw new Error('Unable to decode image data: 2D canvas context is unavailable.');
    }

    if (maxEdge && maxEdge > 0) {
      context.imageSmoothingQuality = 'high';
      context.drawImage(source, 0, 0, width, height);
    } else {
      context.drawImage(source, 0, 0);
    }
    return context.getImageData(0, 0, width, height);
  } finally {
    if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
      source.close();
    } else if ('close' in source && typeof source.close === 'function') {
      source.close();
    }
  }
}

function getImageSourceWidth(source: CanvasImageSource): number {
  if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    return source.naturalWidth;
  }

  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    return source.videoWidth;
  }

  if ('width' in source && typeof source.width === 'number') {
    return source.width;
  }

  throw new Error('Unable to determine image width.');
}

function getImageSourceHeight(source: CanvasImageSource): number {
  if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    return source.naturalHeight;
  }

  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    return source.videoHeight;
  }

  if ('height' in source && typeof source.height === 'number') {
    return source.height;
  }

  throw new Error('Unable to determine image height.');
}

async function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);

  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Unable to decode image blob.'));
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
