import { sha256Bytes } from '@/lib/automation/core/digest';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import {
  UPSCALE_PREDICTION_TILE_LENGTH,
  UPSCALE_TILE_SIZE,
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
