/**
 * Main-thread client for `panorama.worker.ts`. Keeps one dedicated worker alive for a Join into a Panorama session,
 * supports streaming full-resolution tile delivery with 1-tile backpressure, immediate cancellation by terminating the
 * worker, and clean disposal on close.
 */

import PanoramaWorker from './panorama.worker?worker';
import type { PanoramaProjection } from './panoramaGeometry';
import type {
  PanoramaOutputSizeInfo,
  PanoramaPhotoInput,
  PanoramaWorkerRequest,
  PanoramaWorkerResponse,
} from './panoramaProtocol';

export interface PanoramaProgress {
  readonly fraction: number;
  readonly step: string;
}

export interface AnalyzedPanoramaResult {
  readonly matchedCount: number;
  readonly excludedNames: readonly string[];
  readonly projection: PanoramaProjection;
  readonly previewWidth: number;
  readonly previewHeight: number;
  readonly previewRgba: Uint8Array;
  readonly sizeInfo: PanoramaOutputSizeInfo;
}

export interface RenderedPanoramaPreview {
  readonly quality: 'fast' | 'sharp';
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly sizeInfo: PanoramaOutputSizeInfo;
}

export interface BuiltFullResPanorama {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly sizeInfo: PanoramaOutputSizeInfo;
  readonly baseTitle: string;
}

export interface FullResStartInfo {
  readonly width: number;
  readonly height: number;
  readonly sizeInfo: PanoramaOutputSizeInfo;
  readonly baseTitle: string;
  readonly tileCount: number;
}

export interface FullResTileChunk {
  readonly tileIndex: number;
  readonly tileCount: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rgba: Uint8Array;
}

export interface FullResStreamSummary {
  readonly width: number;
  readonly height: number;
  readonly sizeInfo: PanoramaOutputSizeInfo;
  readonly baseTitle: string;
  readonly peakTrackedBytes: number;
  readonly peakJsHeapBytes: number | null;
}

export interface FullResStreamCallbacks {
  readonly onStart: (info: FullResStartInfo) => Promise<boolean> | boolean;
  readonly onTile: (tile: FullResTileChunk) => Promise<void> | void;
  readonly onProgress?: (progress: PanoramaProgress) => void;
}

interface PendingRequest {
  readonly kind: PanoramaWorkerResponse['kind'];
  readonly resolve: (reply: PanoramaWorkerResponse) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: (progress: PanoramaProgress) => void;
  readonly stream?: {
    readonly onStart: (info: FullResStartInfo) => Promise<boolean> | boolean;
    readonly onTile: (tile: FullResTileChunk) => Promise<void> | void;
  };
}

