import { sha256Bytes } from '@/lib/automation/core/digest';
import { PROMPT_OBJECT_MODEL, preprocessForPromptObject, type PromptObjectModelFile } from '@/lib/segmentation/promptObjectModel';
import { PROMPT_ZOOM_SOURCE_EDGE, zoomCropFrame, zoomFrameRect, zoomLocalPoint, zoomSourceFrame, zoomSourceUpgrade, type PromptZoomDecode, type PromptZoomWindow } from '@/lib/segmentation/sam2ZoomSelection';
import {
  REFINE_SAME_OBJECT, REFINE_TILE_AGREES, bestCandidateFor, deepestPoint, keepMarkJoined, maskBounds, mergeRefineTiles, pasteRefinePlane, refineBand, refineCropRect, refineTiles, resizeBinaryMask, snapMaskEdge,
  type RefineRect, type RefineTileAnswer,
} from '@/lib/segmentation/sam2EdgeRefine';
import { encodeBoxPrompt, type PromptBox } from '@/lib/segmentation/sam2BoxPrompt';
import type { Sam2PromptConstants } from '@/lib/segmentation/sam2PromptEncode';
import { settleStrands } from '@/lib/selection/strandEdge';
import { fillSmallHoles, removeSmallIslands } from '@/lib/segmentation/sam2MaskSelection';
import { loadWasmOnce } from './createLiteRtWorker';
import { browserUrl } from './localSegmentationRuntime';
import { LOCAL_MODEL_CACHE } from './objectSegmentationRuntime';
import { PROMPT_MASK_MATH, type PromptMaskMath } from './promptSegmentationMath';
import type { PromptDownloadProgress, PromptFrame, PromptMask, PromptMode, PromptPoint, PromptRefinedMask, PromptUnavailableReason } from './promptSegmentationProtocol';

// The promptable object selector behind Ask's Point and Brush marks (SAM 2.1 Hiera-Tiny on LiteRT WebGPU). Runs in
// its own worker. Nothing here runs at import: the download starts only from a prepare/encode call that says the
// person allowed it.

interface Disposable { delete(): void }
interface TensorDetails { readonly shape: ArrayLike<number> }
interface Tensor extends Disposable { data(): Promise<Float32Array | Uint8Array | Int32Array> }
interface CompiledModel extends Disposable {
  run(input: Disposable | Disposable[]): Promise<Tensor[]>;
  getInputDetails(): readonly TensorDetails[];
  getOutputDetails(): readonly TensorDetails[];
  readonly isFullyAccelerated?: boolean;
}
export interface PromptLiteRtModule {
  loadLiteRt(path: string): Promise<unknown>;
  loadAndCompile(model: Uint8Array, options: { accelerator: 'webgpu' | 'wasm' }): Promise<unknown>;
  Tensor: new (data: Float32Array, shape: number[]) => Disposable;
  isWebGPUSupported(): boolean;
}

export class PromptSegmentationUnavailableError extends Error {
  constructor(readonly reason: PromptUnavailableReason, detail?: string) {
    super(detail ?? `The object selector is unavailable (${reason}).`);
    this.name = 'PromptSegmentationUnavailableError';
  }
}

/** Maps any thrown value to the typed reason the client reports; aborts read as `cancelled`. */
export function promptUnavailableReason(error: unknown, signal?: AbortSignal): PromptUnavailableReason {
  if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) return 'cancelled';
  return error instanceof PromptSegmentationUnavailableError ? error.reason : 'failed';
}

type PromptFiles = typeof PROMPT_OBJECT_MODEL.files;
type FileName = keyof PromptFiles;
const FILE_NAMES: readonly FileName[] = ['encoder', 'decoder', 'promptConst'];
type CacheLike = Pick<Cache, 'match' | 'put' | 'delete'>;

interface ModelLoadOptions {
  readonly fetch?: typeof fetch;
  readonly caches?: Pick<CacheStorage, 'open'> | null;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: PromptDownloadProgress) => void;
  /** The person's yes to the download. Without it only the cache is read, also when a cached file is damaged. */
  readonly mayDownload?: boolean;
}
export interface PromptModelLoadOptions extends ModelLoadOptions { readonly files?: PromptFiles }

function cacheStorage(option: ModelLoadOptions['caches']): Pick<CacheStorage, 'open'> | null {
  return option === undefined ? (typeof caches === 'undefined' ? null : caches) : option;
}
async function openCache(option: ModelLoadOptions['caches']): Promise<CacheLike | null> {
  const storage = cacheStorage(option);
  try { return storage ? await storage.open(LOCAL_MODEL_CACHE) : null; } catch { return null; }
}
async function intact(bytes: Uint8Array, file: PromptObjectModelFile): Promise<boolean> {
  return bytes.byteLength === file.byteLength && await sha256Bytes(bytes) === file.sha256;
}

