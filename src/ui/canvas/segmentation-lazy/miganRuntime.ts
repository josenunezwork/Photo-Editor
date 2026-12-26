import { sha256Bytes } from '@/lib/automation/core/digest';
import type { RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import type { MiganInpaintPort } from '@/lib/automation/generalImage/sources/miganSource';
import { MIGAN_MODEL_BYTES } from '@/lib/segmentation/miganModelFacts';
import { isModelStartFailure } from '@/lib/segmentation/modelStart';
import { createLiteRtWorker, loadWasmOnce } from './createLiteRtWorker';
import { browserUrl, type LiteRtModule } from './localSegmentationRuntime';
import { LOCAL_MODEL_CACHE } from './objectSegmentationRuntime';

export interface MiganDownloadProgress {
  readonly loaded: number;
  readonly total: number;
}

interface Disposable { delete(): void }
interface MiganTensor extends Disposable { data(): Promise<Float32Array | Uint8Array | Int32Array> }
interface MiganCompiledModel extends Disposable { run(input: Disposable): Promise<MiganTensor[]> }

export const MIGAN_SIZE = 512;
export const MIGAN_IDLE_RELEASE_MS = 3 * 60 * 1000;

export type MiganTensorLayout = 'nchw' | 'nhwc';

/**
 * Verified provenance of the official MI-GAN 512 px checkpoint (MIT, Picsart AI Research)
 * used by the offline Part-1 benchmark (`scripts/bench/miganEval.ts`).
 */
export const MIGAN_UPSTREAM_WEIGHTS = /* @__PURE__ */ Object.freeze({
  repository: 'https://github.com/Picsart-AI-Research/MI-GAN',
  licence: 'MIT',
  tracedFileName: 'migan_traced.pt',
  tracedByteLength: 27_048_675,
  tracedSha256: '038b82d90416f1d1af232486d76d07665aecdd988e0f16090b1e11a61820b800',
});

export interface MiganModelDescriptor {
  readonly id: string;
  readonly fileName: string;
  /**
   * Revision-pinned URL on the official Picsart-AI-Research repository or same-origin.
   * Null until a converted `.tflite` export is published, hashed, and allowlisted in CSP (`public/_headers`);
   * an unpinned descriptor fails closed without making any network call so classical fill runs instead.
   */
  readonly url: string | null;
  readonly byteLength: number;
  readonly sha256: string;
  readonly licence: 'MIT';
  readonly size: number;
  readonly layout: MiganTensorLayout;
}

export const MIGAN_MODEL: MiganModelDescriptor = /* @__PURE__ */ Object.freeze({
  id: 'migan-512-places2-fp16-v1',
  fileName: 'migan_fp16.tflite',
  /** Revision-pinned LiteRT export (verified inputs `[1, 4, 512, 512]` NCHW, outputs `[1, 3, 512, 512]` NCHW float32). */
  url: 'https://huggingface.co/litert-community/MI-GAN-512-Places2-LiteRT/resolve/75d4375ae01baaf0451bd97a9034bd0c2ba1e6de/migan_fp16.tflite',
  byteLength: MIGAN_MODEL_BYTES,
  sha256: 'ef53f8dca69e5ce29629441128322c4d9a0a527b2a043703e0ab497f2463c25f',
  licence: 'MIT',
  size: MIGAN_SIZE,
  layout: 'nchw',
});

const SHA256_HEX = /^[0-9a-f]{64}$/;

const ALLOWED_OFFICIAL_PREFIXES: readonly string[] = Object.freeze([
  'https://github.com/Picsart-AI-Research/MI-GAN/',
  'https://raw.githubusercontent.com/Picsart-AI-Research/MI-GAN/',
  'https://huggingface.co/Picsart-AI-Research/',
  'https://huggingface.co/litert-community/MI-GAN-512-Places2-LiteRT/',
]);

export class MiganModelNotAllowedError extends Error {
  constructor(message = 'The on-device MI-GAN model is not cached and its download has not been allowed.') {
    super(message);
    this.name = 'MiganModelNotAllowedError';
  }
}

export class MiganModelUnpinnedError extends Error {
  constructor(message = 'The on-device MI-GAN model does not have a pinned URL and SHA-256 hash yet.') {
    super(message);
    this.name = 'MiganModelUnpinnedError';
  }
}

export class MiganModelCorruptError extends Error {
  constructor(message = 'The on-device MI-GAN model failed its SHA-256 integrity check.') {
    super(message);
    this.name = 'MiganModelCorruptError';
  }
}

export class MiganWebGpuUnavailableError extends Error {
  constructor(message = 'WebGPU is unavailable for on-device MI-GAN inpainting.') {
    super(message);
    this.name = 'MiganWebGpuUnavailableError';
  }
}

export type MiganWorkerErrorCode = 'unpinned' | 'not-allowed' | 'corrupt' | 'webgpu-unavailable' | 'failed';

export type MiganWorkerRequest =
  | Readonly<{
      kind: 'inpaint';
      id: number;
      wasmUrl: string;
      model: MiganModelDescriptor;
      crop: { readonly width: number; readonly height: number; readonly data: Uint8Array };
      hole: Uint8Array;
      /** Must be explicitly true to download uncached weights; defaults to fail-closed cache-only. */
      mayDownload?: boolean;
    }>
  | Readonly<{ kind: 'cancel'; id: number }>
  | Readonly<{ kind: 'release'; id: number }>;

export type MiganWorkerReply =
  | Readonly<{
      kind: 'result';
      id: number;
      width: number;
      height: number;
      data: Uint8Array;
    }>
  | Readonly<{
      kind: 'error';
      id: number;
      cancelled: boolean;
      code: MiganWorkerErrorCode;
      message: string;
    }>
  | Readonly<{ kind: 'released'; id: number }>;

export type MiganWorkerLike = Pick<Worker, 'terminate'> & {
  postMessage(message: MiganWorkerRequest, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<MiganWorkerReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
};

function abortError(signal?: AbortSignal): unknown {
  return signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

/** True only when the descriptor carries a URL, positive byte length, and 64-char lowercase hex SHA-256. */
export function isPinnedMiganModel(model: MiganModelDescriptor): model is MiganModelDescriptor & { readonly url: string } {
  return typeof model.url === 'string'
    && model.url.length > 0
    && Number.isSafeInteger(model.byteLength)
    && model.byteLength > 0
    && SHA256_HEX.test(model.sha256);
}

/**
 * Validates that a model URL is either same-origin (non-opaque) or an HTTPS path under the official
 * Picsart-AI-Research/MI-GAN GitHub or Hugging Face accounts. Rejects every other host or scheme.
 */
export function validateMiganModelUrl(rawUrl: string, baseHref?: string): string {
  const base = baseHref
    ?? (typeof document !== 'undefined'
      ? document.baseURI
      : typeof location !== 'undefined'
        ? (location.protocol === 'blob:' ? location.origin : location.href)
        : 'http://localhost/');
  let url: URL;
  try {
    url = new URL(rawUrl, base);
  } catch {
    throw new Error('The MI-GAN model URL is malformed.');
  }
  const expectedOrigin = typeof location !== 'undefined' ? location.origin : new URL(base).origin;
  const isSameOrigin = url.origin !== 'null'
    && expectedOrigin !== 'null'
    && (url.protocol === 'https:' || url.protocol === 'http:')
    && url.origin === expectedOrigin;
  if (isSameOrigin) return url.href;
  if (url.protocol === 'https:' && ALLOWED_OFFICIAL_PREFIXES.some(prefix => url.href.startsWith(prefix))) {
    return url.href;
  }
  throw new Error('The MI-GAN model must be served by the editor or the official Picsart-AI-Research repository.');
}

async function openModelCache(caches_: Pick<CacheStorage, 'open'> | null | undefined): Promise<Cache | null> {
  const storage = caches_ === undefined ? (typeof caches === 'undefined' ? null : caches) : caches_;
  try { return storage ? await storage.open(LOCAL_MODEL_CACHE) : null; } catch { return null; }
}

async function bytesMatchModel(bytes: Uint8Array, model: MiganModelDescriptor): Promise<boolean> {
  if (bytes.byteLength !== model.byteLength) return false;
  return await sha256Bytes(bytes) === model.sha256;
}

export interface LoadMiganModelBytesOptions {
  readonly model?: MiganModelDescriptor;
  readonly fetch?: typeof fetch;
  readonly caches?: Pick<CacheStorage, 'open'> | null;
  readonly signal?: AbortSignal;
  readonly baseHref?: string;
  /** Must be explicitly `true` to fetch uncached weights; omitted or `false` reads Cache Storage only and throws `MiganModelNotAllowedError` with zero fetch. */
  readonly mayDownload?: boolean;
  /** Streaming progress during a network download (never called for a verified cache hit). */
  readonly onProgress?: (progress: MiganDownloadProgress) => void;
}

const PROGRESS_STEP = 256 * 1024;

/** True when an entry for the pinned model URL already sits in Cache Storage. Never fetches. */
export async function isMiganModelCached(options: Pick<LoadMiganModelBytesOptions, 'model' | 'caches' | 'baseHref'> = {}): Promise<boolean> {
  const model = options.model ?? MIGAN_MODEL;
  if (!isPinnedMiganModel(model)) return false;
  const url = validateMiganModelUrl(model.url, options.baseHref);
  const cache = await openModelCache(options.caches);
  if (!cache) return false;
  return Boolean(await cache.match(url).catch(() => undefined));
}

async function readMiganBody(response: Response, total: number, onProgress?: (progress: MiganDownloadProgress) => void): Promise<Uint8Array<ArrayBuffer>> {
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null && /^\s*\d+\s*$/.test(contentLength)) {
    const declared = Number(contentLength);
    if (!Number.isSafeInteger(declared) || declared > total + Math.ceil(total / 100) + 1024) {
      await response.body?.cancel().catch(() => undefined);
      throw new MiganModelCorruptError();
    }
  }
  onProgress?.({ loaded: 0, total });
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > total) throw new MiganModelCorruptError();
    onProgress?.({ loaded: bytes.byteLength, total });
    return bytes;
  }
  const bytes = new Uint8Array(total);
  const reader = response.body.getReader();
  let loaded = 0;
  let reported = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.byteLength > total) {
      await reader.cancel().catch(() => undefined);
      throw new MiganModelCorruptError();
    }
    bytes.set(value, loaded);
    loaded += value.byteLength;
    if (onProgress && (loaded - reported >= PROGRESS_STEP || loaded >= total)) {
      reported = loaded;
      onProgress({ loaded, total });
    }
  }
  if (onProgress && loaded !== reported) onProgress({ loaded, total });
  return loaded === total ? bytes : bytes.slice(0, loaded);
}

