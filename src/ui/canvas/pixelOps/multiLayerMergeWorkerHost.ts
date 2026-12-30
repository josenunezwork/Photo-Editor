import {
  multiLayerMergeMaxInputs,
  multiLayerMergeMinInputs,
  type MultiLayerMergeKind,
} from '@/lib/multiLayerMerge';
import type {
  AlignedLayerOutcome,
  MultiLayerMergeJobIdentity,
  MultiLayerMergeWorkerRequest,
  MultiLayerMergeWorkerResponse,
} from './multiLayerMergeWorkerProtocol';

/**
 * Main-thread host for the dedicated multi-layer merge worker (`multiLayerMerge.worker.ts`).
 *
 * Mirrors `WholeLayerFilterWorkerHost`'s boundary discipline:
 * - **Cancel / supersede is `terminate()`.** Exposure Fusion and Focus Stack run synchronous
 *   pyramid loops inside the worker, so interrupting an in-flight merge destroys the thread and
 *   bumps `#generation`. The next admitted merge spawns a fresh worker.
 * - **Every job carries a scalar identity `{ requestId, generation, documentId, revision }`.**
 *   Late messages queued microseconds before `terminate()` carry an old generation and are
 *   dropped silently; an A→B→A document switch cannot revive an old reply.
 * - **No publication authority here.** This host validates reply shape and hands back pixel
 *   bytes. The caller (`useLayerMergeActions`) re-checks `owns('execution')`, `reviewed.isCurrent()`,
 *   exact `document` identity, `revision`, `compositor` health, and `generation` immediately
 *   before uploading and committing History.
 */

export interface MultiLayerMergeWorkerRunInput {
  readonly identity: MultiLayerMergeJobIdentity;
  readonly kind: MultiLayerMergeKind;
  readonly width: number;
  readonly height: number;
  /** When true, line up shots before merging (default false for direct pre-aligned calls). */
  readonly align?: boolean;
  /** Optional tone-recovery strength (`0..1`) for Exposure Fusion. */
  readonly strength?: number;
  /** Optional layer display names so left-out shots can be named in notices. */
  readonly layerNames?: readonly string[];
  /** Optional progress observer for long 24 MP multi-shot runs. */
  readonly onProgress?: (fraction: number, step: string) => void;
  /** `N` fresh isolated-layer readbacks. Full unique backing buffers are transferred zero-copy. */
  readonly inputs: readonly Uint8ClampedArray[];
}

export interface MultiLayerMergeAlignInput {
  readonly identity: MultiLayerMergeJobIdentity;
  readonly kind: 'align' | 'realign';
  readonly width: number;
  readonly height: number;
  readonly referenceIndex: number;
  readonly skipIndices?: readonly number[];
  readonly inputs?: readonly Uint8ClampedArray[];
  readonly onProgress?: (fraction: number, step: string) => void;
}

export interface MultiLayerMergeExposurePreviewAlignInput {
  readonly identity: MultiLayerMergeJobIdentity;
  readonly width: number;
  readonly height: number;
  readonly layerNames?: readonly string[];
  readonly inputs: readonly Uint8ClampedArray[];
}

export type MultiLayerMergeWorkerOutcome =
  | { readonly kind: 'ok'; readonly width: number; readonly height: number; readonly data: Uint8ClampedArray; readonly notice?: string; readonly keptCount?: number }
  | { readonly kind: 'aligned'; readonly alignments: readonly AlignedLayerOutcome[] }
  | {
    readonly kind: 'exposure-preview-aligned';
    readonly width: number;
    readonly height: number;
    readonly referenceIndex: number;
    readonly keptCount: number;
    readonly frames: readonly Uint8ClampedArray[];
    readonly notice?: string;
  }
  | { readonly kind: 'cancelled'; readonly reason: string }
  | { readonly kind: 'failed'; readonly reason: string };

/** Injectable constructor seam so unit tests exercise the real host without a browser Worker. */
export type MultiLayerMergeWorkerFactory = () => Worker;

