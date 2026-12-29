import { readExactDataRecord } from '@/lib/automation/core/exactData';

export const GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA = 'general-image-generative-review-v1' as const;
export const GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION = 'direct-expert-generative-review-v1' as const;
export interface GeneralImageGenerativeReviewCapability {
  readonly version: typeof GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA;
  readonly executionRevision: typeof GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION;
  readonly ready: boolean;
}
export function parseGeneralImageGenerativeReviewCapability(value: unknown): GeneralImageGenerativeReviewCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'executionRevision', 'ready'] });
  return v?.version === GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA && v.executionRevision === GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION && typeof v.ready === 'boolean'
    ? Object.freeze({ version: GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA, executionRevision: GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION, ready: v.ready }) : null;
}
