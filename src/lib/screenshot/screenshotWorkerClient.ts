import { analyzeScreenshotPixels } from './screenshotDetect';
import {
  renderBackdropCoverPixels,
  renderIrreversibleHidePixels,
  renderMagnifyLoupePixels,
} from './screenshotPatches';
import type { ScreenshotAnalysis, ScreenshotPixelBuffer } from './screenshotTypes';
import type {
  ScreenshotPatchJob,
  ScreenshotWorkerRequest,
  ScreenshotWorkerResponse,
} from './screenshotAnalysis.worker';

export type { ScreenshotPatchJob } from './screenshotAnalysis.worker';

export class ScreenshotAnalysisCancelledError extends Error {
  constructor() {
    super('Screenshot analysis cancelled.');
    this.name = 'ScreenshotAnalysisCancelledError';
  }
}

export interface ScreenshotAnalysisSession {
  analyze(
    rgba: Uint8Array,
    width: number,
    height: number,
    options?: Readonly<{
      readonly signal?: AbortSignal;
      readonly transfer?: boolean;
      readonly onProgress?: (fraction: number) => void;
    }>,
  ): Promise<ScreenshotAnalysis>;
  setBackdropPhoto(photo: ScreenshotPixelBuffer | null): Promise<void>;
  renderPatches(
    jobs: readonly ScreenshotPatchJob[],
    options?: Readonly<{ readonly signal?: AbortSignal }>,
  ): Promise<ReadonlyMap<string, ScreenshotPixelBuffer>>;
  dispose(): void;
}

function renderPatchesLocally(
  jobs: readonly ScreenshotPatchJob[],
  source: ScreenshotPixelBuffer | null,
  backdrop: ScreenshotPixelBuffer | null,
): Map<string, ScreenshotPixelBuffer> {
  const out = new Map<string, ScreenshotPixelBuffer>();
  for (const job of jobs) {
    if (job.kind === 'hide' && source) {
      out.set(job.key, renderIrreversibleHidePixels(source, job.srcRect, job.outWidth, job.outHeight, job.style, job.solidColor));
    } else if (job.kind === 'magnify' && source) {
      out.set(
        job.key,
        renderMagnifyLoupePixels(
          source,
          job.activeRect,
          job.targetU,
          job.targetV,
          job.sourceRadiusPx,
          job.loupeDiameterPx,
          job.hides,
          job.chromeTone,
        ),
      );
    } else if (job.kind === 'backdrop' && backdrop) {
      out.set(job.key, renderBackdropCoverPixels(backdrop, job.targetW, job.targetH, job.maxEdge));
    }
  }
  return out;
}

/**
 * Runs screenshot rim-trim, softened-palette, UI edge detection, and Hide/Magnify/photo-backdrop
 * pixel generation off the main thread so even 24 MP screenshots never stall the window.
 */