export class PanoramaWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new PanoramaWorker();
    worker.onmessage = (event: MessageEvent<PanoramaWorkerResponse>) => {
      const reply = event.data;
      const entry = this.pending.get(reply.requestId);
      if (!entry) return;
      if (reply.kind === 'progress') {
        entry.onProgress?.({ fraction: reply.fraction, step: reply.step });
        return;
      }
      if (reply.kind === 'full-res-start' && entry.stream) {
        const requestId = reply.requestId;
        void Promise.resolve(entry.stream.onStart({
          width: reply.width,
          height: reply.height,
          sizeInfo: reply.sizeInfo,
          baseTitle: reply.baseTitle,
          tileCount: reply.tileCount,
        })).then((proceed) => {
          if (!this.pending.has(requestId) || this.worker !== worker) return;
          worker.postMessage({ kind: 'ack-tile', requestId, proceed } satisfies PanoramaWorkerRequest);
          if (!proceed) {
            this.pending.delete(requestId);
            entry.resolve({
              kind: 'full-res-done',
              requestId,
              width: reply.width,
              height: reply.height,
              sizeInfo: reply.sizeInfo,
              baseTitle: reply.baseTitle,
              peakTrackedBytes: 0,
              peakJsHeapBytes: null,
            });
          }
        }, (error: unknown) => {
          if (!this.pending.has(requestId)) return;
          if (this.worker === worker) {
            worker.postMessage({ kind: 'ack-tile', requestId, proceed: false } satisfies PanoramaWorkerRequest);
          }
          this.pending.delete(requestId);
          entry.reject(error instanceof Error ? error : new Error('Could not prepare the panorama canvas.'));
        });
        return;
      }
      if (reply.kind === 'full-res-tile' && entry.stream) {
        const requestId = reply.requestId;
        void Promise.resolve(entry.stream.onTile({
          tileIndex: reply.tileIndex,
          tileCount: reply.tileCount,
          x: reply.x,
          y: reply.y,
          w: reply.w,
          h: reply.h,
          rgba: new Uint8Array(reply.rgba),
        })).then(() => {
          if (!this.pending.has(requestId) || this.worker !== worker) return;
          worker.postMessage({ kind: 'ack-tile', requestId, proceed: true } satisfies PanoramaWorkerRequest);
        }, (error: unknown) => {
          if (!this.pending.has(requestId)) return;
          if (this.worker === worker) {
            worker.postMessage({ kind: 'ack-tile', requestId, proceed: false } satisfies PanoramaWorkerRequest);
          }
          this.pending.delete(requestId);
          entry.reject(error instanceof Error ? error : new Error('Could not upload a panorama tile.'));
        });
        return;
      }
      this.pending.delete(reply.requestId);
      if (reply.kind === 'error') {
        entry.reject(new Error(reply.message));
      } else if (reply.kind === entry.kind) {
        entry.resolve(reply);
      } else {
        entry.reject(new Error('Unexpected reply from the panorama worker.'));
      }
    };
    const failAll = () => {
      for (const [, entry] of this.pending) entry.reject(new Error('The panorama worker stopped unexpectedly.'));
      this.pending.clear();
      this.worker = null;
    };
    worker.onerror = failAll;
    worker.onmessageerror = failAll;
    this.worker = worker;
    return worker;
  }

  get isAlive(): boolean {
    return this.worker !== null;
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    const aborted = new DOMException('Cancelled', 'AbortError');
    for (const [, entry] of this.pending) entry.reject(aborted as unknown as Error);
    this.pending.clear();
  }

  private send<K extends PanoramaWorkerResponse['kind']>(
    buildRequest: (requestId: number) => PanoramaWorkerRequest,
    expectedKind: K,
    signal?: AbortSignal,
    onProgress?: (progress: PanoramaProgress) => void,
    stream?: PendingRequest['stream'],
    transfer?: Transferable[],
  ): Promise<Extract<PanoramaWorkerResponse, { kind: K }>> {
    if (signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    const worker = this.ensureWorker();
    const requestId = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        if (!this.pending.has(requestId)) return;
        this.dispose();
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(requestId, {
        kind: expectedKind,
        onProgress,
        stream,
        resolve: (reply) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(reply as Extract<PanoramaWorkerResponse, { kind: K }>);
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort);
          reject(error);
        },
      });
      if (transfer && transfer.length > 0) worker.postMessage(buildRequest(requestId), transfer);
      else worker.postMessage(buildRequest(requestId));
    });
  }

  async analyze(
    inputs: readonly PanoramaPhotoInput[],
    limits: { readonly maxTextureSize: number; readonly maxOutputPixels: number },
    signal?: AbortSignal,
    onProgress?: (progress: PanoramaProgress) => void,
  ): Promise<AnalyzedPanoramaResult> {
    const transfer: Transferable[] = [];
    for (const input of inputs) {
      if (input.exifHeader) transfer.push(input.exifHeader);
    }
    const reply = await this.send(
      (requestId) => ({
        kind: 'analyze',
        requestId,
        inputs,
        maxTextureSize: limits.maxTextureSize,
        maxOutputPixels: limits.maxOutputPixels,
      }),
      'analyzed',
      signal,
      onProgress,
      undefined,
      transfer,
    );
    return {
      matchedCount: reply.matchedCount,
      excludedNames: reply.excludedNames,
      projection: reply.projection,
      previewWidth: reply.previewWidth,
      previewHeight: reply.previewHeight,
      previewRgba: new Uint8Array(reply.previewRgba),
      sizeInfo: reply.sizeInfo,
    };
  }

  async renderPreview(
    options: {
      readonly cropToRectangle: boolean;
      readonly horizonTiltDeg: number;
      readonly quality: 'fast' | 'sharp';
      readonly maxTextureSize: number;
      readonly maxOutputPixels: number;
    },
    signal?: AbortSignal,
  ): Promise<RenderedPanoramaPreview> {
    const reply = await this.send(
      (requestId) => ({
        kind: 'render-preview',
        requestId,
        cropToRectangle: options.cropToRectangle,
        horizonTiltDeg: options.horizonTiltDeg,
        quality: options.quality,
        maxTextureSize: options.maxTextureSize,
        maxOutputPixels: options.maxOutputPixels,
      }),
      'preview-rendered',
      signal,
    );
    return {
      quality: reply.quality,
      width: reply.width,
      height: reply.height,
      rgba: new Uint8Array(reply.rgba),
      sizeInfo: reply.sizeInfo,
    };
  }

  /** Streams full-resolution 512x512 tiles directly from the worker with 1-tile backpressure (zero monolithic RAM). */
  async buildFullResStreaming(
    options: {
      readonly cropToRectangle: boolean;
      readonly horizonTiltDeg: number;
      readonly maxTextureSize: number;
      readonly maxOutputPixels: number;
    },
    callbacks: FullResStreamCallbacks,
    signal?: AbortSignal,
  ): Promise<FullResStreamSummary> {
    const reply = await this.send(
      (requestId) => ({
        kind: 'build-full-res',
        requestId,
        cropToRectangle: options.cropToRectangle,
        horizonTiltDeg: options.horizonTiltDeg,
        maxTextureSize: options.maxTextureSize,
        maxOutputPixels: options.maxOutputPixels,
      }),
      'full-res-done',
      signal,
      callbacks.onProgress,
      { onStart: callbacks.onStart, onTile: callbacks.onTile },
    );
    return {
      width: reply.width,
      height: reply.height,
      sizeInfo: reply.sizeInfo,
      baseTitle: reply.baseTitle,
      peakTrackedBytes: reply.peakTrackedBytes,
      peakJsHeapBytes: reply.peakJsHeapBytes,
    };
  }
}
