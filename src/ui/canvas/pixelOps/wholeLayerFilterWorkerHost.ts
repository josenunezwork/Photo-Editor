import type {
  WholeLayerFilterJobIdentity,
  WholeLayerFilterWorkerResponse,
} from './wholeLayerFilterWorkerProtocol';

/**
 * The main thread's half of the whole-layer CPU filter boundary (GR1 Lane H).
 *
 * ── WHY CANCELLATION IS `terminate()`, NOT A MESSAGE ──────────────────────────────────────────
 *
 * A whole-layer kernel is a single synchronous loop, budgeted at roughly 2e8 iterations. While it
 * runs, the worker's event loop is occupied: a `postMessage({kind:'cancel'})` would be *delivered*
 * immediately and *read* only after the work it was supposed to interrupt had already completed.
 * The only cancellation a browser actually offers against an occupied worker is destroying the
 * thread. So `cancel()` terminates, and the next job constructs a fresh Worker.
 *
 * ── WHY EVERY JOB CARRIES A GENERATION ────────────────────────────────────────────────────────
 *
 * `terminate()` is synchronous about the thread but not about the message queue: a reply posted
 * microseconds before termination can still be sitting in the host's task queue. Every cancel
 * bumps `#generation`, and a reply whose echoed identity does not match the *currently pending*
 * job — same generation, same request id, same document, layer and revision — is dropped without
 * a word. That is also what defeats the A→B→A document switch: the revived job's identity carries
 * the generation it was admitted under, which the cancel on the way out of A already invalidated.
 *
 * ── WHAT THIS CLASS DOES NOT DO ───────────────────────────────────────────────────────────────
 *
 * It does not decide whether a result may be published. It validates *shape* — identity echo,
 * dimensions, byte length — and hands the caller bytes. Whether the document, layer, compositor,
 * bridge, authority and GL health still permit an upload is re-established by the caller
 * immediately before the transaction, against live object identities this class never holds.
 *
 * There is deliberately **no main-thread fallback kernel**. Shipping one would mean shipping the
 * 22 CPU filters twice — Vite builds workers in a separate Rollup pass that shares no chunk with
 * the main graph — which measured at +13.80 kB gzip against 1.12 kB of non-Agent on-demand
 * headroom. A browser without `Worker` gets an honest refusal, not a frozen tab.
 */

export interface WholeLayerFilterWorkerRunInput {
  readonly identity: WholeLayerFilterJobIdentity;
  readonly method: string;
  readonly params: Readonly<Record<string, boolean | number | string>>;
  readonly width: number;
  readonly height: number;
  /** A dedicated copy. Its buffer is transferred and is detached when this returns. */
  readonly pixels: Uint8ClampedArray;
}

export interface WholeLayerMatchColorWorkerRunInput {
  readonly identity: WholeLayerFilterJobIdentity;
  readonly width: number;
  readonly height: number;
  /** Dedicated target copy. Its buffer is transferred and is detached when this returns. */
  readonly pixels: Uint8ClampedArray;
  readonly referenceWidth: number;
  readonly referenceHeight: number;
  /** Dedicated reference copy. Its buffer is transferred and is detached when this returns. */
  readonly referencePixels: Uint8ClampedArray;
}

export type WholeLayerFilterWorkerOutcome =
  | { readonly kind: 'ok'; readonly width: number; readonly height: number; readonly data: Uint8ClampedArray }
  | { readonly kind: 'cancelled'; readonly reason: string }
  | { readonly kind: 'failed'; readonly reason: string };

/** The one place a worker is constructed, injected so tests never touch a real thread. */
export type WholeLayerFilterWorkerFactory = () => Worker;

const FAILURE_REASONS: Readonly<Record<string, string>> = Object.freeze({
  'unknown-operation': 'Could not apply the whole-layer operation.',
  'bad-request': 'Could not apply the whole-layer operation.',
  'kernel-threw': 'Could not apply the whole-layer operation.',
  'bad-output': 'Could not verify the whole-layer operation output.',
});