/**
 * Lazy-loads MI-GAN weights with pinned SHA-256 verification and Cache Storage caching.
 * - Unpinned descriptors throw `MiganModelUnpinnedError` without calling `fetch`.
 * - Cached copies are re-hashed on every load; corrupt cache entries are deleted before re-fetching.
 * - When `mayDownload === false`, throws `MiganModelNotAllowedError` instead of fetching.
 * - Downloaded bytes are verified against `byteLength` and `sha256` before caching; corrupt downloads
 *   throw `MiganModelCorruptError` and are never written to cache.
 */
export async function loadMiganModelBytes(options: LoadMiganModelBytesOptions = {}): Promise<Uint8Array> {
  const model = options.model ?? MIGAN_MODEL;
  if (!isPinnedMiganModel(model)) {
    throw new MiganModelUnpinnedError();
  }
  const url = validateMiganModelUrl(model.url, options.baseHref);
  options.signal?.throwIfAborted();

  const cache = await openModelCache(options.caches);
  if (cache) {
    const hit = await cache.match(url).catch(() => undefined);
    if (hit) {
      const cachedBytes = new Uint8Array(await hit.arrayBuffer());
      if (await bytesMatchModel(cachedBytes, model)) return cachedBytes;
      await cache.delete(url).catch(() => false);
    }
  }

  if (options.mayDownload !== true) {
    throw new MiganModelNotAllowedError();
  }

  options.signal?.throwIfAborted();
  const response = await (options.fetch ?? fetch)(url, {
    method: 'GET',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    mode: 'cors',
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (!response.ok) {
    throw new Error(`The on-device MI-GAN model could not be downloaded (${response.status}).`);
  }
  const bytes = await readMiganBody(response, model.byteLength, options.onProgress);
  if (!await bytesMatchModel(bytes, model)) {
    throw new MiganModelCorruptError();
  }
  if (cache) {
    await cache.put(url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => undefined);
  }
  return bytes;
}

/**
 * Mask-aware preprocessing to MI-GAN's 512x512 4-channel tensor (`0.5 - hole`, `masked_rgb in [-1, 1]`).
 *
 * Known destination pixels average ONLY known (`hole < 128`) source pixels across their mapped span,
 * preventing bright mark ink inside the hole from bleeding across the mask edge during resampling
 * (measured in Part 1: naive bicubic resize raised gradient-with-edge error from 4.26 to 73.33 MAE).
 */
export function preprocessForMigan(
  rgba: Uint8Array,
  holeMask: Uint8Array,
  width: number,
  height: number,
  layout: MiganTensorLayout = 'nhwc',
  size = MIGAN_SIZE,
): Float32Array {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new RangeError('Invalid crop dimensions for MI-GAN preprocessing.');
  }
  if (rgba.length !== width * height * 4 || holeMask.length !== width * height) {
    throw new RangeError('MI-GAN input buffers do not match crop dimensions.');
  }
  const plane = size * size;
  const out = new Float32Array(4 * plane);

  for (let oy = 0; oy < size; oy += 1) {
    const sy0 = Math.min(height - 1, Math.floor((oy * height) / size));
    const sy1 = Math.max(sy0 + 1, Math.min(height, Math.ceil(((oy + 1) * height) / size)));
    const centerY = Math.min(height - 1, Math.floor(((oy + 0.5) * height) / size));

    for (let ox = 0; ox < size; ox += 1) {
      const sx0 = Math.min(width - 1, Math.floor((ox * width) / size));
      const sx1 = Math.max(sx0 + 1, Math.min(width, Math.ceil(((ox + 1) * width) / size)));
      const centerX = Math.min(width - 1, Math.floor(((ox + 0.5) * width) / size));

      let holeHit = holeMask[centerY * width + centerX]! >= 128;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let knownCount = 0;

      for (let sy = sy0; sy < sy1; sy += 1) {
        const row = sy * width;
        for (let sx = sx0; sx < sx1; sx += 1) {
          const i = row + sx;
          if (holeMask[i]! >= 128) {
            holeHit = true;
            continue;
          }
          const o = i * 4;
          rSum += rgba[o]!;
          gSum += rgba[o + 1]!;
          bSum += rgba[o + 2]!;
          knownCount += 1;
        }
      }

      const isHole = holeHit || knownCount === 0;
      const maskVal = isHole ? -0.5 : 0.5;
      const rVal = isHole ? 0 : (rSum / knownCount) / 127.5 - 1;
      const gVal = isHole ? 0 : (gSum / knownCount) / 127.5 - 1;
      const bVal = isHole ? 0 : (bSum / knownCount) / 127.5 - 1;

      const idx = oy * size + ox;
      if (layout === 'nchw') {
        out[idx] = maskVal;
        out[plane + idx] = rVal;
        out[2 * plane + idx] = gVal;
        out[3 * plane + idx] = bVal;
      } else {
        const o4 = idx * 4;
        out[o4] = maskVal;
        out[o4 + 1] = rVal;
        out[o4 + 2] = gVal;
        out[o4 + 3] = bVal;
      }
    }
  }
  return out;
}

/**
 * Decodes MI-GAN's 512x512 RGB output (`[-1, 1]`) and bilinearly resizes back to `(targetWidth, targetHeight)`.
 * Rejects NaN/non-finite outputs and silent all-zero outputs (the LiteRT failure signature) so classical fill takes over.
 */
export function postprocessMiganOutput(
  values: ArrayLike<number>,
  targetWidth: number,
  targetHeight: number,
  layout: MiganTensorLayout = 'nhwc',
  size = MIGAN_SIZE,
): Uint8Array {
  const plane = size * size;
  if (values.length !== 3 * plane) {
    throw new Error('The on-device MI-GAN model returned an unexpected output shape.');
  }
  let allZero = true;
  const grid = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    const r = layout === 'nchw' ? values[i]! : values[i * 3]!;
    const g = layout === 'nchw' ? values[plane + i]! : values[i * 3 + 1]!;
    const b = layout === 'nchw' ? values[2 * plane + i]! : values[i * 3 + 2]!;
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
      throw new Error('The on-device MI-GAN model returned non-finite pixels.');
    }
    if (r !== 0 || g !== 0 || b !== 0) allZero = false;
    grid[i * 3] = Math.max(0, Math.min(255, r * 127.5 + 127.5));
    grid[i * 3 + 1] = Math.max(0, Math.min(255, g * 127.5 + 127.5));
    grid[i * 3 + 2] = Math.max(0, Math.min(255, b * 127.5 + 127.5));
  }
  if (allZero) {
    throw new Error('The on-device MI-GAN model returned an empty output tensor.');
  }

  const out = new Uint8Array(targetWidth * targetHeight * 4);
  for (let ty = 0; ty < targetHeight; ty += 1) {
    const fy = ((ty + 0.5) * size) / targetHeight - 0.5;
    const y0 = Math.max(0, Math.min(size - 1, Math.floor(fy)));
    const y1 = Math.min(size - 1, y0 + 1);
    const wy = Math.max(0, Math.min(1, fy - y0));

    for (let tx = 0; tx < targetWidth; tx += 1) {
      const fx = ((tx + 0.5) * size) / targetWidth - 0.5;
      const x0 = Math.max(0, Math.min(size - 1, Math.floor(fx)));
      const x1 = Math.min(size - 1, x0 + 1);
      const wx = Math.max(0, Math.min(1, fx - x0));

      const i00 = (y0 * size + x0) * 3;
      const i10 = (y0 * size + x1) * 3;
      const i01 = (y1 * size + x0) * 3;
      const i11 = (y1 * size + x1) * 3;

      const dst = (ty * targetWidth + tx) * 4;
      for (let c = 0; c < 3; c += 1) {
        const top = grid[i00 + c]! * (1 - wx) + grid[i10 + c]! * wx;
        const bot = grid[i01 + c]! * (1 - wx) + grid[i11 + c]! * wx;
        out[dst + c] = Math.round(top * (1 - wy) + bot * wy);
      }
      out[dst + 3] = 255;
    }
  }
  return out;
}

