import workerUrl from './promptSegmentation.worker?worker&url';
import { createLiteRtWorker } from './createLiteRtWorker';
import { fillModelYes } from '@/lib/segmentation/fillModelChoice';
import { needsConnection } from '@/lib/segmentation/modelStart';
import { promptObjectModelAllowed } from '@/lib/segmentation/promptObjectModelChoice';
import type { PromptBox } from '@/lib/segmentation/sam2BoxPrompt';
import type { ThingPrint } from '@/lib/segmentation/sameThing';
import type {
  PromptBoxOutline, PromptDownloadProgress, PromptFrame, PromptMask, PromptMode, PromptOutcome, PromptPoint, PromptRefinedMask, PromptSegmentationReply, PromptSegmentationRequest, PromptThing, PromptThings, PromptUnavailableReason, SameThingFound,
} from './promptSegmentationProtocol';

export type { PromptDownloadProgress, PromptFrame, PromptMask, PromptMode, PromptOutcome, PromptPoint, PromptUnavailableReason } from './promptSegmentationProtocol';

type WorkerLike = Pick<Worker, 'postMessage' | 'terminate'> & { onmessage: ((event: MessageEvent<PromptSegmentationReply>) => void) | null; onerror: ((event: ErrorEvent) => void) | null; onmessageerror: ((event: MessageEvent) => void) | null };
type Reply = PromptSegmentationReply;
type Terminal = Exclude<Reply, { kind: 'progress' | 'source-request' }>;

/** Reads the photo at most `maxEdge` on its long edge for a zoom window, or null (the worker keeps its own copy). */
export type PromptSourceRead = (maxEdge: number) => PromptFrame | null | Promise<PromptFrame | null>;

interface Call { readonly onProgress?: (progress: PromptDownloadProgress) => void; readonly source?: PromptSourceRead; readonly settle: (reply: Terminal) => void }

export const PROMPT_SEGMENTATION_IDLE_MS = 180_000;
export const PROMPT_SEGMENTATION_HIDDEN_IDLE_MS = 15_000;

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/**
 * Page side of Ask's on-device object selector. The worker starts on the first call, never at import, and the model
 * download starts only from `prepare`, `encode` or `select`, and only with the person's yes on record (read here for each
 * request; the worker refuses without it). Every call resolves to a typed outcome and never throws:
 * `ok: false` means "use the classical pick". Aborting a call cancels that request only; the worker keeps its models
 * until idle retirement (`PROMPT_SEGMENTATION_IDLE_MS` visible, `PROMPT_SEGMENTATION_HIDDEN_IDLE_MS` hidden, or `pagehide`).
 */
