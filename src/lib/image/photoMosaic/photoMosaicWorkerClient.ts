import PhotoMosaicWorker from './photoMosaic.worker?worker';
import type { MosaicPhotoDescriptor, MosaicPlan, MosaicTileCell, MosaicTileShape } from './photoMosaicCore';

export interface WorkerPhotoSourceItem { readonly index: number; readonly photoId: string; readonly name: string; readonly blob: Blob }
export interface AnalyzedPhotoResult {
  readonly index: number; readonly photoId: string; readonly name: string;
  readonly width: number; readonly height: number; readonly thumbWidth: number; readonly thumbHeight: number;
  readonly thumbRgba: ArrayBuffer;
  readonly byShape: Readonly<Record<MosaicTileShape, { readonly cropX: number; readonly cropY: number; readonly oklab3x3: Float32Array }>>;
}
export interface WorkerStripTileSpec {
  readonly cell: MosaicTileCell; readonly photoId: string;
  readonly cropX: number; readonly cropY: number; readonly target3x3Rgb: Uint8Array; readonly blob: Blob | null;
}

export type MosaicWorkerReq =
  | { readonly kind: 'analyze-batch'; readonly requestId: number; readonly items: readonly WorkerPhotoSourceItem[] }
  | {
    readonly kind: 'match-plan'; readonly requestId: number; readonly targetWidth: number; readonly targetHeight: number;
    readonly targetAnalysisWidth: number; readonly targetAnalysisHeight: number; readonly targetAnalysisRgba: ArrayBuffer;
    readonly shape: MosaicTileShape; readonly columns: number; readonly gapRatio: number;
    readonly photos: readonly MosaicPhotoDescriptor[]; readonly manualOverrides: readonly (readonly [number, number])[];
  }
  | {
    readonly kind: 'render-strip'; readonly requestId: number; readonly outputWidth: number; readonly outputHeight: number;
    readonly stripY: number; readonly stripHeight: number; readonly shape: MosaicTileShape; readonly gapRatio: number;
    readonly tintStrength: number; readonly mode: 'jpeg' | 'png-strip'; readonly tiles: readonly WorkerStripTileSpec[];
  }
  | { readonly kind: 'png-begin'; readonly requestId: number; readonly width: number; readonly height: number; readonly dpi: number }
  | { readonly kind: 'png-finish' | 'clear-cache'; readonly requestId: number };

export type MosaicWorkerRes =
  | { readonly kind: 'analyze-progress'; readonly requestId: number; readonly completed: number; readonly total: number }
  | { readonly kind: 'analyze-result'; readonly requestId: number; readonly photos: readonly AnalyzedPhotoResult[]; readonly skipped: number }
  | { readonly kind: 'match-result'; readonly requestId: number; readonly plan: MosaicPlan }
  | { readonly kind: 'strip-result'; readonly requestId: number; readonly jpeg?: ArrayBuffer; readonly pngChunks?: readonly ArrayBuffer[]; readonly totalBytesWritten?: number; readonly cachedPhotoIds?: readonly string[] }
  | { readonly kind: 'ok'; readonly requestId: number }
  | { readonly kind: 'error'; readonly requestId: number; readonly message: string };

export class PhotoMosaicWorkerClient {
  private worker: Worker | null = null;
  private pending = new Map<number, { resolve: (r: MosaicWorkerRes) => void; reject: (e: Error) => void; onProgress?: (done: number, total: number) => void }>();
  private nextId = 1;

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new PhotoMosaicWorker();
    w.onmessage = ({ data: reply }: MessageEvent<MosaicWorkerRes>) => {
      const entry = this.pending.get(reply.requestId);
      if (!entry) return;
      if (reply.kind === 'analyze-progress') { entry.onProgress?.(reply.completed, reply.total); return; }
      this.pending.delete(reply.requestId);
      if (reply.kind === 'error') entry.reject(new Error(reply.message));
      else entry.resolve(reply);
    };
    const fail = () => { this.terminateAll(new Error('Photo Mosaic stopped unexpectedly. Try again.')); };
    w.onerror = fail; w.onmessageerror = fail;
    this.worker = w;
    return w;
  }

  private terminateAll(err: Error): void {
    try { this.worker?.terminate(); } catch { /* closed */ }
    this.worker = null;
    for (const e of this.pending.values()) e.reject(err);
    this.pending.clear();
  }

  send(
    build: (requestId: number) => MosaicWorkerReq,
    opts?: { readonly transfer?: Transferable[]; readonly signal?: AbortSignal; readonly onProgress?: (done: number, total: number) => void },
  ): Promise<MosaicWorkerRes> {
    if (opts?.signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    const w = this.ensure(), requestId = this.nextId++;
    return new Promise((resolve, reject) => {
      const onAbort = () => { this.pending.delete(requestId); this.terminateAll(new DOMException('Cancelled', 'AbortError') as unknown as Error); reject(new DOMException('Cancelled', 'AbortError')); };
      opts?.signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(requestId, {
        resolve: (r) => { opts?.signal?.removeEventListener('abort', onAbort); resolve(r); },
        reject: (e) => { opts?.signal?.removeEventListener('abort', onAbort); reject(e); },
        onProgress: opts?.onProgress,
      });
      w.postMessage(build(requestId), opts?.transfer ?? []);
    });
  }

  async clearRenderCache(): Promise<void> {
    if (!this.worker) return;
    try { await this.send((requestId) => ({ kind: 'clear-cache', requestId })); } catch { /* ignore */ }
  }

  dispose(): void {
    this.terminateAll(new DOMException('Cancelled', 'AbortError') as unknown as Error);
  }
}
