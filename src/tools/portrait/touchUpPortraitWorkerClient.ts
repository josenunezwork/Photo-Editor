/**
 * Main-thread client for `touchUpPortrait.worker.ts`.
 * Keeps one dedicated worker alive per Touch Up Portrait dialog visit and terminates it
 * immediately on Cancel or close so nothing runs in the background.
 */
import TouchUpPortraitWorker from './touchUpPortrait.worker?worker';
import type {
  BuiltPortraitRasterLayer,
  BuiltPortraitSkinLayer,
  MeasuredEye,
  PortraitFullResRegionsInput,
  PortraitSourceRegion,
  PortraitSpotMark,
  PortraitTouchUpStateInput,
  TouchUpPortraitWorkerRequest,
  TouchUpPortraitWorkerResponse,
} from './touchUpPortraitProtocol';

export interface PortraitProgress {
  readonly fraction: number;
  readonly step: string;
}

export interface InitializedPortraitSession {
  readonly autoSpots: readonly PortraitSpotMark[];
  readonly skinFraction: number;
  readonly spotSize: number;
  readonly defaultUnderEyeRadius: number;
  readonly defaultSpotRadius: number;
}

export interface RenderedPortraitPreview {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly measuredEyes: readonly MeasuredEye[];
  readonly teethFoundPixels: number;
  readonly teethRejectedClicks: number;
  readonly scleraCeilingL: number | null;
}

export interface RenderedPortraitTile {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export interface BuiltPortraitLayers {
  readonly skin: BuiltPortraitSkinLayer | null;
  readonly layers: readonly BuiltPortraitRasterLayer[];
}

interface PendingRequest {
  readonly kind: TouchUpPortraitWorkerResponse['kind'];
  readonly resolve: (reply: TouchUpPortraitWorkerResponse) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: (progress: PortraitProgress) => void;
}

export class TouchUpPortraitWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new TouchUpPortraitWorker();
    worker.onmessage = (event: MessageEvent<TouchUpPortraitWorkerResponse>) => {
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
        entry.reject(new Error('Unexpected reply from the portrait worker.'));
      }
    };
    const failAll = () => {
      for (const [, entry] of this.pending) entry.reject(new Error('The portrait worker stopped unexpectedly.'));
      this.pending.clear();
      this.worker = null;
    };
    worker.onerror = failAll;
    worker.onmessageerror = failAll;
    this.worker = worker;
    return worker;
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

  private send<K extends TouchUpPortraitWorkerResponse['kind']>(
    buildRequest: (requestId: number) => { readonly message: TouchUpPortraitWorkerRequest; readonly transfer?: Transferable[] },
    expectedKind: K,
    signal?: AbortSignal,
    onProgress?: (progress: PortraitProgress) => void,
  ): Promise<Extract<TouchUpPortraitWorkerResponse, { kind: K }>> {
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
        resolve: (reply) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(reply as Extract<TouchUpPortraitWorkerResponse, { kind: K }>);
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort);
          reject(error);
        },
      });
      const built = buildRequest(requestId);
      worker.postMessage(built.message, built.transfer ?? []);
    });
  }

  async init(
    width: number,
    height: number,
    rgba: Uint8Array,
    signal?: AbortSignal,
    onProgress?: (progress: PortraitProgress) => void,
  ): Promise<InitializedPortraitSession> {
    const copy = new Uint8Array(rgba);
    const reply = await this.send(
      (requestId) => ({
        message: { kind: 'init', requestId, width, height, rgba: copy.buffer },
        transfer: [copy.buffer],
      }),
      'initialized',
      signal,
      onProgress,
    );
    return {
      autoSpots: reply.autoSpots,
      skinFraction: reply.skinFraction,
      spotSize: reply.spotSize,
      defaultUnderEyeRadius: reply.defaultUnderEyeRadius,
      defaultSpotRadius: reply.defaultSpotRadius,
    };
  }

  async renderPreview(
    state: PortraitTouchUpStateInput,
    signal?: AbortSignal,
  ): Promise<RenderedPortraitPreview> {
    const reply = await this.send(
      (requestId) => ({
        message: { kind: 'render-preview', requestId, state },
      }),
      'preview-rendered',
      signal,
    );
    return {
      width: reply.width,
      height: reply.height,
      rgba: new Uint8Array(reply.rgba),
      measuredEyes: reply.measuredEyes,
      teethFoundPixels: reply.teethFoundPixels,
      teethRejectedClicks: reply.teethRejectedClicks,
      scleraCeilingL: reply.scleraCeilingL,
    };
  }

  async renderTile(
    fullWidth: number,
    fullHeight: number,
    tile: PortraitSourceRegion,
    state: PortraitTouchUpStateInput,
    signal?: AbortSignal,
  ): Promise<RenderedPortraitTile> {
    const reply = await this.send(
      (requestId) => ({
        message: { kind: 'render-tile', requestId, fullWidth, fullHeight, tile, state },
        transfer: [tile.rgba],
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
    };
  }

  /**
   * Builds full-resolution layers from compact per-feature source regions (zero-copy transfer,
   * zero 96 MB full-frame readback on 24 MP photos, and zero pixel transfer for Skin-only).
   */
  async buildFullResRegions(
    fullWidth: number,
    fullHeight: number,
    regions: PortraitFullResRegionsInput,
    state: PortraitTouchUpStateInput,
    signal?: AbortSignal,
    onProgress?: (progress: PortraitProgress) => void,
  ): Promise<BuiltPortraitLayers> {
    const transfer: Transferable[] = [];
    if (regions.spots) for (const r of regions.spots) transfer.push(r.rgba);
    if (regions.underEyes) transfer.push(regions.underEyes.rgba);
    if (regions.eyes) for (const r of regions.eyes) transfer.push(r.rgba);
    if (regions.teeth) transfer.push(regions.teeth.rgba);
    const reply = await this.send(
      (requestId) => ({
        message: { kind: 'build-full-res', requestId, fullWidth, fullHeight, regions, state },
        transfer,
      }),
      'full-res-built',
      signal,
      onProgress,
    );
    return {
      skin: reply.skin,
      layers: reply.layers,
    };
  }

  /**
   * Fallback full-buffer path when regional readback is unavailable; transfers the caller's
   * owned `ArrayBuffer` directly without copying 96 MB on the main thread.
   */
  async buildFullResBuffer(
    fullWidth: number,
    fullHeight: number,
    rgbaBuffer: ArrayBuffer,
    state: PortraitTouchUpStateInput,
    signal?: AbortSignal,
    onProgress?: (progress: PortraitProgress) => void,
  ): Promise<BuiltPortraitLayers> {
    const reply = await this.send(
      (requestId) => ({
        message: { kind: 'build-full-res', requestId, fullWidth, fullHeight, fullImage: rgbaBuffer, state },
        transfer: [rgbaBuffer],
      }),
      'full-res-built',
      signal,
      onProgress,
    );
    return {
      skin: reply.skin,
      layers: reply.layers,
    };
  }
}
