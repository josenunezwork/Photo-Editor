import type { Homography } from '@/lib/homography';

/**
 * Types-only worker contract between `LineUpPhotosDialog` (main thread) and `alignPhotos.worker.ts`.
 * No DOM, Document, or store references ever cross this boundary.
 */

export interface AlignPhotosWorkerAlignRequest {
  readonly kind: 'align';
  readonly requestId: number;
  readonly width: number;
  readonly height: number;
  readonly referenceIndex: number;
  /** Optional layer indices to skip aligning (e.g. locked layers). */
  readonly skipIndices?: readonly number[];
  /** Isolated document-space RGBA readbacks (`width * height * 4` bytes each), transferred zero-copy. */
  readonly layers: readonly ArrayBuffer[];
}

export interface AlignPhotosWorkerRealignRequest {
  readonly kind: 'realign';
  readonly requestId: number;
  readonly referenceIndex: number;
  readonly skipIndices?: readonly number[];
}

export type AlignPhotosWorkerRequest =
  | AlignPhotosWorkerAlignRequest
  | AlignPhotosWorkerRealignRequest;

export interface AlignPhotosWorkerProgress {
  readonly kind: 'progress';
  readonly requestId: number;
  readonly fraction: number;
  readonly step: string;
}

export interface AlignedLayerOutcome {
  readonly layerIndex: number;
  readonly aligned: boolean;
  readonly forwardH: Homography;
  readonly backwardH: Homography;
  readonly inlierCount: number;
  readonly overlapFraction: number;
  readonly overlapZncc: number;
  readonly edgeAgreement: number;
  readonly isIdentity: boolean;
  readonly reason: 'ok' | 'too-little-overlap' | 'not-same-place' | 'too-few-features';
}

export interface AlignPhotosWorkerSuccess {
  readonly kind: 'ok';
  readonly requestId: number;
  readonly referenceIndex: number;
  readonly alignments: readonly AlignedLayerOutcome[];
}

export interface AlignPhotosWorkerFailure {
  readonly kind: 'failed';
  readonly requestId: number;
  readonly reason: string;
}

export type AlignPhotosWorkerResponse =
  | AlignPhotosWorkerProgress
  | AlignPhotosWorkerSuccess
  | AlignPhotosWorkerFailure;
