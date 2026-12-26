/**
 * Main-thread client for `calendarRender.worker.ts` with clean AbortSignal
 * cancellation and transparent in-process fallback when Workers are unavailable
 * (e.g. Node/jsdom tests).
 */

import type { PixelBuffer } from '@/lib/export/exportFormats';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';

import { addBleedToPixelBuffer, compositeCalendarLayersLinear } from './calendarComposite';
import type { CalendarWorkerRequest, CalendarWorkerResponse } from './calendarRender.worker';
import { detectPhotoFocalPointFromRgba } from './photoFocalPoint';

interface PendingJob {
  readonly resolve: (response: CalendarWorkerResponse) => void;
  readonly reject: (error: Error) => void;
}

let sharedWorker: Worker | null = null;
let nextRequestId = 1;
const pendingJobs = new Map<number, PendingJob>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (sharedWorker) return sharedWorker;
  try {
    const worker = new Worker(new URL('./calendarRender.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<CalendarWorkerResponse>) => {
      const response = event.data;
      const job = pendingJobs.get(response.id);
      if (!job) return;
      pendingJobs.delete(response.id);
      job.resolve(response);
    };
    worker.onerror = () => {
      for (const job of pendingJobs.values()) {
        job.reject(new Error('Calendar render worker failed.'));
      }
      pendingJobs.clear();
      worker.terminate();
      if (sharedWorker === worker) sharedWorker = null;
    };
    sharedWorker = worker;
    return worker;
  } catch {
    return null;
  }
}

function sendWorkerRequest(
  request: CalendarWorkerRequest,
  signal?: AbortSignal,
  transfer?: Transferable[],
): Promise<CalendarWorkerResponse | null> {
  if (signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
  const worker = getWorker();
  if (!worker) return Promise.resolve(null);

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      pendingJobs.delete(request.id);
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    pendingJobs.set(request.id, {
      resolve: (response) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(response);
      },
      reject: (error) => {
        signal?.removeEventListener('abort', onAbort);
        reject(error);
      },
    });
    if (transfer && transfer.length > 0) worker.postMessage(request, transfer);
    else worker.postMessage(request);
  });
}

/** Off-main-thread perceptual focal-point detection with main-thread fallback. */
export async function detectPhotoFocalPointAsync(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  signal?: AbortSignal,
): Promise<Point> {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  const id = nextRequestId++;
  // Hand off a standalone copy so the worker receives the buffer with zero-copy transfer.
  const copy = new Uint8ClampedArray(rgba);
  const response = await sendWorkerRequest(
    { id, kind: 'focal', rgba: copy, width, height },
    signal,
    [copy.buffer],
  ).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return null;
  });

  if (response && response.ok && response.kind === 'focal') {
    return response.focus;
  }
  return detectPhotoFocalPointFromRgba(rgba, width, height);
}

/** Off-main-thread linear-light page composite with main-thread fallback. */
export async function compositeCalendarLayersAsync(
  width: number,
  height: number,
  paperColor: string,
  layers: readonly Layer[],
  pixelsByLayerId: ReadonlyMap<string, PixelBuffer>,
  signal?: AbortSignal,
  omitLayerIds?: ReadonlySet<string>,
): Promise<PixelBuffer> {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  // Omit the full-canvas solid paper background from worker postMessage: the
  // compositor already initializes the output buffer with `paperColor`.
  const entries = [...pixelsByLayerId.entries()]
    .filter(([layerId]) => !omitLayerIds?.has(layerId))
    .map(([layerId, buf]) => ({
      layerId,
      width: buf.width,
      height: buf.height,
      data: buf.data,
    }));
  const id = nextRequestId++;
  const response = await sendWorkerRequest(
    { id, kind: 'composite', width, height, paperColor, layers, entries },
    signal,
  ).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return null;
  });

  if (response && response.ok && response.kind === 'pixels') {
    return { width: response.width, height: response.height, data: response.data };
  }
  const filtered = omitLayerIds && omitLayerIds.size > 0
    ? new Map([...pixelsByLayerId.entries()].filter(([layerId]) => !omitLayerIds.has(layerId)))
    : pixelsByLayerId;
  return compositeCalendarLayersLinear(width, height, paperColor, layers, filtered);
}

/** Off-main-thread print-bleed framing with main-thread fallback. */
export async function addBleedToPixelBufferAsync(
  page: PixelBuffer,
  bleedPx: number,
  signal?: AbortSignal,
): Promise<PixelBuffer> {
  if (bleedPx <= 0) return page;
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  const id = nextRequestId++;
  const response = await sendWorkerRequest(
    { id, kind: 'bleed', width: page.width, height: page.height, data: page.data, bleedPx },
    signal,
  ).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return null;
  });

  if (response && response.ok && response.kind === 'pixels') {
    return { width: response.width, height: response.height, data: response.data };
  }
  return addBleedToPixelBuffer(page, bleedPx);
}
