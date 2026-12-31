import { sha256Bytes } from '@/lib/automation/core/digest';
import { SALIENT_OBJECT_MODEL, preprocessForSalientObject, salientObjectProbability, type SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import type { PinnedFile } from '@/lib/segmentation/strongCutterModel';
import type { ObjectModelDownload, ObjectModelDownloadOutcome } from '@/lib/segmentation/objectModelDownload';
import { compileForCpu, loadWasmOnce } from './createLiteRtWorker';
import { browserUrl, type LiteRtModule } from './localSegmentationRuntime';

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
  /**
   * Called once per load: `ready` for an intact cached copy or a download that was verified and written to the cache,
   * `failed` for a download that threw (including before its first byte). It never starts or retries a download.
   */
  readonly onDownloadEnd?: (outcome: ObjectModelDownloadOutcome) => void;
}

async function intact(bytes: Uint8Array, file: PinnedFile): Promise<boolean> {
  return bytes.byteLength === file.byteLength && await sha256Bytes(bytes) === file.sha256;
}

/** At most one report per this many bytes, so a 176 MB download posts a few hundred messages, not tens of thousands. */
const PROGRESS_STEP = 1 << 20;

/**
 * Streams the response body into one fixed buffer of the model's pinned size, reporting bytes received and cancelling
 * immediately if the server declares or streams more bytes than pinned. The hash check after this decides whether
 * exact-length bytes are the model.
 */
async function readModelBody(response: Response, total: number, onProgress?: (progress: ObjectModelDownload) => void): Promise<Uint8Array<ArrayBuffer>> {
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null && /^\s*\d+\s*$/.test(contentLength)) {
    const declared = Number(contentLength);
    // Content-Length counts the bytes on the wire; a compressed encoding of incompressible weights can run a little
    // past the pinned size, so only a declaration well beyond it is refused before reading. The stream itself is
    // still capped at the pinned size below.
    if (!Number.isSafeInteger(declared) || declared > total + Math.ceil(total / 100) + 1024) {
      await response.body?.cancel().catch(() => undefined);
      throw new LocalObjectModelCorruptError();
    }
  }
  onProgress?.({ loaded: 0, total });
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > total) throw new LocalObjectModelCorruptError();
    onProgress?.({ loaded: bytes.byteLength, total });
    return bytes;
  }
  const bytes = new Uint8Array(total);
  const reader = response.body.getReader();
  let loaded = 0, reported = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.byteLength > total) {
      await reader.cancel().catch(() => undefined);
      throw new LocalObjectModelCorruptError();
    }
    bytes.set(value, loaded);
    loaded += value.byteLength;
    if (onProgress && (loaded - reported >= PROGRESS_STEP || loaded >= total)) { reported = loaded; onProgress({ loaded, total }); }
  }
  if (onProgress && loaded !== reported) onProgress({ loaded, total });
  return loaded === total ? bytes : bytes.slice(0, loaded);
}

export async function openModelCache(caches_: Pick<CacheStorage, 'open'> | null | undefined): Promise<Cache | null> {
  const storage = caches_ === undefined ? (typeof caches === 'undefined' ? null : caches) : caches_;
  try { return storage ? await storage.open(LOCAL_MODEL_CACHE) : null; } catch { return null; }
}

/** The cached model when it is intact; a cached copy that fails the hash is deleted. Never downloads. */
async function cachedModelBytes(cache: Cache | null, file: PinnedFile = SALIENT_OBJECT_MODEL): Promise<Uint8Array | null> {
  if (!cache) return null;
  const hit = await cache.match(file.url).catch(() => undefined);
  if (!hit) return null;
  const bytes = new Uint8Array(await hit.arrayBuffer());
  if (await intact(bytes, file)) return bytes;
  await cache.delete(file.url).catch(() => false);
  return null;
}

/**
 * The model bytes: from this browser's cache when they are intact, otherwise one download from the pinned URL. The
 * request carries no credentials, no referrer and nothing about any photograph. Bytes that fail the hash are never
 * cached, and a cached copy that fails it is deleted. `onProgress` hears about the download only (a cached model
 * reports nothing) and always ends with `null`, whether the download succeeded or not.
 */
