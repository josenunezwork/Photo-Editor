import { sha256Bytes } from '@/lib/automation/core/digest';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import {
  UPSCALE_PREDICTION_TILE_LENGTH,
  UPSCALE_RGB_CONTEXT,
  UPSCALE_RGB_TILE_SIZE,
  UPSCALE_TILE_SIZE,
  renderGeneralImageRgbUpscaleRgba,
  renderGeneralImageUpscaleRgba,
  wrapRgbaUpscaler,
  type GeneralImageRgbaUpscaler,
  type GeneralImageUpscaler,
} from './upscaleRaster';

interface Disposable { delete(): void }
interface UpscaleTensor extends Disposable { data(): Promise<ArrayBufferView> }
interface UpscaleModel<Input extends Disposable> extends Disposable { run(input: Input): Promise<UpscaleTensor[]> }
export interface UpscaleLiteRt<Input extends Disposable> {
  Tensor: new (data: Float32Array, shape: number[]) => Input;
  loadAndCompile(model: Uint8Array, options: { accelerator: 'wasm' }): Promise<UpscaleModel<Input>>;
}
export interface WebGpuUpscaleLiteRt<Input extends Disposable> {
  Tensor: new (data: Float32Array, shape: number[]) => Input;
  loadAndCompile(model: Uint8Array, options: { accelerator: 'webgpu' }): Promise<UpscaleModel<Input>>;
  isWebGPUSupported(): boolean;
}
export interface LiteRtGeneralImageUpscalerOptions {
  readonly idleReleaseMs?: number;
}
export interface LiteRtGeneralImageUpscaler extends GeneralImageUpscaler {
  readonly upscaleRgba: GeneralImageRgbaUpscaler;
  readonly release: () => void;
}

export const UPSCALE_MODEL_BYTES = 45_756;
export const UPSCALE_MODEL_SHA256 = '567638b215ac331ba47adca201618471e298520b8a7a8760e970e60fbc06a428';
export const UPSCALE_MODEL_IDLE_RELEASE_MS = 3 * 60 * 1000;

export interface PinnedRemoteUpscaleModel {
  readonly id: string;
  readonly fileName: string;
  /** Revision-pinned immutable URL (same pattern as SALIENT_OBJECT_MODEL / dis.tflite). */
  readonly url: string;
  readonly byteLength: number;
  readonly sha256: string;
  readonly licence: string;
  readonly tileSize: number;
  readonly context: number;
  readonly channels: 3;
  readonly scale: 4;
}

/**
 * Target compact Real-ESRGAN-class model (`realesr-general-x4v3`, SRVGGNetCompact, BSD-3-Clause).
 * Official upstream releases publish only PyTorch `.pth` weights; offline conversion via
 * `scripts/bench/convertSrvggToTflite.py` emits a ~4.87 MB FP32 `.tflite` that requires immutable
 * remote hosting plus CSP `connect-src` and `APPROVED_REMOTE_MODEL_ARTIFACTS` pinning.
 */
export const ENHANCED_UPSCALE_MODEL_SPEC = /* @__PURE__ */ Object.freeze({
  id: 'realesr-general-x4v3-srvgg-160-f32-v1',
  architecture: 'SRVGGNetCompact',
  licence: 'BSD-3-Clause',
  upstreamRepo: 'https://github.com/xinntao/Real-ESRGAN',
  upstreamReleaseTag: 'v0.2.5.0',
  upstreamFileName: 'realesr-general-x4v3.pth',
  paramCount: 1_213_296,
  tileSize: UPSCALE_RGB_TILE_SIZE,
  context: UPSCALE_RGB_CONTEXT,
  channels: 3 as const,
  scale: 4 as const,
});

/** Remains `null` until the converted `.tflite` is hosted and its URL + SHA-256 are pinned. */
export const DEFAULT_ENHANCED_UPSCALE_MODEL: PinnedRemoteUpscaleModel | null = null;

