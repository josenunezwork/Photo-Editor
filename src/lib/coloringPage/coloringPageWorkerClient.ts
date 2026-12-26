import workerUrl from './coloringPage.worker?worker&url';
import {
  buildColoringPageFromCache,
  prepareColoringPageSource,
  type ColoringPageAnalysisCache,
} from './coloringPagePipeline';
import {
  ColoringPageCancelledError,
  type ColoringPageOptions,
  type ColoringPageResult,
  type ColoringPageSubjectGuide,
} from './coloringPageTypes';
import type { ColoringPageWorkerRequest, ColoringPageWorkerResponse } from './coloringPage.worker';

export interface ColoringPageSession {
  prepare(
    rgba: Uint8Array,
    width: number,
    height: number,
    guide: ColoringPageSubjectGuide | null,
    options?: Readonly<{ signal?: AbortSignal; transfer?: boolean }>,
  ): Promise<{ readonly hasSubject: boolean; readonly workWidth: number; readonly workHeight: number }>;
  updateGuide(
    guide: ColoringPageSubjectGuide | null,
    options?: Readonly<{ signal?: AbortSignal }>,
  ): Promise<{ readonly hasSubject: boolean; readonly workWidth: number; readonly workHeight: number }>;
  generate(
    pageOptions: ColoringPageOptions,
    options?: Readonly<{ signal?: AbortSignal; onProgress?: (progress: number) => void }>,
  ): Promise<ColoringPageResult>;
  dispose(): void;
}

interface PendingCall {
  readonly onProgress?: ((progress: number) => void) | undefined;
  readonly resolve: (msg: ColoringPageWorkerResponse) => void;
  readonly reject: (error: Error) => void;
  readonly cleanup: () => void;
}

/**
 * Main-thread host for `coloringPage.worker.ts`. Keeps the prepared photo resident in the worker across
 * slider adjustments so dragging Small children <-> Grown-ups stays fast and never blocks the window.
 * Falls back cleanly to synchronous execution in environments without `Worker` (e.g. unit tests).
 */
export function createColoringPageSession(): ColoringPageSession {
  let worker: Worker | null = null;
  let disposed = false;
  let nextId = 0;
  const pending = new Map<number, PendingCall>();

  // Fallback state when `Worker` is unavailable.
  let fallbackCache: ColoringPageAnalysisCache | null = null;
  let fallbackRgba: Uint8Array | null = null;
  let fallbackW = 0;
  let fallbackH = 0;

  const rejectAll = (error: Error) => {
    for (const [, call] of pending) {
      call.cleanup();
      call.reject(error);
    }
    pending.clear();
  };

  const ensureWorker = (): Worker | null => {
    if (disposed || typeof Worker === 'undefined') return null;
    if (worker) return worker;
    const created = new Worker(workerUrl, { type: 'module', name: 'coloring-page' });
    created.onmessage = ({ data }: MessageEvent<ColoringPageWorkerResponse>) => {
      const call = pending.get(data.id);
      if (!call) return;
      if (data.kind === 'progress') {
        call.onProgress?.(data.progress);
        return;
      }
      pending.delete(data.id);
      call.cleanup();
      if (data.kind === 'cancelled') call.reject(new ColoringPageCancelledError());
      else if (data.kind === 'error') call.reject(new Error(data.message));
      else call.resolve(data);
    };
    created.onerror = () => {
      if (worker !== created) return;
      worker = null;
      created.terminate();
      rejectAll(new Error('Coloring page worker stopped unexpectedly.'));
    };
    worker = created;
    return created;
  };

  const send = (
    build: (id: number) => ColoringPageWorkerRequest,
    options: Readonly<{ signal?: AbortSignal; onProgress?: (progress: number) => void; transfer?: Transferable[] }> = {},
  ): Promise<ColoringPageWorkerResponse> => {
    if (disposed || options.signal?.aborted) return Promise.reject(new ColoringPageCancelledError());
    const active = ensureWorker();
    if (!active) return Promise.reject(new Error('Worker unavailable'));
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        const call = pending.get(id);
        if (!call) return;
        pending.delete(id);
        call.cleanup();
        try { active.postMessage({ id, kind: 'cancel' } satisfies ColoringPageWorkerRequest); } catch { /* ignore */ }
        reject(new ColoringPageCancelledError());
      };
      const cleanup = () => {
        options.signal?.removeEventListener('abort', onAbort);
      };
      pending.set(id, { onProgress: options.onProgress, resolve, reject, cleanup });
      options.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        active.postMessage(build(id), options.transfer ?? []);
      } catch (error) {
        pending.delete(id);
        cleanup();
        reject(error instanceof Error ? error : new Error('Could not send request to coloring page worker.'));
      }
    });
  };

  return {
    async prepare(rgba, width, height, guide, options = {}) {
      if (disposed || options.signal?.aborted) throw new ColoringPageCancelledError();
      if (typeof Worker === 'undefined') {
        fallbackRgba = rgba;
        fallbackW = width;
        fallbackH = height;
        fallbackCache = prepareColoringPageSource(rgba, width, height, guide, options.signal);
        return {
          hasSubject: fallbackCache.hasSubject,
          workWidth: fallbackCache.original.width,
          workHeight: fallbackCache.original.height,
        };
      }
      const transfer: Transferable[] = [];
      if (options.transfer && rgba.buffer instanceof ArrayBuffer && rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength) {
        transfer.push(rgba.buffer);
      }
      const reply = await send(
        (id) => ({ id, kind: 'prepare', rgba, width, height, guide }),
        { ...(options.signal ? { signal: options.signal } : {}), transfer },
      );
      if (reply.kind !== 'prepared') throw new Error('Unexpected response preparing coloring page.');
      return { hasSubject: reply.hasSubject, workWidth: reply.workWidth, workHeight: reply.workHeight };
    },

    async updateGuide(guide, options = {}) {
      if (disposed || options.signal?.aborted) throw new ColoringPageCancelledError();
      if (typeof Worker === 'undefined') {
        if (!fallbackRgba) throw new Error('No photo is prepared.');
        fallbackCache = prepareColoringPageSource(fallbackRgba, fallbackW, fallbackH, guide, options.signal);
        return {
          hasSubject: fallbackCache.hasSubject,
          workWidth: fallbackCache.original.width,
          workHeight: fallbackCache.original.height,
        };
      }
      const reply = await send(
        (id) => ({ id, kind: 'update-guide', guide }),
        options.signal ? { signal: options.signal } : {},
      );
      if (reply.kind !== 'prepared') throw new Error('Unexpected response updating coloring page guide.');
      return { hasSubject: reply.hasSubject, workWidth: reply.workWidth, workHeight: reply.workHeight };
    },

    async generate(pageOptions, options = {}) {
      if (disposed || options.signal?.aborted) throw new ColoringPageCancelledError();
      if (typeof Worker === 'undefined') {
        if (!fallbackCache) throw new Error('No photo is prepared.');
        return buildColoringPageFromCache(fallbackCache, pageOptions, options);
      }
      const reply = await send(
        (id) => ({ id, kind: 'generate', options: pageOptions }),
        options,
      );
      if (reply.kind !== 'result') throw new Error('Unexpected response generating coloring page.');
      return reply.result;
    },

    dispose() {
      disposed = true;
      rejectAll(new ColoringPageCancelledError());
      if (worker) {
        worker.terminate();
        worker = null;
      }
      fallbackCache = null;
      fallbackRgba = null;
    },
  };
}