const FAILURE_REASONS: Readonly<Record<string, string>> = Object.freeze({
  'unknown-operation': 'Could not merge the selected layers.',
  'bad-request': 'Could not merge the selected layers.',
  'kernel-threw': 'Could not merge the selected layers.',
  'bad-output': 'Could not verify the merged layer output.',
});

function identityMatches(
  expected: MultiLayerMergeJobIdentity,
  actual: MultiLayerMergeJobIdentity,
): boolean {
  return actual.requestId === expected.requestId
    && actual.generation === expected.generation
    && actual.documentId === expected.documentId
    && actual.revision === expected.revision;
}

function isWorkerResponse(value: unknown): value is MultiLayerMergeWorkerResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<MultiLayerMergeWorkerResponse>;
  const identity = candidate.identity as Partial<MultiLayerMergeJobIdentity> | undefined;
  if (typeof identity !== 'object' || identity === null) return false;
  if (typeof identity.requestId !== 'number' || typeof identity.generation !== 'number') return false;
  if (typeof identity.documentId !== 'string' || typeof identity.revision !== 'number') return false;
  if (candidate.kind === 'failed') return typeof candidate.reason === 'string';
  if (candidate.kind === 'progress') {
    const prog = candidate as Partial<Extract<MultiLayerMergeWorkerResponse, { kind: 'progress' }>>;
    return typeof prog.fraction === 'number' && typeof prog.step === 'string';
  }
  if (candidate.kind === 'aligned') {
    const al = candidate as Partial<Extract<MultiLayerMergeWorkerResponse, { kind: 'aligned' }>>;
    return Array.isArray(al.alignments);
  }
  if (candidate.kind === 'exposure-preview-aligned') {
    const prev = candidate as Partial<Extract<MultiLayerMergeWorkerResponse, { kind: 'exposure-preview-aligned' }>>;
    return Number.isInteger(prev.width)
      && Number.isInteger(prev.height)
      && Number.isInteger(prev.referenceIndex)
      && Number.isInteger(prev.keptCount)
      && Array.isArray(prev.frames)
      && prev.frames.every((f) => f instanceof ArrayBuffer)
      && (prev.notice === undefined || typeof prev.notice === 'string');
  }
  if (candidate.kind !== 'ok') return false;
  const ok = candidate as Partial<Extract<MultiLayerMergeWorkerResponse, { kind: 'ok' }>>;
  return Number.isInteger(ok.width) && Number.isInteger(ok.height) && ok.pixels instanceof ArrayBuffer
    && (ok.notice === undefined || typeof ok.notice === 'string')
    && (ok.keptCount === undefined || Number.isInteger(ok.keptCount));
}

interface PendingMergeJob {
  readonly identity: MultiLayerMergeJobIdentity;
  readonly width: number;
  readonly height: number;
  readonly onProgress?: (fraction: number, step: string) => void;
  readonly settle: (outcome: MultiLayerMergeWorkerOutcome) => void;
  readonly detach: () => void;
  settled: boolean;
}

export class MultiLayerMergeWorkerHost {
  readonly #createWorker: MultiLayerMergeWorkerFactory;

  #worker = null as Worker | null;

  #generation = 0;

  #requestId = 0;

  #pending = null as PendingMergeJob | null;

  constructor(createWorker: MultiLayerMergeWorkerFactory) {
    this.#createWorker = createWorker;
  }

  /** Generation the next admitted merge will run under. */
  get generation(): number {
    return this.#generation;
  }

  get busy(): boolean {
    return this.#pending !== null;
  }

  /** Mints a scalar job identity before yielding to `deferHeavyWork` or posting to the worker. */
  nextIdentity(documentId: string, revision: number): MultiLayerMergeJobIdentity {
    this.#requestId += 1;
    return {
      requestId: this.#requestId,
      generation: this.#generation,
      documentId,
      revision,
    };
  }

