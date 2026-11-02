import { generalImageQualityPlannerFeedback } from './generalImageQualityPlannerFeedback';
import { createGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceClient';
import { parseGeneralImageQualityEvidence, parseGeneralImageQualityEvidenceCapability, validateGeneralImageQualityEvidence } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import type { GeneralImageQualityEvidence, GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImageAsset, GeneralImageCandidate, GeneralImagePixels, GeneralImagePreview, GeneralImageProposal, GeneralImageRequirementInfo } from '@/lib/automation/generalImage/types';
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

/** Fresh host pixel hashes bind retained diagnostics to only the candidates offered in this planner turn. */
export async function createGeneralImageHostQualityPlannerFeedback(input: Readonly<{
  taskId: string; intentEpoch: number; source: GeneralImageAsset; requirements: readonly GeneralImageRequirementInfo[];
  candidates: readonly Readonly<{ candidate: Pick<GeneralImageCandidate, 'id' | 'pixels' | 'qualityEvidence' | 'qualityReviewContext'>; role: 'repair' | 'displayed' | 'current' | 'previous' }>[];
  isCurrent: () => boolean;
}>): Promise<string> {
  if (input.candidates.length > 2) return '';
  const offered = input.candidates.filter(entry => entry.candidate.qualityEvidence?.findings.length && entry.candidate.qualityReviewContext).map(entry => ({ entry, pixels: Object.freeze({ ...entry.candidate.pixels }), evidence: entry.candidate.qualityEvidence, context: entry.candidate.qualityReviewContext }));
  const source = Object.freeze({ ...input.source });
  const current = () => input.isCurrent() && input.source.width === source.width && input.source.height === source.height && input.source.rgbaBase64 === source.rgbaBase64 && offered.every(({ entry, pixels, evidence, context }) => entry.candidate.pixels.width === pixels.width && entry.candidate.pixels.height === pixels.height && entry.candidate.pixels.rgbaBase64 === pixels.rgbaBase64 && entry.candidate.qualityEvidence === evidence && entry.candidate.qualityReviewContext === context);
  if (!offered.length || offered.some(({ pixels }) => pixels.width !== source.width || pixels.height !== source.height) || !current()) return '';
  const sourceSha256 = await generalImageWorkingPixelDigest(source); if (!sourceSha256 || !current()) return '';
  const candidates = [];
  for (const { entry, pixels } of offered) {
    const candidateSha256 = await generalImageWorkingPixelDigest(pixels); if (!candidateSha256 || !current()) return '';
    candidates.push({ ...entry, candidateSha256 });
  }
  return generalImageQualityPlannerFeedback({ taskId: input.taskId, intentEpoch: input.intentEpoch, sourceSha256, sourceWidth: source.width, sourceHeight: source.height, requirements: input.requirements, candidates });
}