export type UpscaleFallbackReason =
  | 'unconfigured'
  | 'no-webgpu'
  | 'load-failed'
  | 'hash-mismatch'
  | 'compile-failed'
  | 'inference-failed';

export const LOCAL_UPSCALE_MODEL_CACHE = 'gimpshop-local-models-v1';

export class EnhancedUpscaleModelCorruptError extends Error {
  constructor(message = 'The enhanced upscale model failed its integrity check.') {
    super(message);
    this.name = 'EnhancedUpscaleModelCorruptError';
  }
}

export async function verifyPinnedUpscaleModelBytes(
  bytes: Uint8Array,
  expected: Pick<PinnedRemoteUpscaleModel, 'byteLength' | 'sha256'>,
): Promise<boolean> {
  return bytes.byteLength === expected.byteLength && await sha256Bytes(bytes) === expected.sha256;
}

/**
 * Validates that a pinned enhanced-model URL uses HTTPS (or exact same-origin HTTP for local dev/tests)
 * and never accepts opaque origins (`file:`, `data:`, `blob:`, `javascript:`).
 */
export function validatePinnedUpscaleModelUrl(rawUrl: string, expectedOrigin: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol === 'https:') return parsed.href;
  if (parsed.protocol === 'http:' && parsed.origin !== 'null' && expectedOrigin !== 'null' && parsed.origin === expectedOrigin) {
    return parsed.href;
  }
  throw new Error('The enhanced upscale model URL must use HTTPS or the editor origin.');
}

async function openUpscaleModelCache(caches_: Pick<CacheStorage, 'open'> | null | undefined): Promise<Cache | null> {
  const storage = caches_ === undefined ? (typeof caches === 'undefined' ? null : caches) : caches_;
  try { return storage ? await storage.open(LOCAL_UPSCALE_MODEL_CACHE) : null; } catch { return null; }
}

async function readBoundedUpscaleModelBody(response: Response, total: number): Promise<Uint8Array<ArrayBuffer>> {
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null && /^\s*\d+\s*$/.test(contentLength)) {
    const declared = Number(contentLength);
    // Content-Length counts the bytes on the wire; a compressed encoding of incompressible weights can run a little
    // past the pinned size, so only a declaration well beyond it is refused before reading. The stream itself is
    // still capped at the pinned size below.
    if (!Number.isSafeInteger(declared) || declared > total + Math.ceil(total / 100) + 1024) {
      await response.body?.cancel().catch(() => undefined);
      throw new EnhancedUpscaleModelCorruptError();
    }
  }
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > total) throw new EnhancedUpscaleModelCorruptError();
    return bytes;
  }
  const bytes = new Uint8Array(total);
  const reader = response.body.getReader();
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.byteLength > total) {
      await reader.cancel().catch(() => undefined);
      throw new EnhancedUpscaleModelCorruptError();
    }
    bytes.set(value, loaded);
    loaded += value.byteLength;
  }
  return loaded === total ? bytes : bytes.slice(0, loaded);
}

/**
 * Loads pinned remote upscale weights using the same pattern as `dis.tflite` (`objectSegmentationRuntime.ts`):
 * reads Cache Storage first, re-verifies exact byte length and SHA-256 on every load (evicting corrupt cache
 * entries), downloads with no credentials or referrer when uncached, never caches unverified bytes, and throws
 * `EnhancedUpscaleModelCorruptError` on hash/length mismatch so callers fall back to `fsrcnn-x4-160.tflite`.
 */