export async function loadSalientObjectModelBytes(options: { readonly fetch?: typeof fetch; readonly caches?: Pick<CacheStorage, 'open'> | null; readonly signal?: AbortSignal; readonly onProgress?: (progress: ObjectModelDownload | null) => void; readonly onEnd?: (outcome: ObjectModelDownloadOutcome) => void } = {}, file: PinnedFile = SALIENT_OBJECT_MODEL): Promise<Uint8Array> {
  const cache = await openModelCache(options.caches);
  const cached = await cachedModelBytes(cache, file);
  if (cached) { options.onEnd?.('ready'); return cached; }
  options.signal?.throwIfAborted();
  const { onProgress, onEnd } = options;
  let outcome: ObjectModelDownloadOutcome = 'failed';
  try {
    const response = await (options.fetch ?? fetch)(file.url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', mode: 'cors', ...(options.signal ? { signal: options.signal } : {}) });
    if (!response.ok) throw new Error(`The local object segmentation model could not be downloaded (${response.status}).`);
    const bytes = await readModelBody(response, file.byteLength, onProgress);
    if (!await intact(bytes, file)) throw new LocalObjectModelCorruptError();
    // A full quota only costs the next run another download; the verified bytes are still used now.
    if (cache) await cache.put(file.url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => undefined);
    outcome = 'ready';
    return bytes;
  } finally {
    // Clearing progress only after integrity verification and cache write prevents readers from checking Cache Storage too early.
    onProgress?.(null);
    onEnd?.(outcome);
  }
}

/** The `@litertjs/core` version the editor ships; part of the parity record's key (a test pins it to package.json). */
export const LITERT_CORE_VERSION = '2.5.3';

/** Everything that could change whether this device's WebGPU answer matches the CPU one. */
type ParityKey = {
  readonly modelSha256: string; readonly litert: string; readonly vendor: string; readonly architecture: string; readonly device: string;
  readonly description: string; readonly userAgent: string; readonly browserVersions: string; readonly platformVersion: string;
};
/**
 * A stored verdict is trusted for 7 days, then the check runs again and refreshes it: GPU driver updates (Windows
 * especially) change WebGPU answers without changing anything a web API reports.
 */
const PARITY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
type ParityVerdict = 'pass' | 'fail';
/** Where this device's parity verdict is remembered: the model cache, under a synthetic same-origin key (never the model URL). */
interface ParityRecord { readonly cache: Cache; readonly url: string; readonly key: ParityKey }

type AdapterInfoLike = { readonly vendor?: unknown; readonly architecture?: unknown; readonly device?: unknown; readonly description?: unknown };
type UserAgentDataLike = { readonly getHighEntropyValues?: (hints: string[]) => Promise<{ readonly fullVersionList?: unknown; readonly platformVersion?: unknown }> };

/**
 * Chromium's `navigator.userAgent` is reduced (build, patch and OS version frozen), so a browser patch or OS update
 * would keep the same key. Where `navigator.userAgentData` exists (Chromium pages and workers) its full browser and
 * platform versions join the key; elsewhere, or when it throws, both are empty and the reduced string is all there is.
 */
async function highEntropyVersions(): Promise<{ browserVersions: string; platformVersion: string }> {
  try {
    const data = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { userAgentData?: UserAgentDataLike }).userAgentData;
    if (typeof data?.getHighEntropyValues !== 'function') return { browserVersions: '', platformVersion: '' };
    const values = await data.getHighEntropyValues(['fullVersionList', 'platformVersion']);
    const list = Array.isArray(values.fullVersionList) ? values.fullVersionList as { brand?: unknown; version?: unknown }[] : [];
    const browserVersions = list.map(entry => `${String(entry?.brand)}/${String(entry?.version)}`).join(';');
    return { browserVersions, platformVersion: typeof values.platformVersion === 'string' ? values.platformVersion : '' };
  } catch { return { browserVersions: '', platformVersion: '' }; }
}

/**
 * The record key for this runtime: the model, the LiteRT version, the adapter LiteRT's own WebGPU device reports, and
 * the browser and OS versions. Null when any piece is unknown, which leaves the runtime checking its first answer as it always has.
 */
async function parityKey(module: LiteRtModule): Promise<ParityKey | null> {
  try {
    const info = (module as LiteRtModule & { getWebGpuDevice?: () => { readonly adapterInfo?: AdapterInfoLike } | null }).getWebGpuDevice?.()?.adapterInfo;
    const userAgent = typeof navigator === 'undefined' ? undefined : navigator.userAgent;
    if (!info || typeof userAgent !== 'string' || !userAgent) return null;
    const { vendor, architecture, device, description } = info;
    if (typeof vendor !== 'string' || typeof architecture !== 'string' || typeof device !== 'string' || typeof description !== 'string') return null;
    return { modelSha256: SALIENT_OBJECT_MODEL.sha256, litert: LITERT_CORE_VERSION, vendor, architecture, device, description, userAgent, ...await highEntropyVersions() };
  } catch { return null; }
}

