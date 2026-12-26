import type { CutoutEdgeTile } from '@/lib/selection/cutoutEdgeColor';

import type { DefringeCrop, FilledPatch, PixelRect, RgbaImage, ThingSprite } from './moveThingExtraction';
import MoveThingWorker from './moveThing.worker?worker';
import type { MoveThingWorkerRequest, MoveThingWorkerResponse, TransferSprite } from './moveThingWorkerProtocol';

export interface PreparedPickResult {
  readonly workMask: Float32Array;
  readonly workW: number;
  readonly workH: number;
  readonly outlinePath: string;
  readonly previewSprite: ThingSprite;
}

export interface WorkerFillJobPayload {
  readonly region: PixelRect;
  readonly changed: PixelRect;
  readonly pixels: Uint8ClampedArray;
  readonly state: Uint8Array;
}

interface Pending {
  readonly resolve: (reply: MoveThingWorkerResponse) => void;
  readonly reject: (error: Error) => void;
}

function unpackSprite(raw: TransferSprite): ThingSprite {
  return {
    rect: raw.rect,
    rgba: new Uint8Array(raw.rgba),
    footX: raw.footX,
    footY: raw.footY,
    hasShadow: raw.hasShadow,
  };
}

/**
 * Session-scoped client for `moveThing.worker.ts`. Keeps the current photo's full-resolution composite resident in
 * the worker while Move a Thing is open so clicking, dragging, shadow detection, matting, hole fill prep,
 * `carryLight`, and full-size sprite compositing never freeze the main thread — even on 24 MP photos.
 */
