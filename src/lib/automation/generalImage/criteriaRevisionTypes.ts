import type { GeneralImageRequirementInfo } from './types';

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