export class PromptSegmentationClient {
  private worker: WorkerLike | null = null;
  private nextId = 0;
  private readonly calls = new Map<number, Call>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private lifecycleAttached = false;
  private readonly onVisibilityChange = () => {
    if (this.worker && this.calls.size === 0) this.scheduleIdleDispose();
  };
  private readonly onPageHide = () => {
    if (this.worker && this.calls.size === 0) this.dispose();
  };
  constructor(private readonly createWorker: () => WorkerLike, private readonly wasmUrl: () => string) {}

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private attachLifecycle(): void {
    if (this.lifecycleAttached) return;
    this.lifecycleAttached = true;
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibilityChange);
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this.onPageHide);
  }

  private detachLifecycle(): void {
    if (!this.lifecycleAttached) return;
    this.lifecycleAttached = false;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibilityChange);
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.onPageHide);
  }

  private scheduleIdleDispose(): void {
    this.clearIdleTimer();
    if (!this.worker || this.calls.size > 0) return;
    const target = this.worker;
    const delay = isDocumentHidden() ? PROMPT_SEGMENTATION_HIDDEN_IDLE_MS : PROMPT_SEGMENTATION_IDLE_MS;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.worker === target && this.calls.size === 0) this.dispose();
    }, delay);
  }

  private started(): WorkerLike {
    if (this.worker) return this.worker;
    const worker = this.createWorker();
    // A worker that could not start is the selector's files missing from this device: `offline`, which a later call
    // tries again with a new worker.
    const failed = (event?: Pick<ErrorEvent, 'message'> | Event) => {
      if (this.worker !== worker) return;
      this.clearIdleTimer();
      this.detachLifecycle();
      this.worker = null;
      worker.terminate();
      const reason = event && 'message' in event && needsConnection(event.message) ? 'offline' : 'failed';
      const calls = [...this.calls.entries()]; this.calls.clear();
      for (const [id, call] of calls) call.settle({ id, kind: 'unavailable', reason });
    };
    worker.onmessage = ({ data }) => {
      const call = this.calls.get(data.id);
      if (!call) return;
      if (data.kind === 'progress') { call.onProgress?.(data.progress); return; }
      if (data.kind === 'source-request') { void this.answerSource(worker, data.id, data.maxEdge, call.source); return; }
      this.calls.delete(data.id);
      call.settle(data);
      if (this.worker === worker && this.calls.size === 0) this.scheduleIdleDispose();
    };
    worker.onerror = failed;
    worker.onmessageerror = failed;
    this.worker = worker;
    this.attachLifecycle();
    return worker;
  }

  /** Answers a decode's source request; a reader that throws, or none, answers null so the decode goes on. */
  private async answerSource(worker: WorkerLike, id: number, maxEdge: number, source: PromptSourceRead | undefined): Promise<void> {
    let frame: PromptFrame | null = null;
    try { frame = source ? await source(maxEdge) : null; } catch { frame = null; }
    if (this.worker !== worker || !this.calls.has(id)) return;
    // A source read is a fresh readback the page does not touch again, so a whole buffer moves instead of being cloned.
    const transfer = frame && ownsWholeBuffer(frame.rgba) ? [frame.rgba.buffer as ArrayBuffer] : [];
    try { worker.postMessage({ kind: 'source', id, frame } satisfies PromptSegmentationRequest, transfer); }
    catch { worker.postMessage({ kind: 'source', id, frame: null } satisfies PromptSegmentationRequest); }
  }

  private request(build: (id: number) => PromptSegmentationRequest, options: { signal?: AbortSignal; onProgress?: (progress: PromptDownloadProgress) => void; source?: PromptSourceRead; transfer?: Transferable[] } = {}): Promise<Terminal> {
    const id = ++this.nextId;
    if (options.signal?.aborted) return Promise.resolve({ id, kind: 'unavailable', reason: 'cancelled' });
    this.clearIdleTimer();
    let worker: WorkerLike;
    try { worker = this.started(); } catch { return Promise.resolve({ id, kind: 'unavailable', reason: 'failed' }); }
    return new Promise<Terminal>(resolve => {
      const onAbort = () => {
        if (!this.calls.delete(id)) return;
        worker.postMessage({ kind: 'cancel', id } satisfies PromptSegmentationRequest);
        resolve({ id, kind: 'unavailable', reason: 'cancelled' });
        if (this.worker === worker && this.calls.size === 0) this.scheduleIdleDispose();
      };
      this.calls.set(id, {
        ...(options.onProgress ? { onProgress: options.onProgress } : {}),
        ...(options.source ? { source: options.source } : {}),
        settle: reply => { options.signal?.removeEventListener('abort', onAbort); resolve(reply); },
      });
      options.signal?.addEventListener('abort', onAbort, { once: true });
      try { worker.postMessage(build(id), options.transfer ?? []); }
      catch {
        this.calls.delete(id);
        options.signal?.removeEventListener('abort', onAbort);
        resolve({ id, kind: 'unavailable', reason: 'failed' });
        if (this.worker === worker && this.calls.size === 0) this.scheduleIdleDispose();
      }
    });
  }

  /** True when the model files are already on this device (no download, no network). */
  async isCached(): Promise<boolean> {
    const reply = await this.request(id => ({ kind: 'check-cached', id }));
    return reply.kind === 'cached' && reply.cached;
  }

  /** Compiles the models, downloading them on first use when the person has said yes. */
  async prepare(options: { signal?: AbortSignal; onProgress?: (progress: PromptDownloadProgress) => void } = {}): Promise<PromptOutcome<void>> {
    const reply = await this.request(id => ({ kind: 'prepare', id, wasmUrl: this.wasmUrl(), ...downloadChoice() }), options);
    return reply.kind === 'ready' ? { ok: true, value: undefined } : failure(reply);
  }

  /**
   * Encodes the photo the person is marking (~135 ms warm on a laptop GPU) and keeps it resident under `sampleKey`
   * (one photo at a time). `transfer` hands the frame's buffer to the worker instead of copying it; `mayDownload: false`
   * reads only the files on this device, also where the person said yes once and a file is damaged.
   */
  async encode(options: { sampleKey: string; frame: PromptFrame; transfer?: boolean; mayDownload?: false; signal?: AbortSignal; onProgress?: (progress: PromptDownloadProgress) => void }): Promise<PromptOutcome<{ encodeMs: number; reused: boolean }>> {
    const { sampleKey, frame } = options;
    const reply = await this.request(id => ({ kind: 'encode', id, wasmUrl: this.wasmUrl(), sampleKey, frame, ...(options.mayDownload === false ? {} : downloadChoice()) }), {
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
      ...(options.transfer ? { transfer: [frame.rgba.buffer as ArrayBuffer] } : {}),
    });
    return reply.kind === 'encoded' ? { ok: true, value: { encodeMs: reply.encodeMs, reused: reply.reused } } : failure(reply);
  }

  /**
   * One merged mask for the marked points on the resident photo. Points and `output` share one pixel space that
   * covers the whole encoded photo (the document's, usually). `click` uses the first point; `stroke` takes the
   * stroke's path and decodes sampled points along it (~6 ms each). `source`, when given, is called at most once per
   * encoded photo, and only when a zoom window is about to be encoded, to read the photo above the encoded size.
   */
  async decode(options: { sampleKey: string; points: readonly PromptPoint[]; mode: PromptMode; output: { width: number; height: number }; signal?: AbortSignal; source?: PromptSourceRead }): Promise<PromptOutcome<PromptMask>> {
    const { sampleKey, points, mode, output } = options;
    const reply = await this.request(id => ({ kind: 'decode', id, sampleKey, points, mode, output: { width: output.width, height: output.height }, ...(options.source ? { source: true } : {}) }), options);
    return reply.kind === 'mask' ? { ok: true, value: reply.mask } : failure(reply);
  }

  /**
   * The outline of a mark already found on the resident photo, read again up close (about a second for a large
   * object). It never encodes the photo first: one that is no longer resident answers `not-encoded` and the mark stays.
   */
  async refine(options: { sampleKey: string; mask: { width: number; height: number; alpha: Uint8Array }; points: readonly PromptPoint[]; signal?: AbortSignal; source?: PromptSourceRead }): Promise<PromptOutcome<PromptRefinedMask>> {
    const { sampleKey, mask, points } = options;
    const reply = await this.request(id => ({ kind: 'refine', id, sampleKey, mask, points, ...(options.source ? { source: true } : {}) }), options);
    return reply.kind === 'refined' ? { ok: true, value: reply.mask } : failure(reply);
  }

  /**
   * The things the resident photo shows, the likeliest first (about a second, in turns so short that a click never
   * waits for it). A look that was aborted goes on where it stopped when asked again. Never downloads, never encodes.
   */
  async things(options: { sampleKey: string; words: readonly PromptThing['box'][]; signal?: AbortSignal }): Promise<PromptOutcome<PromptThings>> {
    const reply = await this.request(id => ({ kind: 'things', id, wasmUrl: this.wasmUrl(), sampleKey: options.sampleKey, words: options.words }), options);
    return reply.kind === 'things' ? { ok: true, value: reply.found } : failure(reply);
  }

  /** Whether an outline in a photo (one bit per cell of `THING_PLANE`) is mostly a person. */
  async somebody(options: { frame: PromptFrame; outline: Uint32Array; signal?: AbortSignal }): Promise<PromptOutcome<boolean>> {
    const { frame, outline } = options;
    const reply = await this.request(id => ({ kind: 'somebody', id, wasmUrl: this.wasmUrl(), frame, outline }), options);
    return reply.kind === 'somebody' ? { ok: true, value: reply.isSomebody } : failure(reply);
  }

  /** What to remember of an outlined thing, to look for it in other photos; null when the outline is empty. Never downloads. */
  async print(options: { frame: PromptFrame; outline: Uint32Array; signal?: AbortSignal }): Promise<PromptOutcome<ThingPrint | null>> {
    const { frame, outline } = options;
    const reply = await this.request(id => ({ kind: 'print', id, wasmUrl: this.wasmUrl(), frame, outline }), options);
    return reply.kind === 'print' ? { ok: true, value: reply.print } : failure(reply);
  }

  /**
   * Where another photo shows the remembered thing, or null (about half a second, in turns so short that a click never
   * waits for it). With `at`, the thing at that place (shares of the photo), because somebody pointed it out.
   */
  async sameThing(options: { frame: PromptFrame; print: ThingPrint; at?: PromptPoint; signal?: AbortSignal }): Promise<PromptOutcome<SameThingFound | null>> {
    const { at, frame, print } = options;
    const reply = await this.request(id => ({ kind: 'same-thing', id, wasmUrl: this.wasmUrl(), frame, print, ...(at ? { at } : {}) }), options);
    return reply.kind === 'same-thing' ? { ok: true, value: reply.found } : failure(reply);
  }

  /** The readings of what lies in a box of a picture, the likeliest first (about 0.2 s). The resident photo stays. Never downloads. */
  async inBox(options: { frame: PromptFrame; box: PromptBox; signal?: AbortSignal }): Promise<PromptOutcome<readonly PromptBoxOutline[]>> {
    const { box, frame } = options;
    const reply = await this.request(id => ({ kind: 'in-box', id, wasmUrl: this.wasmUrl(), frame, box }), options);
    return reply.kind === 'in-box' ? { ok: true, value: reply.outlines } : failure(reply);
  }

  /**
   * What may stand behind a hole in a photo (behindHole.ts), for a fill to start from; null where somebody stands at the
   * hole. This model has a yes of its own, and with it on record is still only downloaded where the caller says so.
   */
  async behindHole(options: { view: Uint8Array; mayDownload: boolean; signal?: AbortSignal; onProgress?: (progress: PromptDownloadProgress) => void }): Promise<PromptOutcome<Uint8ClampedArray<ArrayBuffer> | null>> {
    const { view } = options, download = options.mayDownload && fillModelYes.allowed() ? { download: true as const } : {};
    const reply = await this.request(id => ({ kind: 'behind-hole', id, wasmUrl: this.wasmUrl(), view, ...download }), options);
    return reply.kind === 'behind-hole' ? { ok: true, value: reply.picture } : failure(reply);
  }

  /** Downloads (only with `fillModelYes.allowed()`) and compiles the fill model on WebGPU without reading a photo. */
  async prepareFill(options: { signal?: AbortSignal; onProgress?: (progress: PromptDownloadProgress) => void } = {}): Promise<PromptOutcome<void>> {
    const download = fillModelYes.allowed() ? { download: true as const } : {};
    const reply = await this.request(id => ({ kind: 'prepare-fill', id, wasmUrl: this.wasmUrl(), ...download }), options);
    return reply.kind === 'ready' ? { ok: true, value: undefined } : failure(reply);
  }

  /**
   * Point or Brush mark in one call: decodes, and when the photo is not resident encodes `frame()` first. `frame` is
   * called at most once, only when needed.
   */
  async select(options: { sampleKey: string; frame: () => PromptFrame | Promise<PromptFrame>; points: readonly PromptPoint[]; mode: PromptMode; output: { width: number; height: number }; signal?: AbortSignal; onProgress?: (progress: PromptDownloadProgress) => void; source?: PromptSourceRead; frameOwned?: boolean; mayDownload?: false }): Promise<PromptOutcome<PromptMask>> {
    const first = await this.decode(options);
    if (first.ok || first.reason !== 'not-encoded') return first;
    let frame: PromptFrame;
    try { frame = await options.frame(); } catch { return { ok: false, reason: 'failed' }; }
    // `frameOwned`: the caller says `frame()` returns a fresh readback it never reads again, so the buffer moves, not copies.
    const transfer = options.frameOwned === true && ownsWholeBuffer(frame.rgba);
    const encoded = await this.encode({ ...options, frame, transfer });
    if (!encoded.ok) return encoded;
    return this.decode(options);
  }

  /** Frees the resident photo's embeddings (the person closed or replaced the photo). */
  async release(): Promise<void> {
    if (!this.worker) return;
    await this.request(id => ({ kind: 'release', id }));
  }

  /** Stops the worker and its models. For page teardown and tests; a cancelled click must not call this. */
  dispose(): void {
    this.clearIdleTimer();
    this.detachLifecycle();
    const worker = this.worker; this.worker = null;
    worker?.terminate();
    const calls = [...this.calls.entries()]; this.calls.clear();
    for (const [id, call] of calls) call.settle({ id, kind: 'unavailable', reason: 'cancelled' });
  }
}

const downloadChoice = () => (promptObjectModelAllowed() ? { download: true as const } : {});

/** True when `view` is its buffer's every byte, so moving the buffer moves nothing the view does not cover. */
function ownsWholeBuffer(view: Uint8Array): boolean {
  return view.buffer instanceof ArrayBuffer && view.byteOffset === 0 && view.byteLength === view.buffer.byteLength;
}

function failure(reply: Terminal): { ok: false; reason: PromptUnavailableReason } {
  return { ok: false, reason: reply.kind === 'unavailable' ? reply.reason : 'failed' };
}

let shared: PromptSegmentationClient | null = null;

/** The page's one object selector client. Creating it starts nothing; its first call starts the worker. */
export function promptSegmentationClient(): PromptSegmentationClient {
  return shared ??= new PromptSegmentationClient(
    () => createLiteRtWorker(workerUrl) as unknown as WorkerLike,
    () => new URL('litert-wasm/', document.baseURI).href,
  );
}
