import { SkyMaskCancelledError } from '@/lib/sky/skyMask';
import { computeSkyMaskAsync, type SkyMaskAsyncOptions, type SkyMaskAsyncResult } from '@/lib/sky/skyMaskWorkerClient';
import type { LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';

/** The sky of a photo, with the people in front of it left out. */
export async function findSky(
  pixels: Uint8Array | Uint8ClampedArray, width: number, height: number, options: SkyMaskAsyncOptions,
): Promise<SkyMaskAsyncResult> {
  let people: LocalSegmentationRuntime | null = null;
  try {
    const module = await import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime');
    people = new module.LocalSegmentationRuntime();
    return await people.findSky(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength), width, height, options);
  } catch {
    if (options.signal?.aborted) throw new SkyMaskCancelledError();
    // The sky is found without the model too, only less surely beside a pale shirt.
    return await computeSkyMaskAsync(pixels, width, height, options);
  } finally {
    people?.dispose();
  }
}
