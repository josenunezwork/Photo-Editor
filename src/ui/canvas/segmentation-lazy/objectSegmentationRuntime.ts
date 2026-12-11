import { sha256Bytes } from '@/lib/automation/core/digest';
import { SALIENT_OBJECT_MODEL, preprocessForSalientObject, salientObjectProbability, type SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import type { ObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { browserUrl, loadWasmOnce, type LiteRtModule } from './localSegmentationRuntime';

interface Disposable { delete(): void }
interface Tensor extends Disposable { data(): Promise<Float32Array | Uint8Array | Int32Array> }
interface CompiledModel extends Disposable { run(input: Disposable): Promise<Tensor[]> }

/** Cache Storage bucket for downloaded model files; entries are keyed by their pinned URL and re-hashed on every load. */
export const LOCAL_MODEL_CACHE = 'gimpshop-local-models-v1';

/**
 * Asks the page's object-segmentation worker to load and compile the model ahead of the first request (see `warm`).
 * `download` also fetches it when it is not cached; `warm-stop` cancels such a fetch while no request has joined it.
 */
export type ObjectSegmentationWarm = { readonly kind: 'warm'; readonly download?: true } | { readonly kind: 'warm-stop' };

/** A warm found no intact model in this browser's cache; it never downloads. */
class ModelNotCachedError extends Error {}

/** A load a warm started failed or was stopped; a request that met it loads again on its own, exactly as cold. */
class WarmLoadError extends Error {}

/** `cached`: a warm that reads the cache only. `early`: a warm that may download. `request`: a request's own load. */
type LoadMode = 'request' | 'cached' | 'early';

export class LocalObjectModelCorruptError extends Error {
  constructor(message = 'The local object segmentation model failed its integrity check.') { super(message); this.name = 'LocalObjectModelCorruptError'; }
}

export interface ObjectSegmentationRuntimeOptions {
  readonly loadModule?: () => Promise<LiteRtModule>;
  readonly wasmUrl?: string;
  readonly fetch?: typeof fetch;
  readonly caches?: Pick<CacheStorage, 'open'> | null;
  /** Replaces the verified download, for tests of the runtime itself. */
  readonly loadModelBytes?: (signal?: AbortSignal) => Promise<Uint8Array>;
  /** First-use download progress; never called when the model is already cached. `null` ends the download. */
  readonly onDownloadProgress?: (progress: ObjectModelDownload | null) => void;
}

async function intact(bytes: Uint8Array): Promise<boolean> {
  return bytes.byteLength === SALIENT_OBJECT_MODEL.byteLength && await sha256Bytes(bytes) === SALIENT_OBJECT_MODEL.sha256;
}

/** At most one report per this many bytes, so a 176 MB download posts a few hundred messages, not tens of thousands. */
const PROGRESS_STEP = 1 << 20;

/**
 * Reads the response body, reporting bytes received against the model's pinned size (the size the copy names). The
 * collected bytes are exactly what `arrayBuffer()` would return; the hash check after this decides whether they are
 * the model.
 */
async function readModelBody(response: Response, onProgress?: (progress: ObjectModelDownload) => void): Promise<Uint8Array<ArrayBuffer>> {
  const total = SALIENT_OBJECT_MODEL.byteLength;
  onProgress?.({ loaded: 0, total });
  if (!response.body || !onProgress) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    onProgress?.({ loaded: bytes.byteLength, total });
    return bytes;
  }
  const chunks: Uint8Array[] = [];
  const reader = response.body.getReader();
  let loaded = 0, reported = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); loaded += value.byteLength;
    if (loaded - reported >= PROGRESS_STEP || loaded >= total) { reported = loaded; onProgress({ loaded, total }); }
  }
  if (loaded !== reported) onProgress({ loaded, total });
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

async function openModelCache(caches_: Pick<CacheStorage, 'open'> | null | undefined): Promise<Cache | null> {
  const storage = caches_ === undefined ? (typeof caches === 'undefined' ? null : caches) : caches_;
  try { return storage ? await storage.open(LOCAL_MODEL_CACHE) : null; } catch { return null; }
}

/** The cached model when it is intact; a cached copy that fails the hash is deleted. Never downloads. */
async function cachedModelBytes(cache: Cache | null): Promise<Uint8Array | null> {
  if (!cache) return null;
  const hit = await cache.match(SALIENT_OBJECT_MODEL.url).catch(() => undefined);
  if (!hit) return null;
  const bytes = new Uint8Array(await hit.arrayBuffer());
  if (await intact(bytes)) return bytes;
  await cache.delete(SALIENT_OBJECT_MODEL.url).catch(() => false);
  return null;
}

/**
 * The model bytes: from this browser's cache when they are intact, otherwise one download from the pinned URL. The
 * request carries no credentials, no referrer and nothing about any photograph. Bytes that fail the hash are never
 * cached, and a cached copy that fails it is deleted. `onProgress` hears about the download only (a cached model
 * reports nothing) and always ends with `null`, whether the download succeeded or not.
 */