export interface MiganInpaintCallOptions {
  readonly mayDownload?: boolean;
  readonly onDownloadProgress?: (progress: MiganDownloadProgress) => void;
}

export interface MiganLiteRtRuntimeOptions {
  readonly model?: MiganModelDescriptor;
  readonly wasmUrl?: string;
  readonly loadModule?: () => Promise<LiteRtModule>;
  readonly loadModelBytes?: (signal?: AbortSignal, callOptions?: MiganInpaintCallOptions) => Promise<Uint8Array>;
  readonly fetch?: typeof fetch;
  readonly caches?: Pick<CacheStorage, 'open'> | null;
  readonly idleReleaseMs?: number;
  readonly mayDownload?: boolean;
  readonly onDownloadProgress?: (progress: MiganDownloadProgress) => void;
}

interface CompiledMiganState {
  readonly module: LiteRtModule;
  readonly model: MiganCompiledModel;
  readonly descriptor: MiganModelDescriptor;
}

/**
 * Direct LiteRT WebGPU runtime for MI-GAN.
 * Loads `@litertjs/core` and model bytes lazily on the first `inpaint()` call only; requires WebGPU
 * (throws `MiganWebGpuUnavailableError` when missing so callers fall back to classical fill instead of
 * stalling on CPU WASM), serializes inference, and releases the compiled model after 3 idle minutes.
 */
