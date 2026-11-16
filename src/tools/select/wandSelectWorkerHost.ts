import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { attachSelectionBlockSummary } from '@/model/selectionBlockSummary';

import type { PixelBuffer } from './fuzzy';
import type {
  WandSelectJobIdentity,
  WandSelectWorkerOperation,
  WandSelectWorkerResponse,
  WandSelectWorkerTimings,
} from './wandSelectWorkerProtocol';

export interface WandSelectWorkerRunInput {
  readonly identity: WandSelectJobIdentity;
  readonly sourceKey: string;
  readonly sourcePixels: PixelBuffer;
  readonly expectedWidth: number;
  readonly expectedHeight: number;
  readonly operation: WandSelectWorkerOperation;
}

export type WandSelectWorkerOutcome =
  | {
      readonly kind: 'ok';
      readonly selection: Selection;
      readonly timings: WandSelectWorkerTimings;
      readonly uploadedSourceBytes: number;
    }
  | { readonly kind: 'cancelled'; readonly reason: string }
  | { readonly kind: 'failed'; readonly reason: string };

export type WandSelectWorkerFactory = () => Worker;

interface PendingWandJob {
  readonly identity: WandSelectJobIdentity;
  readonly expectedWidth: number;
  readonly expectedHeight: number;
  readonly uploadedSourceBytes: number;
  readonly settle: (outcome: WandSelectWorkerOutcome) => void;
  readonly detach: () => void;
  settled: boolean;
}

function identityMatches(
  expected: WandSelectJobIdentity,
  actual: WandSelectJobIdentity,
): boolean {
  return actual.requestId === expected.requestId
    && actual.generation === expected.generation
    && actual.documentId === expected.documentId
    && actual.revision === expected.revision;
}

function isWorkerResponse(value: unknown): value is WandSelectWorkerResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<WandSelectWorkerResponse>;
  const identity = candidate.identity as Partial<WandSelectJobIdentity> | undefined;
  if (typeof identity !== 'object' || identity === null) return false;
  if (typeof identity.requestId !== 'number' || typeof identity.generation !== 'number') return false;
  if (typeof identity.documentId !== 'string' || typeof identity.revision !== 'number') return false;
  if (candidate.kind === 'failed') return typeof candidate.reason === 'string';
  if (candidate.kind !== 'ok') return false;
  const ok = candidate as Partial<Extract<WandSelectWorkerResponse, { kind: 'ok' }>>;
  return Number.isInteger(ok.width)
    && Number.isInteger(ok.height)
    && typeof ok.feather === 'number'
    && ok.maskBuffer instanceof ArrayBuffer;
}

/**
 * Coordinates the off-main-thread selection worker for Magic Wand and Color Range.
 *
 * Retains one live `sourceKey` buffer inside the worker so consecutive clicks,
 * Shift-adds, and Color Range slider adjustments over the same witnessed source
 * send only parameters across `postMessage`. Cancelling an occupied worker
 * terminates the thread immediately so `Escape` never waits for an in-flight
 * 50 MP flood fill to finish.
 */
export class WandSelectWorkerHost {
  readonly #createWorker: WandSelectWorkerFactory;

  #worker: Worker | null = null;

  #uploadedSourceKey: string | null = null;

  #generation = 0;

  #requestId = 0;

  #pending: PendingWandJob | null = null;

  constructor(createWorker: WandSelectWorkerFactory) {
    this.#createWorker = createWorker;
  }

  get generation(): number {
    return this.#generation;
  }

  get busy(): boolean {
    return this.#pending !== null;
  }

  get uploadedSourceKey(): string | null {
    return this.#uploadedSourceKey;
  }

  nextIdentity(documentId: string, revision: number): WandSelectJobIdentity {
    this.#requestId += 1;
    return {
      requestId: this.#requestId,
      generation: this.#generation,
      documentId,
      revision,
    };
  }

