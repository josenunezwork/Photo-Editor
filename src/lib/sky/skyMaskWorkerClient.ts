/**
 * Main-thread client for `skyMask.worker.ts`.
 *
 * Uses one dedicated worker per request so cancelling immediately terminates
 * computation and releases memory (essential on 24 MP photos). Falls back
 * cleanly to synchronous execution when `Worker` is unavailable (Node/tests).
 */
import {
  buildSkyMoodMasks8,
  computeSkyMask,
  SkyMaskCancelledError,
  type SkyMaskOptions,
  type SkyMaskResult,
  type SkyMoodMasks8,
} from './skyMask';
import SkyMaskWorker from './skyMask.worker?worker';
import type { SkyMaskWorkerRequest, SkyMaskWorkerResponse } from './skyMask.worker';

export interface SkyMaskAsyncOptions extends SkyMaskOptions {
  /** Also build companion horizon/land 8-bit masks inside the worker. */
  readonly includeMoodMasks?: boolean;
}

export interface SkyMaskAsyncResult extends SkyMaskResult {
  readonly masks8?: SkyMoodMasks8;
}

function runSyncFallback(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options: SkyMaskAsyncOptions,
): SkyMaskAsyncResult {
  const result = computeSkyMask(rgba, width, height, options);
  if (options.includeMoodMasks && result.hasSky) {
    return { ...result, masks8: buildSkyMoodMasks8(result, width, height) };
  }
  return result;
}

export function computeSkyMaskAsync(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options: SkyMaskAsyncOptions = {},
): Promise<SkyMaskAsyncResult> {
  if (options.signal?.aborted) return Promise.reject(new SkyMaskCancelledError());

  if (typeof Worker !== 'function') {
    try {
      return Promise.resolve(runSyncFallback(rgba, width, height, options));
    } catch (error) {
      return Promise.reject(error);
    }
  }

  return new Promise<SkyMaskAsyncResult>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new SkyMaskWorker();
    } catch {
      try {
        resolve(runSyncFallback(rgba, width, height, options));
      } catch (error) {
        reject(error);
      }
      return;
    }

    const signal = options.signal;
    let settled = false;
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new SkyMaskCancelledError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    worker.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      // Fallback to in-thread computation if the worker script fails to boot.
      try {
        resolve(runSyncFallback(rgba, width, height, options));
      } catch (error) {
        reject(error);
      }
    };
    worker.onmessageerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Sky detection worker returned an unreadable reply.'));
    };
    worker.onmessage = (event: MessageEvent<SkyMaskWorkerResponse>) => {
      if (settled) return;
      const reply = event.data;
      if (reply.kind === 'progress') {
        options.onProgress?.(reply.progress);
        return;
      }
      settled = true;
      cleanup();
      if (reply.kind === 'done') {
        const alpha8 = new Uint8Array(reply.alpha8);
        const masks8: SkyMoodMasks8 | undefined = reply.horizon8 && reply.land8
          ? { sky: alpha8, horizon: new Uint8Array(reply.horizon8), land: new Uint8Array(reply.land8) }
          : undefined;
        resolve({
          hasSky: reply.hasSky,
          alpha8,
          skyMeanRgb: reply.skyMeanRgb,
          coverage: reply.coverage,
          horizonY: reply.horizonY,
          skyTopY: reply.skyTopY,
          horizonProfile: new Float32Array(reply.horizonProfile),
          ...(masks8 ? { masks8 } : {}),
          ...(reply.reason ? { reason: reply.reason } : {}),
        });
      } else {
        reject(new Error(reply.message || 'Sky detection failed.'));
      }
    };

    // Clone into a fresh transferable buffer so caller's source pixels remain intact.
    const rgbaCopy = new Uint8Array(rgba.byteLength);
    rgbaCopy.set(rgba);
    const transfer: Transferable[] = [rgbaCopy.buffer];

    const cloneFloat = (arr?: Float32Array): ArrayBuffer | undefined => {
      if (!arr) return undefined;
      const copy = new Float32Array(arr);
      transfer.push(copy.buffer);
      return copy.buffer;
    };

    const request: SkyMaskWorkerRequest = {
      width,
      height,
      rgba: rgbaCopy.buffer,
      strictness: options.strictness,
      includeMoodMasks: options.includeMoodMasks,
      backgroundConfidence: cloneFloat(options.backgroundConfidence),
      hairConfidence: cloneFloat(options.hairConfidence),
      solidPersonConfidence: cloneFloat(options.solidPersonConfidence),
      preprocess: options.preprocess,
    };
    worker.postMessage(request, transfer);
  });
}