export async function loadSalientObjectModelBytes(options: { readonly fetch?: typeof fetch; readonly caches?: Pick<CacheStorage, 'open'> | null; readonly signal?: AbortSignal; readonly onProgress?: (progress: ObjectModelDownload | null) => void } = {}): Promise<Uint8Array> {
  const cache = await openModelCache(options.caches);
  const cached = await cachedModelBytes(cache);
  if (cached) return cached;
  options.signal?.throwIfAborted();
  const { onProgress } = options;
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    const response = await (options.fetch ?? fetch)(SALIENT_OBJECT_MODEL.url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', mode: 'cors', ...(options.signal ? { signal: options.signal } : {}) });
    if (!response.ok) throw new Error(`The local object segmentation model could not be downloaded (${response.status}).`);
    bytes = await readModelBody(response, onProgress);
  } finally { onProgress?.(null); }
  if (!await intact(bytes)) throw new LocalObjectModelCorruptError();
  // A full quota only costs the next run another download; the verified bytes are still used now.
  if (cache) await cache.put(SALIENT_OBJECT_MODEL.url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => undefined);
  return bytes;
}

/** `bytes` is kept until the first WebGPU answer is checked; `cpu` is the WASM model a warm compiled for that check. */
interface CompiledState { readonly module: LiteRtModule; readonly model: CompiledModel; readonly bytes: Uint8Array | null; readonly cpu?: Promise<CompiledModel> }

/**
 * Runs the on-device object model on the LiteRT runtime the editor already ships. It loads on the first call only,
 * prefers WebGPU and falls back to WASM, and runs one inference at a time.
 */
export class ObjectSegmentationRuntime {
  private compiled: Promise<CompiledState> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private disposed = false;
  /** Stops an early download that no request has joined yet; null once one has (or there is none). */
  private earlyStop: AbortController | null = null;
  constructor(private readonly options: ObjectSegmentationRuntimeOptions = {}) {}

  private ready(signal?: AbortSignal, mode: LoadMode = 'request'): Promise<CompiledState> {
    if (this.disposed) return Promise.reject(new Error('Local object segmentation runtime is disposed.'));
    if (this.compiled) return this.compiled;
    const cachedOnly = mode === 'cached';
    const loadBytes = () => this.options.loadModelBytes ? this.options.loadModelBytes(signal) : loadSalientObjectModelBytes({
      ...(this.options.fetch ? { fetch: this.options.fetch } : {}), ...(this.options.caches !== undefined ? { caches: this.options.caches } : {}),
      ...(signal ? { signal } : {}), ...(this.options.onDownloadProgress ? { onProgress: this.options.onDownloadProgress } : {}) });
    // An early load starts the download alongside the runtime's own module and WASM load instead of after it.
    const earlyBytes = mode === 'early' ? loadBytes() : null;
    void earlyBytes?.catch(() => undefined);
    const loading = (async () => {
      const module = await (this.options.loadModule ?? (async () => (await import('@litertjs/core')) as unknown as LiteRtModule))();
      await loadWasmOnce(module, this.options.wasmUrl ?? browserUrl('litert-wasm/'));
      // A warm reads the cache only; a test loader stands in for the cache as it does for the download.
      const cached = cachedOnly && !this.options.loadModelBytes ? await cachedModelBytes(await openModelCache(this.options.caches)) : null;
      if (cachedOnly && !this.options.loadModelBytes && !cached) throw new ModelNotCachedError();
      const bytes = cached ?? await (earlyBytes ?? loadBytes());
      let model: CompiledModel | null = null, backend: 'webgpu' | 'wasm' = 'wasm';
      if (module.isWebGPUSupported()) { try { model = await module.loadAndCompile(bytes, { accelerator: 'webgpu' }) as unknown as CompiledModel; backend = 'webgpu'; } catch { model = null; } }
      model ??= await module.loadAndCompile(bytes, { accelerator: 'wasm' }) as unknown as CompiledModel;
      if (this.disposed) { model.delete(); throw new Error('Local object segmentation runtime is disposed.'); }
      if (backend !== 'webgpu') return { module, model, bytes: null };
      // A warm also compiles the CPU model the first WebGPU answer is checked against, so that check only infers.
      if (mode === 'request') return { module, model, bytes };
      const cpu = module.loadAndCompile(bytes, { accelerator: 'wasm' }) as unknown as Promise<CompiledModel>;
      void cpu.catch(() => undefined);
      return { module, model, bytes, cpu };
    })();
    const compiled = mode === 'request' ? loading : loading.catch((error: unknown) => Promise.reject(new WarmLoadError(String(error))));
    this.compiled = compiled;
    void compiled.catch(() => { if (this.compiled === compiled) this.compiled = null; });
    return compiled;
  }

