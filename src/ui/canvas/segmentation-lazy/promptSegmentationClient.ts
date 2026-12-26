import workerUrl from './promptSegmentation.worker?worker&url';
import { createLiteRtWorker } from './createLiteRtWorker';
import { needsConnection } from '@/lib/segmentation/modelStart';
import { promptObjectModelAllowed } from '@/lib/segmentation/promptObjectModelChoice';
import type { ThingPrint } from '@/lib/segmentation/sameThing';
import type {
  PromptDownloadProgress, PromptFrame, PromptMask, PromptMode, PromptOutcome, PromptPoint, PromptRefinedMask, PromptSegmentationReply, PromptSegmentationRequest, PromptThing, PromptThings, PromptUnavailableReason, SameThingFound,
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
  private lastThings: { readonly sampleKey: string; readonly wordsKey: string; readonly found: PromptThings } | null = null;
  private inFlightThings: {
    readonly sampleKey: string;
    readonly wordsKey: string;
    readonly controller: AbortController;
    waiters: number;
    readonly promise: Promise<PromptOutcome<PromptThings>>;
  } | null = null;
  private readonly thingsListeners = new Set<(sampleKey: string, found: PromptThings) => void>();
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
   * (one photo at a time). `transfer` hands the frame's buffer to the worker instead of copying it.
   */
  async encode(options: { sampleKey: string; frame: PromptFrame; transfer?: boolean; signal?: AbortSignal; onProgress?: (progress: PromptDownloadProgress) => void }): Promise<PromptOutcome<{ encodeMs: number; reused: boolean }>> {
    const { sampleKey, frame } = options;
    const reply = await this.request(id => ({ kind: 'encode', id, wasmUrl: this.wasmUrl(), sampleKey, frame, ...downloadChoice() }), {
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

  /** Returns pre-found things already computed for `sampleKey`, without touching the worker. */
  cachedThings(sampleKey: string): PromptThings | null {
    return this.lastThings?.sampleKey === sampleKey ? this.lastThings.found : null;
  }

  /** Subscribes to newly found photo things (shared across Ask and Edit ▸ Move a Thing). */
  subscribeThings(listener: (sampleKey: string, found: PromptThings) => void): () => void {
    this.thingsListeners.add(listener);
    return () => { this.thingsListeners.delete(listener); };
  }

  /**
   * The things the resident photo shows, the likeliest first (about a second, in turns so short that a click never
   * waits for it). Reuses a cached or in-flight look for the same `sampleKey` and text boxes so Ask and Move a Thing
   * never run duplicate scans. A look that was aborted goes on where it stopped when asked again. Never downloads, never encodes.
   */
  async things(options: { sampleKey: string; words: readonly PromptThing['box'][]; signal?: AbortSignal }): Promise<PromptOutcome<PromptThings>> {
    if (options.signal?.aborted) return { ok: false, reason: 'cancelled' };
    const wordsKey = options.words.map(w => `${w.left.toFixed(3)},${w.top.toFixed(3)},${w.width.toFixed(3)},${w.height.toFixed(3)}`).join(';');
    if (this.lastThings?.sampleKey === options.sampleKey && this.lastThings.wordsKey === wordsKey) {
      return { ok: true, value: this.lastThings.found };
    }
    let flight = this.inFlightThings;
    if (!flight || flight.controller.signal.aborted || flight.sampleKey !== options.sampleKey || flight.wordsKey !== wordsKey) {
      const controller = new AbortController();
      const created = {
        sampleKey: options.sampleKey,
        wordsKey,
        controller,
        waiters: 0,
        promise: this.request(
          id => ({ kind: 'things', id, wasmUrl: this.wasmUrl(), sampleKey: options.sampleKey, words: options.words }),
          { signal: controller.signal },
        ).then((reply): PromptOutcome<PromptThings> => {
          if (this.inFlightThings === created) this.inFlightThings = null;
          if (reply.kind !== 'things') return failure(reply);
          this.lastThings = { sampleKey: options.sampleKey, wordsKey, found: reply.found };
          for (const listener of [...this.thingsListeners]) listener(options.sampleKey, reply.found);
          return { ok: true, value: reply.found };
        }),
      };
      this.inFlightThings = created;
      flight = created;
    }
    flight.waiters += 1;
    const active = flight;
    if (!options.signal) {
      try { return await active.promise; }
      finally { active.waiters = Math.max(0, active.waiters - 1); }
    }
    return new Promise<PromptOutcome<PromptThings>>((resolve) => {
      let settled = false;
      const done = (outcome: PromptOutcome<PromptThings>) => {
        if (settled) return;
        settled = true;
        options.signal?.removeEventListener('abort', onAbort);
        resolve(outcome);
      };
      const onAbort = () => {
        active.waiters = Math.max(0, active.waiters - 1);
        if (active.waiters === 0) {
          if (this.inFlightThings === active) this.inFlightThings = null;
          active.controller.abort();
        }
        done({ ok: false, reason: 'cancelled' });
      };
      options.signal!.addEventListener('abort', onAbort, { once: true });
      void active.promise.then((outcome) => {
        if (!settled) active.waiters = Math.max(0, active.waiters - 1);
        done(outcome);
      });
    });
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

  /**
   * Point or Brush mark in one call: decodes, and when the photo is not resident encodes `frame()` first. `frame` is
   * called at most once, only when needed.
   */
  async select(options: { sampleKey: string; frame: () => PromptFrame | Promise<PromptFrame>; points: readonly PromptPoint[]; mode: PromptMode; output: { width: number; height: number }; signal?: AbortSignal; onProgress?: (progress: PromptDownloadProgress) => void; source?: PromptSourceRead; frameOwned?: boolean }): Promise<PromptOutcome<PromptMask>> {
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
    this.lastThings = null;
    this.inFlightThings?.controller.abort();
    this.inFlightThings = null;
    if (!this.worker) return;
    await this.request(id => ({ kind: 'release', id }));
  }

  /** Stops the worker and its models. For page teardown and tests; a cancelled click must not call this. */
  dispose(): void {
    this.lastThings = null;
    this.inFlightThings?.controller.abort();
    this.inFlightThings = null;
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