  /**
   * Admits one multi-layer merge job. Callers that want to supersede an active merge call
   * {@link cancel} first (terminating the prior worker and bumping generation) before minting a
   * fresh identity.
   */
  run(
    input: MultiLayerMergeWorkerRunInput,
    signal?: AbortSignal,
  ): Promise<MultiLayerMergeWorkerOutcome> {
    if (this.#pending) {
      return Promise.resolve({
        kind: 'failed',
        reason: 'Another multi-layer merge is already running.',
      });
    }
    if (input.identity.generation !== this.#generation) {
      return Promise.resolve({
        kind: 'cancelled',
        reason: 'The multi-layer merge was canceled.',
      });
    }
    if (signal?.aborted) {
      return Promise.resolve({
        kind: 'cancelled',
        reason: 'The multi-layer merge was canceled.',
      });
    }
    const minInputs = multiLayerMergeMinInputs(input.kind);
    const maxInputs = multiLayerMergeMaxInputs(input.kind);
    if (
      !Number.isInteger(input.width) || input.width <= 0
      || !Number.isInteger(input.height) || input.height <= 0
      || input.inputs.length < minInputs
      || input.inputs.length > maxInputs
    ) {
      return Promise.resolve({
        kind: 'failed',
        reason: 'Could not prepare the merge inputs.',
      });
    }

    const expectedBytes = input.width * input.height * 4;
    const seenBuffers = new Set<ArrayBuffer>();
    const inputBuffers: ArrayBuffer[] = [];
    for (const layer of input.inputs) {
      if (layer.byteLength !== expectedBytes) {
        return Promise.resolve({
          kind: 'failed',
          reason: 'Could not prepare the merge inputs.',
        });
      }
      const isOwnFullBuffer = layer.buffer instanceof ArrayBuffer
        && layer.byteOffset === 0
        && layer.byteLength === layer.buffer.byteLength
        && !seenBuffers.has(layer.buffer);
      const buffer = isOwnFullBuffer ? layer.buffer : layer.slice().buffer;
      seenBuffers.add(buffer);
      inputBuffers.push(buffer);
    }

    const worker = this.#ensureWorker();
    if (!worker) {
      return Promise.resolve({
        kind: 'failed',
        reason: 'This browser could not start the background merge worker.',
      });
    }

    const payload: MultiLayerMergeWorkerRequest = {
      kind: input.kind,
      identity: input.identity,
      width: input.width,
      height: input.height,
      ...(input.align ? { align: true } : {}),
      ...(input.strength !== undefined ? { strength: input.strength } : {}),
      ...(input.layerNames?.length ? { layerNames: input.layerNames } : {}),
      inputs: inputBuffers,
    };

    return this.#dispatch(worker, input.identity, input.width, input.height, payload, inputBuffers, input.onProgress, signal);
  }

  /** Aligns 2–8 layers (or realigns cached session with a new base) on the same background worker. */
  runAlign(input: MultiLayerMergeAlignInput, signal?: AbortSignal): Promise<MultiLayerMergeWorkerOutcome> {
    if (this.#pending || input.identity.generation !== this.#generation || signal?.aborted) {
      return Promise.resolve({ kind: signal?.aborted ? 'cancelled' : 'failed', reason: 'Alignment could not run.' });
    }
    const worker = this.#ensureWorker();
    if (!worker) return Promise.resolve({ kind: 'failed', reason: 'This browser could not start the background worker.' });
    const seen = new Set<ArrayBuffer>();
    const buffers: ArrayBuffer[] = (input.inputs ?? []).map((layer) => {
      const own = layer.buffer instanceof ArrayBuffer && layer.byteOffset === 0 && layer.byteLength === layer.buffer.byteLength && !seen.has(layer.buffer);
      const buf = own ? layer.buffer : layer.slice().buffer;
      seen.add(buf);
      return buf;
    });
    const payload: MultiLayerMergeWorkerRequest = {
      kind: input.kind, identity: input.identity, width: input.width, height: input.height,
      referenceIndex: input.referenceIndex, ...(input.skipIndices?.length ? { skipIndices: input.skipIndices } : {}), inputs: buffers,
    };
    return this.#dispatch(worker, input.identity, input.width, input.height, payload, buffers, input.onProgress, signal);
  }

