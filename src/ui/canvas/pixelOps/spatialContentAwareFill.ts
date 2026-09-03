import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import type { ReadbackPixels } from '@/engine/Compositor';

/**
 * Reviewed masks are intentionally bounded before they reach the PatchMatch
 * path. The fill itself is downscaled, but converting an unbounded document
 * mask would still monopolize the UI thread.
 */
export const SPATIAL_CONTENT_AWARE_FILL_MAX_MASK_PIXELS = 16_777_216;
export const SPATIAL_CONTENT_AWARE_FILL_MAX_COVERAGE = 0.5;

export interface SpatialContentAwareFillRequest {
  /** Caller-owned reviewed document-space alpha coverage. Copied before yielding. */
  alpha8: Uint8Array;
  width: number;
  height: number;
  expectedDocumentId: string;
  expectedDocumentRevision: number;
  activeRasterLayerId: string;
  /** Disposable document/branch authority supplied by CanvasActions. */
  lease: SpatialContentAwareFillLease;
}

export interface SpatialContentAwareFillLease {
  documentId: string;
  /** Throws when the enclosing transient document or reverted branch has ended. */
  assertActive: () => void;
}

/** Source-document raster sessions must finish before a transient document replaces their resources. */
export function sourceRasterEditSessionBlocksTransientDocument(
  stroke: { layerId: string } | null,
  clone: { layerId: string } | null,
  liquify: { layerId: string } | null,
): boolean {
  return stroke !== null || clone !== null || liquify !== null;
}

/** Source snapshots/drafts must not survive a transient-document tab switch. */
export function sourceDocumentDraftBlocksTransientDocument(input: {
  effectDraft: boolean;
  move: boolean;
  opacityDraft: boolean;
  transform: boolean;
}): boolean {
  return input.move || input.transform || input.opacityDraft || input.effectDraft;
}

/** Never dispose the live session unless it is provably the transient document. */
export function liveSessionIsTransientDocument(
  liveDocumentId: string | null | undefined,
  transientDocumentId: string,
): boolean {
  return liveDocumentId === transientDocumentId;
}

export interface SpatialContentAwareFillTarget {
  documentId: string;
  revision: number;
  activeRasterLayerId: string | null;
  width: number;
  height: number;
}

export interface SpatialContentAwareFillRequestSnapshot {
  alpha8: Uint8Array;
  width: number;
  height: number;
  expectedDocumentId: string;
  expectedDocumentRevision: number;
  activeRasterLayerId: string;
  lease: SpatialContentAwareFillLease;
}

export type SpatialContentAwareFillMaskResult =
  | { ok: true; selection: Selection; coverage: number; selectedPixels: number }
  | { ok: false; reason: string };

export type SpatialContentAwareFillRequestSnapshotResult =
  | { ok: true; snapshot: SpatialContentAwareFillRequestSnapshot }
  | { ok: false; reason: string };

/** Revalidates the document/layer fence at the point a raster mutation begins. */
export function spatialContentAwareFillMutationIsAllowed(
  request: Pick<SpatialContentAwareFillRequest, 'expectedDocumentId' | 'expectedDocumentRevision' | 'activeRasterLayerId' | 'lease'>,
  target: SpatialContentAwareFillTarget,
  rasterEditInProgress: boolean,
  authorizedLease: SpatialContentAwareFillLease | null,
): boolean {
  return !rasterEditInProgress
    && request.expectedDocumentId === target.documentId
    && request.expectedDocumentRevision === target.revision
    && request.activeRasterLayerId === target.activeRasterLayerId
    && request.lease === authorizedLease
    && request.lease.documentId === target.documentId;
}

type RequestValues = {
  alpha8: unknown;
  width: unknown;
  height: unknown;
  expectedDocumentId: unknown;
  expectedDocumentRevision: unknown;
  activeRasterLayerId: unknown;
  lease: unknown;
};

function requestValues(value: unknown): RequestValues | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  if (Object.getOwnPropertySymbols(value).length > 0) return null;
  const expected = ['alpha8', 'width', 'height', 'expectedDocumentId', 'expectedDocumentRevision', 'activeRasterLayerId', 'lease'];
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Object.keys(descriptors).length !== expected.length || expected.some((key) => !(key in descriptors))) return null;
  const values: Partial<RequestValues> = {};
  for (const key of expected) {
    const descriptor = descriptors[key];
    if (!descriptor || !('value' in descriptor) || descriptor.get || descriptor.set) return null;
    values[key as keyof RequestValues] = descriptor.value;
  }
  return values as RequestValues;
}

