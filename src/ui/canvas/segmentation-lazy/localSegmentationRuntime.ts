import modelAssetUrl from '@/assets/models/selfie_multiclass_256x256.tflite?url';
import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  LOCAL_SEGMENTATION_MODEL,
  createLocalSegmentationCandidate,
  createLocalSegmentationSelectionCandidate,
  preprocessRgba8ForLocalSegmentation,
  type LocalSegmentationBackend,
  type LocalSegmentationCandidate,
  type LocalSegmentationCandidateKind,
  type LocalSegmentationSelectionCandidate,
  type LocalSegmentationSelectionCandidateKind,
  type LocalSegmentationSourceBinding,
} from '@/lib/automation/spatial/localSegmentation';
import { deriveFaceConfidenceGridFromLogitsV1, type FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';

interface Disposable { delete(): void; }
/** `data()` is the LiteRT host-memory readback API. `toTypedArray()` is not
 * valid for a WebGPU-resident output tensor. */
interface Tensor extends Disposable { data(): Promise<Float32Array | Uint8Array | Int32Array>; }
interface CompiledModel extends Disposable { run(input: Disposable): Promise<Tensor[]>; }
export interface LiteRtModule {
  loadLiteRt(path: string): Promise<unknown>;
  loadAndCompile(model: Uint8Array, options: { accelerator: LocalSegmentationBackend }): Promise<CompiledModel>;
  Tensor: new (data: Float32Array, shape: number[]) => Disposable;
  isWebGPUSupported(): boolean;
}

const loadedWasm = new WeakMap<LiteRtModule, Map<string, Promise<void>>>();

/**
 * One line the LiteRT runtime writes to stdout or stderr. Emscripten sends stderr to `console.error`
 * by default, so the native runtime's start-up notes ("INFO: Creating LiteRT environment", "WARNING:
 * NPU accelerator could not be loaded") read as page errors on every idle warm-up. Its own INFO,
 * VERBOSE, DEBUG and WARNING lines are diagnostics and go to `console.debug`; an ERROR or FATAL line,
 * or any unprefixed stderr text (an Emscripten abort), stays an error. A failed load still rejects
 * `loadLiteRt` and reaches the caller as an error regardless of what was logged.
 */
export function routeLiteRtLog(line: string, stream: 'out' | 'err', sink: Pick<Console, 'debug' | 'error'> = console): void {
  if (/^(?:INFO|VERBOSE|DEBUG|WARNING):/.test(line) || (stream === 'out' && !/^(?:ERROR|FATAL):/.test(line))) sink.debug(line);
  else sink.error(line);
}

/** Emscripten reads `print`/`printErr` from the global `Module` its factory receives; keep any `locateFile` already there. */
function installLiteRtLogRouting(): void {
  const host = globalThis as typeof globalThis & { Module?: Record<string, unknown> };
  host.Module = { ...host.Module, print: (line: string) => routeLiteRtLog(line, 'out'), printErr: (line: string) => routeLiteRtLog(line, 'err') };
}

/** LiteRT itself owns one page-global runtime; never ask it to load twice. */
export function loadWasmOnce(module: LiteRtModule, wasmUrl: string): Promise<void> {
  let paths = loadedWasm.get(module); if (!paths) { paths = new Map(); loadedWasm.set(module, paths); }
  const existing = paths.get(wasmUrl); if (existing) return existing;
  installLiteRtLogRouting();
  const attempt = module.loadLiteRt(wasmUrl).then(() => undefined);
  paths.set(wasmUrl, attempt);
  void attempt.catch(() => { if (paths!.get(wasmUrl) === attempt) paths!.delete(wasmUrl); });
  return attempt;
}

export interface LocalSegmentationRuntimeOptions {
  readonly fetchModel?: (url: string, signal?: AbortSignal) => Promise<Uint8Array>;
  readonly loadModule?: () => Promise<LiteRtModule>;
  readonly modelUrl?: string;
  readonly wasmUrl?: string;
}

export class LocalSegmentationCorruptModelError extends Error {
  constructor(message = 'The bundled local segmentation model failed its integrity check.') { super(message); this.name = 'LocalSegmentationCorruptModelError'; }
}
export class LocalSegmentationCancelledError extends Error {
  constructor() { super('Local segmentation was cancelled.'); this.name = 'LocalSegmentationCancelledError'; }
}

function throwIfAborted(signal?: AbortSignal): void { if (signal?.aborted) throw new LocalSegmentationCancelledError(); }
function resultDto<T extends object>(value: T): T { return Object.freeze(Object.assign(Object.create(null), value)) as T; }
/** Caller cancellation must not cancel or await the shared model warm-up. */
function raceCallerAbort<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  if (signal.aborted) return Promise.reject(new LocalSegmentationCancelledError());
  return new Promise<T>((resolve, reject) => {
    const abort = () => { cleanup(); reject(new LocalSegmentationCancelledError()); };
    const cleanup = () => signal.removeEventListener('abort', abort);
    signal.addEventListener('abort', abort, { once: true });
    void pending.then((value) => { cleanup(); resolve(value); }, (error: unknown) => { cleanup(); reject(error); });
  });
}
export function browserUrl(relative: string): string {
  if (typeof document === 'undefined') return relative;
  return new URL(relative, document.baseURI).toString();
}
async function defaultFetchModel(url: string, signal?: AbortSignal): Promise<Uint8Array> {
  const request = new URL(url, typeof location === 'undefined' ? 'http://localhost/' : location.protocol === 'blob:' ? location.origin : location.href);
  if (typeof location !== 'undefined' && request.origin !== location.origin) throw new LocalSegmentationCorruptModelError('The local segmentation model must use a same-origin URL.');
  const response = await fetch(request, { signal, credentials: 'same-origin', cache: 'force-cache' });
  if (!response.ok) throw new LocalSegmentationCorruptModelError(`Unable to load the bundled local segmentation model (${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
}
async function defaultModule(): Promise<LiteRtModule> { return (await import('@litertjs/core')) as unknown as LiteRtModule; }

/**
 * Ephemeral browser-only runner. It sends no model input anywhere: both its
 * model and WASM files are bundled/same-origin and inference stays in memory.
 */
export class LocalSegmentationRuntime {
  private compiled: CompiledModel | null = null;
  private module: LiteRtModule | null = null;
  private initializing: Promise<{ readonly module: LiteRtModule; readonly backend: LocalSegmentationBackend }> | null = null;
  private initializationController: AbortController | null = null;
  private activeRuns = 0;
  private queuedRuns = 0;
  /** Serializes LiteRT model calls; a cancelled UI caller may return early while its GPU work cleans up. */
  private runQueue: Promise<void> = Promise.resolve();
  private disposed = false;
  private readonly fetchModel: (url: string, signal?: AbortSignal) => Promise<Uint8Array>;
  private readonly loadModule: () => Promise<LiteRtModule>;
  private readonly wasmUrl: string;
  private readonly modelUrl: string;

  constructor(options: LocalSegmentationRuntimeOptions = {}) {
    this.wasmUrl = options.wasmUrl ?? browserUrl('litert-wasm/');
    this.fetchModel = options.fetchModel ?? defaultFetchModel;
    this.loadModule = options.loadModule ?? defaultModule;
    this.modelUrl = options.modelUrl ?? modelAssetUrl;
  }

  async initialize(signal?: AbortSignal): Promise<{ readonly backend: LocalSegmentationBackend }> {
    throwIfAborted(signal); if (this.disposed) throw new Error('Local segmentation runtime is disposed.');
    if (!this.initializing) {
      const controller = new AbortController(); this.initializationController = controller;
      const attempt = this.initializeInternal(controller.signal); this.initializing = attempt;
      // Retain a single in-flight attempt for concurrent callers, but do not
      // poison future explicit retries after a transient asset/delegate error.
      void attempt.then(
        () => { if (this.initializing === attempt) this.initializationController = null; },
        () => { if (this.initializing === attempt) { this.initializing = null; this.module = null; this.initializationController = null; } },
      ).catch(() => undefined);
    }
    const state = await raceCallerAbort(this.initializing, signal); throwIfAborted(signal); if (this.disposed) throw new Error('Local segmentation runtime is disposed.'); return resultDto({ backend: state.backend });
  }

  private async initializeInternal(signal: AbortSignal): Promise<{ readonly module: LiteRtModule; readonly backend: LocalSegmentationBackend }> {
    throwIfAborted(signal); const module = await this.loadModule(); throwIfAborted(signal);
    // The one-argument call deliberately excludes LiteRT's threads/JSPI modes:
    // it can select only the shipped compat or default relaxed-SIMD pair.
    // WebGPU is opportunistic; a compile failure always falls back to WASM.
    await loadWasmOnce(module, this.wasmUrl); throwIfAborted(signal);
    const bytes = await this.fetchModel(this.modelUrl, signal); throwIfAborted(signal);
    if (bytes.byteLength !== LOCAL_SEGMENTATION_MODEL.byteLength || await sha256Bytes(bytes) !== LOCAL_SEGMENTATION_MODEL.sha256) throw new LocalSegmentationCorruptModelError();
    let backend: LocalSegmentationBackend = 'wasm'; let compiled: CompiledModel | null = null;
    if (module.isWebGPUSupported()) {
      try { compiled = await module.loadAndCompile(bytes, { accelerator: 'webgpu' }); backend = 'webgpu'; } catch { compiled = null; }
    }
    if (!compiled) compiled = await module.loadAndCompile(bytes, { accelerator: 'wasm' });
    if (this.disposed || signal.aborted) { compiled.delete(); throw signal.aborted ? new LocalSegmentationCancelledError() : new Error('Local segmentation runtime is disposed.'); }
    this.module = module; this.compiled = compiled;
    return resultDto({ module, backend });
  }

  /**
   * One inference, once: the queue dance, the tensor, the readback and the
   * cleanup, with the caller supplying only what to DERIVE from the logits.
   *
   * All three public entry points share this. They used to be three copies of
   * the same twenty lines, which is both a byte cost inside a first-use root
   * and the classic place for two of three copies to drift — the abort re-check
   * after `data()` is the one that matters, and it now exists once.
   */
  private async withLogits<T>(
    input: { readonly binding: LocalSegmentationSourceBinding; readonly rgba: Uint8Array; readonly signal?: AbortSignal },
    derive: (
      values: Float32Array,
      preprocess: ReturnType<typeof preprocessRgba8ForLocalSegmentation>['preprocess'],
      backend: LocalSegmentationBackend,
    ) => Promise<T>,
  ): Promise<T> {
    throwIfAborted(input.signal); const state = await this.initialize(input.signal); throwIfAborted(input.signal);
    if (!this.compiled || !this.module) throw new Error('Local segmentation model is unavailable.');
    let tensor: Disposable | null = null; let outputs: Tensor[] | null = null;
    if (this.activeRuns !== 0 && this.queuedRuns !== 0) throw new Error('Local segmentation runtime is busy.');
    const prior = this.runQueue;
    const queued = this.activeRuns !== 0;
    if (queued) this.queuedRuns += 1;
    const queue = { release: null as (() => void) | null };
    this.runQueue = new Promise<void>((resolve) => { queue.release = resolve; });
    try { await raceCallerAbort(prior, input.signal); } catch (error) { if (queued) { void prior.finally(() => { this.queuedRuns -= 1; queue.release?.(); }); } else queue.release?.(); throw error; }
    if (queued) this.queuedRuns -= 1;
    try { throwIfAborted(input.signal); if (this.disposed || !this.compiled || !this.module) throw new Error('Local segmentation runtime is disposed.'); } catch (error) { queue.release?.(); throw error; }
    const { input: tensorInput, preprocess } = preprocessRgba8ForLocalSegmentation(input.rgba, input.binding.width, input.binding.height);
    this.activeRuns += 1;
    try {
      tensor = new this.module.Tensor(tensorInput, [1, 256, 256, 3]); outputs = await this.compiled.run(tensor); throwIfAborted(input.signal);
      if (outputs.length !== 1) throw new Error('The local segmentation model returned an unexpected output count.');
      // A WebGPU delegate can return a GPU-resident tensor. LiteRT's async
      // `data()` performs the required host readback; direct `toTypedArray()`
      // is only valid for a host-memory tensor and would fail here.
      const values = await outputs[0]!.data(); throwIfAborted(input.signal);
      if (!(values instanceof Float32Array) || values.length !== 256 * 256 * 6) throw new Error('The local segmentation model returned unexpected logits.');
      return await derive(values, preprocess, state.backend);
    } finally {
      try { outputs?.forEach((output) => output.delete()); } finally { tensor?.delete(); this.activeRuns -= 1; queue.release?.(); this.releaseCompiledIfIdle(); }
    }
  }

  async segment(input: { readonly binding: LocalSegmentationSourceBinding; readonly rgba: Uint8Array; readonly kind: LocalSegmentationCandidateKind; readonly threshold?: number; readonly signal?: AbortSignal; }): Promise<LocalSegmentationCandidate> {
    return this.withLogits(input, (logits, preprocess, backend) => createLocalSegmentationCandidate({ binding: input.binding, kind: input.kind, threshold: input.threshold ?? 0.55, backend, preprocess, logits, rgba: input.rgba }));
  }

  /**
   * Separate human-selection lane. Its result is constructed directly from
   * inference logits and is never registered in the treatment-candidate maps.
   */
  async segmentSelection(input: { readonly binding: LocalSegmentationSourceBinding; readonly rgba: Uint8Array; readonly kind: 'subject' | 'background' | 'sky-estimate'; readonly threshold?: number; readonly signal?: AbortSignal; }): Promise<LocalSegmentationSelectionCandidate> {
    return this.withLogits(input, (logits, preprocess, backend) => createLocalSegmentationSelectionCandidate({ binding: input.binding, kind: input.kind, threshold: input.threshold ?? 0.55, backend, preprocess, logits, rgba: input.rgba }));
  }

  /**
   * CR7 Cut 2's typed one-inference seam.
   *
   * The ring assist must derive EVERY eligible candidate from a single bound
   * pixel capture and at most one inference (cr7 § 10.2 criterion 3). Calling
   * `segmentSelection` once per kind would run the model up to four times over
   * identical pixels and — worse — could interleave with a document change
   * between runs, so the candidates would no longer describe one picture.
   *
   * It mints nothing: every result is an ordinary, acceptance-gated selection
   * candidate. A kind whose candidate derives empty is omitted from the result
   * rather than failing the whole set — a photo with no sky is not an error.
   */
  async segmentSelectionSet(input: { readonly binding: LocalSegmentationSourceBinding; readonly rgba: Uint8Array; readonly kinds: readonly LocalSegmentationSelectionCandidateKind[]; readonly threshold?: number; readonly signal?: AbortSignal; }): Promise<readonly { readonly kind: LocalSegmentationSelectionCandidateKind; readonly candidate: LocalSegmentationSelectionCandidate }[]> {
    if (input.kinds.length === 0) throw new Error('Local segmentation requires at least one candidate kind.');
    return this.withLogits(input, async (logits, preprocess, backend) => {
      const derived: { readonly kind: LocalSegmentationSelectionCandidateKind; readonly candidate: LocalSegmentationSelectionCandidate }[] = [];
      for (const kind of input.kinds) {
        throwIfAborted(input.signal);
        try {
          derived.push(resultDto({ kind, candidate: await createLocalSegmentationSelectionCandidate({ binding: input.binding, kind, threshold: input.threshold ?? 0.55, backend, preprocess, logits, rgba: input.rgba }) }));
        } catch (error) {
          if (error instanceof LocalSegmentationCancelledError) throw error;
        }
      }
      return Object.freeze(derived);
    });
  }

  /** Derives both subject selection candidate and feathered face confidence grid from one inference pass. */
  async segmentSubjectAndFace(input: {
    readonly binding: LocalSegmentationSourceBinding;
    readonly rgba: Uint8Array;
    readonly threshold?: number;
    readonly signal?: AbortSignal;
  }): Promise<{ readonly subject: LocalSegmentationSelectionCandidate | null; readonly face: FaceConfidenceGridV1 | null }> {
    return this.withLogits(input, async (logits, preprocess, backend) => {
      throwIfAborted(input.signal);
      let subject: LocalSegmentationSelectionCandidate | null = null;
      try {
        subject = await createLocalSegmentationSelectionCandidate({
          binding: input.binding,
          kind: 'subject',
          threshold: input.threshold ?? 0.55,
          backend,
          preprocess,
          logits,
          rgba: input.rgba,
        });
      } catch (error) {
        if (error instanceof LocalSegmentationCancelledError) throw error;
      }
      const face = deriveFaceConfidenceGridFromLogitsV1(logits, preprocess);
      return resultDto({ subject, face });
    });
  }

  /** Idempotent. Active inference finishes its cleanup before the compiled model is released. */
  dispose(): void { if (this.disposed) return; this.disposed = true; this.initializationController?.abort(); this.releaseCompiledIfIdle(); }

  private releaseCompiledIfIdle(): void {
    if (!this.disposed || this.activeRuns !== 0) return;
    this.compiled?.delete(); this.compiled = null; this.module = null;
  }
}