function identityMatches(
  expected: WholeLayerFilterJobIdentity,
  actual: WholeLayerFilterJobIdentity,
): boolean {
  return actual.requestId === expected.requestId
    && actual.generation === expected.generation
    && actual.documentId === expected.documentId
    && actual.layerId === expected.layerId
    && actual.revision === expected.revision;
}

function isWorkerResponse(value: unknown): value is WholeLayerFilterWorkerResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<WholeLayerFilterWorkerResponse>;
  const identity = candidate.identity as Partial<WholeLayerFilterJobIdentity> | undefined;
  if (typeof identity !== 'object' || identity === null) return false;
  if (typeof identity.requestId !== 'number' || typeof identity.generation !== 'number') return false;
  if (typeof identity.documentId !== 'string' || typeof identity.layerId !== 'string') return false;
  if (typeof identity.revision !== 'number') return false;
  if (candidate.kind === 'failed') return typeof candidate.reason === 'string';
  if (candidate.kind !== 'ok') return false;
  const ok = candidate as Partial<Extract<WholeLayerFilterWorkerResponse, { kind: 'ok' }>>;
  return Number.isInteger(ok.width) && Number.isInteger(ok.height) && ok.pixels instanceof ArrayBuffer;
}

interface PendingJob {
  readonly identity: WholeLayerFilterJobIdentity;
  readonly width: number;
  readonly height: number;
  readonly settle: (outcome: WholeLayerFilterWorkerOutcome) => void;
  readonly detach: () => void;
  settled: boolean;
}

export class WholeLayerFilterWorkerHost {
  readonly #createWorker: WholeLayerFilterWorkerFactory;

  #worker: Worker | null = null;

  #generation = 0;

  #requestId = 0;

  #pending: PendingJob | null = null;

  constructor(createWorker: WholeLayerFilterWorkerFactory) {
    this.#createWorker = createWorker;
  }

  /** The generation the next admitted job will run under. Identity is minted from it. */
  get generation(): number {
    return this.#generation;
  }

  get busy(): boolean {
    return this.#pending !== null;
  }

  /**
   * Mints the scalar identity for a job about to be admitted. Separate from `run` so the caller
   * can capture the identity, its document/layer/revision and its live object references in one
   * breath, before anything is posted.
   */
  nextIdentity(documentId: string, layerId: string, revision: number): WholeLayerFilterJobIdentity {
    this.#requestId += 1;
    return {
      requestId: this.#requestId,
      generation: this.#generation,
      documentId,
      layerId,
      revision,
    };
  }

