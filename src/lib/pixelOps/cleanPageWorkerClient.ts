import type { PdfImage } from '@/lib/export/pdf';

import CleanPageWorker from './cleanPage.worker?worker';
import type { CleanPageWorkerRequest, CleanPageWorkerResponse } from './cleanPageProtocol';
import type { CleanPageMode } from './pageClean';
import type { PageCorners, PageShapeEstimate, PageShapePreset } from './pageGeometry';
import type { RgbaImage } from './rgbaImage';

/**
 * Main-thread client for `cleanPage.worker.ts`.
 *
 * One dedicated worker backs a Clean Up a Page session. Calling `dispose()` or aborting a full-res signal terminates
 * the worker immediately so Cancel stops heavy 12 MP work right away and leaves nothing behind.
 */

export interface CleanPageProgress {
  readonly fraction: number;
  readonly step: string;
}

export interface LoadedCleanPage {
  readonly pageId: string;
  readonly srcWidth: number;
  readonly srcHeight: number;
  readonly previewSrc: RgbaImage;
  readonly corners: PageCorners;
  readonly found: boolean;
  readonly shape: PageShapeEstimate;
  readonly suggestedMode: CleanPageMode;
  readonly previewOut: RgbaImage;
}

export interface RenderedCleanPage {
  readonly pageId: string;
  readonly shape: PageShapeEstimate;
  readonly image: RgbaImage;
}

export interface RenderedCleanCrop {
  readonly pageId: string;
  readonly shape: PageShapeEstimate;
  readonly cropX: number;
  readonly cropY: number;
  readonly image: RgbaImage;
}

interface PendingEntry {
  readonly kind: CleanPageWorkerResponse['kind'];
  readonly resolve: (reply: CleanPageWorkerResponse) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: (progress: CleanPageProgress) => void;
}

