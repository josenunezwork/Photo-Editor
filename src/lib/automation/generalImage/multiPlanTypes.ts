import type { GeneralImageLocalRepairScope, GeneralImagePixels } from './types';
import type { GeneralImageOriginalReferenceSelection } from './originalReferenceTypes';
import type { GeneralImageQualityBox, GeneralImageQualityEvidence } from './qualityEvidenceTypes';

export const GENERAL_IMAGE_MULTI_PLAN_SCHEMA = 'general-image-multi-plan-v1' as const;
export const GENERAL_IMAGE_BATCH_REVIEW_SCHEMA = 'general-image-batch-review-v1' as const;
export const GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID = 'donor-candidate' as const;

export type GeneralImageHardTaskIntent =
  | 'erase-reconstruct'
  | 'composite-realism'
  | 'composite-grounding'
  | 'recolor'
  | 'upscale-detail'
  | 'general';

/**
 * Reviewed constant set of intents that enter multi-plan branching directly:
 * see-through glass / behind-glass realism (`composite-realism`) and composite
 * scene grounding (`composite-grounding`). Easy tasks (`recolor`, `erase-reconstruct`,
 * `upscale-detail`, `general`) stay on the single-plan path unless a later trigger fires.
 */
export const GENERAL_IMAGE_HARD_TASK_INTENTS: readonly GeneralImageHardTaskIntent[] = /*#__PURE__*/ Object.freeze([
  'composite-realism',
  'composite-grounding',
]);

export type GeneralImageTaskDifficulty = 'easy' | 'hard';

export type GeneralImageBranchingTrigger =
  | 'hard-intent'
  | 'planner-rated-hard'
  | 'first-candidate-hard-fail'
  | 'first-candidate-gate-fail'
  | 'first-candidate-major-or-global-revise';

export const GENERAL_IMAGE_MULTI_PLAN_LABELS = /*#__PURE__*/ Object.freeze(['A', 'B', 'C'] as const);
export type GeneralImageMultiPlanLabel = (typeof GENERAL_IMAGE_MULTI_PLAN_LABELS)[number];

export const GENERAL_IMAGE_MULTI_PLAN_BASES = /*#__PURE__*/ Object.freeze([
  'source',
  'repair-integration',
  'CURRENT',
  'REPAIR',
] as const);
export type GeneralImageMultiPlanBase = (typeof GENERAL_IMAGE_MULTI_PLAN_BASES)[number];

export const GENERAL_IMAGE_MULTI_PLAN_LIMITS = /*#__PURE__*/ Object.freeze({
  minPlans: 2,
  maxPlans: 3,
  maxPaidImageBranches: 1,
  maxConcurrentOnDevice: 3,
  maxCropCandidates: 2,
  maxStrategyCharacters: 120,
  maxHelpersPerBranch: 6,
  maxFindingsPerCandidate: 6,
  globalFindingAreaFloor: 0.35,
});

export type GeneralImageMultiPlanBranchAction =
  | Readonly<{
      kind: 'experiment';
      program: string;
      explanation: string;
      input?: 'repair-integration' | 'CURRENT';
      repairScope?: GeneralImageLocalRepairScope;
      targetRegionId?: string;
      maskRegionIds?: readonly string[];
      requirementIds?: readonly string[];
    }>
  | Readonly<{
      kind: 'image-edit';
      prompt: string;
      sourceAssetId: string;
      maskAssetId: string | null;
      explanation: string;
      targetRegionId?: string;
      reference?: GeneralImageOriginalReferenceSelection;
      requirementIds?: readonly string[];
    }>;

export interface GeneralImageMultiPlanBranch {
  readonly id: string;
  readonly strategy: string;
  readonly base: GeneralImageMultiPlanBase;
  readonly helpers: readonly string[];
  readonly action: GeneralImageMultiPlanBranchAction;
}

export interface GeneralImageMultiPlanProposal {
  readonly kind: 'multi-plan';
  readonly explanation: string;
  readonly plans: readonly GeneralImageMultiPlanBranch[];
}

export interface GeneralImageComplementaryMergeHint {
  readonly primaryCandidateId: string;
  readonly donorCandidateId: string;
  readonly primaryAssetId: string;
  readonly donorAssetId: string;
  readonly primaryStrengths: readonly string[];
  readonly donorStrengths: readonly string[];
  readonly suggestedHelper: 'merge_candidate_regions';
}

export interface GeneralImageMultiPlanPlanningContext {
  readonly version: typeof GENERAL_IMAGE_MULTI_PLAN_SCHEMA;
  readonly trigger: GeneralImageBranchingTrigger;
  readonly minPlans: 2;
  readonly maxPlans: 2 | 3;
  readonly maxPaidImageBranches: 0 | 1;
  readonly maxConcurrentOnDevice: number;
  readonly complementaryMerge?: GeneralImageComplementaryMergeHint;
}

export interface GeneralImageBatchReviewCandidateInfo {
  readonly label: GeneralImageMultiPlanLabel;
  readonly candidateId: string;
  readonly strategy: string;
  readonly base: GeneralImageMultiPlanBase;
  readonly helpers: readonly string[];
  readonly changedPixels: number;
  readonly meanAbsoluteDelta: number;
  readonly maxOutsideMaskDelta: number | null;
  readonly gateSummary: string;
}

export interface GeneralImageBatchReviewContext {
  readonly version: typeof GENERAL_IMAGE_BATCH_REVIEW_SCHEMA;
  readonly candidates: readonly GeneralImageBatchReviewCandidateInfo[];
  readonly maxCropCandidates: 2;
  readonly inspectedCandidateIds?: readonly string[];
}

/** Browser-to-worker binding for batch review receipts; stripped before provider projection. */
export interface GeneralImageBatchWorkingReviewBinding {
  readonly label: GeneralImageMultiPlanLabel;
  readonly candidateId: string;
  readonly outputId: string;
  readonly scopeDigest: string;
  readonly candidate: GeneralImagePixels;
}

export interface GeneralImageBatchCandidateFinding {
  readonly requirementId: string;
  readonly bbox: GeneralImageQualityBox;
  readonly category: GeneralImageQualityEvidence['findings'][number]['category'];
  readonly sourceObservation: string;
  readonly candidateObservation: string;
  readonly origin: GeneralImageQualityEvidence['findings'][number]['origin'];
  readonly disposition: GeneralImageQualityEvidence['findings'][number]['disposition'];
  readonly severity: GeneralImageQualityEvidence['findings'][number]['severity'];
  readonly confidence: GeneralImageQualityEvidence['findings'][number]['confidence'];
  readonly suggestedIntervention: GeneralImageQualityEvidence['findings'][number]['suggestedIntervention'];
}

export interface GeneralImageBatchCandidateReview {
  readonly label: GeneralImageMultiPlanLabel;
  readonly verdict: 'accept' | 'revise' | 'reject' | 'uncertain';
  readonly uncertainReason?: 'insufficient-evidence' | 'ambiguous-result';
  readonly summary: string;
  readonly issues: readonly string[];
  readonly metRequirementIds: readonly string[];
  readonly unmetRequirementIds: readonly string[];
  readonly findings: readonly GeneralImageBatchCandidateFinding[];
}

export interface GeneralImageBatchCritiqueProposal {
  readonly kind: 'batch-critique';
  readonly ranking: readonly GeneralImageMultiPlanLabel[];
  readonly winnerLabel: GeneralImageMultiPlanLabel;
  readonly summary: string;
  readonly candidates: readonly GeneralImageBatchCandidateReview[];
}
