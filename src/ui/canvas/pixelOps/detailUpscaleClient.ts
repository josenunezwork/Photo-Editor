import { detailUpscaleRgbaCooperative } from '@/lib/detailUpscale';
import type { DetailUpscaleWorkerReply, DetailUpscaleWorkerRequest } from './detailUpscale.worker';
import { createDetailUpscaleWorker } from './detailUpscaleWorkerFactory';

export interface RunDetailUpscaleOptions {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly crispness: number;
  readonly signal: AbortSignal;
  readonly onProgress?: (fraction: number) => void;
  readonly createWorker?: () => Worker;
}

function abortError(signal: AbortSignal): Error {
  const reason = signal.reason;
  return reason instanceof Error ? reason : new DOMException('The operation was aborted.', 'AbortError');
}

/**
 * Runs Image Size's tiled Detail enlargement in a dedicated Web Worker so 12–24 MP photos never stall the UI.
 * Cancelling aborts immediately by terminating the worker; if a worker cannot start, falls back silently to
 * cooperative main-thread tiling so the enlargement still completes cleanly.
 */
export async function runDetailUpscaleInWorker({
  width,
  height,
  pixels,
  targetWidth,
  targetHeight,
  crispness,
  signal,
  onProgress,
  createWorker = createDetailUpscaleWorker,
}: RunDetailUpscaleOptions): Promise<Uint8Array> {
  signal.throwIfAborted();

  let worker: Worker | null = null;
  if (typeof Worker !== 'undefined') {
    try {
      worker = createWorker();
    } catch {
      worker = null;
    }
  }

  if (worker) {
    const activeWorker = worker;
    const transferCopy = pixels.slice();
    const id = 1;
    let workerStarted = false;
    try {
      return await new Promise<Uint8Array>((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          signal.removeEventListener('abort', onAbort);
          activeWorker.onmessage = null;
          activeWorker.onerror = null;
          activeWorker.onmessageerror = null;
          activeWorker.terminate();
        };
        const finishResolve = (result: Uint8Array) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(result);
        };
        const finishReject = (error: Error) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(error);
        };
        const onAbort = () => finishReject(abortError(signal));

        signal.addEventListener('abort', onAbort, { once: true });
        activeWorker.onmessage = (event: MessageEvent<DetailUpscaleWorkerReply>) => {
          const reply = event.data;
          if (!reply || reply.id !== id) return;
          if (reply.kind === 'started') {
            workerStarted = true;
            return;
          }
          if (reply.kind === 'progress') {
            workerStarted = true;
            onProgress?.(reply.fraction);
            return;
          }
          if (reply.kind === 'ok' && reply.width === targetWidth && reply.height === targetHeight
            && reply.pixels.byteLength === targetWidth * targetHeight * 4) {
            finishResolve(new Uint8Array(reply.pixels));
            return;
          }
          workerStarted = true;
          finishReject(new Error('Detail upscale worker failed.'));
        };
        activeWorker.onerror = () => finishReject(new Error('Detail upscale worker error.'));
        activeWorker.onmessageerror = () => finishReject(new Error('Detail upscale worker message error.'));

        const message: DetailUpscaleWorkerRequest = {
          id,
          width,
          height,
          targetWidth,
          targetHeight,
          crispness,
          pixels: transferCopy.buffer,
        };
        activeWorker.postMessage(message, [transferCopy.buffer]);
      });
    } catch (error) {
      // Never re-run a worker that crashed mid-compute on the main thread; only fall back if it never started.
      if (signal.aborted || workerStarted) throw error;
    }
  }

  signal.throwIfAborted();
  const result = await detailUpscaleRgbaCooperative(
    { width, height, data: pixels },
    targetWidth,
    targetHeight,
    {
      crispness,
      onProgress,
      shouldCancel: () => signal.aborted,
    },
  );
  if (signal.aborted || !result) throw abortError(signal);
  return result;
}