  run(
    input: WandSelectWorkerRunInput,
    signal?: AbortSignal,
  ): Promise<WandSelectWorkerOutcome> {
    if (this.#pending) {
      this.cancel('Superseded by a newer selection request.');
    }
    if (input.identity.generation !== this.#generation) {
      return Promise.resolve({ kind: 'cancelled', reason: 'The selection was cancelled.' });
    }
    if (signal?.aborted) {
      return Promise.resolve({ kind: 'cancelled', reason: 'The selection was cancelled.' });
    }

    let worker: Worker;
    try {
      worker = this.#worker ?? this.#createWorker();
    } catch {
      return Promise.resolve({
        kind: 'failed',
        reason: 'Could not start the selection worker.',
      });
    }
    this.#worker = worker;

    const needsUpload = this.#uploadedSourceKey !== input.sourceKey;
    let uploadBuffer: ArrayBuffer | null = null;
    if (needsUpload) {
      const copy = new Uint8Array(input.sourcePixels.data.length);
      copy.set(input.sourcePixels.data);
      uploadBuffer = copy.buffer;
    }

    return new Promise<WandSelectWorkerOutcome>((resolve) => {
      const onMessage = (event: MessageEvent): void => { this.#onMessage(event); };
      const onError = (): void => { this.#failPending('Could not compute the selection.'); };
      const onAbort = (): void => { this.cancel('The selection was cancelled.'); };

      const pending: PendingWandJob = {
        identity: input.identity,
        expectedWidth: input.expectedWidth,
        expectedHeight: input.expectedHeight,
        uploadedSourceBytes: uploadBuffer ? uploadBuffer.byteLength : 0,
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
        if (uploadBuffer) {
          worker.postMessage({
            kind: 'run',
            identity: input.identity,
            sourceKey: input.sourceKey,
            uploadSource: {
              sourceKey: input.sourceKey,
              width: input.sourcePixels.width,
              height: input.sourcePixels.height,
              pixels: uploadBuffer,
            },
            operation: input.operation,
          }, [uploadBuffer]);
          this.#uploadedSourceKey = input.sourceKey;
        } else {
          worker.postMessage({
            kind: 'run',
            identity: input.identity,
            sourceKey: input.sourceKey,
            uploadSource: null,
            operation: input.operation,
          });
        }
      } catch {
        this.#failPending('Could not compute the selection.');
      }
    });
  }

  cancel(reason: string): void {
    this.#generation += 1;
    const pending = this.#pending;
    if (pending) {
      // Only destroy the worker thread when a synchronous kernel is actually
      // occupying it; an idle worker keeps its uploaded source buffer warm.
      this.#terminate();
    }
    if (pending && !pending.settled) {
      pending.settled = true;
      pending.detach();
      this.#pending = null;
      pending.settle({ kind: 'cancelled', reason });
    }
    this.#pending = null;
  }

  dispose(): void {
    this.#generation += 1;
    const pending = this.#pending;
    this.#terminate();
    if (pending && !pending.settled) {
      pending.settled = true;
      pending.detach();
      this.#pending = null;
      pending.settle({
        kind: 'cancelled',
        reason: 'The selection was cancelled because the editor view closed.',
      });
    }
    this.#pending = null;
  }

  #terminate(): void {
    const worker = this.#worker;
    this.#worker = null;
    this.#uploadedSourceKey = null;
    if (!worker) return;
    try { worker.terminate(); } catch { /* already terminated */ }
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
    if (response.identity.generation !== this.#generation) return;
    if (!identityMatches(pending.identity, response.identity)) return;

    pending.settled = true;
    pending.detach();
    this.#pending = null;

    if (response.kind === 'failed') {
      if (response.reason === 'missing-source') {
        this.#uploadedSourceKey = null;
      }
      pending.settle({
        kind: 'failed',
        reason: 'Could not compute the selection.',
      });
      return;
    }

    const expectedFloats = pending.expectedWidth * pending.expectedHeight;
    if (
      response.width !== pending.expectedWidth
      || response.height !== pending.expectedHeight
      || response.maskBuffer.byteLength !== expectedFloats * 4
    ) {
      pending.settle({
        kind: 'failed',
        reason: 'Could not verify the selection output.',
      });
      return;
    }

    const selection = createSelectionFromNormalizedMask(
      response.width,
      response.height,
      new Float32Array(response.maskBuffer),
      response.feather,
      response.bounds ? { ...response.bounds } : null,
    );

    if (response.blockSummary) {
      const expectedBlocks = response.blockSummary.cols * response.blockSummary.rows;
      if (response.blockSummary.statesBuffer.byteLength === expectedBlocks) {
        attachSelectionBlockSummary(selection, {
          width: response.width,
          height: response.height,
          cols: response.blockSummary.cols,
          rows: response.blockSummary.rows,
          states: new Uint8Array(response.blockSummary.statesBuffer),
        });
      }
    }

    pending.settle({
      kind: 'ok',
      selection,
      timings: response.timings,
      uploadedSourceBytes: pending.uploadedSourceBytes,
    });
  }
}