  /**
   * Admits exactly one job. A second concurrent call is refused rather than queued: the caller's
   * fences are written against one in-flight readback, and a queue would mean a job admitted
   * against document state that had already moved.
   */
  run(
    input: WholeLayerFilterWorkerRunInput,
    signal?: AbortSignal,
  ): Promise<WholeLayerFilterWorkerOutcome> {
    const buffer = input.pixels.buffer as ArrayBuffer;
    return this.#admitAndPost(
      input.identity,
      input.width,
      input.height,
      {
        kind: 'run',
        identity: input.identity,
        method: input.method,
        params: input.params,
        width: input.width,
        height: input.height,
        pixels: buffer,
      },
      [buffer],
      signal,
    );
  }

  /**
   * Admits one whole-layer Match Color job on the same worker and generation
   * lifecycle as {@link run}, transferring both target and reference buffers.
   */
  runMatchColor(
    input: WholeLayerMatchColorWorkerRunInput,
    signal?: AbortSignal,
  ): Promise<WholeLayerFilterWorkerOutcome> {
    const targetBuffer = input.pixels.buffer as ArrayBuffer;
    const referenceBuffer = input.referencePixels.buffer as ArrayBuffer;
    return this.#admitAndPost(
      input.identity,
      input.width,
      input.height,
      {
        kind: 'match-color',
        identity: input.identity,
        width: input.width,
        height: input.height,
        pixels: targetBuffer,
        referenceWidth: input.referenceWidth,
        referenceHeight: input.referenceHeight,
        referencePixels: referenceBuffer,
      },
      targetBuffer === referenceBuffer ? [targetBuffer] : [targetBuffer, referenceBuffer],
      signal,
    );
  }

  #admitAndPost(
    identity: WholeLayerFilterJobIdentity,
    width: number,
    height: number,
    payload: unknown,
    transfer: Transferable[],
    signal?: AbortSignal,
  ): Promise<WholeLayerFilterWorkerOutcome> {
    if (this.#pending) {
      return Promise.resolve({ kind: 'failed', reason: 'Another whole-layer operation is already running.' });
    }
    if (identity.generation !== this.#generation) {
      return Promise.resolve({ kind: 'cancelled', reason: 'The whole-layer operation was cancelled.' });
    }
    if (signal?.aborted) {
      return Promise.resolve({ kind: 'cancelled', reason: 'The whole-layer operation was cancelled.' });
    }

    let worker: Worker;
    try {
      worker = this.#worker ?? this.#createWorker();
    } catch {
      return Promise.resolve({
        kind: 'failed',
        reason: 'This browser could not start the background filter worker.',
      });
    }
    this.#worker = worker;

    return new Promise<WholeLayerFilterWorkerOutcome>((resolve) => {
      const onMessage = (event: MessageEvent): void => { this.#onMessage(event); };
      const onError = (): void => { this.#failPending('Could not apply the whole-layer operation.'); };
      const onAbort = (): void => { this.cancel('The whole-layer operation was cancelled.'); };

      const pending: PendingJob = {
        identity,
        width,
        height,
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
        this.#failPending('Could not apply the whole-layer operation.');
      }
    });
  }

  /**
   * Aborts the in-flight job, if any, and invalidates every identity minted so far.
   *
   * Safe to call when idle and safe to call twice: the generation bump is unconditional (so a job
   * admitted-but-not-yet-posted is invalidated too), and the pending job settles at most once.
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

  /** Teardown. Identical to `cancel` plus the promise that no further job will be admitted here. */
  dispose(): void {
    this.cancel('The whole-layer operation was cancelled because the editor view closed.');
  }

  #terminate(): void {
    const worker = this.#worker;
    this.#worker = null;
    if (!worker) return;
    try { worker.terminate(); } catch { /* a worker that cannot be terminated is already gone */ }
  }

  #failPending(reason: string): void {
    const pending = this.#pending;
    if (!pending || pending.settled) return;
    pending.settled = true;
    pending.detach();
    this.#pending = null;
    // A worker that errored or refused a post is not trustworthy for the next job either.
    this.#generation += 1;
    this.#terminate();
    pending.settle({ kind: 'failed', reason });
  }

  #onMessage(event: MessageEvent): void {
    const pending = this.#pending;
    if (!pending || pending.settled) return;

    const response: unknown = event.data;
    // A malformed or stale reply is not an error to report — it is a message for a job that no
    // longer exists. Drop it and keep waiting for the one this host is actually pending on.
    if (!isWorkerResponse(response)) return;
    // Deliberately redundant with `identityMatches`'s own generation arm below, and proven so:
    // mutating this line alone leaves `wholeLayerFilterWorkerHost.test.ts` green, because a
    // pending job's generation is always the current one (every path that bumps the generation
    // also settles and clears the pending job). It is kept as an explicit statement of the rule —
    // a reply from a superseded worker is not this host's business — so a later edit to
    // `identityMatches` cannot silently take the rule with it. Neutralising BOTH arms goes red.
    if (response.identity.generation !== this.#generation) return;
    if (!identityMatches(pending.identity, response.identity)) return;

    pending.settled = true;
    pending.detach();
    this.#pending = null;

    if (response.kind === 'failed') {
      pending.settle({
        kind: 'failed',
        reason: FAILURE_REASONS[response.reason] ?? 'Could not apply the whole-layer operation.',
      });
      return;
    }

    const expectedBytes = pending.width * pending.height * 4;
    if (response.width !== pending.width
      || response.height !== pending.height
      || response.pixels.byteLength !== expectedBytes) {
      pending.settle({ kind: 'failed', reason: 'Could not verify the whole-layer operation output.' });
      return;
    }

    pending.settle({
      kind: 'ok',
      width: response.width,
      height: response.height,
      data: new Uint8ClampedArray(response.pixels),
    });
  }
}