export async function loadPinnedUpscaleModelBytes(
  spec: PinnedRemoteUpscaleModel,
  options: {
    readonly fetch?: typeof fetch;
    readonly caches?: Pick<CacheStorage, 'open'> | null;
    readonly signal?: AbortSignal;
  } = {},
): Promise<Uint8Array> {
  options.signal?.throwIfAborted();
  const cache = await openUpscaleModelCache(options.caches);
  if (cache) {
    const hit = await cache.match(spec.url).catch(() => undefined);
    if (hit) {
      const cached = new Uint8Array(await hit.arrayBuffer());
      if (await verifyPinnedUpscaleModelBytes(cached, spec)) return cached;
      await cache.delete(spec.url).catch(() => false);
    }
  }
  options.signal?.throwIfAborted();
  const response = await (options.fetch ?? fetch)(spec.url, {
    method: 'GET',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    mode: 'cors',
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (!response.ok) {
    throw new Error(`The enhanced upscale model could not be downloaded (${response.status}).`);
  }
  const bytes = await readBoundedUpscaleModelBody(response, spec.byteLength);
  options.signal?.throwIfAborted();
  if (!(await verifyPinnedUpscaleModelBytes(bytes, spec))) {
    throw new EnhancedUpscaleModelCorruptError();
  }
  if (cache) {
    await cache.put(spec.url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => undefined);
  }
  return bytes;
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

function raceAbort<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => { cleanup(); reject(abortError(signal)); };
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    signal.addEventListener('abort', onAbort, { once: true });
    void pending.then(
      value => { cleanup(); resolve(value); },
      (error: unknown) => { cleanup(); reject(error); },
    );
  });
}

/**
 * Caches the verified compiled LiteRT model across calls with a 3-minute idle release timer.
 * Each draft owns its tensors until it settles, and runtime tile failures evict and delete the model immediately.
 */