export class MoveThingWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new MoveThingWorker();
    worker.onmessage = (event: MessageEvent<MoveThingWorkerResponse>) => {
      const reply = event.data;
      const entry = this.pending.get(reply.id);
      if (!entry) return;
      this.pending.delete(reply.id);
      if (reply.kind === 'error') entry.reject(new Error(reply.message));
      else entry.resolve(reply);
    };
    const failAll = () => {
      for (const [, entry] of this.pending) entry.reject(new Error('Move a Thing worker stopped.'));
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

  private call(
    build: (id: number) => { readonly req: MoveThingWorkerRequest; readonly transfer?: Transferable[] },
    signal?: AbortSignal,
  ): Promise<MoveThingWorkerResponse> {
    if (signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    const worker = this.ensureWorker();
    const id = this.nextId;
    this.nextId += 1;
    return new Promise<MoveThingWorkerResponse>((resolve, reject) => {
      const onAbort = () => {
        if (!this.pending.delete(id)) return;
        reject(new DOMException('Cancelled', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        resolve: (reply) => { signal?.removeEventListener('abort', onAbort); resolve(reply); },
        reject: (err) => { signal?.removeEventListener('abort', onAbort); reject(err); },
      });
      const { req, transfer } = build(id);
      try {
        worker.postMessage(req, transfer ?? []);
      } catch (err) {
        this.pending.delete(id);
        signal?.removeEventListener('abort', onAbort);
        reject(err instanceof Error ? err : new Error('Failed to post message to Move a Thing worker.'));
      }
    });
  }

  async setWorkPhoto(photo: RgbaImage, signal?: AbortSignal): Promise<void> {
    const copy = new Uint8Array(photo.data);
    await this.call((id) => ({
      req: { kind: 'set-work-photo', id, width: photo.width, height: photo.height, rgba: copy.buffer },
      transfer: [copy.buffer],
    }), signal);
  }

  /** Transfers a fresh full-resolution composite readback into the worker (moves the buffer when unshared). */
  async setFullPhoto(photo: RgbaImage, owned: boolean, signal?: AbortSignal): Promise<void> {
    const { data } = photo;
    const whole = owned && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength && data.buffer instanceof ArrayBuffer;
    const bytes = whole ? new Uint8Array(data.buffer, 0, data.byteLength) : new Uint8Array(data);
    await this.call((id) => ({
      req: { kind: 'set-full-photo', id, width: photo.width, height: photo.height, rgba: bytes.buffer as ArrayBuffer },
      transfer: [bytes.buffer as ArrayBuffer],
    }), signal);
  }

  async clearPick(token: number): Promise<void> {
    if (!this.worker) return;
    await this.call((id) => ({ req: { kind: 'clear-pick', id, token } })).catch(() => undefined);
  }

  async preparePick(options: {
    readonly token: number;
    readonly mask: Float32Array;
    readonly maskW: number;
    readonly maskH: number;
    readonly docW: number;
    readonly docH: number;
    readonly click: { readonly x: number; readonly y: number } | null;
    readonly checkBackgroundEdges: boolean;
    readonly checkPhoto: boolean;
    readonly signal?: AbortSignal;
  }): Promise<PreparedPickResult | null> {
    const copy = options.mask.byteOffset === 0 && options.mask.byteLength === options.mask.buffer.byteLength
      ? options.mask
      : options.mask.slice();
    const buf = copy.buffer as ArrayBuffer;
    const reply = await this.call((id) => ({
      req: {
        kind: 'prepare-pick',
        id,
        token: options.token,
        mask: buf,
        maskW: options.maskW,
        maskH: options.maskH,
        docW: options.docW,
        docH: options.docH,
        click: options.click,
        checkBackgroundEdges: options.checkBackgroundEdges,
        checkPhoto: options.checkPhoto,
      },
      transfer: [buf],
    }), options.signal);
    if (reply.kind !== 'pick-prepared' || !reply.ok) return null;
    return {
      workMask: new Float32Array(reply.workMask),
      workW: reply.workW,
      workH: reply.workH,
      outlinePath: reply.outlinePath,
      previewSprite: unpackSprite(reply.previewSprite),
    };
  }

  async detectShadow(token: number, signal?: AbortSignal): Promise<{ readonly hasShadow: boolean; readonly previewSprite: ThingSprite | null }> {
    const reply = await this.call((id) => ({ req: { kind: 'detect-shadow', id, token } }), signal);
    if (reply.kind !== 'shadow-detected') return { hasShadow: false, previewSprite: null };
    return { hasShadow: reply.hasShadow, previewSprite: reply.previewSprite ? unpackSprite(reply.previewSprite) : null };
  }

  async buildWorkFill(token: number, rimOverride: number, margin: number, signal?: AbortSignal): Promise<WorkerFillJobPayload | null> {
    const reply = await this.call((id) => ({ req: { kind: 'build-work-fill', id, token, rimOverride, margin } }), signal);
    if (reply.kind !== 'fill-job' || !reply.job) return null;
    return {
      region: reply.job.region,
      changed: reply.job.changed,
      pixels: new Uint8ClampedArray(reply.job.pixels),
      state: new Uint8Array(reply.job.state),
    };
  }

  async finishWorkFill(
    token: number,
    filled: Uint8ClampedArray,
    signal?: AbortSignal,
  ): Promise<{ readonly patch: FilledPatch | null; readonly previewSprite: ThingSprite | null }> {
    const copy = filled.byteOffset === 0 && filled.byteLength === filled.buffer.byteLength
      ? filled
      : new Uint8ClampedArray(filled);
    const buf = copy.buffer as ArrayBuffer;
    const reply = await this.call((id) => ({
      req: { kind: 'finish-work-fill', id, token, filled: buf },
      transfer: [buf],
    }), signal);
    if (reply.kind !== 'work-fill-finished') return { patch: null, previewSprite: null };
    return {
      patch: reply.patch ? { rect: reply.patch.rect, rgba: new Uint8Array(reply.patch.rgba) } : null,
      previewSprite: reply.previewSprite ? unpackSprite(reply.previewSprite) : null,
    };
  }

  async prepareDefringeCrop(token: number, grid: 'work' | 'full', signal?: AbortSignal): Promise<DefringeCrop | null> {
    const reply = await this.call((id) => ({ req: { kind: 'prepare-defringe-crop', id, token, grid } }), signal);
    if (reply.kind !== 'defringe-crop' || !reply.crop) return null;
    return {
      x: reply.crop.x,
      y: reply.crop.y,
      width: reply.crop.width,
      height: reply.crop.height,
      rgba: new Uint8Array(reply.crop.rgba),
      mask: new Float32Array(reply.crop.mask),
    };
  }

  async upgradePreviewSprite(token: number, defringeTiles: readonly CutoutEdgeTile[], signal?: AbortSignal): Promise<ThingSprite | null> {
    const reply = await this.call((id) => ({ req: { kind: 'upgrade-preview-sprite', id, token, defringeTiles } }), signal);
    return reply.kind === 'sprite' && reply.sprite ? unpackSprite(reply.sprite) : null;
  }

  async refineEdge(token: number, refine: boolean, signal?: AbortSignal): Promise<boolean> {
    const reply = await this.call((id) => ({ req: { kind: 'refine-edge', id, token, refine } }), signal);
    return reply.kind === 'refined' && reply.ok;
  }

  async buildFullFill(token: number, fillKind: 'texture' | 'smooth', margin: number, signal?: AbortSignal): Promise<WorkerFillJobPayload | null> {
    const reply = await this.call((id) => ({ req: { kind: 'build-full-fill', id, token, fillKind, margin } }), signal);
    if (reply.kind !== 'fill-job' || !reply.job) return null;
    return {
      region: reply.job.region,
      changed: reply.job.changed,
      pixels: new Uint8ClampedArray(reply.job.pixels),
      state: new Uint8Array(reply.job.state),
    };
  }

  async finishFullFill(token: number, fillKind: 'texture' | 'smooth', filled: Uint8ClampedArray, signal?: AbortSignal): Promise<FilledPatch | null> {
    const copy = filled.byteOffset === 0 && filled.byteLength === filled.buffer.byteLength
      ? filled
      : new Uint8ClampedArray(filled);
    const buf = copy.buffer as ArrayBuffer;
    const reply = await this.call((id) => ({
      req: { kind: 'finish-full-fill', id, token, fillKind, filled: buf },
      transfer: [buf],
    }), signal);
    return reply.kind === 'full-fill-finished' && reply.patch
      ? { rect: reply.patch.rect, rgba: new Uint8Array(reply.patch.rgba) }
      : null;
  }

  async buildFullSprite(token: number, defringeTiles: readonly CutoutEdgeTile[], signal?: AbortSignal): Promise<ThingSprite | null> {
    const reply = await this.call((id) => ({ req: { kind: 'build-full-sprite', id, token, defringeTiles } }), signal);
    return reply.kind === 'sprite' && reply.sprite ? unpackSprite(reply.sprite) : null;
  }
}
