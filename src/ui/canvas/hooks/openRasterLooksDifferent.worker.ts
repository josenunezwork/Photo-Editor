/**
 * Decodes `mergedimage.png`, downscales it in linear light with exact fractional area weights,
 * and runs the 4×4 block comparison off the page thread.
 */
import {
  blobPartFromBytes,
  downsampleBitmapLinear,
  measureOpenRasterPixelDifference,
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
      const mergedRgba = await downsampleBitmapLinear(bitmap, width, height);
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
