import type { GeneralImageCollectionExecutionBinding } from './collection/collectionTypes';
import type { GeneralImageMethodInvocation, GeneralImageMethodPromptPart, GeneralImageMethodVersion } from './methodTypes';
import type { GeneralImageAsset } from './types';
import type { GeneralImageRegionResource } from './regionTypes';

export const GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA = 'general-image-method-region-preparation-v1' as const;
export const GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION = 'sam-text-region-preparation-v1' as const;
export const GENERAL_IMAGE_METHOD_REGION_PREPARATION_LIMITS = Object.freeze({ queryParts: 32, queryCharacters: 120, instances: 4, operations: 3 });
export interface GeneralImageMethodRegionPreparationModel {
  readonly modelId: string;
  readonly checkpointSha256: string;
  readonly executionRevision: string;
}
export interface GeneralImageMethodRegionPreparation {
  readonly kind: 'sam-text';
  readonly model: GeneralImageMethodRegionPreparationModel;
  readonly queryParts: readonly GeneralImageMethodPromptPart[];
  readonly matches: 'exactly-one' | 'all-complete';
  readonly target: 'inside' | 'outside';
}
export interface GeneralImageMethodRegionPreparationCapability {
  readonly version: typeof GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA;
  readonly ready: boolean;
  readonly executionRevision: typeof GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION;
  readonly models: readonly GeneralImageMethodRegionPreparationModel[];
}
export interface GeneralImageMethodRegionPreparationCohortBinding {
  readonly cohortId: string;
  readonly itemId: string;
  readonly manifestDigest: string;
  readonly admissionId: string;
}
export interface GeneralImageMethodRegionPreparationRequest {
  readonly version: 'general-image-v13';
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly source: GeneralImageAsset;
  readonly protectionMask: GeneralImageAsset | null;
  readonly method: GeneralImageMethodVersion;
  readonly invocation: GeneralImageMethodInvocation;
  readonly invocationDigest: string;
  readonly collectionBinding?: GeneralImageCollectionExecutionBinding;
  readonly cohortBinding?: GeneralImageMethodRegionPreparationCohortBinding;
}
/** Compact proof data has no reusable handle and never grants execution authority. */
export interface GeneralImageMethodRegionPreparationSummary {
  readonly methodContentDigest: string;
  readonly originalInvocationDigest: string;
  readonly resolvedInvocationDigest: string;
  /** Existing method source witness: SHA-256 of decoded straight RGBA bytes. */
  readonly sourceDigest: string;
  readonly sourceSha256: string;
  /** Original protection uses the same decoded RGBA digest as method trials. */
  readonly protectionDigest: string | null;
  /** Effective RGBA mask digest matches effectiveRegionDigest, not the region alpha digest. */
  readonly effectiveMaskSha256: string;
  readonly model: GeneralImageMethodRegionPreparationModel;
  readonly completedOperations: number;
}
export interface GeneralImageMethodRegionPreparationReceipt extends GeneralImageMethodRegionPreparationSummary {
  readonly schema: typeof GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA;
  readonly preparationId: string;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly targetRegionId: string;
}
export interface GeneralImageMethodRegionPreparationResult {
  readonly receipt: GeneralImageMethodRegionPreparationReceipt;
  readonly invocation: GeneralImageMethodInvocation;
  readonly region: GeneralImageRegionResource;
  readonly effectiveMask: GeneralImageAsset;
}
