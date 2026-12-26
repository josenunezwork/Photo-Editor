import { refineEdgeMatteAsync } from '@/lib/segmentation/sam2EdgeRefine';

/**
 * The outline of the thing that stands in front, read anew from the photo. Delegates to the shared linear-light edge
 * matte solver (`refineEdgeMatteAsync` in `sam2EdgeRefine.ts`) so Cut Out, Add from Another Photo, Put Behind and the
 * object selector all share one road for hair, fur, leaf gaps and hard edges.
 */

export interface EdgePhoto { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
/** Three linear channels, 0 to 1. */
export type LinearColor = readonly [number, number, number];

/**
 * How much of each pixel the thing covers, 0 to 1, as large as the photo. `letters` is the colour that will stand behind:
 * a mask can hide the photo but not change its colour, so an outline pixel is hidden by as much as brings it nearest to
 * the thing's own colour over the letters, and the ground it still carries drops out. `clean`, the photo's pixels again,
 * is for a thing that takes its pixels along: the ground is taken out of those it shows through.
 */
export async function edgeFromPhoto(mask: Float32Array, photo: EdgePhoto, letters: LinearColor | null, signal: AbortSignal, clean?: Uint8Array): Promise<Float32Array> {
  if (photo.data.length !== mask.length * 4) return mask;
  return refineEdgeMatteAsync(mask, photo.data, photo.width, photo.height, signal, { letters, clean });
}
