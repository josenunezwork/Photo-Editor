import { parseGeneralImageQualityEvidence, parseGeneralImageQualityReviewContext, digestGeneralImageQualityViewSet, validateGeneralImageQualityEvidence } from './qualityEvidenceProtocol';
import type { GeneralImageQualityEvidence, GeneralImageQualityReviewContext } from './qualityEvidenceTypes';
import type { GeneralImageRequirementInfo } from './types';
/** Leaves 16 KiB of the existing 64 KiB item metadata hold for terminal bookkeeping. */
export const GENERAL_IMAGE_FINITE_QUALITY_MAX_BYTES = 48 * 1024;
export interface GeneralImageFiniteQualityFields {
  readonly qualityEvidence?: GeneralImageQualityEvidence;
  readonly qualityReviewContext?: GeneralImageQualityReviewContext;
  readonly qualityEvidenceOmission?: 'metadata-limit';
}
export interface GeneralImageFiniteQualityBinding {
  readonly taskId: string;
  readonly sourcePixelDigest: string;
  readonly candidatePixelDigest: string;
  readonly width: number;
  readonly height: number;
  readonly requirements: readonly GeneralImageRequirementInfo[];
}
/** Stored diagnostics remain weaker than original view issuance and confer no acceptance or edit authority. */
export function parseFiniteQualityRetention(value: GeneralImageFiniteQualityFields, binding: GeneralImageFiniteQualityBinding): GeneralImageFiniteQualityFields {
  const hasEvidence = Object.hasOwn(value, 'qualityEvidence'); const hasContext = Object.hasOwn(value, 'qualityReviewContext');
  if (!hasEvidence && !hasContext) {
    if (Object.hasOwn(value, 'qualityEvidenceOmission') && value.qualityEvidenceOmission !== 'metadata-limit') throw new Error('Invalid finite quality omission.');
    return value.qualityEvidenceOmission ? { qualityEvidenceOmission: 'metadata-limit' } : {};
  }
  if (!hasEvidence || !hasContext || Object.hasOwn(value, 'qualityEvidenceOmission')) throw new Error('Incomplete finite quality evidence.');
  const qualityEvidence = parseGeneralImageQualityEvidence(value.qualityEvidence);
  const qualityReviewContext = parseGeneralImageQualityReviewContext(value.qualityReviewContext);
  if (!qualityEvidence || !qualityReviewContext || qualityReviewContext.taskId !== binding.taskId || qualityReviewContext.intentEpoch !== 0 || qualityReviewContext.reviewUnitId !== 'candidate'
    || qualityReviewContext.sourceSha256 !== binding.sourcePixelDigest || qualityReviewContext.candidateSha256 !== binding.candidatePixelDigest
    || qualityReviewContext.sourceWidth !== binding.width || qualityReviewContext.sourceHeight !== binding.height
    || !validateGeneralImageQualityEvidence(qualityEvidence, qualityReviewContext, binding.requirements)) throw new Error('Finite quality identity mismatch.');
  return Object.freeze({ qualityEvidence, qualityReviewContext });
}
export function finiteQualityRetentionBytes(value: GeneralImageFiniteQualityFields): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
/** The existing ready-result identity supplies the native hashes; oversized optional diagnostics never replace settlement. */
export async function prepareFiniteQualityRetention(value: GeneralImageFiniteQualityFields, binding: GeneralImageFiniteQualityBinding, isCurrent: () => boolean = () => true): Promise<GeneralImageFiniteQualityFields> {
  const fields = parseFiniteQualityRetention(value, binding);
  if (!isCurrent()) throw new Error('Stale finite quality evidence.');
  if (fields.qualityReviewContext && await digestGeneralImageQualityViewSet(fields.qualityReviewContext) !== fields.qualityReviewContext.viewSetDigest) throw new Error('Finite quality view digest mismatch.');
  if (!isCurrent()) throw new Error('Stale finite quality evidence.');
  return finiteQualityRetentionBytes(fields) > GENERAL_IMAGE_FINITE_QUALITY_MAX_BYTES ? Object.freeze({ qualityEvidenceOmission: 'metadata-limit' }) : fields;
}

export async function verifyStoredFiniteQualityRetention(value: GeneralImageFiniteQualityFields, binding: GeneralImageFiniteQualityBinding): Promise<void> {
  const fields = await prepareFiniteQualityRetention(value, binding);
  if (value.qualityReviewContext && fields.qualityEvidenceOmission) throw new Error('Oversized stored finite quality evidence.');
}
