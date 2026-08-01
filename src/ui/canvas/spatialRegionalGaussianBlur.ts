import type { ReadbackPixels } from '@/engine/Compositor';
import { sourceToDocumentPoint } from '@/lib/layerTransform';
import type { Layer } from '@/model/Layer';
import type {
  SpatialContentAwareFillLease,
  SpatialContentAwareFillRequest,
  SpatialContentAwareFillRequestSnapshot,
} from './spatialContentAwareFill';
import type { ApprovedMaskCapabilityContextV1, ApprovedMaskCapabilityContextV2, ApprovedMaskHashV1 } from '@/lib/automation/spatial/approvedMaskAuthority';

/** Fixed contract limit, checked before the GPU path allocates a reviewed mask. */
export const SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS = 8_388_608;

/** Metadata-only fence: invoke this before any source readback or GPU allocation. */
export function regionalGaussianBlurSourceFitsBound(width: unknown, height: unknown): boolean {
  return typeof width === 'number' && typeof height === 'number'
    && Number.isSafeInteger(width) && Number.isSafeInteger(height)
    && width > 0 && height > 0
    && width * height <= SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS;
}

/** Optional private capability for the post-review native blur transaction.
 * Its opaque capability is verified only by the Canvas boundary. */
export interface SpatialRegionalGaussianBlurApprovedAuthorityV1 {
  capability: object;
  context: Omit<ApprovedMaskCapabilityContextV1, 'alpha8' | 'width' | 'height' | 'family' | 'stdDev' | 'hashMask'>;
  hashMask: ApprovedMaskHashV1;
}
/** Private V2 envelope. Its polarity is derived only by opaque capability consumption. */
export interface SpatialRegionalGaussianBlurApprovedAuthorityV2 {
  capability: object;
  context: Omit<ApprovedMaskCapabilityContextV2, 'alpha8' | 'width' | 'height' | 'family' | 'stdDev' | 'hashMask'>;
  hashMask: ApprovedMaskHashV1;
}
export type SpatialRegionalGaussianBlurApprovedAuthority = SpatialRegionalGaussianBlurApprovedAuthorityV1 | SpatialRegionalGaussianBlurApprovedAuthorityV2;
export interface SpatialRegionalGaussianBlurRequest extends SpatialContentAwareFillRequest {
  approvedMaskAuthority?: SpatialRegionalGaussianBlurApprovedAuthority;
}
/** Closed approved-execution variant. Preview callers must use the legacy request. */
export interface SpatialRegionalGaussianBlurApprovedRequest extends SpatialContentAwareFillRequest {
  approvedMaskAuthority: SpatialRegionalGaussianBlurApprovedAuthority;
}
const APPROVED_REQUEST_KEYS = ['alpha8', 'width', 'height', 'expectedDocumentId', 'expectedDocumentRevision', 'activeRasterLayerId', 'lease', 'approvedMaskAuthority'] as const;
const V1_CONTEXT_KEYS = ['project', 'document', 'generation', 'revision', 'targetDigest', 'sourceDigest', 'projectDigest', 'documentDigest', 'intentFingerprint', 'proposalFingerprint', 'observationFingerprint', 'treatmentPolicyFingerprint', 'previewDigest'] as const;
const V2_CONTEXT_KEYS = ['project', 'document', 'generation', 'revision', 'targetDigest', 'sourceDigest', 'previewDigest', 'acceptedProvenanceDigest'] as const;

