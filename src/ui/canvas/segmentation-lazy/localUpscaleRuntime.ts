import modelUrl from '@/assets/models/fsrcnn-x4-160.tflite?url';
import workerUrl from './upscale.worker?worker&url';
import {
  DEFAULT_ENHANCED_UPSCALE_MODEL,
  createLiteRtEnhancedUpscaler,
  createLiteRtGeneralImageUpscaler,
  loadPinnedUpscaleModelBytes,
  validatePinnedUpscaleModelUrl,
  type LiteRtGeneralImageUpscaler,
  type PinnedRemoteUpscaleModel,
  type UpscaleFallbackReason,
  type WebGpuUpscaleLiteRt,
} from '@/lib/automation/generalImage/upscaleLiteRt';
import {
  wrapRgbaUpscaler,
  type GeneralImageRgbaUpscaler,
  type GeneralImageUpscaler,
} from '@/lib/automation/generalImage/upscaleRaster';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { createLiteRtWorker, loadWasmOnce } from './createLiteRtWorker';
import { isModelStartFailure } from '@/lib/segmentation/modelStart';
import { browserUrl, type LiteRtModule } from './localSegmentationRuntime';
import type { UpscaleWorkerReply, UpscaleWorkerRequest } from './upscale.worker';

export type UpscaleWorkerLike = Pick<Worker, 'postMessage' | 'terminate'> & {
  onmessage: ((event: MessageEvent<UpscaleWorkerReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
};

interface PendingCall {
  readonly settle: (reply: UpscaleWorkerReply) => void;
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

function resolveSameOriginUrl(rawUrl: string): string {
  const base = typeof document !== 'undefined'
    ? document.baseURI
    : typeof location !== 'undefined'
      ? (location.protocol === 'blob:' ? location.origin : location.href)
      : 'http://localhost/';
  const url = new URL(rawUrl, base);
  const expectedOrigin = typeof location !== 'undefined' ? location.origin : new URL(base).origin;
  // Opaque origins ('null': file:, data:, sandboxed) compare equal to each other, so refuse them outright.
  if (url.origin === 'null' || expectedOrigin === 'null' || url.origin !== expectedOrigin) {
    throw new Error('The upscale model must be served by the editor.');
  }
  return url.href;
}

/**
 * Page side of the on-device LiteRT upscaler worker. Starts lazily on the first upscale call;
 * cancelling a draft aborts only that request id so the worker retains its compiled model until idle release.
 */
export class LocalUpscaleWorkerClient {
  private worker = null as UpscaleWorkerLike | null;
  private nextId = 0;
  private readonly calls = new Map<number, PendingCall>();

  constructor(
    private readonly createWorker: () => UpscaleWorkerLike,
    private readonly resolveWasmUrl: () => string,
    private readonly resolveModelUrl: () => string,
    private readonly enhancedModel: PinnedRemoteUpscaleModel | null = DEFAULT_ENHANCED_UPSCALE_MODEL,
  ) {}

  private started(): UpscaleWorkerLike {
    if (this.worker) return this.worker;
    const worker = this.createWorker();
    const failed = (event?: Pick<ErrorEvent, 'message'> | Event) => {
      if (this.worker !== worker) return;
      this.worker = null;
      worker.terminate();
      // A start that failed or timed out keeps its model-start message (modelStart.ts), so the run can say why.
      const reason = event && 'message' in event ? event.message : undefined;
      const message = isModelStartFailure(reason) ? reason! : 'The upscale worker failed.';
      const pending = [...this.calls.entries()];
      this.calls.clear();
      for (const [id, call] of pending) {
        call.settle({ kind: 'error', id, cancelled: false, message });
      }
    };
    worker.onmessage = ({ data }) => {
      const call = this.calls.get(data.id);
      if (!call) return;
      this.calls.delete(data.id);
      call.settle(data);
    };
    worker.onerror = failed;
    worker.onmessageerror = failed;
    this.worker = worker;
    return worker;
  }

  async upscaleRgba(source: RgbaImage, target: Size, signal: AbortSignal): Promise<RgbaImage> {
    signal.throwIfAborted();
    const wasmUrl = resolveSameOriginUrl(this.resolveWasmUrl());
    const resolvedModelUrl = resolveSameOriginUrl(this.resolveModelUrl());
    const expectedOrigin = typeof location !== 'undefined' ? location.origin : new URL(wasmUrl).origin;
    const enhancedModel = this.enhancedModel
      ? { ...this.enhancedModel, url: validatePinnedUpscaleModelUrl(this.enhancedModel.url, expectedOrigin) }
      : null;
    const id = ++this.nextId;
    const worker = this.started();
    // Copy the <=1 MP input before transfer so callers (e.g. retainLayerUpscale) keep their source buffer intact.
    const transferredInput = new Uint8Array(source.data);
    return new Promise<RgbaImage>((resolve, reject) => {
      const onAbort = () => {
        if (!this.calls.delete(id)) return;
        try { worker.postMessage({ kind: 'cancel', id } satisfies UpscaleWorkerRequest); } catch { /* worker already gone */ }
        reject(abortError(signal));
      };
      this.calls.set(id, {
        settle: reply => {
          signal.removeEventListener('abort', onAbort);
          if (reply.kind === 'result') {
            resolve({ width: reply.width, height: reply.height, data: reply.data });
            return;
          }
          if (reply.kind === 'error') {
            reject(reply.cancelled ? abortError(signal) : new Error(reply.message));
            return;
          }
          reject(new Error('Unexpected upscale worker reply.'));
        },
      });
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        worker.postMessage(
          {
            kind: 'upscale',
            id,
            wasmUrl,
            modelUrl: resolvedModelUrl,
            ...(enhancedModel ? { enhancedModel } : {}),
            source: { width: source.width, height: source.height, data: transferredInput },
            target: { width: target.width, height: target.height },
          } satisfies UpscaleWorkerRequest,
          [transferredInput.buffer],
        );
      } catch (error) {
        this.calls.delete(id);
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error('Failed to post upscale request to worker.'));
      }
    });
  }

  release(): Promise<void> {
    const worker = this.worker;
    if (!worker) return Promise.resolve();
    const id = ++this.nextId;
    return new Promise<void>(resolve => {
      this.calls.set(id, { settle: () => resolve() });
      try { worker.postMessage({ kind: 'release', id } satisfies UpscaleWorkerRequest); }
      catch { this.calls.delete(id); resolve(); }
    });
  }

  dispose(): void {
    const worker = this.worker;
    this.worker = null;
    worker?.terminate();
    const pending = [...this.calls.entries()];
    this.calls.clear();
    for (const [id, call] of pending) {
      call.settle({ kind: 'error', id, cancelled: true, message: 'Upscale worker disposed.' });
    }
  }
}

export interface LocalUpscaleRuntimeOptions {
  readonly hasWorker?: () => boolean;
  readonly createWorker?: () => UpscaleWorkerLike;
  readonly wasmUrl?: () => string;
  readonly modelUrl?: () => string;
  readonly enhancedModel?: PinnedRemoteUpscaleModel | null;
  readonly fetch?: typeof fetch;
  readonly caches?: Pick<CacheStorage, 'open'> | null;
  readonly onFallback?: (reason: UpscaleFallbackReason) => void;
  readonly createDirect?: () => LiteRtGeneralImageUpscaler;
}

function createDirectDeviceUpscaler(
  getWasmUrl: () => string,
  getModelUrl: () => string,
  enhancedModel: PinnedRemoteUpscaleModel | null,
  options: Pick<LocalUpscaleRuntimeOptions, 'fetch' | 'caches' | 'onFallback'>,
): LiteRtGeneralImageUpscaler {
  const fetchFn = options.fetch ?? fetch;
  const fallback = createLiteRtGeneralImageUpscaler<import('@litertjs/core').Tensor>(async signal => {
    const resolvedModelUrl = resolveSameOriginUrl(getModelUrl());
    const resolvedWasmUrl = resolveSameOriginUrl(getWasmUrl());
    const [module, response] = await Promise.all([
      import('@litertjs/core'),
      fetchFn(resolvedModelUrl, { signal, credentials: 'same-origin', cache: 'force-cache', redirect: 'error' }),
    ]);
    if (!response.ok) throw new Error('The bundled upscale model is unavailable.');
    await loadWasmOnce(module as unknown as LiteRtModule, resolvedWasmUrl);
    return { module, bytes: new Uint8Array(await response.arrayBuffer()) };
  });
  if (!enhancedModel) return fallback;
  return createLiteRtEnhancedUpscaler<import('@litertjs/core').Tensor>({
    enhanced: {
      model: enhancedModel,
      ...(options.onFallback ? { onFallback: options.onFallback } : {}),
      load: async signal => {
        const resolvedWasmUrl = resolveSameOriginUrl(getWasmUrl());
        const expectedOrigin = typeof location !== 'undefined' ? location.origin : new URL(resolvedWasmUrl).origin;
        const validatedSpec: PinnedRemoteUpscaleModel = {
          ...enhancedModel,
          url: validatePinnedUpscaleModelUrl(enhancedModel.url, expectedOrigin),
        };
        const module = (await import('@litertjs/core')) as unknown as LiteRtModule
          & WebGpuUpscaleLiteRt<import('@litertjs/core').Tensor>;
        await loadWasmOnce(module, resolvedWasmUrl);
        const hasWebGpu = typeof module.isWebGPUSupported === 'function' && module.isWebGPUSupported();
        const gpuModule: WebGpuUpscaleLiteRt<import('@litertjs/core').Tensor> = {
          Tensor: module.Tensor,
          isWebGPUSupported: () => hasWebGpu,
          loadAndCompile: (model, compileOptions) => module.loadAndCompile(model, compileOptions),
        };
        if (!hasWebGpu) return { module: gpuModule, bytes: null };
        const bytes = await loadPinnedUpscaleModelBytes(validatedSpec, {
          fetch: fetchFn,
          ...(options.caches !== undefined ? { caches: options.caches } : {}),
          signal,
        });
        return { module: gpuModule, bytes };
      },
    },
    fallback,
  });
}

export function createLocalUpscaleRuntime(options: LocalUpscaleRuntimeOptions = {}): GeneralImageUpscaler & {
  readonly upscaleRgba: GeneralImageRgbaUpscaler;
  readonly dispose: () => void;
} {
  const hasWorker = options.hasWorker ?? (() => typeof Worker !== 'undefined');
  const getWasmUrl = options.wasmUrl ?? (() => browserUrl('litert-wasm/'));
  const getModelUrl = options.modelUrl ?? (() => modelUrl);
  const enhancedModel = options.enhancedModel !== undefined ? options.enhancedModel : DEFAULT_ENHANCED_UPSCALE_MODEL;
  const createWorker = options.createWorker ?? (() => createLiteRtWorker(workerUrl, { threads: true }) as unknown as UpscaleWorkerLike);
  const createDirect = options.createDirect ?? (() => createDirectDeviceUpscaler(getWasmUrl, getModelUrl, enhancedModel, options));

  let workerClient = null as LocalUpscaleWorkerClient | null;
  let directUpscaler = null as LiteRtGeneralImageUpscaler | null;

  const upscaleRgba: GeneralImageRgbaUpscaler = (source, target, signal) => {
    if (hasWorker()) {
      workerClient ??= new LocalUpscaleWorkerClient(createWorker, getWasmUrl, getModelUrl, enhancedModel);
      return workerClient.upscaleRgba(source, target, signal);
    }
    directUpscaler ??= createDirect();
    return directUpscaler.upscaleRgba(source, target, signal);
  };

  const dispose = () => {
    workerClient?.dispose();
    workerClient = null;
    directUpscaler?.release();
    directUpscaler = null;
  };

  return wrapRgbaUpscaler(upscaleRgba, { dispose });
}

export const upscaleGeneralImageOnDevice: GeneralImageUpscaler = createLocalUpscaleRuntime();
