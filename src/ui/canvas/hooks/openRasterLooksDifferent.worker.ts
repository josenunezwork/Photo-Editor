/**
 * Decodes `mergedimage.png`, downscales it in linear light with exact fractional area weights,
 * and runs the 4×4 block comparison off the page thread.
 */
import {
  LinearDownsampleAccumulator,
  measureOpenRasterPixelDifference,
  openRasterBandRows,
} from './openRasterPixelDiff';

export interface OpenRasterCompareWorkerRequest {
  readonly mergedBytes: Uint8Array;
  readonly renderedRgba: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export type OpenRasterCompareWorkerReply =
  | { readonly different: boolean }
  | { readonly error: string };

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<OpenRasterCompareWorkerRequest>) => void) | null;
  postMessage(message: OpenRasterCompareWorkerReply): void;
};

function blobPartFromBytes(bytes: Uint8Array): ArrayBuffer {
  if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer;
  }
  return bytes.slice().buffer;
}

async function downsampleBitmapInWorker(bitmap: ImageBitmap, width: number, height: number): Promise<Uint8ClampedArray | null> {
  const srcW = bitmap.width;
  const srcH = bitmap.height;
  if (srcW <= 0 || srcH <= 0) return null;

  if (srcW <= width && srcH <= height) {
    const surface = new OffscreenCanvas(width, height);
    try {
      const ctx = surface.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      return ctx.getImageData(0, 0, width, height).data;
    } finally {
      surface.width = 0;
      surface.height = 0;
    }
  }

  const bandRows = openRasterBandRows(srcW, srcH);
  const surface = new OffscreenCanvas(srcW, bandRows);
  const accumulator = new LinearDownsampleAccumulator(srcW, srcH, width, height);
  try {
    const ctx = surface.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
    if (!ctx) return null;
    for (let srcY0 = 0; srcY0 < srcH; srcY0 += bandRows) {
      const rows = Math.min(bandRows, srcH - srcY0);
      ctx.clearRect(0, 0, srcW, rows);
      ctx.drawImage(bitmap, 0, srcY0, srcW, rows, 0, 0, srcW, rows);
      const pixels = ctx.getImageData(0, 0, srcW, rows).data;
      accumulator.addBand(pixels, srcY0, rows);
    }
    return accumulator.finish();
  } finally {
    surface.width = 0;
    surface.height = 0;
  }
}

scope.onmessage = (event) => {
  const { mergedBytes, renderedRgba, width, height } = event.data;
  void (async () => {
    let bitmap: ImageBitmap | null = null;
    try {
      const blob = new Blob([blobPartFromBytes(mergedBytes)], { type: 'image/png' });
      bitmap = await createImageBitmap(blob, {
        colorSpaceConversion: 'default',
        imageOrientation: 'from-image',
        premultiplyAlpha: 'none',
      });
      const mergedRgba = await downsampleBitmapInWorker(bitmap, width, height);
      if (!mergedRgba) {
        scope.postMessage({ different: false });
        return;
      }
      const { different } = measureOpenRasterPixelDifference(mergedRgba, renderedRgba, width, height);
      scope.postMessage({ different });
    } catch (error) {
      scope.postMessage({ error: error instanceof Error ? error.message : 'comparison failed' });
    } finally {
      bitmap?.close();
    }
  })();
};
