import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

import type {
  AlignedLayerOutcome,
  AlignPhotosWorkerRequest,
  AlignPhotosWorkerResponse,
} from './alignPhotosProtocol';
import { createAlignPhotosWorker } from './alignPhotosWorkerFactory';
import {
  alignPreparedPair,
  IDENTITY_HOMOGRAPHY,
  prepareAlignPhoto,
  type PreparedAlignPhoto,
} from './subpixelHomography';

export class AlignPhotosCancelledError extends Error {
  constructor() {
    super('Alignment was cancelled.');
    this.name = 'AlignPhotosCancelledError';
  }
}

export interface AlignPhotosRunOptions {
  readonly width: number;
  readonly height: number;
  readonly referenceIndex: number;
  readonly skipIndices?: readonly number[];
  /** Isolated document-space RGBA readbacks. Backing buffers are transferred zero-copy when using a worker. */
  readonly layers: readonly Uint8ClampedArray[];
  readonly signal?: AbortSignal;
  readonly onProgress?: (fraction: number, step: string) => void;
}

export interface AlignPhotosRealignOptions {
  readonly referenceIndex: number;
  readonly skipIndices?: readonly number[];
  readonly signal?: AbortSignal;
  readonly onProgress?: (fraction: number, step: string) => void;
}

export interface AlignPhotosRunResult {
  readonly referenceIndex: number;
  readonly alignments: readonly AlignedLayerOutcome[];
}

/**
 * Cancellable main-thread client for `alignPhotos.worker.ts`.
 * Cancelling via `AbortSignal` or `dispose()` terminates the worker immediately so long 24 MP
 * runs never keep allocating or burning CPU in the background.
 */
export class AlignPhotosWorkerClient {
  #worker: Worker | null = null;

  #fallbackPrepared: readonly PreparedAlignPhoto[] | null = null;

  #requestId = 0;

  get hasSession(): boolean {
    return this.#worker !== null || this.#fallbackPrepared !== null;
  }

  async align(options: AlignPhotosRunOptions): Promise<AlignPhotosRunResult> {
    const { width, height, referenceIndex, skipIndices, layers, signal, onProgress } = options;
    if (signal?.aborted) throw new AlignPhotosCancelledError();

    // Non-browser fallback (jsdom / Node tests).
    if (typeof Worker !== 'function') {
      const images: RgbaImage[] = layers.map((data) => ({ width, height, data }));
      onProgress?.(0.1, 'Finding shared points…');
      this.#fallbackPrepared = images.map((img) => prepareAlignPhoto(img, 900, 800));
      return runPreparedFallback(this.#fallbackPrepared, referenceIndex, skipIndices, onProgress);
    }

    const requestId = ++this.#requestId;
    this.terminate();
    const worker = createAlignPhotosWorker();
    this.#worker = worker;

    const seen = new Set<ArrayBuffer>();
    const buffers: ArrayBuffer[] = layers.map((layer) => {
      const own = layer.buffer instanceof ArrayBuffer
        && layer.byteOffset === 0
        && layer.byteLength === layer.buffer.byteLength
        && !seen.has(layer.buffer);
      const buf = own ? layer.buffer : layer.slice().buffer;
      seen.add(buf);
      return buf;
    });

    const payload: AlignPhotosWorkerRequest = {
      kind: 'align',
      requestId,
      width,
      height,
      referenceIndex,
      ...(skipIndices && skipIndices.length > 0 ? { skipIndices } : {}),
      layers: buffers,
    };

    return this.#send(worker, requestId, payload, buffers, signal, onProgress);
  }

  /** Re-aligns using the worker's cached prepared session when switching the Keep still layer. */
  async realign(options: AlignPhotosRealignOptions): Promise<AlignPhotosRunResult | null> {
    const { referenceIndex, skipIndices, signal, onProgress } = options;
    if (signal?.aborted) throw new AlignPhotosCancelledError();

    if (typeof Worker !== 'function') {
      if (!this.#fallbackPrepared) return null;
      return runPreparedFallback(this.#fallbackPrepared, referenceIndex, skipIndices, onProgress);
    }

    const worker = this.#worker;
    if (!worker) return null;
    const requestId = ++this.#requestId;
    const payload: AlignPhotosWorkerRequest = {
      kind: 'realign',
      requestId,
      referenceIndex,
      ...(skipIndices && skipIndices.length > 0 ? { skipIndices } : {}),
    };
    return this.#send(worker, requestId, payload, [], signal, onProgress);
  }

  #send(
    worker: Worker,
    requestId: number,
    payload: AlignPhotosWorkerRequest,
    transfer: ArrayBuffer[],
    signal?: AbortSignal,
    onProgress?: (fraction: number, step: string) => void,
  ): Promise<AlignPhotosRunResult> {
    return new Promise<AlignPhotosRunResult>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        signal?.removeEventListener('abort', onAbort);
      };
      const onMessage = (event: MessageEvent) => {
        if (settled) return;
        const msg = event.data as AlignPhotosWorkerResponse | null;
        if (!msg || typeof msg !== 'object' || msg.requestId !== requestId) return;
        if (msg.kind === 'progress') {
          onProgress?.(msg.fraction, msg.step);
          return;
        }
        settled = true;
        cleanup();
        if (msg.kind === 'ok') {
          resolve({ referenceIndex: msg.referenceIndex, alignments: msg.alignments });
        } else {
          reject(new Error(msg.reason));
        }
      };
      const onError = () => {
        if (settled) return;
        settled = true;
        cleanup();
        this.terminate();
        reject(new Error('The alignment worker stopped unexpectedly.'));
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        this.terminate();
        reject(new AlignPhotosCancelledError());
      };

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        worker.postMessage(payload, transfer);
      } catch {
        onError();
      }
    });
  }

  terminate(): void {
    this.#fallbackPrepared = null;
    const worker = this.#worker;
    this.#worker = null;
    if (worker) {
      try { worker.terminate(); } catch { /* already gone */ }
    }
  }

  dispose(): void {
    this.terminate();
  }
}

function runPreparedFallback(
  prepared: readonly PreparedAlignPhoto[],
  referenceIndex: number,
  skipIndices: readonly number[] | undefined,
  onProgress?: (fraction: number, step: string) => void,
): AlignPhotosRunResult {
  const skipSet = new Set(skipIndices ?? []);
  const ref = prepared[referenceIndex]!;
  const alignments: AlignedLayerOutcome[] = prepared.map((_, i) => {
    if (i === referenceIndex || skipSet.has(i)) {
      return {
        layerIndex: i, aligned: i === referenceIndex, forwardH: IDENTITY_HOMOGRAPHY, backwardH: IDENTITY_HOMOGRAPHY,
        inlierCount: i === referenceIndex ? ref.features.keypoints.length : 0,
        overlapFraction: i === referenceIndex ? 1 : 0, overlapZncc: i === referenceIndex ? 1 : 0,
        edgeAgreement: i === referenceIndex ? 1 : 0, isIdentity: true, reason: 'ok',
      };
    }
    const res = alignPreparedPair(ref, prepared[i]!, { minOverlap: 0.15, refineSubpixel: true });
    return {
      layerIndex: i, aligned: res.aligned, forwardH: res.forwardH, backwardH: res.backwardH,
      inlierCount: res.inlierCount, overlapFraction: res.overlapFraction, overlapZncc: res.overlapZncc,
      edgeAgreement: res.edgeAgreement, isIdentity: res.isIdentity, reason: res.reason,
    };
  });
  onProgress?.(1, 'Done');
  return { referenceIndex, alignments };
}