const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
const typedArrayLength = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'length')?.get;
const typedArrayByteLength = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteLength')?.get;

/**
 * Uses intrinsic typed-array checks/getters only. ArrayBuffer.isView rejects a
 * Proxy without invoking its traps, and this avoids enumerating one descriptor
 * per pixel on large reviewed masks.
 */
function copyOrdinaryUint8Array(value: unknown, expectedLength: number): Uint8Array | null {
  if (!ArrayBuffer.isView(value) || Object.getPrototypeOf(value) !== Uint8Array.prototype || !typedArrayLength || !typedArrayByteLength) {
    return null;
  }
  const length = typedArrayLength.call(value);
  const byteLength = typedArrayByteLength.call(value);
  if (length !== expectedLength || byteLength !== expectedLength) return null;
  try {
    return Uint8Array.prototype.slice.call(value, 0);
  } catch {
    return null;
  }
}

/**
 * Takes ownership of the request's primitive fields and alpha bytes before an
 * async adapter has a chance to yield. This is deliberately not a live editor
 * selection: the resulting selection is used only by the fill operation.
 */
export function snapshotSpatialContentAwareFillRequest(
  request: unknown,
  target: SpatialContentAwareFillTarget,
  authorizedLease: SpatialContentAwareFillLease | null,
): SpatialContentAwareFillRequestSnapshotResult {
  const values = requestValues(request);
  if (!values) {
    return { ok: false, reason: 'The reviewed fill request is invalid.' };
  }
  if (
    !validDimension(target.width)
    || !validDimension(target.height)
    || !Number.isSafeInteger(target.revision)
    || !target.documentId
    || !target.activeRasterLayerId
    || !authorizedLease
    || !Object.isFrozen(authorizedLease)
  ) {
    return { ok: false, reason: 'The active fill target is invalid.' };
  }
  if (
    typeof values.expectedDocumentId !== 'string'
    || typeof values.expectedDocumentRevision !== 'number'
    || typeof values.activeRasterLayerId !== 'string'
    || !Number.isSafeInteger(values.expectedDocumentRevision)
    || values.lease !== authorizedLease
    || !spatialContentAwareFillMutationIsAllowed({
      expectedDocumentId: values.expectedDocumentId,
      expectedDocumentRevision: values.expectedDocumentRevision,
      activeRasterLayerId: values.activeRasterLayerId,
      lease: authorizedLease,
    }, target, false, authorizedLease)
  ) {
    return { ok: false, reason: 'The active document or layer changed before Content-Aware Fill could run.' };
  }
  if (!validDimension(values.width) || !validDimension(values.height)) {
    return { ok: false, reason: 'The reviewed mask dimensions are invalid.' };
  }
  if (values.width !== target.width || values.height !== target.height) {
    return { ok: false, reason: 'The reviewed mask dimensions do not match the active document.' };
  }
  const pixelCount = values.width * values.height;
  if (!Number.isSafeInteger(pixelCount) || pixelCount > SPATIAL_CONTENT_AWARE_FILL_MAX_MASK_PIXELS) {
    return { ok: false, reason: 'The reviewed mask is too large for Content-Aware Fill.' };
  }
  const alpha8 = copyOrdinaryUint8Array(values.alpha8, pixelCount);
  if (!alpha8) {
    return { ok: false, reason: 'The reviewed mask byte length does not match its dimensions.' };
  }

  // All untrusted shape, target, and byte-limit checks precede this copy.
  return { ok: true, snapshot: {
    alpha8,
    width: values.width,
    height: values.height,
    expectedDocumentId: values.expectedDocumentId,
    expectedDocumentRevision: values.expectedDocumentRevision,
    activeRasterLayerId: values.activeRasterLayerId,
    lease: authorizedLease,
  } };
}

