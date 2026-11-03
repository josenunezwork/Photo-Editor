import type { GeneralImageCompositeOutputBinding } from './compositeOutputTypes';
import type { GeneralImagePixels, GeneralImageRequirementInfo, GENERAL_IMAGE_PROTOCOL } from './types';

export const GENERAL_IMAGE_WORKING_INPUT_SCHEMA = 'general-image-working-input-v1' as const;
export const GENERAL_IMAGE_CURRENT_ASSET_ID = 'CURRENT' as const;
export interface GeneralImageWorkingInputCapability { readonly version: typeof GENERAL_IMAGE_WORKING_INPUT_SCHEMA; readonly ready: boolean }
export interface GeneralImageWorkingScopeContext {
  readonly goal: string;
  readonly userDirections: readonly string[];
  readonly requirements: readonly Pick<GeneralImageRequirementInfo, 'id' | 'text' | 'proof'>[];
}
export interface GeneralImageWorkingScope extends GeneralImageWorkingScopeContext {
  readonly width: number;
  readonly height: number;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly sourceSha256: string;
  readonly protectionMaskSha256: string | null;
  readonly serviceContextDigest: string | null;
}
interface GeneralImageWorkingOutputIdentity {
  readonly version: typeof GENERAL_IMAGE_WORKING_INPUT_SCHEMA;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly outputId: string;
  readonly sourceSha256: string;
  readonly protectionMaskSha256: string | null;
  readonly scopeDigest: string;
  readonly serviceContextDigest: string | null;
  readonly width: number;
  readonly height: number;
  readonly candidatePixelDigest: string;
  readonly candidatePngDigest: string;
  readonly effectiveMaskSha256: string | null;
}
export type GeneralImageWorkingOutputProof = GeneralImageWorkingOutputIdentity & (
  | Readonly<{ kind: 'python' | 'image-service'; origin?: GeneralImageCompositeOutputBinding }>
  | Readonly<{ kind: 'image-derived-composition'; origin: GeneralImageCompositeOutputBinding }>
);
/** Node-only review provenance is excluded from the provider projection. */
export interface GeneralImageWorkingReviewBinding {
  readonly outputId: string;
  readonly scopeDigest: string;
  readonly candidate: GeneralImagePixels;
}
export interface GeneralImageWorkingAcceptedReview {
  readonly version: typeof GENERAL_IMAGE_WORKING_INPUT_SCHEMA;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly outputId: string;
  readonly acceptedReviewId: string;
  readonly scopeDigest: string;
  readonly candidatePixelDigest: string;
  readonly reviewInputDigest: string;
  readonly routingPolicyId: string;
  readonly model: string;
  readonly metRequirementIds: readonly string[];
  readonly unmetRequirementIds: readonly string[];
}
export interface GeneralImageWorkingActivationRequest extends GeneralImageWorkingScope {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly outputId: string;
  readonly acceptedReviewId: string;
  readonly selectionRevision: number;
  readonly scopeDigest: string;
  readonly serviceContextDigest: string;
}
export interface GeneralImageWorkingActivation extends GeneralImageWorkingActivationRequest {
  readonly activationId: string;
  readonly candidatePixelDigest: string;
  readonly width: number;
  readonly height: number;
  readonly expiresAt: number;
}
/** The original request source and mask remain original authority beside these exact CURRENT pixels. */
export interface GeneralImageWorkingServiceInput {
  readonly activationId: string;
  readonly selectionRevision: number;
  readonly scopeDigest: string;
  readonly pixels: GeneralImagePixels;
}
