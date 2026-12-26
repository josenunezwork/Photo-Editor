/**
 * Main-thread client for `combineGroupPhotos.worker.ts`. Keeps one dedicated worker alive for a Combine Group Photos
 * session, supports clean cancellation by terminating the worker, and rejects stale requests without leaking memory.
 */

import CombineGroupPhotosWorker from './combineGroupPhotos.worker?worker';
import type {
  AlignedShotInfo,
  CombineGroupWorkerRequest,
  CombineGroupWorkerResponse,
  FullResPatchLayer,
  GroupPhotoInput,
  GroupPhotoPick,
  PreviewSeamOutline,
  SpotThumbnail,
} from './combineGroupProtocol';

export interface CombineProgress {
  readonly fraction: number;
  readonly step: string;
}

export interface AlignedGroupResult {
  readonly refWidth: number;
  readonly refHeight: number;
  readonly previewWidth: number;
  readonly previewHeight: number;
  readonly bestBaseIndex: number;
  readonly shots: readonly AlignedShotInfo[];
  readonly previewRgba: Uint8Array;
  readonly matchedCount: number;
}

export interface RenderedGroupPreview {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly outlines: readonly PreviewSeamOutline[];
}

export interface RenderedGroupTile {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly originalRgba: Uint8Array | null;
}

export interface BuiltFullResGroup {
  readonly width: number;
  readonly height: number;
  readonly baseName: string;
  readonly baseRgba: Uint8Array;
  readonly layers: readonly FullResPatchLayer[];
}

interface PendingRequest {
  readonly kind: CombineGroupWorkerResponse['kind'];
  readonly resolve: (reply: CombineGroupWorkerResponse) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: (progress: CombineProgress) => void;
}

export class CombineGroupWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new CombineGroupPhotosWorker();
    worker.onmessage = (event: MessageEvent<CombineGroupWorkerResponse>) => {
      const reply = event.data;
      const entry = this.pending.get(reply.requestId);
      if (!entry) return;
      if (reply.kind === 'progress') {
        entry.onProgress?.({ fraction: reply.fraction, step: reply.step });
        return;
      }
      this.pending.delete(reply.requestId);
      if (reply.kind === 'error') {
        entry.reject(new Error(reply.message));
      } else if (reply.kind === entry.kind) {
        entry.resolve(reply);
      } else {
        entry.reject(new Error('Unexpected reply from the photo alignment worker.'));
      }
    };
    const failAll = () => {
      for (const [, entry] of this.pending) entry.reject(new Error('The photo alignment worker stopped unexpectedly.'));
      this.pending.clear();
      this.worker = null;
    };
    worker.onerror = failAll;
    worker.onmessageerror = failAll;
    this.worker = worker;
    return worker;
  }

  /** True while the backing worker instance is alive and holds the aligned session. */
  get isAlive(): boolean {
    return this.worker !== null;
  }

  /** Stops the running worker immediately and rejects all in-flight promises with an AbortError. */
  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    const aborted = new DOMException('Cancelled', 'AbortError');
    for (const [, entry] of this.pending) entry.reject(aborted as unknown as Error);
    this.pending.clear();
  }

  private send<K extends CombineGroupWorkerResponse['kind']>(
    buildRequest: (requestId: number) => CombineGroupWorkerRequest,
    expectedKind: K,
    signal?: AbortSignal,
    onProgress?: (progress: CombineProgress) => void,
  ): Promise<Extract<CombineGroupWorkerResponse, { kind: K }>> {
    if (signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    const worker = this.ensureWorker();
    const requestId = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        if (!this.pending.has(requestId)) return;
        // Heavy worker loops do not yield, so cancelling terminates the worker cleanly.
        this.dispose();
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(requestId, {
        kind: expectedKind,
        onProgress,
        resolve: (reply) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(reply as Extract<CombineGroupWorkerResponse, { kind: K }>);
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort);
          reject(error);
        },
      });
      worker.postMessage(buildRequest(requestId));
    });
  }

  async align(
    inputs: readonly GroupPhotoInput[],
    signal?: AbortSignal,
    onProgress?: (progress: CombineProgress) => void,
  ): Promise<AlignedGroupResult> {
    const reply = await this.send(
      (requestId) => ({ kind: 'align', requestId, inputs }),
      'aligned',
      signal,
      onProgress,
    );
    return {
      refWidth: reply.refWidth,
      refHeight: reply.refHeight,
      previewWidth: reply.previewWidth,
      previewHeight: reply.previewHeight,
      bestBaseIndex: reply.bestBaseIndex,
      shots: reply.shots,
      previewRgba: new Uint8Array(reply.previewRgba),
      matchedCount: reply.matchedCount,
    };
  }

  async sampleSpot(
    baseIndex: number,
    cx: number,
    cy: number,
    radius: number,
    signal?: AbortSignal,
  ): Promise<readonly SpotThumbnail[]> {
    const reply = await this.send(
      (requestId) => ({ kind: 'sample-spot', requestId, baseIndex, cx, cy, radius }),
      'spot-samples',
      signal,
    );
    return reply.samples;
  }

  async renderPreview(
    baseIndex: number,
    picks: readonly GroupPhotoPick[],
    signal?: AbortSignal,
  ): Promise<RenderedGroupPreview> {
    const reply = await this.send(
      (requestId) => ({ kind: 'render-preview', requestId, baseIndex, picks }),
      'preview-rendered',
      signal,
    );
    return {
      width: reply.width,
      height: reply.height,
      rgba: new Uint8Array(reply.rgba),
      outlines: reply.outlines,
    };
  }

  async renderTile(
    baseIndex: number,
    picks: readonly GroupPhotoPick[],
    rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
    signal?: AbortSignal,
  ): Promise<RenderedGroupTile> {
    const reply = await this.send(
      (requestId) => ({
        kind: 'render-tile',
        requestId,
        baseIndex,
        picks,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      }),
      'tile-rendered',
      signal,
    );
    return {
      x: reply.x,
      y: reply.y,
      width: reply.width,
      height: reply.height,
      rgba: new Uint8Array(reply.rgba),
      originalRgba: reply.originalRgba ? new Uint8Array(reply.originalRgba) : null,
    };
  }

  async buildFullRes(
    baseIndex: number,
    picks: readonly GroupPhotoPick[],
    signal?: AbortSignal,
    onProgress?: (progress: CombineProgress) => void,
  ): Promise<BuiltFullResGroup> {
    const reply = await this.send(
      (requestId) => ({ kind: 'build-full-res', requestId, baseIndex, picks }),
      'full-res-built',
      signal,
      onProgress,
    );
    return {
      width: reply.width,
      height: reply.height,
      baseName: reply.baseName,
      baseRgba: new Uint8Array(reply.baseRgba),
      layers: reply.layers,
    };
  }
}