/** A cache takes only web addresses for its keys, and the Mac app's page has none; the cache is its own, so any will do. Nothing is ever asked of it. */
const PARITY_PATH = '/__gimpshop-local-model-parity/salient-object', NO_WEB_ORIGIN = 'https://this-app.invalid';
function parityRecordUrl(): string | null {
  try {
    const origin = typeof location === 'undefined' ? undefined : location.origin;
    return origin ? new URL(PARITY_PATH, /^https?:/.test(origin) ? origin : NO_WEB_ORIGIN).href : null;
  } catch { return null; }
}

function sameKey(a: ParityKey, b: unknown): boolean {
  if (!b || typeof b !== 'object') return false;
  const other = b as Record<string, unknown>;
  return (Object.keys(a) as (keyof ParityKey)[]).every(field => other[field] === a[field]) && Object.keys(other).length === Object.keys(a).length;
}

/** The stored verdict for exactly this key, stored under 7 days ago; anything missing, unreadable, stale or keyed differently is null. */
async function readParityVerdict(record: ParityRecord): Promise<ParityVerdict | null> {
  try {
    const hit = await record.cache.match(record.url);
    if (!hit) return null;
    const stored = JSON.parse(await hit.text()) as { version?: unknown; key?: unknown; verdict?: unknown; storedAt?: unknown };
    if (stored.version !== 1 || !sameKey(record.key, stored.key)) return null;
    const age = typeof stored.storedAt === 'number' ? Date.now() - stored.storedAt : NaN;
    if (!(age >= 0 && age < PARITY_MAX_AGE_MS)) return null;
    return stored.verdict === 'pass' || stored.verdict === 'fail' ? stored.verdict : null;
  } catch { return null; }
}

async function writeParityVerdict(record: ParityRecord, verdict: ParityVerdict): Promise<void> {
  try { await record.cache.put(record.url, new Response(JSON.stringify({ version: 1, key: record.key, verdict, storedAt: Date.now() }), { headers: { 'content-type': 'application/json' } })); } catch { /* the next runtime checks again */ }
}

async function deleteParityVerdict(record: ParityRecord): Promise<void> {
  try { await record.cache.delete(record.url); } catch { /* a stale pass is re-proved or fails again on the next error */ }
}

/**
 * `bytes` is kept until the first WebGPU answer is checked; `cpu` is the WASM model a warm compiled for that check.
 * `parity` is where the check's verdict is stored. `skipped` is set when a stored pass let this runtime skip the check:
 * its first WebGPU error re-reads the model file to fall back to the CPU path.
 */
