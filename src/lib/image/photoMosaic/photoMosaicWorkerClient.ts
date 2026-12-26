/**
 * Main-thread client and multi-worker pool for Photo Mosaic.
 *
 * Uses up to 4 parallel workers during photo-library analysis (so 1,000 photos analyze in a few seconds
 * off the UI thread), then keeps a single warm worker for target decoding, instant matching, and
 * low-memory strip rendering + PNG compression. Aborting or worker failure cleanly disposes the
 * terminated worker and spawns a fresh one on the next request.
 */

import PhotoMosaicWorker from './photoMosaic.worker?worker';
import type {
  MosaicGapColor,
  MosaicPhotoDescriptor,
  MosaicPlan,
  MosaicTargetTile,
  MosaicTileShape,
} from './photoMosaicTypes';
import type {
  AnalyzedPhotoResult,
  PhotoMosaicWorkerRequest,
  PhotoMosaicWorkerResponse,
  WorkerPhotoSourceItem,
  WorkerStripTileSpec,
} from './photoMosaicWorkerProtocol';

const MAX_ANALYZE_WORKERS = 4;

interface PendingWorkerReply {
  readonly resolve: (reply: PhotoMosaicWorkerResponse) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: (completed: number, total: number) => void;
}

class ManagedMosaicWorker {
  private readonly worker: Worker;
  private readonly pending = new Map<number, PendingWorkerReply>();
  private nextId = 1;
  private disposed = false;

