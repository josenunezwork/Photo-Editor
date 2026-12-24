import type { PixelBuffer } from '@/lib/export/exportFormats';

/**
 * Normalizes a colour-tagged browser `ImageBitmap` into straight-alpha sRGB RGBA8 pixels.
 *
 * `createImageBitmap(..., { colorSpaceConversion: 'default' })` converts tagged sources into a
 * browser-defined destination space, and WebGL2 ignores `UNPACK_COLORSPACE_CONVERSION_WEBGL` for
 * `ImageBitmap` sources. Drawing once onto an explicit `{ colorSpace: 'srgb', alpha: true }` 2D
 * surface guarantees sRGB output bytes (matching `open.ts` and `decodeImageSurface.ts`), while
 * `getImageData` returns straight alpha and zeroing canvas dimensions releases backing RAM right away.
 */
export function readSrgbExportBitmapPixels(bitmap: ImageBitmap): PixelBuffer {
  const { width, height } = bitmap;
  const canvas = createSrgbSurface(width, height);
  try {
    const context = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true }) as
      | OffscreenCanvasRenderingContext2D
      | CanvasRenderingContext2D
      | null;
    if (!context) {
      throw new Error('An sRGB export surface is unavailable in this browser.');
    }
    context.drawImage(bitmap, 0, 0, width, height);
    const imageData = context.getImageData(0, 0, width, height);
    if (imageData.width !== width || imageData.height !== height || imageData.data.byteLength !== width * height * 4) {
      throw new Error('The export pixels could not be read.');
    }
    return {
      width,
      height,
      data: new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength),
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function createSrgbSurface(width: number, height: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas === 'function') {
    return new OffscreenCanvas(width, height);
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  throw new Error('An sRGB export surface is unavailable in this browser.');
}