  /** Aligns downsampled Exposure Fusion preview frames off the main thread. */
  runExposurePreviewAlign(
    input: MultiLayerMergeExposurePreviewAlignInput,
    signal?: AbortSignal,
  ): Promise<MultiLayerMergeWorkerOutcome> {
    if (this.#pending || input.identity.generation !== this.#generation || signal?.aborted) {
      return Promise.resolve({ kind: signal?.aborted ? 'cancelled' : 'failed', reason: 'Preview alignment could not run.' });
    }
    const maxInputs = multiLayerMergeMaxInputs('exposure-fusion');
    if (
      !Number.isInteger(input.width) || input.width <= 0
      || !Number.isInteger(input.height) || input.height <= 0
      || input.inputs.length < 2
      || input.inputs.length > maxInputs
    ) {
      return Promise.resolve({ kind: 'failed', reason: 'Could not prepare preview inputs.' });
    }
    const expectedBytes = input.width * input.height * 4;
    const seen = new Set<ArrayBuffer>();
    const buffers: ArrayBuffer[] = [];
    for (const layer of input.inputs) {
      if (layer.byteLength !== expectedBytes) {
        return Promise.resolve({ kind: 'failed', reason: 'Could not prepare preview inputs.' });
      }
      const own = layer.buffer instanceof ArrayBuffer && layer.byteOffset === 0 && layer.byteLength === layer.buffer.byteLength && !seen.has(layer.buffer);
      const buf = own ? layer.buffer : layer.slice().buffer;
      seen.add(buf);
      buffers.push(buf);
    }
    const worker = this.#ensureWorker();
    if (!worker) return Promise.resolve({ kind: 'failed', reason: 'This browser could not start the background worker.' });
    const payload: MultiLayerMergeWorkerRequest = {
      kind: 'exposure-preview-align',
      identity: input.identity,
      width: input.width,
      height: input.height,
      ...(input.layerNames?.length ? { layerNames: input.layerNames } : {}),
      inputs: buffers,
    };
    return this.#dispatch(worker, input.identity, input.width, input.height, payload, buffers, undefined, signal);
  }

