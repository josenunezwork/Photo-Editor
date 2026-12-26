/**
 * Main-thread client for `skyMask.worker.ts`.
 *
 * Uses one dedicated worker per request so cancelling immediately terminates
 * computation and releases memory (essential on 24 MP photos). Falls back
 * cleanly to synchronous execution when `Worker` is unavailable (Node/tests).
 */
import { computeSkyMask, SkyMaskCancelledError, type SkyMaskOptions, type SkyMaskResult } from './skyMask';
import SkyMaskWorker from './skyMask.worker?worker';
import type { SkyMaskWorkerRequest, SkyMaskWorkerResponse } from './skyMask.worker';

export function computeSkyMaskAsync(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options: SkyMaskOptions = {},
): Promise<SkyMaskResult> {
  if (options.signal?.aborted) return Promise.reject(new SkyMaskCancelledError());

  if (typeof Worker !== 'function') {
    try {
      return Promise.resolve(computeSkyMask(rgba, width, height, options));
    } catch (error) {
      return Promise.reject(error);
    }
  }

  return new Promise<SkyMaskResult>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new SkyMaskWorker();
    } catch {
      try {
        resolve(computeSkyMask(rgba, width, height, options));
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
        resolve(computeSkyMask(rgba, width, height, options));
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
        resolve({
          hasSky: reply.hasSky,
          alpha8: new Uint8Array(reply.alpha8),
          skyMeanRgb: reply.skyMeanRgb,
          horizonMeanRgb: reply.horizonMeanRgb,
          coverage: reply.coverage,
          horizonY: reply.horizonY,
          skyTopY: reply.skyTopY,
          horizonProfile: new Float32Array(reply.horizonProfile),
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
      backgroundConfidence: cloneFloat(options.backgroundConfidence),
      hairConfidence: cloneFloat(options.hairConfidence),
      solidPersonConfidence: cloneFloat(options.solidPersonConfidence),
      preprocess: options.preprocess,
    };
    worker.postMessage(request, transfer);
  });
}