function validDimension(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** Converts a reviewed alpha8 mask into an ephemeral document-sized Selection. */
export function selectionFromSpatialContentAwareFillMask(
  request: SpatialContentAwareFillRequestSnapshot,
  documentWidth: number,
  documentHeight: number,
): SpatialContentAwareFillMaskResult {
  const pixelCount = request.width * request.height;
  // snapshotSpatialContentAwareFillRequest has already verified these bounds
  // before copying alpha8; retain a defensive check for direct pure callers.
  if (!validDimension(request.width) || !validDimension(request.height)
    || !validDimension(documentWidth) || !validDimension(documentHeight)
    || request.width !== documentWidth || request.height !== documentHeight
    || !Number.isSafeInteger(pixelCount) || pixelCount > SPATIAL_CONTENT_AWARE_FILL_MAX_MASK_PIXELS
    || request.alpha8.length !== pixelCount || request.alpha8.byteLength !== pixelCount) {
    return { ok: false, reason: 'The reviewed mask is invalid for the active document.' };
  }

  const data = new Float32Array(pixelCount);
  let selectedPixels = 0;
  for (let index = 0; index < pixelCount; index += 1) {
    const coverage = (request.alpha8[index] ?? 0) / 255;
    data[index] = coverage;
    // fillSelectionRegion treats > 0.5 as a hole, so validate the same edge.
    if (coverage > 0.5) {
      selectedPixels += 1;
    }
  }

  if (selectedPixels === 0) {
    return { ok: false, reason: 'The reviewed mask does not contain any fill pixels.' };
  }
  if (selectedPixels === pixelCount) {
    return { ok: false, reason: 'The reviewed mask covers the entire document.' };
  }

  const coverage = selectedPixels / pixelCount;
  if (coverage > SPATIAL_CONTENT_AWARE_FILL_MAX_COVERAGE) {
    return { ok: false, reason: 'The reviewed mask covers too much of the document.' };
  }

  return {
    ok: true,
    coverage,
    selectedPixels,
    selection: createSelectionFromNormalizedMask(request.width, request.height, data),
  };
}

export interface SpatialContentAwareFillResourceTransaction {
  backupId: string;
  finalId: string;
  layerId: string;
  /** Exact pre-upload pixels used to prove a rollback restored every byte. */
  original: ReadbackPixels;
  copyLayer: (sourceId: string, targetId: string) => boolean;
  upload: () => void;
  /** Reads the active raster after a rollback without relying on restore's boolean. */
  readback: () => ReadbackPixels | null;
  restoreLayer: (sourceId: string, targetId: string) => boolean;
  disposeBackup: (backupId: string) => void;
  commit: () => void;
}

export class SpatialContentAwareFillIntegrityError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause: unknown) {
    super(message);
    this.name = 'SpatialContentAwareFillIntegrityError';
    this.cause = cause;
  }
}

/** A successful restore must reproduce the original raster's dimensions and bytes exactly. */
export function contentAwareFillReadbackMatches(original: ReadbackPixels, actual: ReadbackPixels | null): boolean {
  if (!actual || actual.width !== original.width || actual.height !== original.height || actual.data.length !== original.data.length) {
    return false;
  }
  for (let index = 0; index < original.data.length; index += 1) {
    if (actual.data[index] !== original.data[index]) return false;
  }
  return true;
}

/**
 * Makes the GPU mutation atomic from the adapter's point of view: if final
 * snapshot or history installation fails after an upload attempt, restore the
 * pre-upload pixels, prove their exact readback, and free every temporary
 * resource that did not reach history.
 */
export function commitSpatialContentAwareFillResourceTransaction(
  transaction: SpatialContentAwareFillResourceTransaction,
): void {
  let backupAttempted = false;
  let finalAttempted = false;
  let uploadAttempted = false;

  try {
    backupAttempted = true;
    if (!transaction.copyLayer(transaction.layerId, transaction.backupId)) {
      throw new Error('Could not create a verified pre-fill backup.');
    }
    uploadAttempted = true;
    transaction.upload();
    finalAttempted = true;
    if (!transaction.copyLayer(transaction.layerId, transaction.finalId)) {
      throw new Error('Could not create a verified post-fill snapshot.');
    }
    transaction.commit();
  } catch (error) {
    let rollbackConfirmed = !uploadAttempted;
    if (uploadAttempted) {
      try {
        rollbackConfirmed = transaction.restoreLayer(transaction.backupId, transaction.layerId)
          && contentAwareFillReadbackMatches(transaction.original, transaction.readback());
      } catch {
        rollbackConfirmed = false;
      }
    }
    if (finalAttempted) {
      try { transaction.disposeBackup(transaction.finalId); } catch { /* best-effort cleanup */ }
    }
    if (backupAttempted) {
      try { transaction.disposeBackup(transaction.backupId); } catch { /* best-effort cleanup */ }
    }
    if (!rollbackConfirmed) {
      throw new SpatialContentAwareFillIntegrityError(
        'Content-Aware Fill could not confirm rollback after a partial pixel mutation.',
        error,
      );
    }
    throw error;
  }
}
