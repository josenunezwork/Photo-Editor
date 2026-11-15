import type { GeneralImageMethodPromptPart } from './methodTypes';
import type { GeneralImageMethodRegionPreparationModel } from './methodRegionPreparationTypes';

export const GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA = 'general-image-method-support-set-v1' as const;
export const GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION = 'sam-support-set-preparation-v1' as const;
export const GENERAL_IMAGE_METHOD_SUPPORT_SET_RECEIPT_SCHEMA = 'general-image-method-region-preparation-v4' as const;
export const GENERAL_IMAGE_METHOD_SUPPORT_SET_PROOF_REVISION = 'sam-support-set-v1' as const;
export const GENERAL_IMAGE_METHOD_SUPPORT_SET_LIMITS = /*#__PURE__*/ Object.freeze({ groups: 3, groupName: 40, queryParts: 32, queryCharacters: 120, instancesPerGroup: 4, totalInstances: 6, operations: 8, regions: 11 });
export interface GeneralImageMethodSupportSetGroup {
  readonly name: string;
  readonly queryParts: readonly GeneralImageMethodPromptPart[];
  readonly matches: 'exactly-one' | 'all-complete';
}
export interface GeneralImageMethodSupportSetPreparation {
  readonly kind: 'sam-support-set';
  readonly model: GeneralImageMethodRegionPreparationModel;
  readonly groups: readonly GeneralImageMethodSupportSetGroup[];
  readonly target: 'inside' | 'outside';
}
export interface GeneralImageMethodSupportSetCapability {
  readonly version: typeof GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA;
  readonly executionRevision: typeof GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION;
  readonly ready: boolean;
  readonly models: readonly GeneralImageMethodRegionPreparationModel[];
}
export interface GeneralImageMethodSupportSetRegionLineage {
  readonly id: string;
  readonly version: number;
  readonly maskSha256: string;
}
/** Counts describe the origin computation; memo receipts retain them while charging and allocating zero new work. */
export interface GeneralImageMethodSupportSetGroupProof {
  readonly name: string;
  readonly query: string;
  readonly matches: 'exactly-one' | 'all-complete';
  readonly matchedCount: number;
  readonly returnedCount: number;
  readonly hasMore: false;
  readonly nativeRegions: readonly GeneralImageMethodSupportSetRegionLineage[];
  readonly region: GeneralImageMethodSupportSetRegionLineage;
  readonly preAdmitInstances: number;
  readonly cumulativeInstances: number;
  readonly operationsBefore: number;
  readonly cumulativeOperations: number;
  readonly preAdmitRegions: number;
  readonly cumulativeRegions: number;
}
export interface GeneralImageMethodSupportSetAccounting {
  readonly target: 'inside' | 'outside';
  readonly groups: readonly GeneralImageMethodSupportSetGroupProof[];
  readonly combinedRegion: GeneralImageMethodSupportSetRegionLineage;
  readonly supportRegion: GeneralImageMethodSupportSetRegionLineage;
  readonly logicalOperations: number;
  readonly logicalRegions: number;
  readonly registeredRegions: number;
  readonly chargedRegionOperations: number;
  readonly supportOrigin: 'computed' | 'same-task-reuse';
  readonly originPreparationId: string;
  readonly supportKey: string;
}
export interface GeneralImageMethodSupportSetBounds {
  readonly operations: number;
  readonly regions: number;
  readonly instances: number;
}