interface CompiledState {
  readonly module: LiteRtModule; readonly model: CompiledModel; readonly bytes: Uint8Array | null; readonly cpu?: Promise<CompiledModel>;
  readonly parity?: ParityRecord; readonly skipped?: { readonly record: ParityRecord; readonly reload: () => Promise<Uint8Array> };
}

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
    const loadBytesWith = (signal_?: AbortSignal) => this.options.loadModelBytes ? this.options.loadModelBytes(signal_) : loadSalientObjectModelBytes({
      ...(this.options.fetch ? { fetch: this.options.fetch } : {}), ...(this.options.caches !== undefined ? { caches: this.options.caches } : {}),
      ...(signal_ ? { signal: signal_ } : {}), ...(this.options.onDownloadProgress ? { onProgress: this.options.onDownloadProgress } : {}),
      ...(this.options.onDownloadEnd ? { onEnd: this.options.onDownloadEnd } : {}) });
    const loadBytes = () => loadBytesWith(signal);
    // An early load starts the download alongside the runtime's own module and WASM load instead of after it.
    const earlyBytes = mode === 'early' ? loadBytes() : null;
    void earlyBytes?.catch(() => undefined);
    const loading = (async () => {
      const module = await (this.options.loadModule ?? (async () => (await import('@litertjs/core')) as unknown as LiteRtModule))();
      await loadWasmOnce(module, this.options.wasmUrl ?? browserUrl('litert-wasm/'));
      // A warm reads the cache only; a test loader stands in for the cache as it does for the download.
      const cached = cachedOnly && !this.options.loadModelBytes ? await cachedModelBytes(await openModelCache(this.options.caches)) : null;
      if (cachedOnly && !this.options.loadModelBytes && !cached) throw new ModelNotCachedError();
      // A verdict this device already proved for this model, LiteRT and browser (read alongside the model file).
      const parity = module.isWebGPUSupported() ? await this.parityRecord(module) : null;
      const [bytes, verdict] = await Promise.all([cached ?? (earlyBytes ?? loadBytes()), parity ? readParityVerdict(parity) : null]);
      let model: CompiledModel | null = null, backend: 'webgpu' | 'wasm' = 'wasm';
      if (module.isWebGPUSupported() && verdict !== 'fail') { try { model = await module.loadAndCompile(bytes, { accelerator: 'webgpu' }) as unknown as CompiledModel; backend = 'webgpu'; } catch { model = null; } }
      model ??= await compileForCpu(module, bytes) as unknown as CompiledModel;
      if (this.disposed) { model.delete(); throw new Error('Local object segmentation runtime is disposed.'); }
      if (backend !== 'webgpu') return { module, model, bytes: null };
      // A stored pass keeps the WebGPU model unchecked; the model file is released and read again only on a WebGPU error.
      if (parity && verdict === 'pass') return { module, model, bytes: null, skipped: { record: parity, reload: () => loadBytesWith() } };
      // A warm also compiles the CPU model the first WebGPU answer is checked against, so that check only infers.
      if (mode === 'request') return { module, model, bytes, ...(parity ? { parity } : {}) };
      const cpu = compileForCpu(module, bytes) as unknown as Promise<CompiledModel>;
      void cpu.catch(() => undefined);
      return { module, model, bytes, cpu, ...(parity ? { parity } : {}) };
    })();
    const compiled = mode === 'request' ? loading : loading.catch((error: unknown) => Promise.reject(new WarmLoadError(String(error))));
    this.compiled = compiled;
    void compiled.catch(() => { if (this.compiled === compiled) this.compiled = null; });
    return compiled;
  }

  private async parityRecord(module: LiteRtModule): Promise<ParityRecord | null> {
    const key = await parityKey(module), url = parityRecordUrl();
    if (!key || !url) return null;
    const cache = await openModelCache(this.options.caches);
    return cache ? { cache, url, key } : null;
  }

  /** A WebGPU answer after a skipped check; a WebGPU error drops the stored pass and moves to the CPU path for good. */
  private async inferSkipped(state: CompiledState & { readonly skipped: NonNullable<CompiledState['skipped']> }, input: Float32Array): Promise<SalientObjectProbability> {
    try {
      const gpu = await this.infer(state.module, state.model, input);
      this.compiled = Promise.resolve({ module: state.module, model: state.model, bytes: null });
      return gpu;
    } catch { /* falls back below, as a disagreement does */ }
    await deleteParityVerdict(state.skipped.record);
    let cpuModel: CompiledModel | undefined;
    try {
      cpuModel = await compileForCpu(state.module, await state.skipped.reload()) as unknown as CompiledModel;
      const cpu = await this.infer(state.module, cpuModel, input);
      state.model.delete();
      this.compiled = Promise.resolve({ module: state.module, model: cpuModel, bytes: null });
      return cpu;
    } catch (error) {
      this.compiled = null;
      cpuModel?.delete();
      state.model.delete();
      throw error;
    }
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
      if (state.skipped) return this.inferSkipped({ ...state, skipped: state.skipped }, input);
      if (state.bytes === null) return this.infer(state.module, state.model, input);
      // The first WebGPU answer is checked once against the CPU path. On a real GPU they agree (measured on Apple
      // Metal: identical to six digits, 0.5 s against 4.7 s); an adapter whose limits the model exceeds still
      // compiles it and then answers wrongly but plausibly (measured in headless Chromium), so on any disagreement
      // the CPU path is used from then on.
      const gpu = await this.infer(state.module, state.model, input).catch(() => null);
      let cpuModel: CompiledModel | undefined;
      try {
        cpuModel = await (state.cpu ?? compileForCpu(state.module, state.bytes) as unknown as Promise<CompiledModel>);
        const cpu = await this.infer(state.module, cpuModel, input);
        let agree = !!gpu;
        if (gpu) for (let i = 0; i < cpu.alpha.length && agree; i++) agree = Math.abs(cpu.alpha[i]! - gpu.alpha[i]!) <= 2;
        // A numeric verdict is remembered for this device; a thrown WebGPU answer may be transient and stores nothing.
        if (state.parity && gpu) await writeParityVerdict(state.parity, agree ? 'pass' : 'fail');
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
