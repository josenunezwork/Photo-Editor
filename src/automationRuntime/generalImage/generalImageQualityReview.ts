import { createGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceClient';
import { parseGeneralImageQualityEvidence, parseGeneralImageQualityEvidenceCapability, validateGeneralImageQualityEvidence } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import type { GeneralImageQualityEvidence, GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImageAsset, GeneralImagePixels, GeneralImagePreview, GeneralImageProposal, GeneralImageRequirementInfo } from '@/lib/automation/generalImage/types';
import { generalImageWorkingPixelDigest } from './generalImageWorkingScope';
export interface GeneralImageRetainedQualityReview { readonly qualityEvidence: GeneralImageQualityEvidence; readonly qualityReviewContext: GeneralImageQualityReviewContext }
/** These reviewers hold one individual result; reference images and support overlays never establish quality coverage. */
export async function createGeneralImageHostQualityReview(input: Readonly<{
  capability: unknown; taskId: string; intentEpoch: number; reviewUnitId: string;
  source: GeneralImageAsset; candidate: GeneralImagePixels; previews: readonly GeneralImagePreview[]; isCurrent: () => boolean;
}>): Promise<GeneralImageQualityReviewContext | null> {
  if (parseGeneralImageQualityEvidenceCapability(input.capability)?.ready !== true || !input.isCurrent()) return null;
  const source = Object.freeze({ ...input.source }); const candidate = Object.freeze({ ...input.candidate });
  const previews = input.previews.map(preview => Object.freeze({ ...preview, ...(preview.crop ? { crop: Object.freeze({ ...preview.crop }) } : {}) }));
  const current = () => input.isCurrent() && input.source.width === source.width && input.source.height === source.height && input.source.rgbaBase64 === source.rgbaBase64 && input.candidate.width === candidate.width && input.candidate.height === candidate.height && input.candidate.rgbaBase64 === candidate.rgbaBase64 && input.previews.length === previews.length && input.previews.every((preview, index) => { const captured = previews[index]!; return preview.assetId === captured.assetId && preview.role === captured.role && preview.width === captured.width && preview.height === captured.height && preview.dataUrl === captured.dataUrl && JSON.stringify(preview.crop) === JSON.stringify(captured.crop); });
  if (source.width !== candidate.width || source.height !== candidate.height || !current()) return null;
  const selections = [];
  for (let index = 0; index < previews.length; index += 1) {
    const preview = previews[index]!;
    if (preview.role !== 'source' && preview.role !== 'candidate') continue;
    if (preview.role === 'source' ? preview.assetId !== source.id : preview.assetId !== input.reviewUnitId) return null;
    selections.push({ viewId: `quality-view-${index}`, previewIndex: index, kind: preview.crop ? 'native-detail' as const : 'individual-full' as const });
  }
  const sourceSha256 = await generalImageWorkingPixelDigest(source); if (!sourceSha256 || !current()) return null;
  const candidateSha256 = await generalImageWorkingPixelDigest(candidate); if (!candidateSha256 || !current()) return null;
  return createGeneralImageQualityReviewContext({ taskId: input.taskId, intentEpoch: input.intentEpoch, reviewUnitId: input.reviewUnitId, sourceSha256, candidateSha256, sourceWidth: source.width, sourceHeight: source.height }, previews, selections, current);
}
export function retainGeneralImageHostQualityReview(proposal: Extract<GeneralImageProposal, { kind: 'critique' }>, context: GeneralImageQualityReviewContext | undefined, requirements: readonly GeneralImageRequirementInfo[]): GeneralImageRetainedQualityReview | null {
  if (!context) return null;
  const evidence = parseGeneralImageQualityEvidence(proposal.qualityEvidence);
  return evidence && validateGeneralImageQualityEvidence(evidence, context, requirements) ? Object.freeze({ qualityEvidence: evidence, qualityReviewContext: context }) : null;
}