function exactValues(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) || Object.getOwnPropertySymbols(value).length !== 0) return null;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (Object.keys(descriptors).length !== keys.length || keys.some((key) => !Object.prototype.hasOwnProperty.call(descriptors, key))) return null;
    const result = Object.create(null) as Record<string, unknown>;
    for (const key of keys) { const descriptor = descriptors[key]; if (!descriptor || !('value' in descriptor) || descriptor.get || descriptor.set || !descriptor.enumerable) return null; result[key] = descriptor.value; }
    return result;
  } catch { return null; }
}
function validDigest(value: unknown): value is string { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value); }
function validIdentity(value: unknown): value is object { return value !== null && typeof value === 'object'; }
function detachedApprovedAuthority(value: unknown): SpatialRegionalGaussianBlurApprovedAuthority | null {
  const envelope = exactValues(value, ['capability', 'context', 'hashMask']);
  if (!envelope || !validIdentity(envelope.capability) || typeof envelope.hashMask !== 'function') return null;
  const context = exactValues(envelope.context, V2_CONTEXT_KEYS) ?? exactValues(envelope.context, V1_CONTEXT_KEYS);
  if (!context || !validIdentity(context.project) || !validIdentity(context.document) || typeof context.generation !== 'number' || typeof context.revision !== 'number' || !Number.isSafeInteger(context.generation) || !Number.isSafeInteger(context.revision) || context.generation < 0 || context.revision < 0 || !validDigest(context.targetDigest) || !validDigest(context.sourceDigest) || !validDigest(context.previewDigest)) return null;
  const isV2 = Object.prototype.hasOwnProperty.call(context, 'acceptedProvenanceDigest');
  if (isV2 ? !validDigest(context.acceptedProvenanceDigest) : !['projectDigest', 'documentDigest', 'intentFingerprint', 'proposalFingerprint', 'observationFingerprint', 'treatmentPolicyFingerprint'].every((key) => validDigest(context[key]))) return null;
  return Object.freeze({ capability: envelope.capability, hashMask: envelope.hashMask as ApprovedMaskHashV1, context: Object.freeze(context) }) as SpatialRegionalGaussianBlurApprovedAuthority;
}

/** Detaches the only public approved-execution envelope without invoking getters. */
export function parseSpatialRegionalGaussianBlurApprovedRequest(value: unknown): { request: SpatialContentAwareFillRequest; approvedMaskAuthority: SpatialRegionalGaussianBlurApprovedAuthority } | null {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length !== 0) return null;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (Object.keys(descriptors).length !== APPROVED_REQUEST_KEYS.length || APPROVED_REQUEST_KEYS.some((key) => !Object.prototype.hasOwnProperty.call(descriptors, key))) return null;
    for (const key of APPROVED_REQUEST_KEYS) { const descriptor = descriptors[key]; if (!descriptor || !('value' in descriptor) || descriptor.get || descriptor.set || !descriptor.enumerable) return null; }
    const authority = detachedApprovedAuthority(descriptors.approvedMaskAuthority?.value);
    if (!authority) return null;
    return Object.freeze({ request: Object.freeze({ alpha8: descriptors.alpha8!.value as Uint8Array, width: descriptors.width!.value as number, height: descriptors.height!.value as number, expectedDocumentId: descriptors.expectedDocumentId!.value as string, expectedDocumentRevision: descriptors.expectedDocumentRevision!.value as number, activeRasterLayerId: descriptors.activeRasterLayerId!.value as string, lease: descriptors.lease!.value as SpatialContentAwareFillLease }), approvedMaskAuthority: authority });
  } catch { return null; }
}
export type SpatialRegionalGaussianBlurLease = SpatialContentAwareFillLease;
export type SpatialRegionalGaussianBlurRequestSnapshot = SpatialContentAwareFillRequestSnapshot;

export type SpatialRegionalGaussianBlurMaskSafety =
  | { ok: true; selectedPixels: number; coverage: number }
  | { ok: false; reason: string };

/** A fixed blur is bounded like the other reviewed regional treatments. */
export function validateRegionalGaussianBlurMask(request: SpatialRegionalGaussianBlurRequestSnapshot): SpatialRegionalGaussianBlurMaskSafety {
  const pixelCount = request.width * request.height;
  if (!Number.isSafeInteger(pixelCount) || pixelCount <= 0 || request.alpha8.length !== pixelCount) {
    return { ok: false, reason: 'The reviewed mask is invalid for Regional Blur.' };
  }
  let selectedPixels = 0;
  for (let index = 0; index < pixelCount; index += 1) {
    if ((request.alpha8[index] ?? 0) !== 0) selectedPixels += 1;
  }
  if (selectedPixels === 0) return { ok: false, reason: 'The reviewed mask does not contain any blur pixels.' };
  if (selectedPixels === pixelCount) return { ok: false, reason: 'The reviewed mask covers the entire document.' };
  const coverage = selectedPixels / pixelCount;
  if (coverage > 0.5) return { ok: false, reason: 'The reviewed mask covers too much of the document.' };
  return { ok: true, selectedPixels, coverage };
}

export class SpatialRegionalGaussianBlurIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpatialRegionalGaussianBlurIntegrityError';
  }
}

/** The same canonical source-centre to document-mask mapping used by the GPU mix pass. */
export function regionalGaussianBlurCoverageAtSourcePixel(
  layer: Layer,
  request: SpatialRegionalGaussianBlurRequestSnapshot,
  sourceX: number,
  sourceY: number,
  invertStoredMask = false,
): number {
  const point = sourceToDocumentPoint(layer, { x: sourceX + 0.5, y: sourceY + 0.5 });
  const documentX = Math.floor(point.x);
  const documentY = Math.floor(point.y);
  if (documentX < 0 || documentY < 0 || documentX >= request.width || documentY >= request.height) return 0;
  const stored = request.alpha8[documentY * request.width + documentX] ?? 0;
  return invertStoredMask ? 255 - stored : stored;
}

/**
 * Makes the shader's WebGL texel coordinate explicit for deterministic parity
 * tests. The direct alpha8 upload preserves its row index, so the shader uses
 * the top-down authority coordinate as its texel coordinate too.
 */
export function regionalGaussianBlurMaskCoordinatesAtSourcePixel(
  layer: Layer,
  request: SpatialRegionalGaussianBlurRequestSnapshot,
  sourceX: number,
  sourceY: number,
): { documentX: number; documentY: number; textureX: number; textureY: number } | null {
  const point = sourceToDocumentPoint(layer, { x: sourceX + 0.5, y: sourceY + 0.5 });
  const documentX = Math.floor(point.x);
  const documentY = Math.floor(point.y);
  if (documentX < 0 || documentY < 0 || documentX >= request.width || documentY >= request.height) return null;
  return {
    documentX,
    documentY,
    textureX: documentX,
    textureY: documentY,
  };
}

/** Proves a reviewed document mask touches at least one canonical source pixel before GPU work. */
export function regionalGaussianBlurMaskOverlapsSource(
  layer: Layer,
  sourceWidth: number,
  sourceHeight: number,
  request: SpatialRegionalGaussianBlurRequestSnapshot,
  invertStoredMask = false,
): boolean {
  if (layer.type !== 'raster' || !regionalGaussianBlurSourceFitsBound(sourceWidth, sourceHeight)) return false;
  const sourceGeometryWidth = Number.isFinite(layer.sourceSize.w) && layer.sourceSize.w > 0 ? layer.sourceSize.w : layer.size.w;
  const sourceGeometryHeight = Number.isFinite(layer.sourceSize.h) && layer.sourceSize.h > 0 ? layer.sourceSize.h : layer.size.h;
  const displayWidth = Number.isFinite(layer.size.w) ? Math.max(0, layer.size.w) : 0;
  const displayHeight = Number.isFinite(layer.size.h) ? Math.max(0, layer.size.h) : 0;
  const offsetX = Number.isFinite(layer.offset.x) ? layer.offset.x : 0;
  const offsetY = Number.isFinite(layer.offset.y) ? layer.offset.y : 0;
  const rotation = Number.isFinite(layer.rotation) ? layer.rotation : 0;
  if (!(sourceGeometryWidth > 0) || !(sourceGeometryHeight > 0)) return false;
  const scaleX = displayWidth / sourceGeometryWidth;
  const scaleY = displayHeight / sourceGeometryHeight;
  const centerX = offsetX + displayWidth * 0.5;
  const centerY = offsetY + displayHeight * 0.5;
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  const documentStepX = cosine * scaleX;
  const documentStepY = sine * scaleX;
  for (let y = 0; y < sourceHeight; y += 1) {
    const relativeY = (y + 0.5) * scaleY - displayHeight * 0.5;
    const initialRelativeX = 0.5 * scaleX - displayWidth * 0.5;
    let documentX = centerX + cosine * initialRelativeX - sine * relativeY;
    let documentY = centerY + sine * initialRelativeX + cosine * relativeY;
    for (let x = 0; x < sourceWidth; x += 1) {
      const maskX = Math.floor(documentX);
      const maskY = Math.floor(documentY);
      if (maskX >= 0 && maskY >= 0 && maskX < request.width && maskY < request.height
        && (invertStoredMask ? (request.alpha8[maskY * request.width + maskX] ?? 0) !== 255 : (request.alpha8[maskY * request.width + maskX] ?? 0) !== 0)) {
        return true;
      }
      documentX += documentStepX;
      documentY += documentStepY;
    }
  }
  return false;
}

