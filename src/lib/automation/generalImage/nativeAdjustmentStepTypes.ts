import type { GeneralImageCompositionPlan } from './compositionTypes';
import type { GeneralImageAsset, GeneralImagePixels, GeneralImageSourceBinding, GENERAL_IMAGE_PROTOCOL } from './types';
import type { GeneralImageRegionResource } from './regionTypes';
import type { GeneralImageWorkingScope } from './workingInputTypes';

export const GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA = 'general-image-native-adjustment-step-v1' as const;
export const GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_REVISION = 'native-adjustment-continuation-v1' as const;
export const GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_LIMIT = 4;
export interface GeneralImageNativeAdjustmentStepCapability {
  readonly version: typeof GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA;
  readonly executionRevision: typeof GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_REVISION;
  readonly ready: boolean;
}
export interface GeneralImageNativeAdjustmentStepPlanningContext {
  readonly version: typeof GENERAL_IMAGE_NATIVE_ADJUSTMENT_STEP_SCHEMA;
  readonly bases: readonly ('ORIGINAL' | 'CURRENT')[];
  readonly remainingOperations: number;
}
export type GeneralImageNativeOriginalAdjustment = Extract<GeneralImageCompositionPlan, { kind: 'masked-adjustment' }>;
type WithoutRegion<T> = T extends GeneralImageNativeOriginalAdjustment ? Omit<T, 'kind' | 'regionId'> : never;
export type GeneralImageNativeCurrentAdjustment = WithoutRegion<GeneralImageNativeOriginalAdjustment>;
export type GeneralImageNativeAdjustmentStep =
  | Readonly<{ base: 'ORIGINAL'; operations: readonly GeneralImageNativeOriginalAdjustment[] }>
  | Readonly<{ base: 'CURRENT'; operations: readonly GeneralImageNativeCurrentAdjustment[] }>;
export type GeneralImageNativeAdjustmentStepProposal = GeneralImageNativeAdjustmentStep & Readonly<{
  kind: 'native-adjustment-step'; explanation: string; requirementIds?: readonly string[];
}>;
export type GeneralImageNativeAdjustmentFootprint =
  | Readonly<{ kind: 'registered-effective-mask'; maskSha256: string }>
  | Readonly<{ kind: 'original-permission'; maskSha256: null }>;
export interface GeneralImageNativeAdjustmentBaseRequest extends GeneralImageWorkingScope {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly purpose: 'native-adjustment';
  readonly outputId: string;
  readonly acceptedReviewId: string;
  readonly selectionRevision: number;
  readonly scopeDigest: string;
  readonly candidate: GeneralImagePixels;
  readonly footprint: GeneralImageNativeAdjustmentFootprint;
}
export interface GeneralImageNativeAdjustmentBaseAttestation extends Omit<GeneralImageNativeAdjustmentBaseRequest, 'candidate'> {
  readonly attestationId: string;
  readonly candidatePixelDigest: string;
  readonly candidatePngDigest: string;
  readonly expiresAt: number;
}
export interface GeneralImageNativeAdjustmentBaseConsumeRequest {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly purpose: 'native-adjustment';
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly attestationId: string;
  readonly selectionRevision: number;
  readonly scopeDigest: string;
}
export interface GeneralImageNativeAdjustmentBaseConsumption extends GeneralImageNativeAdjustmentBaseConsumeRequest { readonly consumed: true }
export type GeneralImageNativeAdjustmentBaseConsumeReceipt = GeneralImageNativeAdjustmentBaseConsumption;
declare const nativeBaseBrand: unique symbol;
/** Only checked network receipts and exact retained resources can mint a current browser witness. */
export interface GeneralImageNativeAdjustmentBaseWitness {
  readonly [nativeBaseBrand]: true;
  readonly attestation: GeneralImageNativeAdjustmentBaseAttestation;
  readonly pixels: GeneralImagePixels;
  readonly footprint: GeneralImageAsset | null;
  readonly isCurrent: () => boolean;
}
export interface GeneralImageNativeAdjustmentBaseAdmission {
  readonly attestation: GeneralImageNativeAdjustmentBaseAttestation;
  readonly consumption: GeneralImageNativeAdjustmentBaseConsumption;
  readonly source: GeneralImageAsset;
  readonly protectionMask: GeneralImageAsset | null;
  readonly pixels: GeneralImagePixels;
  readonly footprint: GeneralImageAsset | null;
  readonly isCurrent: () => boolean;
  readonly signal?: AbortSignal;
}
export interface GeneralImageNativeAdjustmentStageInput {
  readonly binding: GeneralImageSourceBinding;
  readonly source: GeneralImageAsset;
  readonly step: GeneralImageNativeAdjustmentStep;
  readonly regions: readonly GeneralImageRegionResource[];
  readonly protectionMask: GeneralImageAsset | null;
  readonly base: GeneralImageNativeAdjustmentBaseWitness | null;
  readonly canonicalRegionKey?: string | null;
  readonly areaEdit?: boolean;
  readonly areaOrigin?: import('./editScope').GeneralImageAreaOrigin;
  readonly wholePhotoScope?: import('./editScope').GeneralImageWholePhotoFlag | null;
  readonly signal: AbortSignal;
}
export interface GeneralImageStagedNativeAdjustmentStep {
  readonly stagedId: string;
  readonly pixels: GeneralImagePixels;
  readonly step: GeneralImageNativeAdjustmentStep;
  readonly canonicalRegionKey?: string | null;
  readonly wholePhotoScope?: import('./editScope').GeneralImageWholePhotoFlag | null;
}
