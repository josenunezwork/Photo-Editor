import type { Homography } from '@/lib/homography';
import type { MultiLayerMergeKind } from '@/lib/multiLayerMerge';

/**
 * The message contract between `useLayerMergeActions` (main thread) and
 * `multiLayerMerge.worker.ts`.
 *
 * **Types only, deliberately.** Every declaration here is erased at build time, so importing this
 * module from the worker entry costs the worker bundle nothing. Runtime validators live on each
 * side's own boundary (`multiLayerMerge.worker.ts` and `multiLayerMergeWorkerHost.ts`).
 *
 * ── WHAT MAY CROSS, AND WHAT MAY NOT ──────────────────────────────────────────────────────────
 *
 * Crossing: a closed merge kind (`'exposure-fusion' | 'focus-stack'`), image dimensions, the
 * scalar job identity below, and the `N` fresh isolated-layer readback `ArrayBuffer`s transferred
 * zero-copy.
 *
 * NOT crossing, ever: a `Document`, a `Layer`, the Zustand store, a `Compositor`, a
 * `resourceBridge`, a review binding, or an `AbortSignal`. Cancellation and supersede terminate
 * the worker thread directly — see `multiLayerMergeWorkerHost.ts`.
 */

/**
 * Immutable scalar identity of one admitted multi-layer merge job.
 *
 * `generation` is the worker host's serial number: every cancel or supersede bumps it and
 * terminates the worker, so any reply posted microseconds before termination is dropped on
 * arrival and an A→B→A document switch cannot revive a stale reply.
 */
export interface MultiLayerMergeJobIdentity {
  readonly requestId: number;
  readonly generation: number;
  readonly documentId: string;
  readonly revision: number;
}

export interface AlignedLayerOutcome {
  readonly layerIndex: number;
  readonly aligned: boolean;
  readonly forwardH: Homography;
  readonly isIdentity: boolean;
}

export interface MultiLayerMergeWorkerRequest {
  readonly kind: MultiLayerMergeKind | 'align' | 'realign' | 'exposure-preview-align';
  readonly identity: MultiLayerMergeJobIdentity;
  readonly width: number;
  readonly height: number;
  readonly align?: boolean;
  /** Optional tone-recovery strength (`0..1`) for Exposure Fusion. */
  readonly strength?: number;
  /** Optional display names matching `inputs` so left-out shots can be named in notices. */
  readonly layerNames?: readonly string[];
  readonly referenceIndex?: number;
  readonly skipIndices?: readonly number[];
  /** `N` fresh isolated-layer RGBA readback buffers (`width * height * 4` bytes each), transferred. */
  readonly inputs: readonly ArrayBuffer[];
}

export interface MultiLayerMergeWorkerProgress {
  readonly kind: 'progress';
  readonly identity: MultiLayerMergeJobIdentity;
  readonly fraction: number;
  readonly step: string;
}

export interface MultiLayerMergeWorkerAlignSuccess {
  readonly kind: 'aligned';
  readonly identity: MultiLayerMergeJobIdentity;
  readonly alignments: readonly AlignedLayerOutcome[];
}

export interface MultiLayerMergeWorkerExposurePreviewAligned {
  readonly kind: 'exposure-preview-aligned';
  readonly identity: MultiLayerMergeJobIdentity;
  readonly width: number;
  readonly height: number;
  readonly referenceIndex: number;
  readonly keptCount: number;
  /** Aligned preview RGBA buffers (`width * height * 4` bytes each), transferred zero-copy. */
  readonly frames: readonly ArrayBuffer[];
  readonly notice?: string;
}

export interface MultiLayerMergeWorkerSuccess {
  readonly kind: 'ok';
  readonly identity: MultiLayerMergeJobIdentity;
  readonly width: number;
  readonly height: number;
  /** Merged RGBA output buffer (`width * height * 4` bytes), transferred back zero-copy. */
  readonly pixels: ArrayBuffer;
  /** Optional plain-language note (e.g., where all shots differed in Take People Away). */
  readonly notice?: string;
  /** Number of source shots actually combined when stray shots were excluded. */
  readonly keptCount?: number;
}

export type MultiLayerMergeWorkerFailureReason =
  | 'unknown-operation'
  | 'bad-request'
  | 'kernel-threw'
  | 'bad-output';

export interface MultiLayerMergeWorkerFailure {
  readonly kind: 'failed';
  readonly identity: MultiLayerMergeJobIdentity;
  /** Closed, non-reflected reason string. Never an exception message or a stack. */
  readonly reason: MultiLayerMergeWorkerFailureReason;
}

export type MultiLayerMergeWorkerResponse =
  | MultiLayerMergeWorkerProgress
  | MultiLayerMergeWorkerAlignSuccess
  | MultiLayerMergeWorkerExposurePreviewAligned
  | MultiLayerMergeWorkerSuccess
  | MultiLayerMergeWorkerFailure;