  constructor() {
    this.worker = new PhotoMosaicWorker();
    this.worker.onmessage = (event: MessageEvent<PhotoMosaicWorkerResponse>) => {
      const reply = event.data;
      const entry = this.pending.get(reply.requestId);
      if (!entry) return;
      if (reply.kind === 'analyze-progress') {
        entry.onProgress?.(reply.completed, reply.total);
        return;
      }
      this.pending.delete(reply.requestId);
      if (reply.kind === 'error') {
        entry.reject(new Error(reply.message));
      } else {
        entry.resolve(reply);
      }
    };
    const failAll = () => {
      this.disposed = true;
      try { this.worker.terminate(); } catch { /* Already terminated. */ }
      for (const [, entry] of this.pending) {
        entry.reject(new Error('Photo Mosaic worker stopped unexpectedly.'));
      }
      this.pending.clear();
    };
    this.worker.onerror = failAll;
    this.worker.onmessageerror = failAll;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  send(
    build: (requestId: number) => PhotoMosaicWorkerRequest,
    transfer?: Transferable[],
    onProgress?: (completed: number, total: number) => void,
    signal?: AbortSignal,
  ): Promise<PhotoMosaicWorkerResponse> {
    if (this.disposed) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    if (signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));

    const requestId = this.nextId++;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(requestId);
        this.dispose();
        reject(new DOMException('Cancelled', 'AbortError'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      this.pending.set(requestId, {
        resolve: (reply) => {
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve(reply);
        },
        reject: (error) => {
          if (signal) signal.removeEventListener('abort', onAbort);
          reject(error);
        },
        onProgress,
      });

      const message = build(requestId);
      if (transfer && transfer.length > 0) {
        this.worker.postMessage(message, transfer);
      } else {
        this.worker.postMessage(message);
      }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.worker.terminate();
    const aborted = new DOMException('Cancelled', 'AbortError') as unknown as Error;
    for (const [, entry] of this.pending) entry.reject(aborted);
    this.pending.clear();
  }
}

export interface AnalyzePhotosOutput {
  readonly photos: readonly AnalyzedPhotoResult[];
  readonly skipped: number;
}

export interface DecodedTargetOutput {
  readonly width: number;
  readonly height: number;
  readonly analysisWidth: number;
  readonly analysisHeight: number;
  readonly analysisRgba: Uint8Array;
  readonly previewBlob: Blob;
}

export interface PngChunksOutput {
  readonly chunks: readonly Uint8Array<ArrayBuffer>[];
  readonly totalBytesWritten: number;
  readonly cachedPhotoIds?: readonly string[];
}

export class PhotoMosaicWorkerClient {
  private primaryWorker: ManagedMosaicWorker | null = null;
  private activePool: ManagedMosaicWorker[] = [];

  private ensurePrimary(): ManagedMosaicWorker {
    // Respawn automatically if the previous primary worker was aborted, disposed, or crashed.
    if (!this.primaryWorker || this.primaryWorker.isDisposed) {
      this.primaryWorker = new ManagedMosaicWorker();
    }
    return this.primaryWorker;
  }

  /** Decodes and auto-mattes a target image inside the worker so 24 MP targets never block the main thread. */
  async decodeTarget(
    blob: Blob,
    maxEdge: number,
    signal?: AbortSignal,
  ): Promise<DecodedTargetOutput> {
    const worker = this.ensurePrimary();
    const reply = await worker.send(
      (requestId) => ({ kind: 'decode-target', requestId, blob, maxEdge }),
      undefined,
      undefined,
      signal,
    );
    if (reply.kind !== 'target-decoded') {
      throw new Error('Unexpected response from Photo Mosaic target decoder.');
    }
    return {
      width: reply.width,
      height: reply.height,
      analysisWidth: reply.analysisWidth,
      analysisHeight: reply.analysisHeight,
      analysisRgba: new Uint8Array(reply.analysisRgba),
      previewBlob: reply.previewBlob,
    };
  }

  /**
   * Analyzes a set of photos in parallel across up to 4 Web Workers.
   * Each photo yields its 3×3 OKLab descriptors + saliency crops for all 3 tile shapes and a compact preview thumbnail.
   */
  async analyzePhotos(
    items: readonly WorkerPhotoSourceItem[],
    options: {
      readonly signal?: AbortSignal;
      readonly onProgress?: (completed: number, total: number) => void;
    } = {},
  ): Promise<AnalyzePhotosOutput> {
    if (items.length === 0) return { photos: [], skipped: 0 };
    const { signal, onProgress } = options;
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

    const hw = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
    const workerCount = Math.max(1, Math.min(MAX_ANALYZE_WORKERS, hw, Math.ceil(items.length / 8)));

    const buckets: WorkerPhotoSourceItem[][] = Array.from({ length: workerCount }, () => []);
    for (let i = 0; i < items.length; i += 1) {
      buckets[i % workerCount]!.push(items[i]!);
    }

    const pool = buckets.map(() => new ManagedMosaicWorker());
    this.activePool = pool;
    const progressPerWorker = new Int32Array(workerCount);
    const total = items.length;

    try {
      const replies = await Promise.all(
        pool.map((worker, idx) =>
          worker.send(
            (requestId) => ({ kind: 'analyze-batch', requestId, items: buckets[idx]! }),
            undefined,
            (done) => {
              progressPerWorker[idx] = done;
              let sum = 0;
              for (let k = 0; k < workerCount; k += 1) sum += progressPerWorker[k]!;
              onProgress?.(sum, total);
            },
            signal,
          ),
        ),
      );

      const allPhotos: AnalyzedPhotoResult[] = [];
      let skipped = 0;
      for (const reply of replies) {
        if (reply.kind === 'analyze-result') {
          for (const p of reply.photos) allPhotos.push(p);
          skipped += reply.skipped;
        }
      }
      allPhotos.sort((a, b) => a.index - b.index);
      return { photos: allPhotos, skipped };
    } finally {
      for (const worker of pool) worker.dispose();
      if (this.activePool === pool) this.activePool = [];
    }
  }

  /** Runs grid construction, 3×3 target extraction, and constrained 5-tile-spaced matching in a worker. */
  async matchPlan(params: {
    readonly targetWidth: number;
    readonly targetHeight: number;
    readonly targetAnalysisWidth: number;
    readonly targetAnalysisHeight: number;
    readonly targetAnalysisRgba: Uint8Array;
    readonly shape: MosaicTileShape;
    readonly columns: number;
    readonly gapRatio: number;
    readonly photos: readonly MosaicPhotoDescriptor[];
    readonly manualOverrides?: ReadonlyMap<number, number>;
    readonly signal?: AbortSignal;
  }): Promise<MosaicPlan> {
    const worker = this.ensurePrimary();
    // Copy analysis RGBA buffer so the caller's cached buffer remains reusable across slider changes.
    const rgbaCopy = new Uint8Array(params.targetAnalysisRgba.byteLength);
    rgbaCopy.set(params.targetAnalysisRgba);
    const overrides = params.manualOverrides ? Array.from(params.manualOverrides.entries()) : [];

    const reply = await worker.send(
      (requestId) => ({
        kind: 'match-plan',
        requestId,
        targetWidth: params.targetWidth,
        targetHeight: params.targetHeight,
        targetAnalysisWidth: params.targetAnalysisWidth,
        targetAnalysisHeight: params.targetAnalysisHeight,
        targetAnalysisRgba: rgbaCopy.buffer,
        shape: params.shape,
        columns: params.columns,
        gapRatio: params.gapRatio,
        photos: params.photos,
        manualOverrides: overrides,
      }),
      [rgbaCopy.buffer],
      undefined,
      params.signal,
    );

    if (reply.kind !== 'match-result') {
      throw new Error('Unexpected response from Photo Mosaic matcher.');
    }

    const targetTiles: MosaicTargetTile[] = reply.cells.map((cell, idx) => ({
      cell,
      oklab3x3: reply.targetOklab3x3[idx]!,
      srgb3x3: reply.targetSrgb3x3[idx]!,
      detailWeight: reply.targetDetailWeights[idx]!,
    }));

    return {
      targetWidth: params.targetWidth,
      targetHeight: params.targetHeight,
      shape: params.shape,
      columns: reply.columns,
      rows: reply.rows,
      gapRatio: params.gapRatio,
      cells: reply.cells,
      targetTiles,
      assignments: reply.assignments,
      usedUniqueCount: reply.usedUniqueCount,
      totalPhotos: params.photos.length,
      minSamePhotoDistance: reply.minSamePhotoDistance,
    };
  }

  /** Renders one horizontal strip of the mosaic off the main thread (RGBA or JPEG bytes). */
  async renderStrip(params: {
    readonly outputWidth: number;
    readonly outputHeight: number;
    readonly stripY: number;
    readonly stripHeight: number;
    readonly shape: MosaicTileShape;
    readonly gapRatio: number;
    readonly gapColor: MosaicGapColor;
    readonly tintStrength: number;
    readonly encodeJpegQuality: number | null;
    readonly tiles: readonly WorkerStripTileSpec[];
    readonly signal?: AbortSignal;
  }): Promise<{
    readonly width: number;
    readonly height: number;
    readonly rgba?: Uint8Array<ArrayBuffer>;
    readonly jpeg?: Uint8Array<ArrayBuffer>;
    readonly cachedPhotoIds: readonly string[];
  }> {
    const worker = this.ensurePrimary();
    const reply = await worker.send(
      (requestId) => ({
        kind: 'render-strip',
        requestId,
        outputWidth: params.outputWidth,
        outputHeight: params.outputHeight,
        stripY: params.stripY,
        stripHeight: params.stripHeight,
        shape: params.shape,
        gapRatio: params.gapRatio,
        gapColor: params.gapColor,
        tintStrength: params.tintStrength,
        encodeJpegQuality: params.encodeJpegQuality,
        tiles: params.tiles,
      }),
      undefined,
      undefined,
      params.signal,
    );
    if (reply.kind !== 'strip-result') {
      throw new Error('Unexpected response from Photo Mosaic renderer.');
    }
    return {
      width: reply.width,
      height: reply.height,
      ...(reply.rgba ? { rgba: new Uint8Array(reply.rgba) } : {}),
      ...(reply.jpeg ? { jpeg: new Uint8Array(reply.jpeg) } : {}),
      cachedPhotoIds: reply.cachedPhotoIds,
    };
  }

  /** Begins a streaming PNG export inside the worker and returns the header PNG chunks. */
  async beginPngExport(params: {
    readonly width: number;
    readonly height: number;
    readonly dpi?: number;
    readonly signal?: AbortSignal;
  }): Promise<PngChunksOutput> {
    const worker = this.ensurePrimary();
    const reply = await worker.send(
      (requestId) => ({
        kind: 'png-begin',
        requestId,
        width: params.width,
        height: params.height,
        dpi: params.dpi ?? 300,
      }),
      undefined,
      undefined,
      params.signal,
    );
    if (reply.kind !== 'png-chunks') {
      throw new Error('Unexpected response from Photo Mosaic PNG encoder.');
    }
    return {
      chunks: reply.chunks.map((buf) => new Uint8Array(buf)),
      totalBytesWritten: reply.totalBytesWritten,
    };
  }

  /** Renders one strip and compresses its PNG IDAT chunks entirely inside the worker. */
  async renderPngStrip(params: {
    readonly outputWidth: number;
    readonly outputHeight: number;
    readonly stripY: number;
    readonly stripHeight: number;
    readonly shape: MosaicTileShape;
    readonly gapRatio: number;
    readonly gapColor: MosaicGapColor;
    readonly tintStrength: number;
    readonly tiles: readonly WorkerStripTileSpec[];
    readonly signal?: AbortSignal;
  }): Promise<PngChunksOutput> {
    const worker = this.ensurePrimary();
    const reply = await worker.send(
      (requestId) => ({
        kind: 'render-png-strip',
        requestId,
        outputWidth: params.outputWidth,
        outputHeight: params.outputHeight,
        stripY: params.stripY,
        stripHeight: params.stripHeight,
        shape: params.shape,
        gapRatio: params.gapRatio,
        gapColor: params.gapColor,
        tintStrength: params.tintStrength,
        tiles: params.tiles,
      }),
      undefined,
      undefined,
      params.signal,
    );
    if (reply.kind !== 'png-chunks') {
      throw new Error('Unexpected response from Photo Mosaic PNG strip encoder.');
    }
    return {
      chunks: reply.chunks.map((buf) => new Uint8Array(buf)),
      totalBytesWritten: reply.totalBytesWritten,
      cachedPhotoIds: reply.cachedPhotoIds,
    };
  }

  /** Flushes trailing IDAT and IEND chunks from the worker's streaming PNG encoder. */
  async finishPngExport(signal?: AbortSignal): Promise<PngChunksOutput> {
    const worker = this.ensurePrimary();
    const reply = await worker.send(
      (requestId) => ({ kind: 'png-finish', requestId }),
      undefined,
      undefined,
      signal,
    );
    if (reply.kind !== 'png-chunks') {
      throw new Error('Unexpected response from Photo Mosaic PNG finish.');
    }
    return {
      chunks: reply.chunks.map((buf) => new Uint8Array(buf)),
      totalBytesWritten: reply.totalBytesWritten,
    };
  }

  async clearRenderCache(): Promise<void> {
    if (!this.primaryWorker || this.primaryWorker.isDisposed) {
      this.primaryWorker = null;
      return;
    }
    try {
      await this.primaryWorker.send((requestId) => ({ kind: 'clear-cache', requestId }));
    } catch {
      if (this.primaryWorker?.isDisposed) this.primaryWorker = null;
    }
  }

  dispose(): void {
    for (const worker of this.activePool) worker.dispose();
    this.activePool = [];
    if (this.primaryWorker) {
      this.primaryWorker.dispose();
      this.primaryWorker = null;
    }
  }
}
