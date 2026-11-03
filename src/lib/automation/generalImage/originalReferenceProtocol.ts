import { parseGeneralImageImageServiceDescriptor } from './protocol';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA as SCHEMA, GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS as LIMITS, type GeneralImageOriginalReferenceSelection, type GeneralImageOriginalReferenceCapability, type GeneralImageOriginalReferenceAdmission } from './originalReferenceTypes';

export function parseGeneralImageOriginalReferenceSelection(value: unknown): GeneralImageOriginalReferenceSelection | null {
  const v = readExactDataRecord(value, { required: ['source'] });
  return v?.source === 'ORIGINAL' ? Object.freeze({ source: 'ORIGINAL' }) : null;
}
export function parseGeneralImageOriginalReferenceCapability(value: unknown): GeneralImageOriginalReferenceCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready', 'executionRevision', 'recipientDigest', 'maxReferenceEdge', 'maxReferencePixels', 'maxReferencePngBytes'] });
  return v?.version === SCHEMA && typeof v.ready === 'boolean' && typeof v.executionRevision === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v.executionRevision)
    && typeof v.recipientDigest === 'string' && /^[a-f0-9]{64}$/.test(v.recipientDigest)
    && v.maxReferenceEdge === LIMITS.maxReferenceEdge && v.maxReferencePixels === LIMITS.maxReferencePixels && v.maxReferencePngBytes === LIMITS.maxReferencePngBytes
    ? Object.freeze({ version: SCHEMA, ready: v.ready, executionRevision: v.executionRevision, recipientDigest: v.recipientDigest, ...LIMITS }) : null;
}

export function parseGeneralImageOriginalReferenceAdmission(value: unknown): GeneralImageOriginalReferenceAdmission | null {
  const v = readExactDataRecord(value, { required: ['version', 'sourceAssetId', 'sourceSha256', 'width', 'height', 'imageService', 'recipientDigest'] });
  const imageService = v ? parseGeneralImageImageServiceDescriptor(v.imageService) : null;
  return v?.version === SCHEMA && typeof v.sourceAssetId === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v.sourceAssetId)
    && typeof v.sourceSha256 === 'string' && /^[a-f0-9]{64}$/.test(v.sourceSha256) && typeof v.recipientDigest === 'string' && /^[a-f0-9]{64}$/.test(v.recipientDigest)
    && typeof v.width === 'number' && Number.isSafeInteger(v.width) && v.width > 0 && v.width <= LIMITS.maxReferenceEdge
    && typeof v.height === 'number' && Number.isSafeInteger(v.height) && v.height > 0 && v.height <= LIMITS.maxReferenceEdge && v.width * v.height <= LIMITS.maxReferencePixels && imageService
    ? Object.freeze({ version: SCHEMA, sourceAssetId: v.sourceAssetId, sourceSha256: v.sourceSha256, width: v.width, height: v.height, imageService: Object.freeze(imageService), recipientDigest: v.recipientDigest }) : null;
}
