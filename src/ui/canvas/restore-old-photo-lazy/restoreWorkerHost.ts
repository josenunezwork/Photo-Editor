import type { FullResPixelLayerSpec, PreviewRepairLayers } from '@/lib/restoreOldPhoto/applyOldPhotoRestore';
import type { RestoreFaultId, RestorePhotoAnalysis } from '@/lib/restoreOldPhoto/restoreTypes';

import RestoreOldPhotoWorker from './restoreOldPhoto.worker?worker';
import {
  previewFromTransfer,
  type RestoreWorkerRequest,
  type RestoreWorkerResponse,
} from './restoreWorkerProtocol';

export interface AnalyzedPhotoPayload {
  readonly analysis: RestorePhotoAnalysis;
  readonly preview: PreviewRepairLayers;
}

function runWorkerRequest<T>(
  request: RestoreWorkerRequest,
  transfer: Transferable[],
  options: {
    readonly signal?: AbortSignal;
    readonly onProgress?: (fraction: number, stage: string) => void;
    readonly mapResult: (response: RestoreWorkerResponse) => T | null;
  },
): Promise<T | null> {
  if (options.signal?.aborted) return Promise.resolve(null);
  return new Promise<T | null>((resolve) => {
    const worker = new RestoreOldPhotoWorker();
    let settled = false;
    const finish = (value: T | null) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      resolve(value);
    };
    const onAbort = () => finish(null);
    options.signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent<RestoreWorkerResponse>) => {
      const msg = event.data;
      if (msg.kind === 'progress') {
        options.onProgress?.(msg.fraction, msg.stage);
        return;
      }
      if (msg.kind === 'failed') {
        finish(null);
        return;
      }
      finish(options.mapResult(msg));
    };
    worker.onerror = () => finish(null);
    worker.postMessage(request, transfer);
  });
}

/** Analyze the photo off the main thread and precompute preview pixel-repair layers. */
export function analyzeOldPhotoInWorker(
  width: number,
  height: number,
  pixels: Uint8Array,
  previewMaxEdge: number,
  options: { readonly signal?: AbortSignal; readonly onProgress?: (fraction: number, stage: string) => void } = {},
): Promise<AnalyzedPhotoPayload | null> {
  const copy = new Uint8Array(pixels);
  return runWorkerRequest<AnalyzedPhotoPayload>(
    { kind: 'analyze', width, height, pixels: copy.buffer, previewMaxEdge },
    [copy.buffer],
    {
      signal: options.signal,
      onProgress: options.onProgress,
      mapResult: (msg) => (msg.kind === 'analyzed'
        ? { analysis: msg.analysis, preview: previewFromTransfer(msg.preview) }
        : null),
    },
  );
}

/** Build full-resolution pixel repair layers off the main thread for Keep. */
export function renderFullResRestoreInWorker(
  width: number,
  height: number,
  pixels: Uint8Array,
  analysis: RestorePhotoAnalysis,
  enabled: readonly RestoreFaultId[],
  angleStrength: number,
  allowCrop: boolean,
  options: { readonly signal?: AbortSignal; readonly onProgress?: (fraction: number, stage: string) => void } = {},
): Promise<FullResPixelLayerSpec[] | null> {
  const copy = new Uint8Array(pixels);
  return runWorkerRequest<FullResPixelLayerSpec[]>(
    { kind: 'render-full', width, height, pixels: copy.buffer, analysis, enabled, angleStrength, allowCrop },
    [copy.buffer],
    {
      signal: options.signal,
      onProgress: options.onProgress,
      mapResult: (msg) => (msg.kind === 'rendered-full'
        ? msg.layers.map((entry) => ({
          id: entry.id,
          x: entry.x,
          y: entry.y,
          width: entry.width,
          height: entry.height,
          pixels: new Uint8Array(entry.pixels),
        }))
        : null),
    },
  );
}
