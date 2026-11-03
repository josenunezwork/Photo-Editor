import type { GeneralImageRequirementInfo } from './types';

export const GENERAL_IMAGE_CRITERIA_REVISION_SCHEMA = 'general-image-criteria-revision-v1' as const;
export const GENERAL_IMAGE_CRITERIA_BASE_DOMAIN = 'general-image-criteria-base-v1' as const;
export const GENERAL_IMAGE_CRITERIA_DIRECTION_DOMAIN = 'general-image-criteria-direction-v1' as const;
export interface GeneralImageCriteriaRevisionContext {
  readonly version: typeof GENERAL_IMAGE_CRITERIA_REVISION_SCHEMA;
  readonly intentEpoch: number;
  readonly baseCriteriaDigest: string;
  readonly directionDigest: string;
  readonly direction: string;
}
export interface GeneralImageCriteriaRevisionProposal {
  readonly kind: 'reconcile-requirements';
  readonly intentEpoch: number;
  readonly baseCriteriaDigest: string;
  readonly directionDigest: string;
  readonly updates: readonly Readonly<{ requirementId: string; text: string }>[];
  readonly summary: string;
}
/** Immutable intent history is descriptive; it never supplies a candidate or method qualification. */
export interface GeneralImageCriteriaRevisionHistory {
  readonly taskId: string;
  readonly previousIntentEpoch: number;
  readonly intentEpoch: number;
  readonly baseCriteriaDigest: string;
  readonly revisedCriteriaDigest: string;
  readonly directionDigest: string;
  readonly direction: string;
  readonly previousRequirements: readonly GeneralImageRequirementInfo[];
  readonly requirements: readonly GeneralImageRequirementInfo[];
  readonly previousUserDirections: readonly string[];
  readonly userDirections: readonly string[];
}