  #dispatch(
    worker: Worker,
    identity: MultiLayerMergeJobIdentity,
    width: number,
    height: number,
    payload: MultiLayerMergeWorkerRequest,
    transfer: ArrayBuffer[],
    onProgress?: (fraction: number, step: string) => void,
    signal?: AbortSignal,
  ): Promise<MultiLayerMergeWorkerOutcome> {
    return new Promise<MultiLayerMergeWorkerOutcome>((resolve) => {
      const onMessage = (event: MessageEvent): void => { this.#onMessage(event); };
      const onError = (): void => { this.#failPending('Could not merge the selected layers.'); };
      const onAbort = (): void => { this.cancel('The multi-layer merge was canceled.'); };

      const pending: PendingMergeJob = {
        identity,
        width,
        height,
        onProgress,
        settled: false,
        settle: resolve,
        detach: () => {
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
          worker.removeEventListener('messageerror', onError);
          signal?.removeEventListener('abort', onAbort);
        },
      };
      this.#pending = pending;

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.addEventListener('messageerror', onError);
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        worker.postMessage(payload, transfer);
      } catch {
        this.#failPending('Could not merge the selected layers.');
      }
    });
  }

  /**
   * Terminates any live worker, bumps generation to invalidate every identity minted so far,
   * and settles any in-flight job as cancelled. Safe to call when idle or repeatedly.
   */
  cancel(reason: string): void {
    this.#generation += 1;
    const pending = this.#pending;
    this.#terminate();
    if (pending && !pending.settled) {
      pending.settled = true;
      pending.detach();
      this.#pending = null;
      pending.settle({ kind: 'cancelled', reason });
    }
    this.#pending = null;
  }

  /** View teardown: terminates the worker and invalidates pending identities. */
  dispose(): void {
    this.cancel('The multi-layer merge was canceled because the editor view closed.');
  }

  #ensureWorker(): Worker | null {
    if (!this.#worker) {
      try {
        this.#worker = this.#createWorker();
      } catch {
        return null;
      }
    }
    return this.#worker;
  }

  #terminate(): void {
    const worker = this.#worker;
    this.#worker = null;
    if (worker) {
      try { worker.terminate(); } catch { /* a worker that cannot be terminated is already gone */ }
    }
  }

  #failPending(reason: string): void {
    const pending = this.#pending;
    if (!pending || pending.settled) return;
    pending.settled = true;
    pending.detach();
    this.#pending = null;
    this.#generation += 1;
    this.#terminate();
    pending.settle({ kind: 'failed', reason });
  }

  #onMessage(event: MessageEvent): void {
    const pending = this.#pending;
    if (!pending || pending.settled) return;

    const response: unknown = event.data;
    if (!isWorkerResponse(response)) return;
    // Deliberately checked alongside `identityMatches` so a reply from any superseded generation
    // can never slip through if `identityMatches` is edited later.
    if (response.identity.generation !== this.#generation) return;
    if (!identityMatches(pending.identity, response.identity)) return;

    if (response.kind === 'progress') {
      pending.onProgress?.(response.fraction, response.step);
      return;
    }

    pending.settled = true;
    pending.detach();
    this.#pending = null;

    if (response.kind === 'aligned') {
      pending.settle({ kind: 'aligned', alignments: response.alignments });
      return;
    }

    if (response.kind === 'exposure-preview-aligned') {
      const expectedBytes = pending.width * pending.height * 4;
      if (
        response.width !== pending.width
        || response.height !== pending.height
        || response.frames.length < 1
        || !response.frames.every((f) => f.byteLength === expectedBytes)
      ) {
        pending.settle({ kind: 'failed', reason: 'Could not verify the preview alignment output.' });
        return;
      }
      pending.settle({
        kind: 'exposure-preview-aligned',
        width: response.width,
        height: response.height,
        referenceIndex: response.referenceIndex,
        keptCount: response.keptCount,
        frames: response.frames.map((buf) => new Uint8ClampedArray(buf)),
        ...(response.notice ? { notice: response.notice } : {}),
      });
      return;
    }

    if (response.kind === 'failed') {
      pending.settle({
        kind: 'failed',
        reason: FAILURE_REASONS[response.reason] ?? 'Could not merge the selected layers.',
      });
      return;
    }

    const expectedBytes = pending.width * pending.height * 4;
    if (
      response.width !== pending.width
      || response.height !== pending.height
      || response.pixels.byteLength !== expectedBytes
    ) {
      pending.settle({ kind: 'failed', reason: 'Could not verify the merged layer output.' });
      return;
    }

    pending.settle({
      kind: 'ok',
      width: response.width,
      height: response.height,
      data: new Uint8ClampedArray(response.pixels),
      ...(response.notice ? { notice: response.notice } : {}),
      ...(response.keptCount !== undefined ? { keptCount: response.keptCount } : {}),
    });
  }
}

/**
 * Lazily loads the Vite-built `?worker` constructor and creates a production host.
 * Returns `null` in runtimes without `Worker` (e.g., jsdom / Node tests) so callers can use the
 * dynamic-import JS reference fallback without pulling `?worker` into unit tests.
 */
export async function createMultiLayerMergeWorkerHost(): Promise<MultiLayerMergeWorkerHost | null> {
  if (typeof Worker !== 'function') {
    return null;
  }
  const { createMultiLayerMergeWorker } = await import('./multiLayerMergeWorkerFactory');
  return new MultiLayerMergeWorkerHost(createMultiLayerMergeWorker);
}