  private async infer(module: LiteRtModule, model: CompiledModel, input: Float32Array): Promise<SalientObjectProbability> {
    const size = SALIENT_OBJECT_MODEL.size;
    const tensor = new module.Tensor(input, [1, 3, size, size]);
    let outputs: Tensor[] | null = null;
    try {
      outputs = await model.run(tensor);
      if (outputs.length !== 1) throw new Error('The local object segmentation model returned an unexpected output count.');
      // `data()` reads a WebGPU-resident output back to host memory.
      const values = await outputs[0]!.data();
      if (!(values instanceof Float32Array)) throw new Error('The local object segmentation model returned an unexpected output.');
      return salientObjectProbability(values);
    } finally { outputs?.forEach(output => output.delete()); tensor.delete(); }
  }

  /**
   * Loads and compiles the model before the first request, when this browser already holds an intact copy. It never
   * runs the model, so every answer (the first one's CPU check included) is the one a cold runtime gives; it only
   * moves the load and compile earlier. Resolves false when nothing was warmed.
   *
   * With `download`, a model that is not cached is fetched now instead of by the first request: the same load that
   * request would run (pinned URL, integrity check, cache, progress). A request that arrives meanwhile joins it, so
   * there is one download; `warm-stop` aborts it only while no request has joined. If it fails or is stopped, the next
   * request loads (and downloads) on its own, exactly as cold.
   */
  warm(request: ObjectSegmentationWarm = { kind: 'warm' }): Promise<boolean> {
    if (request.kind === 'warm-stop') { this.earlyStop?.abort(); this.earlyStop = null; return Promise.resolve(false); }
    if (this.disposed) return Promise.resolve(false);
    if (this.compiled || !request.download) return (this.compiled ?? this.ready(undefined, 'cached')).then(() => true, () => false);
    const stop = this.earlyStop = new AbortController();
    const loading = this.ready(stop.signal, 'early');
    const settled = () => { if (this.earlyStop === stop) this.earlyStop = null; };
    return loading.then(() => { settled(); return true; }, () => { settled(); return false; });
  }

  segment(source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }, signal?: AbortSignal): Promise<SalientObjectProbability> {
    return this.enqueue(() => preprocessForSalientObject(source.rgba, source.width, source.height), signal);
  }

  segmentPrepared(input: Float32Array, signal?: AbortSignal): Promise<SalientObjectProbability> {
    if (input.length !== 3 * SALIENT_OBJECT_MODEL.size ** 2) {
      return Promise.reject(new Error('Invalid input for local object segmentation.'));
    }
    return this.enqueue(() => input, signal);
  }

  private enqueue(prepareInput: () => Float32Array, signal?: AbortSignal): Promise<SalientObjectProbability> {
    // A request relies on an early download in flight from now on, so it is no longer stopped with the warm's screen.
    this.earlyStop = null;
    const work = async () => {
      signal?.throwIfAborted();
      // A warm that found no cached model, or whose download failed or was stopped, leaves this request to load (and
      // download) exactly as a cold runtime does.
      const state = await this.ready(signal).catch(error => error instanceof WarmLoadError ? this.ready(signal) : Promise.reject(error));
      signal?.throwIfAborted();
      const input = prepareInput();
      if (state.bytes === null) return this.infer(state.module, state.model, input);
      // The first WebGPU answer is checked once against the CPU path. On a real GPU they agree (measured on Apple
      // Metal: identical to six digits, 0.5 s against 4.7 s); an adapter whose limits the model exceeds still
      // compiles it and then answers wrongly but plausibly (measured in headless Chromium), so on any disagreement
      // the CPU path is used from then on.
      const gpu = await this.infer(state.module, state.model, input).catch(() => null);
      let cpuModel: CompiledModel | undefined;
      try {
        cpuModel = await (state.cpu ?? state.module.loadAndCompile(state.bytes, { accelerator: 'wasm' }) as unknown as Promise<CompiledModel>);
        const cpu = await this.infer(state.module, cpuModel, input);
        let agree = !!gpu;
        if (gpu) for (let i = 0; i < cpu.alpha.length && agree; i++) agree = Math.abs(cpu.alpha[i]! - gpu.alpha[i]!) <= 2;
        if (agree) { cpuModel.delete(); this.compiled = Promise.resolve({ module: state.module, model: state.model, bytes: null }); }
        else { state.model.delete(); this.compiled = Promise.resolve({ module: state.module, model: cpuModel, bytes: null }); }
        return cpu;
      } catch (error) {
        // A failed parity check leaves no verified backend to reuse on the next call.
        this.compiled = null;
        cpuModel?.delete();
        state.model.delete();
        throw error;
      }
    };
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    void this.queue.then(async () => {
      const pending = this.compiled; this.compiled = null;
      await pending?.then(({ model, cpu }) => { model.delete(); void cpu?.then(unused => unused.delete(), () => undefined); }, () => undefined);
    });
  }
}
