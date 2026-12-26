/**
 * Main-thread client for `backgroundBlur.worker.ts`.
 *
 * Manages worker lifecycle, cancellation via AbortSignal, zero-copy ArrayBuffer transfer for
 * freshly read full-resolution buffers, progress updates, and idle termination so no background
 * GPU/worker memory lingers after closing.
 */

import type { BackgroundBlurParams } from './backgroundBlurDepth';
import type { BackgroundBlurWorkerRequest, BackgroundBlurWorkerResponse } from './backgroundBlur.worker';
import BackgroundBlurWorker from './backgroundBlur.worker?worker';

export interface RenderedBlurFrame {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly returnedMatte?: Uint8Array | null;
  readonly backend: 'webgl2' | 'cpu';
  readonly renderMs: number;
}

export interface RenderFullTransferOptions {
  /** Transfer `rgba.buffer` without copying when the caller owns a freshly read buffer. */
  readonly transferRgba?: boolean;
  /** Transfer `matte.buffer` without copying; the worker transfers it back in `returnedMatte`. */
  readonly transferMatte?: boolean;
}

interface PendingJob {
  readonly resolve: (value: BackgroundBlurWorkerResponse) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: ((fraction: number) => void) | undefined;
  readonly cleanup: () => void;
}

const WORKER_IDLE_MS = 30_000;

function toTransferableBuffer(bytes: Uint8Array, ownBuffer: boolean): ArrayBuffer {
  if (ownBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) {
    return bytes.buffer;
  }
  return bytes.slice().buffer;
}

export class BackgroundBlurWorkerClient {
  private worker: Worker | null = null;
  private serial = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly pending = new Map<number, PendingJob>();

  private clearIdle(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdle(): void {
    this.clearIdle();
    if (!this.worker || this.pending.size > 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.pending.size === 0) this.dispose();
    }, WORKER_IDLE_MS);
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const created = new BackgroundBlurWorker();
    this.worker = created;
    created.onmessage = ({ data }: MessageEvent<BackgroundBlurWorkerResponse>) => {
      const job = this.pending.get(data.id);
      if (!job) return;
      if (data.ok && data.kind === 'progress') {
        job.onProgress?.(data.fraction);
        return;
      }
      this.pending.delete(data.id);
      job.cleanup();
      job.resolve(data);
      if (this.worker === created && this.pending.size === 0) this.scheduleIdle();
    };
    created.onerror = (event: ErrorEvent) => {
      const err = new Error(event.message || 'Background blur worker stopped.');
      if (this.worker === created) this.failAll(err);
    };
    return created;
  }

  private failAll(error: Error): void {
    this.clearIdle();
    this.worker?.terminate();
    this.worker = null;
    for (const job of this.pending.values()) {
      job.cleanup();
      job.reject(error);
    }
    this.pending.clear();
  }

  private send(
    build: (id: number) => { readonly req: BackgroundBlurWorkerRequest; readonly transfer?: Transferable[] },
    signal: AbortSignal,
    onProgress?: (fraction: number) => void,
  ): Promise<BackgroundBlurWorkerResponse> {
    if (signal.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    this.clearIdle();
    const target = this.ensureWorker();
    const id = ++this.serial;
    return new Promise<BackgroundBlurWorkerResponse>((resolve, reject) => {
      const onAbort = () => {
        const job = this.pending.get(id);
        if (!job) return;
        this.pending.delete(id);
        job.cleanup();
        try { target.postMessage({ id: ++this.serial, kind: 'cancel', targetId: id } satisfies BackgroundBlurWorkerRequest); } catch { /* Worker already ended. */ }
        reject(new DOMException('Cancelled', 'AbortError'));
        if (this.pending.size === 0) this.scheduleIdle();
      };
      this.pending.set(id, {
        resolve,
        reject,
        onProgress,
        cleanup: () => signal.removeEventListener('abort', onAbort),
      });
      signal.addEventListener('abort', onAbort, { once: true });
      const { req, transfer } = build(id);
      try {
        if (transfer?.length) target.postMessage(req, transfer);
        else target.postMessage(req);
      } catch {
        this.pending.delete(id);
        signal.removeEventListener('abort', onAbort);
        reject(new Error('Background blur worker is unavailable.'));
      }
    });
  }

  async preparePreview(
    width: number,
    height: number,
    rgba: Uint8Array,
    matte: Uint8Array | null,
    signal: AbortSignal,
  ): Promise<'webgl2' | 'cpu'> {
    // Copy buffers before transfer so the caller retains its source preview bytes.
    const rgbaCopy = rgba.slice();
    const matteCopy = matte ? matte.slice() : null;
    const transfer: Transferable[] = [rgbaCopy.buffer, ...(matteCopy ? [matteCopy.buffer] : [])];
    const reply = await this.send(
      (id) => ({
        req: { id, kind: 'prepare-preview', width, height, rgba: rgbaCopy.buffer, matte: matteCopy?.buffer ?? null },
        transfer,
      }),
      signal,
    );
    if (!reply.ok) throw new Error(reply.error);
    if (reply.kind !== 'prepared') throw new Error('Unexpected worker reply.');
    return reply.backend;
  }

  async renderPreview(params: BackgroundBlurParams, signal: AbortSignal): Promise<RenderedBlurFrame | null> {
    const reply = await this.send(
      (id) => ({ req: { id, kind: 'render-preview', params } }),
      signal,
    );
    if (!reply.ok) throw new Error(reply.error);
    if (reply.kind === 'cancelled') return null;
    if (reply.kind !== 'rendered') throw new Error('Unexpected worker reply.');
    return {
      width: reply.width,
      height: reply.height,
      rgba: new Uint8Array(reply.rgba),
      backend: reply.backend,
      renderMs: reply.renderMs,
    };
  }

  async renderFull(
    width: number,
    height: number,
    rgba: Uint8Array,
    matte: Uint8Array | null,
    params: BackgroundBlurParams,
    signal: AbortSignal,
    onProgress?: (fraction: number) => void,
    transferOptions?: RenderFullTransferOptions,
  ): Promise<RenderedBlurFrame | null> {
    const rgbaBuf = toTransferableBuffer(rgba, Boolean(transferOptions?.transferRgba));
    const matteBuf = matte ? toTransferableBuffer(matte, Boolean(transferOptions?.transferMatte)) : null;
    const transfer: Transferable[] = [rgbaBuf, ...(matteBuf ? [matteBuf] : [])];
    const reply = await this.send(
      (id) => ({
        req: {
          id,
          kind: 'render-full',
          width,
          height,
          rgba: rgbaBuf,
          matte: matteBuf,
          params,
        },
        transfer,
      }),
      signal,
      onProgress,
    );
    if (!reply.ok) throw new Error(reply.error);
    if (reply.kind === 'cancelled') return null;
    if (reply.kind !== 'rendered') throw new Error('Unexpected worker reply.');
    return {
      width: reply.width,
      height: reply.height,
      rgba: new Uint8Array(reply.rgba),
      returnedMatte: reply.returnedMatte ? new Uint8Array(reply.returnedMatte) : null,
      backend: reply.backend,
      renderMs: reply.renderMs,
    };
  }

  reset(): void {
    if (!this.worker) return;
    try { this.worker.postMessage({ id: ++this.serial, kind: 'reset' } satisfies BackgroundBlurWorkerRequest); } catch { /* Ignore. */ }
  }

  dispose(): void {
    this.clearIdle();
    this.worker?.terminate();
    this.worker = null;
    for (const job of this.pending.values()) {
      job.cleanup();
      job.reject(new DOMException('Cancelled', 'AbortError'));
    }
    this.pending.clear();
  }
}