export function createScreenshotAnalysisSession(): ScreenshotAnalysisSession {
  let worker: Worker | null = null;
  let workerDisabled = false;
  let nextId = 1;
  let fallbackSource: ScreenshotPixelBuffer | null = null;
  let fallbackBackdrop: ScreenshotPixelBuffer | null = null;

  const terminate = () => {
    if (worker) {
      worker.terminate();
      worker = null;
    }
  };

  const ensureWorker = (): Worker | null => {
    if (workerDisabled) return null;
    if (worker) return worker;
    if (typeof Worker === 'undefined') return null;
    try {
      worker = new Worker(new URL('./screenshotAnalysis.worker.ts', import.meta.url), { type: 'module' });
      return worker;
    } catch {
      workerDisabled = true;
      return null;
    }
  };

  return {
    analyze(rgba, width, height, options) {
      const signal = options?.signal;
      if (signal?.aborted) return Promise.reject(new ScreenshotAnalysisCancelledError());

      const active = ensureWorker();
      if (!active) {
        fallbackSource = { width, height, data: rgba };
        return new Promise<ScreenshotAnalysis>((resolve, reject) => {
          const timer = globalThis.setTimeout(() => {
            if (signal?.aborted) { reject(new ScreenshotAnalysisCancelledError()); return; }
            try {
              resolve(analyzeScreenshotPixels(rgba, width, height, options?.onProgress));
            } catch (error) {
              reject(error);
            }
          }, 0);
          signal?.addEventListener('abort', () => {
            globalThis.clearTimeout(timer);
            reject(new ScreenshotAnalysisCancelledError());
          }, { once: true });
        });
      }

      const id = nextId++;
      // Transfer zero-copy when requested to avoid a 96 MB memcpy/peak on 24 MP screenshots.
      const canTransfer = options?.transfer === true
        && rgba.byteOffset === 0
        && rgba.byteLength === rgba.buffer.byteLength;
      const payloadBuffer = canTransfer
        ? (rgba.buffer as ArrayBuffer)
        : rgba.slice().buffer;
      if (!canTransfer) fallbackSource = { width, height, data: rgba };

      return new Promise<ScreenshotAnalysis>((resolve, reject) => {
        const cleanup = () => {
          active.removeEventListener('message', onMessage);
          active.removeEventListener('error', onError);
          signal?.removeEventListener('abort', onAbort);
        };
        const onAbort = () => {
          cleanup();
          terminate();
          reject(new ScreenshotAnalysisCancelledError());
        };
        const onError = () => {
          cleanup();
          terminate();
          workerDisabled = true;
          if (!fallbackSource) {
            reject(new Error('Screenshot worker failed.'));
            return;
          }
          try {
            resolve(analyzeScreenshotPixels(fallbackSource.data, fallbackSource.width, fallbackSource.height, options?.onProgress));
          } catch (error) {
            reject(error);
          }
        };
        const onMessage = (event: MessageEvent<ScreenshotWorkerResponse>) => {
          const msg = event.data;
          if (!msg || msg.id !== id) return;
          if (msg.kind === 'progress') {
            options?.onProgress?.(msg.fraction);
            return;
          }
          cleanup();
          if (msg.kind === 'result') resolve(msg.analysis);
          else reject(new Error(msg.kind === 'error' ? msg.message : 'Unexpected worker response.'));
        };

        active.addEventListener('message', onMessage);
        active.addEventListener('error', onError);
        signal?.addEventListener('abort', onAbort, { once: true });

        const req: ScreenshotWorkerRequest = { id, kind: 'analyze', buffer: payloadBuffer, width, height };
        active.postMessage(req, [payloadBuffer]);
      });
    },

    setBackdropPhoto(photo) {
      fallbackBackdrop = photo;
      const active = ensureWorker();
      if (!active) return Promise.resolve();

      const id = nextId++;
      const buffer = photo ? photo.data.slice().buffer : null;
      return new Promise<void>((resolve) => {
        const cleanup = () => {
          active.removeEventListener('message', onMessage);
          active.removeEventListener('error', onError);
        };
        const onError = () => { cleanup(); resolve(); };
        const onMessage = (event: MessageEvent<ScreenshotWorkerResponse>) => {
          const msg = event.data;
          if (!msg || msg.id !== id) return;
          cleanup();
          resolve();
        };
        active.addEventListener('message', onMessage);
        active.addEventListener('error', onError);
        const req: ScreenshotWorkerRequest = {
          id,
          kind: 'set-backdrop',
          buffer,
          width: photo?.width ?? 0,
          height: photo?.height ?? 0,
        };
        if (buffer) active.postMessage(req, [buffer]);
        else active.postMessage(req);
      });
    },

    renderPatches(jobs, options) {
      const signal = options?.signal;
      if (signal?.aborted) return Promise.reject(new ScreenshotAnalysisCancelledError());
      if (jobs.length === 0) return Promise.resolve(new Map());

      const active = ensureWorker();
      if (!active) {
        return new Promise<ReadonlyMap<string, ScreenshotPixelBuffer>>((resolve, reject) => {
          const timer = globalThis.setTimeout(() => {
            if (signal?.aborted) { reject(new ScreenshotAnalysisCancelledError()); return; }
            try {
              resolve(renderPatchesLocally(jobs, fallbackSource, fallbackBackdrop));
            } catch (error) {
              reject(error);
            }
          }, 0);
          signal?.addEventListener('abort', () => {
            globalThis.clearTimeout(timer);
            reject(new ScreenshotAnalysisCancelledError());
          }, { once: true });
        });
      }

      const id = nextId++;
      return new Promise<ReadonlyMap<string, ScreenshotPixelBuffer>>((resolve, reject) => {
        const cleanup = () => {
          active.removeEventListener('message', onMessage);
          active.removeEventListener('error', onError);
          signal?.removeEventListener('abort', onAbort);
        };
        // Keep the worker alive on preview cancel so retained source pixels stay warm for the next frame.
        const onAbort = () => {
          cleanup();
          reject(new ScreenshotAnalysisCancelledError());
        };
        const onError = () => {
          cleanup();
          if (fallbackSource || fallbackBackdrop) {
            try {
              resolve(renderPatchesLocally(jobs, fallbackSource, fallbackBackdrop));
              return;
            } catch { /* Fall through to reject. */ }
          }
          reject(new Error('Screenshot patch render failed.'));
        };
        const onMessage = (event: MessageEvent<ScreenshotWorkerResponse>) => {
          const msg = event.data;
          if (!msg || msg.id !== id) return;
          cleanup();
          if (msg.kind === 'patches') {
            const map = new Map<string, ScreenshotPixelBuffer>();
            for (const item of msg.patches) {
              map.set(item.key, { width: item.width, height: item.height, data: new Uint8Array(item.buffer) });
            }
            resolve(map);
          } else {
            reject(new Error(msg.kind === 'error' ? msg.message : 'Unexpected patch response.'));
          }
        };

        active.addEventListener('message', onMessage);
        active.addEventListener('error', onError);
        signal?.addEventListener('abort', onAbort, { once: true });

        const req: ScreenshotWorkerRequest = { id, kind: 'render-patches', jobs };
        active.postMessage(req);
      });
    },

    dispose() {
      fallbackSource = null;
      fallbackBackdrop = null;
      terminate();
    },
  };
}
