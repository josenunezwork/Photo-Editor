import { edgeRefineOffMain } from '@/lib/selection/areaMaskWorkerClient';

/**
 * The outline of the thing that stands in front, read anew from the full-resolution photo. Runs off the main thread in
 * `areaMask.worker.ts` (opening leaf/curl holes, trimming horizon strips and throws, following thin parts, and solving
 * soft linear-light edges), with a cooperative yielding fallback that honours `signal` when no worker is available.
 */

export interface EdgePhoto { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
/** Three linear channels, 0 to 1. */
export type LinearColor = readonly [number, number, number];

/**
 * How much of each pixel the thing covers, 0 to 1, as large as the photo. `letters` is the colour that will stand behind:
 * a mask can hide the photo but not change its colour, so an outline pixel is hidden by as much as brings it nearest to
 * the thing's own colour over the letters, and the ground it still carries drops out.
 */
export async function edgeFromPhoto(mask: Float32Array, photo: EdgePhoto, letters: LinearColor | null, signal: AbortSignal): Promise<Float32Array> {
  if (photo.data.length !== mask.length * 4) return mask;
  signal.throwIfAborted();
  return edgeRefineOffMain(mask, photo, { behindColor: letters }, signal);
}
