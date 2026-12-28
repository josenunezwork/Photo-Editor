/**
 * Main-thread client for `hidePrivateDetails.worker.ts`. Supports cancellation by terminating and recreating the
 * worker cleanly so long 24 MP operations stop immediately and leave no work behind.
 */

import HidePrivateDetailsWorker from './hidePrivateDetails.worker?worker';
import HidePrivateFindWorker from './hidePrivateFind.worker?worker';
import {
  serializeRegionForWorker,
  type HidePrivateWorkerRequest,
  type HidePrivateWorkerResponse,
} from './hidePrivateDetailsProtocol';
import type {
  HidePrivateContours,
  HidePrivateMask,
  HidePrivateRect,
  HidePrivateRegion,
  HidePrivateStyle,
} from './hidePrivateTypes';
import type { DetectedTextOrPlate } from './findPrivateDetails';
import type { RenderedRedactionTileSet } from './redactPixels';

interface PendingCall {
  readonly resolve: (reply: HidePrivateWorkerResponse) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: (fraction: number) => void;
}

function ownsWholeArrayBuffer(view: ArrayBufferView): boolean {
  return view.buffer instanceof ArrayBuffer && view.byteOffset === 0 && view.byteLength === view.buffer.byteLength;
}

export interface FindTextAndPlatesOptions {
  readonly skipAttack?: boolean;
  readonly maxAttackPasses?: number;
  readonly wantSmallPrintSeeds?: boolean;
  readonly onProgress?: (fraction: number) => void;
}

export interface FindTextAndPlatesResult {
  readonly items: readonly DetectedTextOrPlate[];
  readonly smallPrintSeeds: readonly HidePrivateRect[];
}

export class HidePrivateDetailsWorkerClient {
  private worker: Worker | null = null;
  private findWorker: Worker | null = null;
  private nextId = 0;
  private readonly pending = new Map<number, PendingCall>();
  private disposed = false;

  private wireWorker(worker: Worker, kind: 'render' | 'find'): Worker {
    worker.onmessage = (event: MessageEvent<HidePrivateWorkerResponse>) => {
      const msg = event.data;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      if (msg.kind === 'progress') {
        entry.onProgress?.(msg.fraction);
        return;
      }
      this.pending.delete(msg.id);
      if (msg.kind === 'error') {
        entry.reject(new Error(msg.message));
      } else {
        entry.resolve(msg);
      }
    };
    worker.onerror = (event) => {
      this.failAll(new Error(event.message || 'The privacy worker stopped unexpectedly.'));
      this.resetWorker(kind);
    };
    return worker;
  }

  private ensureWorker(kind: 'render' | 'find' = 'render'): Worker {
    if (this.disposed) throw new DOMException('Cancelled', 'AbortError');
    if (kind === 'find') {
      this.findWorker ??= this.wireWorker(new HidePrivateFindWorker(), 'find');
      return this.findWorker;
    }
    this.worker ??= this.wireWorker(new HidePrivateDetailsWorker(), 'render');
    return this.worker;
  }

