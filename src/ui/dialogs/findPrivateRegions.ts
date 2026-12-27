/** Finds the faces, number plates and writing that Edit ▸ Hide Private Details suggests to hide. */
import type { HidePrivateDetailsWorkerClient } from '@/lib/pixelOps/hidePrivate/hidePrivateDetailsWorkerClient';
import type { HidePrivateRegion } from '@/lib/pixelOps/hidePrivate/hidePrivateTypes';
import { extractMaskContours, freshRedactionSeed, type RgbaImageBuffer } from '@/lib/pixelOps/hidePrivate/redactPixels';
import { createId } from '@/model/Layer';

import { findFacesOnDevice } from './hidePrivateDetailsCommit';

/** Large enough to look for small print, and to see it, in a photo of 24 megapixels. */
export const PREVIEW_MAX_EDGE = 3200;

export interface PrivateFind {
  readonly region: HidePrivateRegion;
  /** How plainly it is what it is taken for; see `isSurelyPrivate`. */
  readonly score: number;
}

/** Whether a find may be hidden without a person looking at it first. */
export const isSurelyPrivate = ({ region: { kind }, score }: PrivateFind): boolean => score >= (kind === 'text' ? 1.5 : 1);

export async function findPrivateRegions(
  preview: RgbaImageBuffer, width: number, height: number, worker: HidePrivateDetailsWorkerClient, signal: AbortSignal, onProgress?: (fraction: number) => void,
): Promise<{ readonly finds: readonly PrivateFind[]; readonly faceUnavailable: boolean }> {
  const { faces, unavailable = false } = await findFacesOnDevice(preview, width, height, signal, (fraction) => onProgress?.(Math.max(0.05, fraction * 0.65)));
  onProgress?.(0.72);
  const others = await worker.findTextAndPlates(preview.data, preview.width, preview.height, width, height, faces.map(({ rect }) => rect), signal);
  return {
    faceUnavailable: unavailable,
    finds: [
      ...faces.map(({ mask, rect, score }): PrivateFind => ({
        score,
        region: { id: createId('hide-face'), kind: 'face', status: 'suggested', rect, mask, contours: extractMaskContours(mask.alpha, mask.width, mask.height, rect), seed: freshRedactionSeed() },
      })),
      ...others.map(({ kind, rect, score, mask, contours }): PrivateFind => ({
        score,
        region: {
          id: createId(kind === 'plate' ? 'hide-plate' : 'hide-text'),
          kind,
          status: 'suggested',
          rect,
          ...(mask ? { mask, contours: contours ?? extractMaskContours(mask.alpha, mask.width, mask.height, rect) } : {}),
          seed: freshRedactionSeed(),
        },
      })),
    ],
  };
}