/**
 * GPU output can differ inside any nonzero reviewed coverage. Every zero
 * coverage source pixel must nevertheless survive the round trip byte-exact.
 */
export function regionalGaussianBlurOutsideMaskBytesMatch(
  layer: Layer,
  original: ReadbackPixels,
  actual: ReadbackPixels | null,
  request: SpatialRegionalGaussianBlurRequestSnapshot, invertStoredMask = false,
): boolean {
  if (!actual || layer.type !== 'raster' || original.width !== actual.width || original.height !== actual.height
    || original.data.length !== actual.data.length || original.data.length !== original.width * original.height * 4
    || request.alpha8.length !== request.width * request.height) return false;
  for (let y = 0; y < original.height; y += 1) {
    for (let x = 0; x < original.width; x += 1) {
      if (regionalGaussianBlurCoverageAtSourcePixel(layer, request, x, y, invertStoredMask) !== 0) continue;
      const index = (y * original.width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        if (original.data[index + channel] !== actual.data[index + channel]) return false;
      }
    }
  }
  return true;
}

export function regionalGaussianBlurReadbackMatches(expected: ReadbackPixels, actual: ReadbackPixels | null): boolean {
  if (!actual || actual.width !== expected.width || actual.height !== expected.height || actual.data.length !== expected.data.length) return false;
  for (let index = 0; index < expected.data.length; index += 1) {
    if (expected.data[index] !== actual.data[index]) return false;
  }
  return true;
}

export interface SpatialRegionalGaussianBlurResourceTransaction {
  backupId: string;
  finalId: string;
  layerId: string;
  original: ReadbackPixels;
  expected: ReadbackPixels;
  copyLayer: (sourceId: string, targetId: string) => boolean;
  upload: () => void;
  readback: () => ReadbackPixels | null;
  restoreLayer: (sourceId: string, targetId: string) => boolean;
  disposeBackup: (backupId: string) => void;
  commit: () => void;
}

export function commitSpatialRegionalGaussianBlurResourceTransaction(transaction: SpatialRegionalGaussianBlurResourceTransaction): void {
  let backupAttempted = false;
  let finalAttempted = false;
  let uploadAttempted = false;
  try {
    backupAttempted = true;
    if (!transaction.copyLayer(transaction.layerId, transaction.backupId)) throw new Error('Could not create a verified pre-blur backup.');
    uploadAttempted = true;
    transaction.upload();
    if (!regionalGaussianBlurReadbackMatches(transaction.expected, transaction.readback())) {
      throw new Error('Regional Blur readback did not match the expected pixels.');
    }
    finalAttempted = true;
    if (!transaction.copyLayer(transaction.layerId, transaction.finalId)) throw new Error('Could not create a verified post-blur snapshot.');
    transaction.commit();
  } catch (error) {
    let rollbackConfirmed = !uploadAttempted;
    if (uploadAttempted) {
      try {
        rollbackConfirmed = transaction.restoreLayer(transaction.backupId, transaction.layerId)
          && regionalGaussianBlurReadbackMatches(transaction.original, transaction.readback());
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
      throw new SpatialRegionalGaussianBlurIntegrityError('Regional Blur could not confirm rollback after a partial pixel mutation.');
    }
    throw error;
  }
}