/** True when all three files sit in Cache Storage. Presence only: a full hash of 97 MB waits for the real load. */
export async function promptModelFilesCached(options: Pick<PromptModelLoadOptions, 'caches' | 'files'> = {}): Promise<boolean> {
  const cache = await openCache(options.caches);
  if (!cache) return false;
  const files = options.files ?? PROMPT_OBJECT_MODEL.files;
  for (const name of FILE_NAMES) if (!await cache.match(files[name].url).catch(() => undefined)) return false;
  return true;
}

/** Streams one response into a buffer of the pinned length, reporting each chunk; more bytes than pinned is corrupt. */
async function readBody(response: Response, file: PromptObjectModelFile, onBytes: (count: number) => void): Promise<Uint8Array> {
  if (!response.body) { const bytes = new Uint8Array(await response.arrayBuffer()); onBytes(bytes.byteLength); return bytes; }
  const out = new Uint8Array(file.byteLength);
  const reader = response.body.getReader();
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.byteLength > out.byteLength) { await reader.cancel().catch(() => undefined); throw new PromptSegmentationUnavailableError('download-failed', 'The model file is larger than its pinned size.'); }
    out.set(value, offset); offset += value.byteLength; onBytes(value.byteLength);
  }
  return offset === out.byteLength ? out : out.subarray(0, offset);
}

/** The object finder's three files, by {@link loadModelFiles}. */
export function loadPromptModelFiles({ files = PROMPT_OBJECT_MODEL.files, ...options }: PromptModelLoadOptions = {}): Promise<Record<FileName, Uint8Array>> {
  return loadModelFiles(files, options);
}

/**
 * The files of a model that is not part of the app: from Cache Storage when intact, otherwise downloaded from their
 * pinned URLs with no credentials, no referrer and nothing about any photograph. Progress counts cached files as already
 * loaded and never decreases. Bytes that fail length or SHA-256 are never cached; a cached copy that fails is deleted.
 */