export class CleanPageWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingEntry>();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new CleanPageWorker();
    worker.onmessage = (event: MessageEvent<CleanPageWorkerResponse>) => {
      const msg = event.data;
      const entry = this.pending.get(msg.requestId);
      if (!entry) return;
      if (msg.kind === 'progress') {
        entry.onProgress?.({ fraction: msg.fraction, step: msg.step });
        return;
      }
      this.pending.delete(msg.requestId);
      if (msg.kind === 'error') {
        entry.reject(new Error(msg.message));
      } else if (msg.kind === entry.kind) {
        entry.resolve(msg);
      } else {
        entry.reject(new Error('Unexpected reply from the page cleanup worker.'));
      }
    };
    const failAll = () => {
      for (const [, entry] of this.pending) entry.reject(new Error('The page cleanup worker stopped unexpectedly.'));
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

  private send<K extends CleanPageWorkerResponse['kind']>(
    build: (requestId: number) => CleanPageWorkerRequest,
    expectedKind: K,
    transfer: Transferable[] = [],
    signal?: AbortSignal,
    onProgress?: (progress: CleanPageProgress) => void,
    terminateOnAbort = false,
  ): Promise<Extract<CleanPageWorkerResponse, { kind: K }>> {
    if (signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    const worker = this.ensureWorker();
    const requestId = this.nextId;
    this.nextId += 1;

    return new Promise((resolve, reject) => {
      const onAbort = () => {
        const entry = this.pending.get(requestId);
        if (!entry) return;
        this.pending.delete(requestId);
        if (terminateOnAbort) {
          this.dispose();
        } else {
          entry.reject(new DOMException('Cancelled', 'AbortError') as unknown as Error);
        }
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(requestId, {
        kind: expectedKind,
        onProgress,
        resolve: (msg) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(msg as Extract<CleanPageWorkerResponse, { kind: K }>);
        },
        reject: (err) => {
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
      });
      worker.postMessage(build(requestId), transfer);
    });
  }

  async loadRgba(
    pageId: string,
    image: { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray },
    maxEdge?: number,
    signal?: AbortSignal,
    onProgress?: (progress: CleanPageProgress) => void,
  ): Promise<LoadedCleanPage> {
    const copy = new Uint8ClampedArray(image.data.length);
    copy.set(image.data);
    const reply = await this.send(
      (requestId) => ({
        kind: 'load-rgba',
        requestId,
        pageId,
        width: image.width,
        height: image.height,
        rgba: copy.buffer,
        maxEdge,
      }),
      'page-loaded',
      [copy.buffer],
      signal,
      onProgress,
      true,
    );
    return {
      pageId: reply.pageId,
      srcWidth: reply.srcWidth,
      srcHeight: reply.srcHeight,
      previewSrc: { width: reply.previewSrcWidth, height: reply.previewSrcHeight, data: new Uint8ClampedArray(reply.previewSrcRgba) },
      corners: reply.corners,
      found: reply.found,
      shape: reply.shape,
      suggestedMode: reply.suggestedMode,
      previewOut: { width: reply.previewOutWidth, height: reply.previewOutHeight, data: new Uint8ClampedArray(reply.previewOutRgba) },
    };
  }

  async loadFile(
    pageId: string,
    file: File,
    maxEdge?: number,
    signal?: AbortSignal,
    onProgress?: (progress: CleanPageProgress) => void,
  ): Promise<LoadedCleanPage> {
    const reply = await this.send(
      (requestId) => ({ kind: 'load-file', requestId, pageId, file, maxEdge }),
      'page-loaded',
      [],
      signal,
      onProgress,
      false,
    );
    return {
      pageId: reply.pageId,
      srcWidth: reply.srcWidth,
      srcHeight: reply.srcHeight,
      previewSrc: { width: reply.previewSrcWidth, height: reply.previewSrcHeight, data: new Uint8ClampedArray(reply.previewSrcRgba) },
      corners: reply.corners,
      found: reply.found,
      shape: reply.shape,
      suggestedMode: reply.suggestedMode,
      previewOut: { width: reply.previewOutWidth, height: reply.previewOutHeight, data: new Uint8ClampedArray(reply.previewOutRgba) },
    };
  }

  async renderPreview(
    pageId: string,
    corners: PageCorners,
    shapePreset: PageShapePreset,
    mode: CleanPageMode,
    maxEdge?: number,
    signal?: AbortSignal,
  ): Promise<RenderedCleanPage> {
    const reply = await this.send(
      (requestId) => ({ kind: 'render-preview', requestId, pageId, corners, shapePreset, mode, maxEdge }),
      'preview-rendered',
      [],
      signal,
    );
    return {
      pageId: reply.pageId,
      shape: reply.shape,
      image: { width: reply.width, height: reply.height, data: new Uint8ClampedArray(reply.rgba) },
    };
  }

  async renderCrop(
    pageId: string,
    corners: PageCorners,
    shapePreset: PageShapePreset,
    mode: CleanPageMode,
    crop: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
    maxEdge?: number,
    signal?: AbortSignal,
  ): Promise<RenderedCleanCrop> {
    const reply = await this.send(
      (requestId) => ({
        kind: 'render-crop',
        requestId,
        pageId,
        corners,
        shapePreset,
        mode,
        cropX: crop.x,
        cropY: crop.y,
        cropWidth: crop.width,
        cropHeight: crop.height,
        maxEdge,
      }),
      'crop-rendered',
      [],
      signal,
    );
    return {
      pageId: reply.pageId,
      shape: reply.shape,
      cropX: reply.cropX,
      cropY: reply.cropY,
      image: { width: reply.width, height: reply.height, data: new Uint8ClampedArray(reply.rgba) },
    };
  }

  async renderPdfPage(
    pageId: string,
    corners: PageCorners,
    shapePreset: PageShapePreset,
    mode: CleanPageMode,
    maxEdge?: number,
    signal?: AbortSignal,
    onProgress?: (progress: CleanPageProgress) => void,
  ): Promise<PdfImage> {
    const reply = await this.send(
      (requestId) => ({ kind: 'render-pdf-page', requestId, pageId, corners, shapePreset, mode, maxEdge }),
      'pdf-page-rendered',
      [],
      signal,
      onProgress,
      true,
    );
    const bytes = new Uint8Array(reply.bytes);
    if (reply.format === 'jpeg') {
      return { kind: 'jpeg', data: bytes, width: reply.width, height: reply.height };
    }
    return { kind: 'rgba', pixels: { width: reply.width, height: reply.height, data: bytes } };
  }

  async renderFull(
    pageId: string,
    corners: PageCorners,
    shapePreset: PageShapePreset,
    mode: CleanPageMode,
    maxEdge?: number,
    signal?: AbortSignal,
    onProgress?: (progress: CleanPageProgress) => void,
  ): Promise<RenderedCleanPage> {
    const reply = await this.send(
      (requestId) => ({ kind: 'render-full', requestId, pageId, corners, shapePreset, mode, maxEdge }),
      'full-rendered',
      [],
      signal,
      onProgress,
      true,
    );
    return {
      pageId: reply.pageId,
      shape: reply.shape,
      image: { width: reply.width, height: reply.height, data: new Uint8ClampedArray(reply.rgba) },
    };
  }

  async dropPage(pageId: string): Promise<void> {
    if (!this.worker) return;
    await this.send((requestId) => ({ kind: 'drop-page', requestId, pageId }), 'page-dropped').catch(() => undefined);
  }
}
