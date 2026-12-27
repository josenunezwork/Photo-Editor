/**
 * Off-main-thread helper for Recover Detail: blur detection (`findBlurToUndo`), whole-photo noise
 * measurement, in-place grain-preserving delta merge, and large-photo preview downsampling.
 */
import {
  applyGrainPreservedDelta,
  normalizeBlurToUndo,
  readPhotoSharpness,
  SHARPNESS_PARTS,
} from '@/lib/photoBlurSharpness';
import { encodeNoiseProfile, isNoisyPhoto, measurePhotoNoise } from '@/lib/photoNoise';
import { findBlurToUndo, type BlurToUndo } from '@/lib/pixelOps/photoBlurTrial';
import { enforceLockedTransparency } from '@/ui/canvas/pixelOps/lockedTransparency';
import type { WholeLayerFilterWorkerCoverage } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerProtocol';

import {
  downsamplePreviewRgba,
  mergeInsideSelectionInPlace,
  RECOVER_DETAIL_FULL_PREVIEW_EDGE,
  RECOVER_DETAIL_PREVIEW_MAX_EDGE,
} from './recoverDetailMath';

export interface RecoverDetailPatchInput {
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
}

export type RecoverDetailWorkerRequest =
  | { readonly id: number; readonly kind: 'read-blur'; readonly parts: readonly RecoverDetailPatchInput[] }
  | { readonly id: number; readonly kind: 'measure-noise'; readonly width: number; readonly height: number; readonly pixels: ArrayBuffer }
  | {
    readonly id: number;
    readonly kind: 'blend-grain';
    readonly width: number;
    readonly height: number;
    readonly original?: Uint8ClampedArray;
    readonly clean?: Uint8ClampedArray;
    readonly deblurred: ArrayBuffer;
    readonly coverage?: WholeLayerFilterWorkerCoverage;
    readonly preserveAlpha?: boolean;
    readonly previewEdge?: number;
  }
  | {
    readonly id: number;
    readonly kind: 'downsample';
    readonly width: number;
    readonly height: number;
    readonly pixels: ArrayBuffer;
    readonly maxEdge: number;
  };

export type RecoverDetailWorkerReply =
  | { readonly id: number; readonly kind: 'blur'; readonly result: BlurToUndo | 'sharp' | 'rims' }
  | { readonly id: number; readonly kind: 'noise'; readonly noise: string; readonly hasCachedOriginal: boolean; readonly pixels: ArrayBuffer }
  | {
    readonly id: number;
    readonly kind: 'blended';
    readonly output: ArrayBuffer;
    readonly preview?: { readonly width: number; readonly height: number; readonly pixels: ArrayBuffer };
  }
  | { readonly id: number; readonly kind: 'downsampled'; readonly width: number; readonly height: number; readonly pixels: ArrayBuffer; readonly source: ArrayBuffer }
  | { readonly id: number; readonly kind: 'failed' };

const noopPause = async (): Promise<void> => undefined;

/** Creates a stateful message processor for Recover Detail helper work (used by the worker and unit tests). */
export function createRecoverDetailWorkerHandler(
  post: (message: RecoverDetailWorkerReply, transfer?: Transferable[]) => void,
): (request: RecoverDetailWorkerRequest) => Promise<void> {
  let cachedOriginal: Uint8ClampedArray | null = null;
  let cachedClean: Uint8ClampedArray | null = null;

  return async (request: RecoverDetailWorkerRequest): Promise<void> => {
    try {
      if (request.kind === 'read-blur') {
        const images = request.parts.map(({ width, height, pixels }) => ({
          width,
          height,
          data: new Uint8ClampedArray(pixels),
        }));
        const sharpness = readPhotoSharpness(images.slice(0, SHARPNESS_PARTS));
        const found = await findBlurToUndo(images, sharpness, noopPause);
        post({
          id: request.id,
          kind: 'blur',
          result: typeof found === 'object' ? normalizeBlurToUndo(found) : found,
        });
        return;
      }

      if (request.kind === 'measure-noise') {
        const data = new Uint8ClampedArray(request.pixels);
        const profile = measurePhotoNoise({ width: request.width, height: request.height, data });
        const noise = encodeNoiseProfile(profile);
        cachedOriginal = isNoisyPhoto(profile) ? data.slice() : null;
        cachedClean = null;
        post({
          id: request.id,
          kind: 'noise',
          noise,
          hasCachedOriginal: cachedOriginal !== null,
          pixels: request.pixels,
        }, [request.pixels]);
        return;
      }

      if (request.kind === 'blend-grain') {
        if (request.original) cachedOriginal = request.original;
        if (request.clean) cachedClean = request.clean;
        if (!cachedOriginal || !cachedClean) {
          post({ id: request.id, kind: 'failed' });
          return;
        }
        const out = new Uint8ClampedArray(request.deblurred);
        applyGrainPreservedDelta(cachedOriginal, cachedClean, out, out);
        if (request.coverage) {
          mergeInsideSelectionInPlace(cachedOriginal, out, request.width, request.height, {
            rect: request.coverage.rect,
            bytes: request.coverage.bytes ? new Uint8Array(request.coverage.bytes) : null,
          });
        }
        if (request.preserveAlpha) {
          enforceLockedTransparency(cachedOriginal, out);
        }
        const outBuffer = out.buffer as ArrayBuffer;
        const transfer: Transferable[] = [outBuffer];
        let preview: { readonly width: number; readonly height: number; readonly pixels: ArrayBuffer } | undefined;
        const longEdge = Math.max(request.width, request.height);
        const previewEdge = request.previewEdge ?? RECOVER_DETAIL_PREVIEW_MAX_EDGE;
        if (longEdge > RECOVER_DETAIL_FULL_PREVIEW_EDGE) {
          const small = downsamplePreviewRgba(out, request.width, request.height, previewEdge);
          const smallBuffer = small.data.buffer as ArrayBuffer;
          preview = { width: small.width, height: small.height, pixels: smallBuffer };
          transfer.push(smallBuffer);
        }
        post({ id: request.id, kind: 'blended', output: outBuffer, preview }, transfer);
        return;
      }

      if (request.kind === 'downsample') {
        const data = new Uint8ClampedArray(request.pixels);
        const small = downsamplePreviewRgba(data, request.width, request.height, request.maxEdge);
        const smallBuffer = small.data.buffer as ArrayBuffer;
        const transfer: Transferable[] = smallBuffer === request.pixels ? [request.pixels] : [smallBuffer, request.pixels];
        post({
          id: request.id,
          kind: 'downsampled',
          width: small.width,
          height: small.height,
          pixels: smallBuffer,
          source: request.pixels,
        }, transfer);
      }
    } catch {
      post({ id: request.id, kind: 'failed' });
    }
  };
}

if (typeof self !== 'undefined' && typeof (self as { document?: unknown }).document === 'undefined') {
  const scope = self as unknown as {
    addEventListener: (type: 'message', listener: (event: MessageEvent<RecoverDetailWorkerRequest>) => void) => void;
    postMessage: (message: RecoverDetailWorkerReply, transfer?: Transferable[]) => void;
  };
  const handleMessage = createRecoverDetailWorkerHandler((message, transfer) => {
    scope.postMessage(message, transfer ?? []);
  });
  scope.addEventListener('message', (event) => {
    void handleMessage(event.data);
  });
}