  private resetWorker(kind?: 'render' | 'find'): void {
    if ((!kind || kind === 'render') && this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if ((!kind || kind === 'find') && this.findWorker) {
      this.findWorker.terminate();
      this.findWorker = null;
    }
  }

  private failAll(error: Error): void {
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
  }

  private send<K extends HidePrivateWorkerResponse['kind']>(
    build: (id: number) => { readonly request: HidePrivateWorkerRequest; readonly transfer: Transferable[] },
    expectedKind: K,
    signal?: AbortSignal,
    onProgress?: (fraction: number) => void,
    terminateOnAbort = false,
    workerKind: 'render' | 'find' = 'render',
  ): Promise<Extract<HidePrivateWorkerResponse, { kind: K }>> {
    if (signal?.aborted || this.disposed) {
      return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    }
    const worker = this.ensureWorker(workerKind);
    const id = ++this.nextId;
    const { request, transfer } = build(id);

    return new Promise((resolve, reject) => {
      const onAbort = () => {
        if (!this.pending.delete(id)) return;
        if (terminateOnAbort) {
          this.failAll(new DOMException('Cancelled', 'AbortError'));
          this.resetWorker(workerKind);
        }
        reject(new DOMException('Cancelled', 'AbortError'));
      };
      const cleanup = () => signal?.removeEventListener('abort', onAbort);
      signal?.addEventListener('abort', onAbort, { once: true });

      this.pending.set(id, {
        ...(onProgress ? { onProgress } : {}),
        resolve: (msg) => {
          cleanup();
          if (msg.kind !== expectedKind) {
            reject(new Error('Unexpected response from privacy worker.'));
            return;
          }
          resolve(msg as Extract<HidePrivateWorkerResponse, { kind: K }>);
        },
        reject: (err) => {
          cleanup();
          reject(err);
        },
      });
      worker.postMessage(request, transfer);
    });
  }

  async findTextAndPlates(
    rgba: Uint8Array,
    width: number,
    height: number,
    docWidth: number,
    docHeight: number,
    faceRects: readonly HidePrivateRect[],
    signal?: AbortSignal,
    options?: FindTextAndPlatesOptions,
  ): Promise<FindTextAndPlatesResult> {
    const copy = rgba.slice().buffer;
    const res = await this.send(
      (id) => ({
        request: {
          id,
          kind: 'find-text-and-plates',
          width,
          height,
          docWidth,
          docHeight,
          rgba: copy,
          faceRects,
          ...(options?.skipAttack ? { skipAttack: true } : {}),
          ...(options?.maxAttackPasses !== undefined ? { maxAttackPasses: options.maxAttackPasses } : {}),
          ...(options?.wantSmallPrintSeeds ? { wantSmallPrintSeeds: true } : {}),
        },
        transfer: [copy],
      }),
      'found-text-and-plates',
      signal,
      options?.onProgress,
      true,
      'find',
    );
    return {
      items: res.items.map(({ kind, rect, score, mask, contours }): DetectedTextOrPlate => ({
        kind,
        rect,
        score,
        ...(mask ? { mask: { width: mask.width, height: mask.height, alpha: new Uint8Array(mask.alpha) } } : {}),
        ...(contours ? { contours } : {}),
      })),
      smallPrintSeeds: res.smallPrintSeeds ?? [],
    };
  }

  /** Transfers a freshly returned document-sized `askObjectSelector` mask to the worker for compaction. */
  async compactClickMask(
    mask: Float32Array,
    docWidth: number,
    docHeight: number,
    docX: number,
    docY: number,
    signal?: AbortSignal,
  ): Promise<{ readonly rect: HidePrivateRect; readonly mask: HidePrivateMask; readonly contours: HidePrivateContours } | null> {
    const buf = ownsWholeArrayBuffer(mask) ? (mask.buffer as ArrayBuffer) : mask.slice().buffer;
    const res = await this.send(
      (id) => ({
        request: { id, kind: 'compact-click-mask', mask: buf, docWidth, docHeight, docX, docY },
        transfer: [buf],
      }),
      'compacted-click-mask',
      signal,
    );
    if (!res.result) return null;
    return {
      rect: res.result.rect,
      mask: { width: res.result.maskWidth, height: res.result.maskHeight, alpha: new Uint8Array(res.result.maskAlpha) },
      contours: res.result.contours,
    };
  }

  async renderPreview(
    rgba: Uint8Array,
    width: number,
    height: number,
    docWidth: number,
    docHeight: number,
    regions: readonly HidePrivateRegion[],
    style: HidePrivateStyle,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    const copy = rgba.slice().buffer;
    const serialized = regions.map(serializeRegionForWorker);
    const transfers: Transferable[] = [copy];
    for (const s of serialized) transfers.push(...s.transfers);
    const res = await this.send(
      (id) => ({
        request: {
          id,
          kind: 'render-preview',
          width,
          height,
          docWidth,
          docHeight,
          rgba: copy,
          regions: serialized.map((s) => s.item),
          style,
        },
        transfer: transfers,
      }),
      'rendered-preview',
      signal,
    );
    return new Uint8Array(res.rgba);
  }

  async renderFull(
    rgba: Uint8Array,
    width: number,
    height: number,
    regions: readonly HidePrivateRegion[],
    style: HidePrivateStyle,
    signal?: AbortSignal,
    onProgress?: (fraction: number) => void,
    transferSource = false,
  ): Promise<RenderedRedactionTileSet | null> {
    const sourceBuf = transferSource && ownsWholeArrayBuffer(rgba) ? (rgba.buffer as ArrayBuffer) : rgba.slice().buffer;
    const serialized = regions.map(serializeRegionForWorker);
    const transfers: Transferable[] = [sourceBuf];
    for (const s of serialized) transfers.push(...s.transfers);
    const res = await this.send(
      (id) => ({
        request: {
          id,
          kind: 'render-full',
          width,
          height,
          rgba: sourceBuf,
          regions: serialized.map((s) => s.item),
          style,
        },
        transfer: transfers,
      }),
      'rendered-full',
      signal,
      onProgress,
      true,
    );
    if (!res.tileSet) return null;
    return {
      unionRect: res.tileSet.unionRect,
      tiles: res.tileSet.tiles.map((tile) => ({
        x: tile.x,
        y: tile.y,
        width: tile.width,
        height: tile.height,
        rgba: new Uint8Array(tile.rgba),
        mask: new Uint8Array(tile.mask),
      })),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.failAll(new DOMException('Cancelled', 'AbortError'));
    this.resetWorker();
  }
}
