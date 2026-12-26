/**
 * Dedicated lazy Web Worker for `Layer ▸ Line Up Photos`.
 *
 * Pure computation only: extracts multi-scale outline-first RootSIFT features on working copies,
 * votes the projective plane via PROSAC/RANSAC (with unsigned-outline fallback for old-vs-new photos),
 * and refines each moving layer to sub-pixel (< 0.1 px) accuracy on native full-resolution patches.
 * Cancellation terminates the worker directly from `alignPhotosWorkerClient.ts`.
 */

import type {
  AlignedLayerOutcome,
  AlignPhotosWorkerAlignRequest,
  AlignPhotosWorkerRealignRequest,
  AlignPhotosWorkerResponse,
} from './alignPhotosProtocol';
import {
  alignPreparedPair,
  IDENTITY_HOMOGRAPHY,
  prepareAlignPhoto,
  type PreparedAlignPhoto,
} from './subpixelHomography';

interface WorkerScope {
  addEventListener: (type: 'message', listener: (event: MessageEvent) => void) => void;
  postMessage: (message: AlignPhotosWorkerResponse, transfer?: Transferable[]) => void;
}

const scope = globalThis as unknown as WorkerScope;

/** Cached prepared photos for the active dialog session so switching Keep still needs zero re-copy. */
let cachedPrepared: readonly PreparedAlignPhoto[] | null = null;

function isValidAlignRequest(value: unknown): value is AlignPhotosWorkerAlignRequest {
  if (typeof value !== 'object' || value === null) return false;
  const req = value as Partial<AlignPhotosWorkerAlignRequest>;
  if (
    req.kind !== 'align'
    || typeof req.requestId !== 'number'
    || !Number.isInteger(req.width) || (req.width ?? 0) <= 0
    || !Number.isInteger(req.height) || (req.height ?? 0) <= 0
    || !Number.isInteger(req.referenceIndex)
    || !Array.isArray(req.layers)
    || req.layers.length < 2
    || req.layers.length > 8
  ) {
    return false;
  }
  const refIdx = req.referenceIndex!;
  if (refIdx < 0 || refIdx >= req.layers.length) return false;
  const expected = req.width! * req.height! * 4;
  return req.layers.every((buf): buf is ArrayBuffer => buf instanceof ArrayBuffer && buf.byteLength === expected);
}

function isValidRealignRequest(value: unknown): value is AlignPhotosWorkerRealignRequest {
  if (typeof value !== 'object' || value === null) return false;
  const req = value as Partial<AlignPhotosWorkerRealignRequest>;
  return req.kind === 'realign'
    && typeof req.requestId === 'number'
    && Number.isInteger(req.referenceIndex)
    && cachedPrepared !== null
    && (req.referenceIndex ?? -1) >= 0
    && (req.referenceIndex ?? -1) < cachedPrepared.length;
}

function alignAgainstReference(
  prepared: readonly PreparedAlignPhoto[],
  referenceIndex: number,
  skipIndices: readonly number[] | undefined,
  postProgress: (fraction: number, step: string) => void,
  progressStart: number,
): AlignedLayerOutcome[] {
  const skipSet = new Set(skipIndices ?? []);
  const refPrepared = prepared[referenceIndex]!;
  const alignments: AlignedLayerOutcome[] = [];

  for (let i = 0; i < prepared.length; i += 1) {
    if (i === referenceIndex || skipSet.has(i)) {
      alignments.push({
        layerIndex: i,
        aligned: i === referenceIndex,
        forwardH: IDENTITY_HOMOGRAPHY,
        backwardH: IDENTITY_HOMOGRAPHY,
        inlierCount: i === referenceIndex ? refPrepared.features.keypoints.length : 0,
        overlapFraction: i === referenceIndex ? 1 : 0,
        overlapZncc: i === referenceIndex ? 1 : 0,
        edgeAgreement: i === referenceIndex ? 1 : 0,
        isIdentity: true,
        reason: 'ok',
      });
      continue;
    }

    const span = 0.94 - progressStart;
    postProgress(progressStart + (span * i) / prepared.length, 'Refining alignment…');
    const res = alignPreparedPair(refPrepared, prepared[i]!, { minOverlap: 0.15, refineSubpixel: true });
    alignments.push({
      layerIndex: i,
      aligned: res.aligned,
      forwardH: res.forwardH,
      backwardH: res.backwardH,
      inlierCount: res.inlierCount,
      overlapFraction: res.overlapFraction,
      overlapZncc: res.overlapZncc,
      edgeAgreement: res.edgeAgreement,
      isIdentity: res.isIdentity,
      reason: res.reason,
    });
  }

  return alignments;
}

scope.addEventListener('message', (event: MessageEvent) => {
  const raw: unknown = event.data;

  if (isValidRealignRequest(raw)) {
    const { requestId, referenceIndex, skipIndices } = raw;
    const postProgress = (fraction: number, step: string): void => {
      scope.postMessage({ kind: 'progress', requestId, fraction, step });
    };
    try {
      const alignments = alignAgainstReference(cachedPrepared!, referenceIndex, skipIndices, postProgress, 0.12);
      postProgress(1, 'Done');
      scope.postMessage({ kind: 'ok', requestId, referenceIndex, alignments });
    } catch {
      scope.postMessage({ kind: 'failed', requestId, reason: 'Could not align these photos.' });
    }
    return;
  }

  if (!isValidAlignRequest(raw)) return;

  const { requestId, width, height, referenceIndex, skipIndices, layers } = raw;
  const postProgress = (fraction: number, step: string): void => {
    scope.postMessage({ kind: 'progress', requestId, fraction, step });
  };

  try {
    const images = layers.map((buf) => ({
      width,
      height,
      data: new Uint8ClampedArray(buf),
    }));

    postProgress(0.08, 'Finding shared points…');
    const prepared = images.map((img, i) => {
      postProgress(0.08 + (0.38 * i) / images.length, 'Finding shared points…');
      return prepareAlignPhoto(img, 900, 800);
    });
    cachedPrepared = prepared;

    const alignments = alignAgainstReference(prepared, referenceIndex, skipIndices, postProgress, 0.46);
    postProgress(1, 'Done');
    scope.postMessage({ kind: 'ok', requestId, referenceIndex, alignments });
  } catch {
    scope.postMessage({ kind: 'failed', requestId, reason: 'Could not align these photos.' });
  }
});