export class MiganLiteRtRuntime implements MiganInpaintPort {
  private compiled = null as Promise<CompiledMiganState> | null;
  private queue: Promise<unknown> = Promise.resolve();
  private disposed = false;
  private idleTimer = null as ReturnType<typeof setTimeout> | null;

  constructor(private readonly options: MiganLiteRtRuntimeOptions = {}) {}

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private armIdleTimer(): void {
    this.clearIdleTimer();
    const idleMs = this.options.idleReleaseMs ?? MIGAN_IDLE_RELEASE_MS;
    if (!this.compiled || idleMs <= 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.releaseModel();
    }, idleMs);
    (this.idleTimer as unknown as { unref?: () => void }).unref?.();
  }

  private ready(signal?: AbortSignal, callOptions?: MiganInpaintCallOptions): Promise<CompiledMiganState> {
    if (this.disposed) return Promise.reject(new Error('MI-GAN runtime is disposed.'));
    if (this.compiled) return this.compiled;
    const descriptor = this.options.model ?? MIGAN_MODEL;
    const mayDownload = (callOptions?.mayDownload ?? this.options.mayDownload) === true;
    const onProgress = callOptions?.onDownloadProgress ?? this.options.onDownloadProgress;
    const pending = (async (): Promise<CompiledMiganState> => {
      signal?.throwIfAborted();
      // Validate pin / load weights first so an unpinned model never even starts the LiteRT WASM runtime.
      const bytes = this.options.loadModelBytes
        ? await this.options.loadModelBytes(signal, callOptions)
        : await loadMiganModelBytes({
            model: descriptor,
            mayDownload,
            ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
            ...(this.options.caches !== undefined ? { caches: this.options.caches } : {}),
            ...(onProgress ? { onProgress } : {}),
            ...(signal ? { signal } : {}),
          });
      signal?.throwIfAborted();
      const module = await (this.options.loadModule ?? (async () => (await import('@litertjs/core')) as unknown as LiteRtModule))();
      await loadWasmOnce(module, this.options.wasmUrl ?? browserUrl('litert-wasm/'));
      signal?.throwIfAborted();
      if (!module.isWebGPUSupported()) {
        throw new MiganWebGpuUnavailableError();
      }
      let model: MiganCompiledModel;
      try {
        model = await module.loadAndCompile(bytes, { accelerator: 'webgpu' }) as unknown as MiganCompiledModel;
      } catch {
        throw new MiganWebGpuUnavailableError('WebGPU failed to compile the MI-GAN model.');
      }
      if (this.disposed) {
        model.delete();
        throw new Error('MI-GAN runtime is disposed.');
      }
      return { module, model, descriptor };
    })();
    this.compiled = pending;
    void pending.catch(() => {
      if (this.compiled === pending) this.compiled = null;
    });
    return pending;
  }

  inpaint(crop: RgbCrop, hole: Uint8Array, signal?: AbortSignal, callOptions?: MiganInpaintCallOptions): Promise<RgbCrop> {
    const work = async (): Promise<RgbCrop> => {
      signal?.throwIfAborted();
      this.clearIdleTimer();
      const state = await this.ready(signal, callOptions);
      signal?.throwIfAborted();
      const { descriptor, module, model } = state;
      const inputData = preprocessForMigan(crop.data, hole, crop.width, crop.height, descriptor.layout, descriptor.size);
      const shape = descriptor.layout === 'nchw'
        ? [1, 4, descriptor.size, descriptor.size]
        : [1, descriptor.size, descriptor.size, 4];
      const tensor = new module.Tensor(inputData, shape);
      let outputs: MiganTensor[] | null = null;
      try {
        outputs = await model.run(tensor);
        if (outputs.length !== 1) {
          throw new Error('The on-device MI-GAN model returned an unexpected output count.');
        }
        const raw = await outputs[0]!.data();
        if (!(raw instanceof Float32Array)) {
          throw new Error('The on-device MI-GAN model returned an unexpected tensor type.');
        }
        const rgba = postprocessMiganOutput(raw, crop.width, crop.height, descriptor.layout, descriptor.size);
        this.armIdleTimer();
        return { width: crop.width, height: crop.height, roi: { ...crop.roi }, data: rgba };
      } catch (error) {
        this.releaseModel();
        throw error;
      } finally {
        outputs?.forEach(t => t.delete());
        tensor.delete();
      }
    };
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  releaseModel(): void {
    this.clearIdleTimer();
    const pending = this.compiled;
    this.compiled = null;
    void pending?.then(({ model }) => model.delete(), () => undefined);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearIdleTimer();
    void this.queue.then(() => this.releaseModel());
  }
}