export function createLiteRtGeneralImageUpscaler<Input extends Disposable>(
  load: (signal: AbortSignal) => Promise<{ module: UpscaleLiteRt<Input>; bytes: Uint8Array }>,
  options: LiteRtGeneralImageUpscalerOptions = {},
): LiteRtGeneralImageUpscaler {
  const idleReleaseMs = options.idleReleaseMs ?? UPSCALE_MODEL_IDLE_RELEASE_MS;
  interface CachedModel {
    readonly module: UpscaleLiteRt<Input>;
    readonly model: UpscaleModel<Input>;
  }
  let cached = null as CachedModel | null;
  let loading = null as Promise<CachedModel> | null;
  let loadController = null as AbortController | null;
  let loadWaiters = 0;
  let runQueue: Promise<void> = Promise.resolve();
  let activeRuns = 0;
  let evictAfterRun = false;
  let releaseGeneration = 0;
  let idleTimer = null as ReturnType<typeof setTimeout> | null;

  const clearIdleTimer = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const deleteCached = () => {
    clearIdleTimer();
    const current = cached;
    cached = null;
    current?.model.delete();
  };

  const armIdleTimer = () => {
    clearIdleTimer();
    if (!cached || activeRuns !== 0 || idleReleaseMs <= 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (activeRuns === 0 && !loading) deleteCached();
    }, idleReleaseMs);
    (idleTimer as unknown as { unref?: () => void }).unref?.();
  };

  const release = () => {
    releaseGeneration += 1;
    clearIdleTimer();
    loadController?.abort();
    if (activeRuns > 0) evictAfterRun = true;
    else deleteCached();
  };

  const ensureLoaded = async (signal: AbortSignal): Promise<CachedModel> => {
    clearIdleTimer();
    if (cached) return cached;
    // A load whose controller was aborted (cancelled draft or release) is dead: never join it, start fresh.
    if (loading && loadController?.signal.aborted) {
      loading = null;
      loadController = null;
    }
    if (!loading) {
      const controller = new AbortController();
      const generation = releaseGeneration;
      loadController = controller;
      const attempt = (async (): Promise<CachedModel> => {
        const { module, bytes } = await load(controller.signal);
        if (bytes.byteLength !== UPSCALE_MODEL_BYTES || await sha256Bytes(bytes) !== UPSCALE_MODEL_SHA256) {
          throw new Error('The bundled upscale model failed its integrity check.');
        }
        controller.signal.throwIfAborted();
        const model = await module.loadAndCompile(bytes, { accelerator: 'wasm' });
        if (controller.signal.aborted || releaseGeneration !== generation) {
          model.delete();
          throw abortError(controller.signal);
        }
        const ready: CachedModel = { module, model };
        cached = ready;
        return ready;
      })();
      loading = attempt;
      void attempt.then(
        () => { if (loading === attempt) { loading = null; loadController = null; } },
        () => { if (loading === attempt) { loading = null; loadController = null; } },
      );
    }
    loadWaiters += 1;
    const joined = loading;
    const joinedController = loadController;
    try {
      return await raceAbort(joined, signal);
    } finally {
      loadWaiters -= 1;
      if (loadWaiters === 0 && !cached && signal.aborted) {
        joinedController?.abort(signal.reason);
      }
    }
  };

  const upscaleRgba: GeneralImageRgbaUpscaler = async (source: RgbaImage, target: Size, signal: AbortSignal) => {
    signal.throwIfAborted();
    const prior = runQueue;
    let releaseQueue = null as (() => void) | null;
    runQueue = new Promise<void>(resolve => { releaseQueue = resolve; });
    try {
      await raceAbort(prior, signal);
    } catch (error) {
      void prior.finally(() => { releaseQueue?.(); });
      throw error;
    }

    try {
      signal.throwIfAborted();
      const ready = await ensureLoaded(signal);
      signal.throwIfAborted();
      clearIdleTimer();
      activeRuns += 1;
      let tileFailed = false;
      try {
        return await renderGeneralImageUpscaleRgba(source, target, async data => {
          const tensor = new ready.module.Tensor(data, [1, UPSCALE_TILE_SIZE, UPSCALE_TILE_SIZE, 1]);
          let outputs: Awaited<ReturnType<typeof ready.model.run>> = [];
          try {
            outputs = await ready.model.run(tensor);
            if (outputs.length !== 1) throw new Error('Unexpected upscale tensor count.');
            const values = await outputs[0]!.data();
            if (!(values instanceof Float32Array)) throw new Error('Unexpected upscale tensor type.');
            if (values.length !== UPSCALE_PREDICTION_TILE_LENGTH) throw new Error('Invalid upscale model output.');
            let allZero = true;
            for (let i = 0; i < values.length; i += 1) {
              const value = values[i]!;
              if (!Number.isFinite(value)) throw new Error('Invalid upscale model output.');
              if (value !== 0) allZero = false;
            }
            // The WASM backend can fail silently with an all-zero tile; a non-zero input never upscales to exact zeros.
            if (allZero) {
              for (let i = 0; i < data.length; i += 1) {
                if (data[i] !== 0) throw new Error('The upscale model returned an empty tile.');
              }
            }
            return values.slice();
          } catch (error) {
            tileFailed = true;
            throw error;
          } finally {
            outputs.forEach(output => output.delete());
            tensor.delete();
          }
        }, signal);
      } finally {
        activeRuns -= 1;
        if (tileFailed || evictAfterRun) {
          evictAfterRun = false;
          deleteCached();
        } else if (activeRuns === 0 && cached) {
          armIdleTimer();
        }
      }
    } finally {
      // An abort between ensureLoaded() and the run (or any early exit) must not leave the idle timer disarmed.
      if (activeRuns === 0 && cached && idleTimer === null) armIdleTimer();
      releaseQueue?.();
    }
  };

  return wrapRgbaUpscaler(upscaleRgba, { release });
}

export interface LiteRtEnhancedUpscalerOptions<Input extends Disposable> {
  readonly enhanced: {
    readonly model: PinnedRemoteUpscaleModel;
    /**
     * Loads the LiteRT runtime module first and fetches the model bytes only when WebGPU is supported.
     * Returning `bytes: null` signals WebGPU is unavailable without triggering a download.
     */
    readonly load: (signal: AbortSignal) => Promise<{
      readonly module: WebGpuUpscaleLiteRt<Input>;
      readonly bytes: Uint8Array | null;
    }>;
    readonly onFallback?: (reason: UpscaleFallbackReason) => void;
  } | null;
  readonly fallback: LiteRtGeneralImageUpscaler;
  readonly idleReleaseMs?: number;
}

