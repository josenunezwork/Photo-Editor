import type { GeneralImagePixels, GENERAL_IMAGE_PROTOCOL } from './types';
import type { GeneralImageWorkingScope } from './workingInputTypes';

export const GENERAL_IMAGE_REPAIR_INPUT_SCHEMA = 'general-image-repair-input-v1' as const;
export const GENERAL_IMAGE_REPAIR_ASSET_ID = 'REPAIR' as const;
export const GENERAL_IMAGE_REPAIR_INPUT_PURPOSE = 'reviewed-repair' as const;
export interface GeneralImageRepairInputCapability { readonly version: typeof GENERAL_IMAGE_REPAIR_INPUT_SCHEMA; readonly ready: boolean }
export interface GeneralImageRepairInputPlanningContext {
  readonly version: typeof GENERAL_IMAGE_REPAIR_INPUT_SCHEMA;
  readonly sourceAssetId: typeof GENERAL_IMAGE_REPAIR_ASSET_ID;
  readonly verdict: 'revise';
  readonly summary: string;
  readonly issues: readonly string[];
}
/** Actual canonical REVISE is separate from acceptance and confers no incumbent or native authority. */
export interface GeneralImageRepairReviewReceipt {
  readonly version: typeof GENERAL_IMAGE_REPAIR_INPUT_SCHEMA;
  readonly purpose: typeof GENERAL_IMAGE_REPAIR_INPUT_PURPOSE;
  readonly verdict: 'revise';
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly outputId: string;
  readonly reviseReviewId: string;
  readonly reviewSequence: number;
  readonly scopeDigest: string;
  readonly candidatePixelDigest: string;
  readonly candidatePngDigest: string;
  readonly effectiveMaskSha256: string | null;
  readonly reviewInputDigest: string;
  readonly routingPolicyId: string;
  readonly route: 'critic' | 'expert-critic';
  readonly model: string;
  readonly summary: string;
  readonly issues: readonly string[];
  readonly metRequirementIds: readonly string[];
  readonly unmetRequirementIds: readonly string[];
}
export interface GeneralImageRepairActivationRequest extends GeneralImageWorkingScope {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly purpose: typeof GENERAL_IMAGE_REPAIR_INPUT_PURPOSE;
  readonly outputId: string;
  readonly reviseReviewId: string;
  readonly reviewSequence: number;
  readonly selectionRevision: number;
  readonly scopeDigest: string;
  readonly serviceContextDigest: string;
  readonly effectiveMaskSha256: string | null;
}
export interface GeneralImageRepairActivation extends GeneralImageRepairActivationRequest {
  readonly activationId: string;
  readonly candidatePixelDigest: string;
  readonly candidatePngDigest: string;
  readonly expiresAt: number;
}
export type GeneralImageRepairFootprintPayload =
  | Readonly<{ kind: 'task-permission' }>
  | Readonly<{ kind: 'retained-mask'; pixels: GeneralImagePixels }>;
/** The task's source/mask stay immutable; these host-resolved pixels retain the exact parent footprint. */
export interface GeneralImageRepairServiceInput {
  readonly purpose: typeof GENERAL_IMAGE_REPAIR_INPUT_PURPOSE;
  readonly activationId: string;
  readonly selectionRevision: number;
  readonly scopeDigest: string;
  readonly pixels: GeneralImagePixels;
  readonly footprint: GeneralImageRepairFootprintPayload;
}