function workerErrorFromReply(code: MiganWorkerErrorCode, message: string): Error {
  if (code === 'unpinned') return new MiganModelUnpinnedError(message);
  if (code === 'not-allowed') return new MiganModelNotAllowedError(message);
  if (code === 'corrupt') return new MiganModelCorruptError(message);
  if (code === 'webgpu-unavailable') return new MiganWebGpuUnavailableError(message);
  return new Error(message);
}

interface PendingWorkerCall {
  readonly settle: (reply: MiganWorkerReply) => void;
}

/**
 * Page-side worker client for MI-GAN. Starts `migan.worker.ts` lazily on the first `inpaint()` call;
 * cancelling a draft aborts only that request id so the compiled GPU model survives until idle release.
 */
export class MiganWorkerClient implements MiganInpaintPort {
  private worker = null as MiganWorkerLike | null;
  private nextId = 0;
  private readonly calls = new Map<number, PendingWorkerCall>();

  constructor(
    private readonly createWorker: () => Promise<MiganWorkerLike> | MiganWorkerLike,
    private readonly resolveWasmUrl: () => string,
    private readonly model: MiganModelDescriptor = MIGAN_MODEL,
    private readonly mayDownload = false,
  ) {}

  private async started(): Promise<MiganWorkerLike> {
    if (this.worker) return this.worker;
    const worker = await this.createWorker();
    const failed = (event?: Pick<ErrorEvent, 'message'> | Event) => {
      if (this.worker !== worker) return;
      this.worker = null;
      worker.terminate();
      const reason = event && 'message' in event ? event.message : undefined;
      const message = isModelStartFailure(reason) ? reason! : 'The MI-GAN worker failed.';
      const pending = [...this.calls.entries()];
      this.calls.clear();
      for (const [id, call] of pending) {
        call.settle({ kind: 'error', id, cancelled: false, code: 'failed', message });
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

  async inpaint(crop: RgbCrop, hole: Uint8Array, signal?: AbortSignal): Promise<RgbCrop> {
    signal?.throwIfAborted();
    if (!isPinnedMiganModel(this.model)) {
      throw new MiganModelUnpinnedError();
    }
    const wasmUrl = validateMiganModelUrl(this.resolveWasmUrl());
    const worker = await this.started();
    signal?.throwIfAborted();
    const id = ++this.nextId;
    const cropBytes = new Uint8Array(crop.data);
    const holeBytes = new Uint8Array(hole);

    return new Promise<RgbCrop>((resolve, reject) => {
      const onAbort = () => {
        if (!this.calls.delete(id)) return;
        try { worker.postMessage({ kind: 'cancel', id } satisfies MiganWorkerRequest); } catch { /* worker already gone */ }
        reject(abortError(signal));
      };
      this.calls.set(id, {
        settle: reply => {
          signal?.removeEventListener('abort', onAbort);
          if (reply.kind === 'result') {
            resolve({ width: reply.width, height: reply.height, roi: { ...crop.roi }, data: reply.data });
            return;
          }
          if (reply.kind === 'error') {
            reject(reply.cancelled ? abortError(signal) : workerErrorFromReply(reply.code, reply.message));
            return;
          }
          reject(new Error('Unexpected MI-GAN worker reply.'));
        },
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        worker.postMessage(
          {
            kind: 'inpaint',
            id,
            wasmUrl,
            model: this.model,
            crop: { width: crop.width, height: crop.height, data: cropBytes },
            hole: holeBytes,
            mayDownload: this.mayDownload,
          } satisfies MiganWorkerRequest,
          [cropBytes.buffer, holeBytes.buffer],
        );
      } catch (error) {
        this.calls.delete(id);
        signal?.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error('Failed to post MI-GAN request to worker.'));
      }
    });
  }

  release(): Promise<void> {
    const worker = this.worker;
    if (!worker) return Promise.resolve();
    const id = ++this.nextId;
    return new Promise<void>(resolve => {
      this.calls.set(id, { settle: () => resolve() });
      try { worker.postMessage({ kind: 'release', id } satisfies MiganWorkerRequest); }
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
      call.settle({ kind: 'error', id, cancelled: true, code: 'failed', message: 'MI-GAN worker disposed.' });
    }
  }
}

export interface CreateMiganRuntimeOptions {
  readonly model?: MiganModelDescriptor;
  readonly hasWorker?: () => boolean;
  readonly createWorker?: () => Promise<MiganWorkerLike> | MiganWorkerLike;
  readonly wasmUrl?: () => string;
  readonly directOptions?: Omit<MiganLiteRtRuntimeOptions, 'model' | 'wasmUrl'>;
}

/**
 * Factory returning a lazy `MiganInpaintPort` + `dispose()` handle.
 * Uses the dedicated LiteRT worker when `Worker` is available and falls back to `MiganLiteRtRuntime`
 * directly in workerless environments. Nothing loads until `inpaint()` is actually called.
 */
export function createMiganRuntime(options: CreateMiganRuntimeOptions = {}): MiganInpaintPort & {
  readonly dispose: () => void;
} {
  const model = options.model ?? MIGAN_MODEL;
  const hasWorker = options.hasWorker ?? (() => typeof Worker !== 'undefined');
  const getWasmUrl = options.wasmUrl ?? (() => browserUrl('litert-wasm/'));
  const createWorker = options.createWorker ?? (async () => {
    const { default: workerUrl } = await import('./migan.worker?worker&url');
    return createLiteRtWorker(workerUrl) as unknown as MiganWorkerLike;
  });

  let workerClient = null as MiganWorkerClient | null;
  let directRuntime = null as MiganLiteRtRuntime | null;

  return {
    inpaint(crop: RgbCrop, hole: Uint8Array, signal?: AbortSignal): Promise<RgbCrop> {
      if (hasWorker()) {
        workerClient ??= new MiganWorkerClient(createWorker, getWasmUrl, model);
        return workerClient.inpaint(crop, hole, signal);
      }
      directRuntime ??= new MiganLiteRtRuntime({
        model,
        wasmUrl: getWasmUrl(),
        ...options.directOptions,
      });
      return directRuntime.inpaint(crop, hole, signal);
    },
    dispose(): void {
      workerClient?.dispose();
      workerClient = null;
      directRuntime?.dispose();
      directRuntime = null;
    },
  };
}
