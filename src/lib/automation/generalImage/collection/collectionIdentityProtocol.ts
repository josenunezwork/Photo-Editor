import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { GENERAL_IMAGE_COLLECTION_DECODE_REVISION as DECODE, GENERAL_IMAGE_COLLECTION_LIMITS as LIMIT, type GeneralImageCollectionSourceIdentity, type GeneralImageCollectionParentRequest } from './collectionTypes';
import { collectionCount as count, collectionHash as hash, collectionId as id } from './collectionGuards';
const parentKeys = ['version', 'collectionId', 'manifestDigest', 'ledgerId', 'admissionId', 'executionEpoch'] as const;
export function parseGeneralImageCollectionSourceIdentity(value: unknown): GeneralImageCollectionSourceIdentity | null {
  const v = readExactDataRecord(value, { required: ['originalSha256', 'sourcePixelDigest', 'width', 'height', 'encodedBytes', 'decodeRevision'] });
  return v && hash(v.originalSha256) && hash(v.sourcePixelDigest) && count(v.width, LIMIT.pixelsPerMember) && v.width > 0 && count(v.height, LIMIT.pixelsPerMember) && v.height > 0 && v.width * v.height <= LIMIT.pixelsPerMember && count(v.encodedBytes, LIMIT.encodedBytesPerMember) && v.encodedBytes > 0 && v.decodeRevision === DECODE
    ? { originalSha256: v.originalSha256, sourcePixelDigest: v.sourcePixelDigest, width: v.width, height: v.height, encodedBytes: v.encodedBytes, decodeRevision: DECODE } : null;
}
export function parseGeneralImageCollectionParentRequest(value: unknown): GeneralImageCollectionParentRequest | null {
  const v = readExactDataRecord(value, { required: parentKeys });
  return v?.version === 'general-image-v13' && id(v.collectionId) && hash(v.manifestDigest) && id(v.ledgerId) && id(v.admissionId) && count(v.executionEpoch) && v.executionEpoch > 0
    ? { version: 'general-image-v13', collectionId: v.collectionId, manifestDigest: v.manifestDigest, ledgerId: v.ledgerId, admissionId: v.admissionId, executionEpoch: v.executionEpoch } : null;
}