export async function loadModelFiles<Name extends string>(files: Readonly<Record<Name, PromptObjectModelFile>>, options: ModelLoadOptions): Promise<Record<Name, Uint8Array>> {
  const names = Object.keys(files) as Name[];
  const total = names.reduce((sum, name) => sum + files[name].byteLength, 0);
  const cache = await openCache(options.caches);
  const result: Partial<Record<Name, Uint8Array>> = {};
  const missing: Name[] = [];
  let loaded = 0, reported = -1;
  const report = () => {
    const value = Math.min(total, loaded);
    if (value > reported) { reported = value; options.onProgress?.({ loaded: value, total }); }
  };
  for (const name of names) {
    const file = files[name];
    const hit = cache ? await cache.match(file.url).catch(() => undefined) : undefined;
    if (hit) {
      const bytes = new Uint8Array(await hit.arrayBuffer());
      if (await intact(bytes, file)) { result[name] = bytes; loaded += file.byteLength; continue; }
      await cache!.delete(file.url).catch(() => false);
    }
    missing.push(name);
  }
  if (missing.length > 0 && options.mayDownload !== true) throw new PromptSegmentationUnavailableError('not-allowed');
  report();
  if (missing.length === 0) return result as Record<Name, Uint8Array>;
  options.signal?.throwIfAborted();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new PromptSegmentationUnavailableError('offline');
  // One failed file stops the others, so a refused download does not keep 80 MB streaming in the background.
  const stop = new AbortController();
  const abort = () => stop.abort(options.signal?.reason);
  options.signal?.addEventListener('abort', abort, { once: true });
  try {
    await Promise.all(missing.map(async name => {
      const file = files[name];
      let response: Response;
      try {
        response = await (options.fetch ?? fetch)(file.url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', mode: 'cors', signal: stop.signal });
      } catch (error) {
        if (stop.signal.aborted) throw error;
        // fetch rejects only when no response arrived at all: no network, DNS, or a blocked origin.
        throw new PromptSegmentationUnavailableError('offline', error instanceof Error ? error.message : undefined);
      }
      if (!response.ok) throw new PromptSegmentationUnavailableError('download-failed', `The model file could not be downloaded (${response.status}).`);
      const bytes = await readBody(response, file, count => { loaded += count; report(); });
      if (!await intact(bytes, file)) throw new PromptSegmentationUnavailableError('download-failed', 'The model file failed its integrity check.');
      result[name] = bytes;
      // A full quota only costs the next session another download; the verified bytes are still used now.
      if (cache) await cache.put(file.url, new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => undefined);
    }));
  } catch (error) {
    stop.abort();
    throw error;
  } finally {
    options.signal?.removeEventListener('abort', abort);
  }
  return result as Record<Name, Uint8Array>;
}

export interface PromptSegmentationRuntimeOptions {
  readonly loadModule?: () => Promise<PromptLiteRtModule>;
  readonly wasmUrl?: string;
  readonly fetch?: typeof fetch;
  readonly caches?: Pick<CacheStorage, 'open'> | null;
  /** Replaces the verified download, for tests of the runtime itself. */
  readonly loadModelFiles?: (options: { signal?: AbortSignal; onProgress?: (progress: PromptDownloadProgress) => void; mayDownload?: boolean }) => Promise<Record<FileName, Uint8Array>>;
  readonly math?: PromptMaskMath;
  /** After this long with no request, embeddings and compiled models are released (GPU memory). */
  readonly idleMs?: number;
  readonly setTimer?: (callback: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
  readonly now?: () => number;
}

interface Compiled { module: PromptLiteRtModule; encoder: CompiledModel; decoder: CompiledModel; constants: unknown }
interface Embedding { outputs: Tensor[]; byShape: Map<string, Tensor> }
interface ZoomEmbedding extends Embedding { window: PromptZoomWindow; width: number; height: number }
interface Resident extends Embedding {
  /** Every name the photo was given in with the very same pixels: a selection makes a new revision of a document, and Ask and Quick Selection name it each for itself. */
  readonly names: Set<string>;
  /** What was encoded. */
  readonly frame: PromptFrame;
  /** The photo for zoom windows, at most PROMPT_ZOOM_SOURCE_EDGE on its long edge; null once released. */
  source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null;
  /** The encoded frame, kept until a zoom window first needs `source` (most marks never do, so the downscale waits). */
  pendingSource: { readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null;
  /** The page was asked for the photo above the encoded size (once per resident photo, whatever it answered). */
  sourceAsked: boolean;
  /** Window embeddings, most recent last, at most PROMPT_ZOOM_RESIDENT_MAX (each ~17 MB of GPU memory). */
  zooms: Map<string, ZoomEmbedding>;
}

/** Reads the photo at most `maxEdge` on its long edge, or null; called by the runtime only before a zoom window. */
export type PromptSourceReader = (maxEdge: number) => Promise<PromptFrame | null>;

/** Takes the three raw outlines at each asked point, and the model's own guess of how good each is. */
type ReadOutlines = (index: number, logits: Float32Array, iou: Float32Array) => void;

/** A picture under {@link PromptSegmentationRuntime.visit}. */
export interface VisitedPicture {
  /** What the encoder makes of it: 64 x 64 places, one plane of them for each of its 256 numbers. */
  readonly map: Float32Array;
  decode(points: readonly PromptPoint[], read: ReadOutlines): Promise<void>;
  /** The three raw outlines of what lies in a box, in pixels of the picture. */
  inBox(box: PromptBox): Promise<{ readonly logits: Float32Array; readonly iou: Float32Array }>;
}

const shapeKey = (shape: ArrayLike<number>) => Array.from(shape).join('x');
const DEFAULT_IDLE_MS = 3 * 60_000;
/** Decodes in one turn of {@link PromptSegmentationRuntime.decodeMany}: about 30 ms, the longest a click waits for it. */
const MANY_POINTS_TURN = 5;
/** Window embeddings kept beside the photo's own; a third window evicts the oldest. */
export const PROMPT_ZOOM_RESIDENT_MAX = 2;

/**
 * Holds the compiled encoder and decoder and at most one photo's embeddings (~17 MB, kept on the GPU and handed
 * straight to the decoder). Work runs one request at a time; aborting a request never disposes either.
 */
export class PromptSegmentationRuntime {
  private compiled: Promise<Compiled> | null = null;
  private resident: Resident | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private idleHandle: unknown = null;
  private broken: PromptUnavailableReason | null = null;
  private disposed = false;
  /** Counters for tests and receipts. */
  readonly stats = { zoomSourceBuilds: 0, compiles: 0, encodes: 0, zoomEncodes: 0, refineEncodes: 0, sourceUpgrades: 0, decodes: 0, idleReleases: 0 };

  constructor(private readonly options: PromptSegmentationRuntimeOptions = {}) {}

  private get math(): PromptMaskMath { return this.options.math ?? PROMPT_MASK_MATH; }
  private now(): number { return (this.options.now ?? (() => performance.now()))(); }

  isCached(): Promise<boolean> {
    return promptModelFilesCached(this.options.caches !== undefined ? { caches: this.options.caches } : {});
  }

  private ready(signal?: AbortSignal, onProgress?: (progress: PromptDownloadProgress) => void, mayDownload?: boolean): Promise<Compiled> {
    if (this.disposed) return Promise.reject(new PromptSegmentationUnavailableError('failed', 'The object selector is disposed.'));
    if (this.broken) return Promise.reject(new PromptSegmentationUnavailableError(this.broken));
    this.compiled ??= (async () => {
      const module = await (this.options.loadModule ?? (async () => (await import('@litertjs/core')) as unknown as PromptLiteRtModule))();
      // Without WebGPU the encoder takes ~15 s per photo on one CPU thread (measured); the classical pick is faster.
      if (!module.isWebGPUSupported()) throw new PromptSegmentationUnavailableError('cpu-only');
      await loadWasmOnce(module as never, this.options.wasmUrl ?? browserUrl('litert-wasm/'));
      const load = this.options.loadModelFiles ?? (o => loadPromptModelFiles({ ...o, ...(this.options.fetch ? { fetch: this.options.fetch } : {}), ...(this.options.caches !== undefined ? { caches: this.options.caches } : {}) }));
      const bytes = await load({ ...(signal ? { signal } : {}), ...(onProgress ? { onProgress } : {}), ...(mayDownload ? { mayDownload } : {}) });
      const encoder = await module.loadAndCompile(bytes.encoder, { accelerator: 'webgpu' }) as CompiledModel;
      let decoder: CompiledModel | null = null;
      try {
        decoder = await module.loadAndCompile(bytes.decoder, { accelerator: 'webgpu' }) as CompiledModel;
        // Without JSPI, LiteRT runs a model that has one unsupported WebGPU op entirely on the CPU.
        if (encoder.isFullyAccelerated === false || decoder.isFullyAccelerated === false) throw new PromptSegmentationUnavailableError('cpu-only');
        if (this.disposed) throw new PromptSegmentationUnavailableError('failed', 'The object selector is disposed.');
      } catch (error) { decoder?.delete(); encoder.delete(); throw error; }
      this.stats.compiles++;
      return { module, encoder, decoder, constants: this.math.parseConstants(bytes.promptConst) };
    })();
    const attempt = this.compiled;
    void attempt.catch(error => {
      if (this.compiled === attempt) this.compiled = null;
      // Capability answers do not change within a session; asking again would recompile 97 MB for the same no.
      if (error instanceof PromptSegmentationUnavailableError && error.reason === 'cpu-only') this.broken = 'cpu-only';
    });
    return attempt;
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    this.cancelIdle();
    const next = this.queue.then(work, work);
    this.queue = next.then(() => this.scheduleIdle(), () => this.scheduleIdle());
    return next;
  }

  private cancelIdle(): void {
    if (this.idleHandle !== null) (this.options.clearTimer ?? clearTimeout)(this.idleHandle as ReturnType<typeof setTimeout>);
    this.idleHandle = null;
  }
  private scheduleIdle(): void {
    if (this.disposed) return;
    this.cancelIdle();
    this.idleHandle = (this.options.setTimer ?? setTimeout)(() => { this.idleHandle = null; void this.enqueue(async () => this.releaseAll()); }, this.options.idleMs ?? DEFAULT_IDLE_MS);
  }
  private async releaseAll(): Promise<void> {
    this.dropResident();
    const pending = this.compiled; this.compiled = null;
    if (pending) { this.stats.idleReleases++; await pending.then(({ encoder, decoder }) => { encoder.delete(); decoder.delete(); }, () => undefined); }
    this.cancelIdle();
  }
  /** The zoom source, downscaled from the encoded frame on first use. */
  private zoomSource(resident: Resident): NonNullable<Resident['source']> | null {
    if (!resident.source && resident.pendingSource) {
      resident.source = zoomSourceFrame(resident.pendingSource);
      resident.pendingSource = null;
      this.stats.zoomSourceBuilds++;
    }
    return resident.source;
  }
  private dropResident(): void {
    this.resident?.outputs.forEach(output => output.delete());
    this.resident?.zooms.forEach(zoom => zoom.outputs.forEach(output => output.delete()));
    this.resident = null;
  }

  /** Runs the encoder on `input` and maps its outputs by shape; throws (after freeing them) when any is missing. */
  private async embed(state: Compiled, input: Float32Array): Promise<Embedding> {
    const tensor = new state.module.Tensor(input, [...PROMPT_OBJECT_MODEL.tensors.encoderInput]);
    let outputs: Tensor[];
    try { outputs = await state.encoder.run(tensor); } finally { tensor.delete(); }
    const byShape = new Map<string, Tensor>();
    state.encoder.getOutputDetails().forEach((details, i) => { if (outputs[i]) byShape.set(shapeKey(details.shape), outputs[i]!); });
    const t = PROMPT_OBJECT_MODEL.tensors;
    if (![t.imageEmbedding, t.highResFeature1, t.highResFeature0].every(shape => byShape.has(shapeKey(shape)))) {
      outputs.forEach(output => output.delete());
      throw new PromptSegmentationUnavailableError('invalid-output', 'The object selector encoder returned unexpected outputs.');
    }
    return { outputs, byShape };
  }

  /** The resident photo's embedding of `window`, encoded from its source crop unless one of the last few holds it. */
  private async zoomEmbedding(state: Compiled, resident: Resident, window: PromptZoomWindow, signal?: AbortSignal): Promise<ZoomEmbedding> {
    const source = this.zoomSource(resident)!;
    const rect = zoomFrameRect(window, source.width, source.height);
    const key = `${rect.x},${rect.y},${rect.width},${rect.height}`;
    const hit = resident.zooms.get(key);
    if (hit) { resident.zooms.delete(key); resident.zooms.set(key, hit); return hit; }
    signal?.throwIfAborted();
    const input = preprocessForPromptObject(zoomCropFrame(source, rect), rect.width, rect.height);
    signal?.throwIfAborted();
    const embedding = { ...await this.embed(state, input), window: rect.window, width: rect.width, height: rect.height };
    this.stats.zoomEncodes++;
    // The photo was released or replaced while the window encoded: nothing may keep these tensors.
    if (this.resident !== resident) { embedding.outputs.forEach(output => output.delete()); throw new PromptSegmentationUnavailableError('not-encoded'); }
    resident.zooms.set(key, embedding);
    while (resident.zooms.size > PROMPT_ZOOM_RESIDENT_MAX) {
      const [oldest, zoom] = resident.zooms.entries().next().value as [string, ZoomEmbedding];
      zoom.outputs.forEach(output => output.delete());
      resident.zooms.delete(oldest);
    }
    return embedding;
  }

  /** Compiles both models, downloading them first only with `mayDownload`. */
  prepare(signal?: AbortSignal, onProgress?: (progress: PromptDownloadProgress) => void, mayDownload?: boolean): Promise<void> {
    return this.enqueue(async () => { signal?.throwIfAborted(); await this.ready(signal, onProgress, mayDownload); });
  }

  /** Encodes `frame` under `sampleKey`, replacing any other resident photo. The same key again is free, and so are the same pixels under another one, which then both name it. */
  encode(sampleKey: string, frame: PromptFrame, signal?: AbortSignal, onProgress?: (progress: PromptDownloadProgress) => void, mayDownload?: boolean): Promise<{ encodeMs: number; reused: boolean }> {
    return this.enqueue(async () => {
      signal?.throwIfAborted();
      if (this.resident && (this.resident.names.has(sampleKey) || (this.compiled && !this.broken && isSameFrame(this.resident.frame, frame)))) { this.resident.names.add(sampleKey); return { encodeMs: 0, reused: true }; }
      const state = await this.ready(signal, onProgress, mayDownload);
      signal?.throwIfAborted();
      const input = preprocessForPromptObject(frame.rgba, frame.width, frame.height);
      signal?.throwIfAborted();
      this.dropResident();
      const started = this.now();
      const embedding = await this.embed(state, input);
      this.stats.encodes++;
      // A caller that gave up while the encoder ran still leaves a usable resident photo for its next click.
      this.resident = { names: new Set([sampleKey]), frame, ...embedding, source: null, pendingSource: frame, sourceAsked: false, zooms: new Map() };
      return { encodeMs: this.now() - started, reused: false };
    });
  }

  /**
   * Before the first zoom window of a resident photo, asks `readSource` for the photo at up to
   * PROMPT_ZOOM_SOURCE_EDGE (the page reads it only now, never on the first click): a window cut from it holds real
   * detail instead of the encoded frame's pixels enlarged. Any answer that is not the same photo, larger, keeps the
   * encoded frame. An abort while waiting asks again on the next zoom.
   */
  private async upgradeSource(resident: Resident, readSource: PromptSourceReader, signal?: AbortSignal): Promise<void> {
    let frame: PromptFrame | null = null;
    try { frame = await readSource(PROMPT_ZOOM_SOURCE_EDGE); } catch { frame = null; }
    signal?.throwIfAborted();
    const current = this.resident === resident ? this.zoomSource(resident) : null;
    if (!current) return;
    resident.sourceAsked = true;
    const upgraded = frame ? zoomSourceUpgrade(current, frame) : null;
    if (!upgraded) return;
    resident.source = upgraded;
    this.stats.sourceUpgrades++;
    // Windows cut from the smaller frame cover slightly different pixels; none may answer for the new source.
    resident.zooms.forEach(zoom => zoom.outputs.forEach(output => output.delete()));
    resident.zooms.clear();
  }

  /** One decoder run of a sparse prompt on an embedding: three logit planes and their predicted IoUs. */
  private async runDecoder(state: Compiled, embedding: Embedding, sparse: Float32Array, signal?: AbortSignal): Promise<{ logits: Float32Array; iou: Float32Array }> {
    signal?.throwIfAborted();
    const t = PROMPT_OBJECT_MODEL.tensors;
    const sparseTensor = new state.module.Tensor(sparse, [...t.sparsePrompt]);
    let outs: Tensor[] = [];
    try {
      const inputs = state.decoder.getInputDetails().map(details => {
        const key = shapeKey(details.shape);
        const tensor = key === shapeKey(t.sparsePrompt) ? sparseTensor : embedding.byShape.get(key);
        if (!tensor) throw new PromptSegmentationUnavailableError('invalid-output', `The object selector decoder wants an unknown input ${key}.`);
        return tensor;
      });
      outs = await state.decoder.run(inputs);
      this.stats.decodes++;
      let logits: Float32Array | null = null, iou: Float32Array | null = null;
      for (const out of outs) {
        const values = await out.data();
        if (!(values instanceof Float32Array)) continue;
        if (values.length === PROMPT_OBJECT_MODEL.candidates * PROMPT_OBJECT_MODEL.maskSize ** 2) logits = new Float32Array(values);
        else if (values.length === PROMPT_OBJECT_MODEL.candidates) iou = new Float32Array(values);
      }
      // A GPU that cannot hold the model answers with garbage rather than an error; NaN is the cheap tell.
      if (!logits || !iou || !allFinite(iou) || !allFinite(logits)) {
        this.broken = 'invalid-output';
        throw new PromptSegmentationUnavailableError('invalid-output');
      }
      return { logits, iou };
    } finally { outs.forEach(out => out.delete()); sparseTensor.delete(); }
  }

  /**
   * One merged mask for `points` on the resident photo; `not-encoded` when `sampleKey` is not resident. `readSource`
   * (optional) reads the photo above the encoded size for zoom windows; see {@link upgradeSource}.
   */
  decode(sampleKey: string, points: readonly PromptPoint[], mode: PromptMode, output: { readonly width: number; readonly height: number }, signal?: AbortSignal, readSource?: PromptSourceReader): Promise<PromptMask> {
    return this.enqueue(async () => {
      signal?.throwIfAborted();
      if (points.length === 0 || !(output.width >= 1 && output.height >= 1)) throw new PromptSegmentationUnavailableError('failed', 'The object selector needs a point and an output size.');
      const resident = this.resident;
      if (!resident?.names.has(sampleKey) || !this.compiled) throw new PromptSegmentationUnavailableError('not-encoded');
      const state = await this.ready(signal);
      const prompts = mode === 'stroke' ? this.math.strokePoints(points, output.width, output.height) : points.slice(0, 1);
      const decodes: { point: PromptPoint; points: readonly PromptPoint[]; logits: Float32Array; iou: Float32Array }[] = [];
      const started = this.now();
      const decodeOnce = (embedding: Embedding, sparse: Float32Array) => this.runDecoder(state, embedding, sparse, signal);
      const run = async (point: PromptPoint, promptPoints: readonly PromptPoint[]) => {
        signal?.throwIfAborted();
        const sparse = this.math.sparsePrompt(state.constants, promptPoints, output.width, output.height);
        decodes.push({ point, points: promptPoints, ...await decodeOnce(resident, sparse) });
      };
      for (const point of prompts) await run(point, [point]);
      // A click is decoded once more with the far end of its mask as a second point, which can reach a part attached
      // beyond it (a bottle's cap above its body); sam2MaskSelection.ts decides whether that answer is used.
      const followUp = mode === 'click' && decodes[0] ? this.math.clickFollowUp(decodes[0], output.width, output.height) : null;
      if (followUp) await run(followUp, [decodes[0]!.point, followUp]);
      // Then one decode just beyond each end of the mask so far: a part the model sees as a separate object but that
      // shares a piece with this one (a lamp's base shares its stem) joins the mark; sam2MaskSelection.ts decides.
      if (mode === 'click' && decodes[0]) for (const seed of this.math.clickSeeds(decodes, output.width, output.height)) await run(seed, [seed]);
      signal?.throwIfAborted();
      let alpha = this.math.resolve(mode, decodes, output.width, output.height);
      // When the full-frame answer is backdrop-like, windows around the mark are encoded and decoded again
      // (sam2ZoomSelection.ts); their answer replaces the full-frame one only when the zoom rules accept it.
      const steps = resident.source || resident.pendingSource ? this.math.zoomPlan?.(mode, decodes, output.width, output.height) ?? [] : [];
      const zooms: PromptZoomDecode[] = [];
      if (steps.length && readSource && !resident.sourceAsked) await this.upgradeSource(resident, readSource, signal);
      for (const step of steps) {
        const zoom = await this.zoomEmbedding(state, resident, step.window, signal);
        const decodeIn = async (promptPoints: readonly PromptPoint[]) => {
          const local = promptPoints.map(p => zoomLocalPoint(p, zoom.window, output.width, output.height, zoom.width, zoom.height));
          const sparse = this.math.sparsePrompt(state.constants, local, zoom.width, zoom.height);
          const decoded: PromptZoomDecode = { window: zoom.window, point: promptPoints[0]!, points: promptPoints, ...await decodeOnce(zoom, sparse) };
          zooms.push(decoded);
          return decoded;
        };
        // The lead (the click itself) decides which prompts are worth a decode: ring probes on the click's own
        // backdrop are skipped, which is most of them on a plain wall (sam2ZoomSelection.ts zoomProbeNeeded).
        const lead = step.lead ? await decodeIn(step.lead) : null;
        for (const promptPoints of step.prompts) {
          if (lead && this.math.zoomPromptNeeded && !this.math.zoomPromptNeeded(lead, promptPoints, output.width, output.height)) continue;
          await decodeIn(promptPoints);
        }
      }
      if (zooms.length) alpha = this.math.resolveZoom?.(mode, decodes, zooms, output.width, output.height) ?? alpha;
      let nudged = 0;
      if (!alpha && mode === 'click' && this.math.clickNudges && this.math.resolveNudges) {
        // The click may sit on an object's very edge, where every mask stops just short of it (sam2ClickNudge.ts).
        const near: { point: PromptPoint; logits: Float32Array; iou: Float32Array }[] = [];
        for (const point of this.math.clickNudges(prompts[0]!, output.width, output.height)) {
          near.push({ point, ...await decodeOnce(resident, this.math.sparsePrompt(state.constants, [point], output.width, output.height)) });
        }
        nudged = near.length;
        alpha = this.math.resolveNudges(prompts[0]!, near, output.width, output.height);
      }
      signal?.throwIfAborted();
      if (!alpha) throw new PromptSegmentationUnavailableError('no-object');
      return { width: output.width, height: output.height, alpha, decodes: decodes.length + zooms.length + nudged, decodeMs: this.now() - started };
    });
  }

  /**
   * The outline of `mask` (a mark already found on the resident photo) read again up close: one crop around it, then
   * tiles along its edge, then a settling on the photo's own edge (sam2EdgeRefine.ts). Takes about a second, so it
   * runs after the mark is on the photo; an abort stops it at the next tile, and the next click waits no longer.
   */
  refine(sampleKey: string, mask: { readonly width: number; readonly height: number; readonly alpha: Uint8Array }, points: readonly PromptPoint[], signal?: AbortSignal, readSource?: PromptSourceReader): Promise<PromptRefinedMask> {
    return this.enqueue(async () => {
      signal?.throwIfAborted();
      if (!(mask.width >= 1 && mask.height >= 1) || mask.alpha.length !== mask.width * mask.height) throw new PromptSegmentationUnavailableError('failed', 'The mark to refine has no size.');
      const resident = this.resident;
      if (!resident?.names.has(sampleKey) || !this.compiled) throw new PromptSegmentationUnavailableError('not-encoded');
      const state = await this.ready(signal);
      const started = this.now();
      if (readSource && !resident.sourceAsked) await this.upgradeSource(resident, readSource, signal);
      const source = this.zoomSource(resident);
      if (!source) throw new PromptSegmentationUnavailableError('not-encoded');
      const { width, height } = source;
      const first = resizeBinaryMask(mask.alpha, mask.width, mask.height, width, height);
      const bounds = maskBounds(first, width, height);
      if (!bounds) throw new PromptSegmentationUnavailableError('no-object');
      const read = async (rect: RefineRect, prompts: readonly PromptPoint[], against: Uint8Array) => {
        signal?.throwIfAborted();
        const embedding = await this.embed(state, preprocessForPromptObject(zoomCropFrame(source, rect), rect.width, rect.height));
        this.stats.refineEncodes++;
        try {
          let best = null as { plane: Float32Array; iou: number } | null;
          for (const point of prompts) {
            const sparse = this.math.sparsePrompt(state.constants, [{ x: point.x - rect.x, y: point.y - rect.y }], rect.width, rect.height);
            const answer = bestCandidateFor((await this.runDecoder(state, embedding, sparse, signal)).logits, against, width, rect);
            if (!best || answer.iou > best.iou) best = answer;
          }
          return best;
        } finally { embedding.outputs.forEach(output => output.delete()); }
      };
      const crop = refineCropRect(bounds, width, height);
      const deepest = deepestPoint(first, width, crop);
      const marked = points.slice(0, 1).map(p => ({ x: (p.x * width) / mask.width, y: (p.y * height) / mask.height }))
        .filter(p => p.x >= crop.x && p.y >= crop.y && p.x < crop.x + crop.width && p.y < crop.y + crop.height);
      const whole = await read(crop, deepest ? [...marked, deepest.point] : marked, first);
      const shape = whole && whole.iou >= REFINE_SAME_OBJECT ? pasteRefinePlane(whole.plane, crop, width, height) : first;
      const tiles = refineTiles(shape, width, height);
      const answers: RefineTileAnswer[] = [];
      for (const tile of tiles) {
        const answer = await read(tile.rect, [tile.point], shape);
        if (answer && answer.iou >= REFINE_TILE_AGREES) answers.push({ rect: tile.rect, plane: answer.plane });
      }
      const band = refineBand(Math.max(bounds.width, bounds.height));
      const merged = mergeRefineTiles(shape, width, height, answers, band);
      keepMarkJoined(merged, first, width, height, band);
      fillSmallHoles(merged, width, height);
      removeSmallIslands(merged, width, height);
      signal?.throwIfAborted();
      const alpha = await settleStrands(snapMaskEdge(merged, source.rgba, width, height), { width, height, data: source.rgba });
      return { width, height, alpha, tiles: tiles.length, accepted: answers.length, refineMs: this.now() - started };
    });
  }

  /** The encoded photo's own pixels, for the look for its things; throws when `sampleKey` is not resident. */
  residentFrame(sampleKey: string): PromptFrame {
    const resident = this.resident?.names.has(sampleKey) ? this.resident : null;
    const frame = resident?.pendingSource ?? resident?.source;
    if (!frame) throw new PromptSegmentationUnavailableError('not-encoded');
    return frame;
  }

  /**
   * The three raw outlines at each of many points (in the pixels of a `width` x `height` photo), handed to `read` one
   * point after another. Every {@link MANY_POINTS_TURN} points are a turn of their own in the queue, so a click made
   * meanwhile is answered next and not after all of them.
   */
  decodeMany(sampleKey: string, points: readonly PromptPoint[], width: number, height: number, read: ReadOutlines, signal?: AbortSignal): Promise<void> {
    return this.decodeInTurns(() => {
      if (!this.resident?.names.has(sampleKey) || !this.compiled) throw new PromptSegmentationUnavailableError('not-encoded');
      return this.resident;
    }, points, width, height, read, signal);
  }

  private async decodeInTurns(photo: () => Embedding, points: readonly PromptPoint[], width: number, height: number, read: ReadOutlines, signal?: AbortSignal): Promise<void> {
    for (let from = 0; from < points.length; from += MANY_POINTS_TURN) {
      await this.enqueue(async () => {
        signal?.throwIfAborted();
        const embedding = photo(), state = await this.ready(signal);
        for (let i = from; i < Math.min(points.length, from + MANY_POINTS_TURN); i++) {
          const { logits, iou } = await this.runDecoder(state, embedding, this.math.sparsePrompt(state.constants, [points[i]!], width, height), signal);
          read(i, logits, iou);
        }
      });
    }
  }

  /**
   * Another picture read beside the resident photo, which stays: the encoder's map of it, and the raw outlines at
   * points of it, in turns as short as those of {@link decodeMany}. Its embedding goes when `work` ends.
   */
  async visit<T>(frame: PromptFrame, work: (picture: VisitedPicture) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const embedding = await this.enqueue(async () => {
      signal?.throwIfAborted();
      const state = await this.ready(signal);
      return this.embed(state, preprocessForPromptObject(frame.rgba, frame.width, frame.height));
    });
    try {
      const map = await this.enqueue(async () => new Float32Array(await embedding.byShape.get(shapeKey(PROMPT_OBJECT_MODEL.tensors.imageEmbedding))!.data()));
      return await work({ map, decode: (points, read) => this.decodeInTurns(() => embedding, points, frame.width, frame.height, read, signal), inBox: box => this.enqueue(async () => { signal?.throwIfAborted(); const state = await this.ready(signal); return this.runDecoder(state, embedding, encodeBoxPrompt(state.constants as Sam2PromptConstants, box, frame.width, frame.height), signal); }) });
    } finally { embedding.outputs.forEach(output => output.delete()); }
  }

  /** Drops the resident photo (new document, closed photo). */
  release(): Promise<void> { return this.enqueue(async () => this.dropResident()); }

  dispose(): void {
    if (this.disposed) return;
    void this.enqueue(async () => this.releaseAll()).then(() => { this.disposed = true; this.cancelIdle(); });
  }
}

function isSameFrame(a: PromptFrame, b: PromptFrame): boolean {
  return a.width === b.width && a.height === b.height && a.rgba.length === b.rgba.length && a.rgba.every((v, i) => v === b.rgba[i]);
}

function allFinite(values: Float32Array): boolean {
  for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i]!)) return false;
  return true;
}