class EnhancedFallbackSignal extends Error {
  constructor(readonly reason: UpscaleFallbackReason) {
    super(reason);
  }
}

/**
 * Runs a pinned remote RGB x4 super-resolution model on LiteRT WebGPU and falls back transparently
 * to the bundled FSRCNN WASM upscaler whenever WebGPU is unavailable, the model fails to fetch,
 * fails its SHA-256 / byte-length check, fails WebGPU compilation, or emits an invalid tile.
 * Caller aborts are never swallowed into fallback.
 */
export function createLiteRtEnhancedUpscaler<Input extends Disposable>(
  options: LiteRtEnhancedUpscalerOptions<Input>,
): LiteRtGeneralImageUpscaler {
  const { enhanced, fallback } = options;
  if (!enhanced) {
    return fallback;
  }
  const idleReleaseMs = options.idleReleaseMs ?? UPSCALE_MODEL_IDLE_RELEASE_MS;
  const spec = enhanced.model;
  const predTileLength = (spec.tileSize * spec.scale) ** 2 * spec.channels;

  interface CachedEnhanced {
    readonly module: WebGpuUpscaleLiteRt<Input>;
    readonly model: UpscaleModel<Input>;
  }
  let cached = null as CachedEnhanced | null;
  let loading = null as Promise<CachedEnhanced> | null;
  let loadController = null as AbortController | null;
  let loadWaiters = 0;
  let runQueue: Promise<void> = Promise.resolve();
  let activeRuns = 0;
  let evictAfterRun = false;
  let releaseGeneration = 0;
  let idleTimer = null as ReturnType<typeof setTimeout> | null;
  let permanentlyDisabled = null as UpscaleFallbackReason | null;

  const clearIdleTimer = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const deleteCached = () => {
    clearIdleTimer();
    const current = cached;
    cached = null;
    current?.model.delete();
  };

  const armIdleTimer = () => {
    clearIdleTimer();
    if (!cached || activeRuns !== 0 || idleReleaseMs <= 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (activeRuns === 0 && !loading) deleteCached();
    }, idleReleaseMs);
    (idleTimer as unknown as { unref?: () => void }).unref?.();
  };

  const release = () => {
    releaseGeneration += 1;
    clearIdleTimer();
    loadController?.abort();
    if (activeRuns > 0) evictAfterRun = true;
    else deleteCached();
    fallback.release();
  };

  const ensureLoaded = async (signal: AbortSignal): Promise<CachedEnhanced> => {
    clearIdleTimer();
    if (permanentlyDisabled) throw new EnhancedFallbackSignal(permanentlyDisabled);
    if (cached) return cached;
    if (loading && loadController?.signal.aborted) {
      loading = null;
      loadController = null;
    }
    if (!loading) {
      const controller = new AbortController();
      const generation = releaseGeneration;
      loadController = controller;
      const attempt = (async (): Promise<CachedEnhanced> => {
        let loaded: { readonly module: WebGpuUpscaleLiteRt<Input>; readonly bytes: Uint8Array | null };
        try {
          loaded = await enhanced.load(controller.signal);
        } catch (error) {
          if (controller.signal.aborted) throw error;
          if (error instanceof EnhancedUpscaleModelCorruptError) {
            throw new EnhancedFallbackSignal('hash-mismatch');
          }
          throw new EnhancedFallbackSignal('load-failed');
        }
        controller.signal.throwIfAborted();
        if (!loaded.module.isWebGPUSupported() || loaded.bytes === null) {
          permanentlyDisabled = 'no-webgpu';
          throw new EnhancedFallbackSignal('no-webgpu');
        }
        if (!(await verifyPinnedUpscaleModelBytes(loaded.bytes, spec))) {
          throw new EnhancedFallbackSignal('hash-mismatch');
        }
        controller.signal.throwIfAborted();
        let model: UpscaleModel<Input>;
        try {
          model = await loaded.module.loadAndCompile(loaded.bytes, { accelerator: 'webgpu' });
        } catch (error) {
          if (controller.signal.aborted) throw error;
          permanentlyDisabled = 'compile-failed';
          throw new EnhancedFallbackSignal('compile-failed');
        }
        if (controller.signal.aborted || releaseGeneration !== generation) {
          model.delete();
          throw abortError(controller.signal);
        }
        const ready: CachedEnhanced = { module: loaded.module, model };
        cached = ready;
        return ready;
      })();
      loading = attempt;
      void attempt.then(
        () => { if (loading === attempt) { loading = null; loadController = null; } },
        () => { if (loading === attempt) { loading = null; loadController = null; } },
      );
    }
    loadWaiters += 1;
    const joined = loading;
    const joinedController = loadController;
    try {
      return await raceAbort(joined, signal);
    } finally {
      loadWaiters -= 1;
      if (loadWaiters === 0 && !cached && signal.aborted) {
        joinedController?.abort(signal.reason);
      }
    }
  };

  const tryEnhanced = async (source: RgbaImage, target: Size, signal: AbortSignal): Promise<RgbaImage> => {
    const prior = runQueue;
    let releaseQueue = null as (() => void) | null;
    runQueue = new Promise<void>(resolve => { releaseQueue = resolve; });
    try {
      await raceAbort(prior, signal);
    } catch (error) {
      void prior.finally(() => { releaseQueue?.(); });
      throw error;
    }

    try {
      signal.throwIfAborted();
      const ready = await ensureLoaded(signal);
      signal.throwIfAborted();
      clearIdleTimer();
      activeRuns += 1;
      let tileFailed = false;
      try {
        return await renderGeneralImageRgbUpscaleRgba(source, target, async data => {
          const tensor = new ready.module.Tensor(data, [1, spec.tileSize, spec.tileSize, spec.channels]);
          let outputs: Awaited<ReturnType<typeof ready.model.run>> = [];
          try {
            outputs = await ready.model.run(tensor);
            if (outputs.length !== 1) throw new Error('Unexpected upscale tensor count.');
            const values = await outputs[0]!.data();
            if (!(values instanceof Float32Array)) throw new Error('Unexpected upscale tensor type.');
            if (values.length !== predTileLength) throw new Error('Invalid upscale model output.');
            let allZero = true;
            for (let i = 0; i < values.length; i += 1) {
              const value = values[i]!;
              if (!Number.isFinite(value)) throw new Error('Invalid upscale model output.');
              if (value !== 0) allZero = false;
            }
            if (allZero) {
              for (let i = 0; i < data.length; i += 1) {
                if (data[i] !== 0) throw new Error('The upscale model returned an empty tile.');
              }
            }
            return values.slice();
          } catch (error) {
            tileFailed = true;
            throw error;
          } finally {
            outputs.forEach(output => output.delete());
            tensor.delete();
          }
        }, signal, { tileSize: spec.tileSize, context: spec.context });
      } catch (error) {
        if (signal.aborted) throw error;
        if (tileFailed) throw new EnhancedFallbackSignal('inference-failed');
        throw error;
      } finally {
        activeRuns -= 1;
        if (tileFailed || evictAfterRun) {
          evictAfterRun = false;
          deleteCached();
        } else if (activeRuns === 0 && cached) {
          armIdleTimer();
        }
      }
    } finally {
      if (activeRuns === 0 && cached && idleTimer === null) armIdleTimer();
      releaseQueue?.();
    }
  };

  const upscaleRgba: GeneralImageRgbaUpscaler = async (source: RgbaImage, target: Size, signal: AbortSignal) => {
    signal.throwIfAborted();
    if (permanentlyDisabled) {
      enhanced.onFallback?.(permanentlyDisabled);
      return fallback.upscaleRgba(source, target, signal);
    }
    try {
      return await tryEnhanced(source, target, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      if (error instanceof EnhancedFallbackSignal) {
        enhanced.onFallback?.(error.reason);
        return fallback.upscaleRgba(source, target, signal);
      }
      throw error;
    }
  };

  return wrapRgbaUpscaler(upscaleRgba, { release });
}
