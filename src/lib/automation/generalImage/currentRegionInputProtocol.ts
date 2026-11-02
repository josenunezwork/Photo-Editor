import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageRepairPixels } from './repairInputProtocol';
import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA as SCHEMA, GENERAL_IMAGE_CURRENT_REGION_INPUT_PURPOSE as PURPOSE, type GeneralImageCurrentRegionInputCapability, type GeneralImageCurrentRegionInput } from './currentRegionInputTypes';

export function parseGeneralImageCurrentRegionInputCapability(value: unknown): GeneralImageCurrentRegionInputCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready'] });
  return v?.version === SCHEMA && typeof v.ready === 'boolean' ? Object.freeze({ version: SCHEMA, ready: v.ready }) : null;
}
export function parseGeneralImageCurrentRegionInput(value: unknown): GeneralImageCurrentRegionInput | null {
  const v = readExactDataRecord(value, { required: ['purpose', 'outputId', 'acceptedReviewId', 'selectionRevision', 'scopeDigest', 'pixels'] });
  const pixels = v ? parseGeneralImageRepairPixels(v.pixels) : null;
  return v?.purpose === PURPOSE && typeof v.outputId === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v.outputId) && typeof v.acceptedReviewId === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v.acceptedReviewId) && typeof v.selectionRevision === 'number' && Number.isSafeInteger(v.selectionRevision) && v.selectionRevision >= 0 && typeof v.scopeDigest === 'string' && /^[a-f0-9]{64}$/.test(v.scopeDigest) && pixels
    ? Object.freeze({ purpose: PURPOSE, outputId: v.outputId, acceptedReviewId: v.acceptedReviewId, selectionRevision: v.selectionRevision, scopeDigest: v.scopeDigest, pixels }) : null;
}
