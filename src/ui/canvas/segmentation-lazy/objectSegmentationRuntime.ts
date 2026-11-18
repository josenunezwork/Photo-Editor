import { sha256Bytes } from '@/lib/automation/core/digest';
import { SALIENT_OBJECT_MODEL, preprocessForSalientObject, salientObjectProbability, type SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import { browserUrl, loadWasmOnce, type LiteRtModule } from './localSegmentationRuntime';

interface Disposable { delete(): void }
interface Tensor extends Disposable { data(): Promise<Float32Array | Uint8Array | Int32Array> }
interface CompiledModel extends Disposable { run(input: Disposable): Promise<Tensor[]> }

/** Cache Storage bucket for downloaded model files; entries are keyed by their pinned URL and re-hashed on every load. */
export const LOCAL_MODEL_CACHE = 'gimpshop-local-models-v1';

export class LocalObjectModelCorruptError extends Error {
  constructor(message = 'The local object segmentation model failed its integrity check.') { super(message); this.name = 'LocalObjectModelCorruptError'; }
}

export interface ObjectSegmentationRuntimeOptions {
  readonly loadModule?: () => Promise<LiteRtModule>;
  readonly wasmUrl?: string;
  readonly fetch?: typeof fetch;
  readonly caches?: Pick<CacheStorage, 'open'> | null;
}

async function intact(bytes: Uint8Array): Promise<boolean> {
  return bytes.byteLength === SALIENT_OBJECT_MODEL.byteLength && await sha256Bytes(bytes) === SALIENT_OBJECT_MODEL.sha256;
}

/**
 * The model bytes: from this browser's cache when they are intact, otherwise one download from the pinned URL. The
 * request carries no credentials, no referrer and nothing about any photograph. Bytes that fail the hash are never
 * cached, and a cached copy that fails it is deleted.
 */
export async function loadSalientObjectModelBytes(options: { readonly fetch?: typeof fetch; readonly caches?: Pick<CacheStorage, 'open'> | null; readonly signal?: AbortSignal } = {}): Promise<Uint8Array> {
  const storage = options.caches === undefined ? (typeof caches === 'undefined' ? null : caches) : options.caches;
  let cache: Cache | null = null;
  try { cache = storage ? await storage.open(LOCAL_MODEL_CACHE) : null; } catch { cache = null; }
  if (cache) {
    const hit = await cache.match(SALIENT_OBJECT_MODEL.url).catch(() => undefined);
    if (hit) {
      const bytes = new Uint8Array(await hit.arrayBuffer());
      if (await intact(bytes)) return bytes;
      await cache.delete(SALIENT_OBJECT_MODEL.url).catch(() => false);
    }
  }
  options.signal?.throwIfAborted();
  const response = await (options.fetch ?? fetch)(SALIENT_OBJECT_MODEL.url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', mode: 'cors', ...(options.signal ? { signal: options.signal } : {}) });
  if (!response.ok) throw new Error(`The local object segmentation model could not be downloaded (${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!await intact(bytes)) throw new LocalObjectModelCorruptError();
  // A full quota only costs the next run another download; the verified bytes are still used now.
  if (cache) await cache.put(SALIENT_OBJECT_MODEL.url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => undefined);
  return bytes;
}

/**
 * Runs the on-device object model on the LiteRT runtime the editor already ships. It loads on the first call only,
 * prefers WebGPU and falls back to WASM, and runs one inference at a time.
 */
export class ObjectSegmentationRuntime {
  private compiled: Promise<{ module: LiteRtModule; model: CompiledModel }> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private disposed = false;
  constructor(private readonly options: ObjectSegmentationRuntimeOptions = {}) {}

  private ready(signal?: AbortSignal): Promise<{ module: LiteRtModule; model: CompiledModel }> {
    if (this.disposed) return Promise.reject(new Error('Local object segmentation runtime is disposed.'));
    this.compiled ??= (async () => {
      const module = await (this.options.loadModule ?? (async () => (await import('@litertjs/core')) as unknown as LiteRtModule))();
      await loadWasmOnce(module, this.options.wasmUrl ?? browserUrl('litert-wasm/'));
      const bytes = await loadSalientObjectModelBytes({ ...(this.options.fetch ? { fetch: this.options.fetch } : {}), ...(this.options.caches !== undefined ? { caches: this.options.caches } : {}), ...(signal ? { signal } : {}) });
      let model: CompiledModel | null = null;
      if (module.isWebGPUSupported()) { try { model = await module.loadAndCompile(bytes, { accelerator: 'webgpu' }) as unknown as CompiledModel; } catch { model = null; } }
      model ??= await module.loadAndCompile(bytes, { accelerator: 'wasm' }) as unknown as CompiledModel;
      if (this.disposed) { model.delete(); throw new Error('Local object segmentation runtime is disposed.'); }
      return { module, model };
    })();
    void this.compiled.catch(() => { this.compiled = null; });
    return this.compiled;
  }

  segment(source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }, signal?: AbortSignal): Promise<SalientObjectProbability> {
    const work = async () => {
      signal?.throwIfAborted();
      const { module, model } = await this.ready(signal);
      signal?.throwIfAborted();
      const size = SALIENT_OBJECT_MODEL.size;
      const tensor = new module.Tensor(preprocessForSalientObject(source.rgba, source.width, source.height), [1, 3, size, size]);
      let outputs: Tensor[] | null = null;
      try {
        outputs = await model.run(tensor);
        if (outputs.length !== 1) throw new Error('The local object segmentation model returned an unexpected output count.');
        // `data()` reads a WebGPU-resident output back to host memory.
        const values = await outputs[0]!.data();
        if (!(values instanceof Float32Array)) throw new Error('The local object segmentation model returned an unexpected output.');
        return salientObjectProbability(values);
      } finally { outputs?.forEach(output => output.delete()); tensor.delete(); }
    };
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const pending = this.compiled; this.compiled = null;
    void this.queue.then(() => pending?.then(({ model }) => model.delete(), () => undefined));
  }
}
