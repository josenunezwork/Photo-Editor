import type { GeneralImageCohortCanarySelectionPolicy, GeneralImageCohortSelectionRequest, GeneralImageCohortSelectionResult } from './cohortSelectionTypes';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationCohortBinding, GeneralImageMethodRegionPreparationResult, GeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationTypes';
import type { GeneralImageMethodInvocation, GeneralImageMethodVersion } from './methodTypes';
import type { GeneralImageAsset, GeneralImageExperimentOutcome, GeneralImageExperimentRequest, GeneralImageImageServiceDescriptor, GeneralImageModelRequest, GeneralImageModelRoutingPolicy, GeneralImageModelTurnResult, GeneralImageServiceRequest, GeneralImageServiceResult, GeneralImageWorkerStatus } from './types';

export const GENERAL_IMAGE_COHORT_LIMITS = Object.freeze({ maxItems: 12, maxPixelsPerItem: 2_000_000, maxTotalPixels: 12_000_000, maxActive: 2 });
export interface GeneralImageComputeSourceBinding { readonly kind: 'cohort-asset'; readonly cohortId: string; readonly itemId: string; readonly manifestDigest: string; readonly sourcePixelDigest: string; readonly width: number; readonly height: number }
export interface GeneralImageCohortResultIdentity { readonly cohortId: string; readonly itemId: string; readonly manifestDigest: string; readonly sourcePixelDigest: string; readonly candidatePixelDigest: string; readonly preparation?: GeneralImageMethodRegionPreparationSummary; readonly candidatePngDigest: string; readonly methodContentDigest: string; readonly invocationDigest: string; readonly serviceContextDigest?: string; readonly visualRequirementsDigest: string }
export interface GeneralImageCohortBudgets { readonly modelMicros: number; readonly imageMicros: number; readonly totalMicros: number }
export interface GeneralImageCohortManifestItem { readonly itemId: string; readonly sourcePixelDigest: string; readonly width: number; readonly height: number; readonly invocation: GeneralImageMethodInvocation; readonly invocationDigest: string }
export interface GeneralImageCohortManifest {
  readonly cohortId: string;
  readonly canarySelectionPolicy?: GeneralImageCohortCanarySelectionPolicy;
  readonly items: readonly GeneralImageCohortManifestItem[];
  readonly method: GeneralImageMethodVersion;
  readonly goal: string;
  readonly visualRequirements: readonly Readonly<{ id: string; text: string }>[];
  readonly sharePreviews: boolean;
  readonly shareImageService: boolean;
  readonly imageService: GeneralImageImageServiceDescriptor | null;
  readonly serviceContextDigest: string | null;
  readonly routingPolicy: GeneralImageModelRoutingPolicy;
  readonly budgets: GeneralImageCohortBudgets;
}
/** Historical records predate explicit planner identity and cannot enter live admission. */
export type GeneralImageHistoricalModelRoutingPolicy = Omit<GeneralImageModelRoutingPolicy, 'plannerProvider' | 'plannerAdapterRevision'> & Readonly<{
  plannerProvider?: never; plannerAdapterRevision?: never;
}>;
export type GeneralImageHistoricalCohortManifest = Omit<GeneralImageCohortManifest, 'routingPolicy'> & Readonly<{ routingPolicy: GeneralImageHistoricalModelRoutingPolicy }>;
export type GeneralImageStoredCohortManifest = GeneralImageCohortManifest | GeneralImageHistoricalCohortManifest;
export type GeneralImageCohortPolicyIdentity =
  | Readonly<{ kind: 'current'; plannerProvider: GeneralImageModelRoutingPolicy['plannerProvider']; plannerAdapterRevision: GeneralImageModelRoutingPolicy['plannerAdapterRevision'] }>
  | Readonly<{ kind: 'historical-openai'; plannerProvider: 'openai'; plannerAdapterRevision: null }>;
export interface GeneralImageCohortAdmission { readonly version: 'general-image-v14'; readonly manifest: GeneralImageCohortManifest; readonly manifestDigest: string }
export interface GeneralImageCohortReceipt { readonly cohortId: string; readonly manifestDigest: string; readonly admissionId: string }
export interface GeneralImageCohortItemAdmission extends GeneralImageCohortReceipt { readonly version: 'general-image-v14'; readonly itemId: string; readonly taskId: string; readonly source: GeneralImageAsset }
export interface GeneralImageCohortItemReceipt extends GeneralImageCohortReceipt { readonly itemId: string; readonly taskId: string; readonly sourcePixelDigest: string; readonly methodContentDigest: string; readonly invocationDigest: string; readonly visualRequirementsDigest: string; readonly budgets: GeneralImageCohortBudgets }
export interface GeneralImageCohortStop extends GeneralImageCohortReceipt { readonly version: 'general-image-v14' }
export interface GeneralImageCohortContinue extends GeneralImageCohortReceipt { readonly version: 'general-image-v14'; readonly canaryItemId: string; readonly canaryTaskId: string; readonly candidatePixelDigest: string }
export type GeneralImageCohortItemPreparationRequest = GeneralImageMethodRegionPreparationRequest & Readonly<{ cohortBinding: GeneralImageMethodRegionPreparationCohortBinding }>;
/** Only these operations can reach the paired cohort worker; no generic path is exposed. */
export interface GeneralImageCohortWorkerPort {
  status(signal: AbortSignal): Promise<GeneralImageWorkerStatus>;
  selectRepresentative?(input: GeneralImageCohortSelectionRequest, signal: AbortSignal): Promise<GeneralImageCohortSelectionResult>;
  admitCohort(input: GeneralImageCohortAdmission, signal: AbortSignal): Promise<GeneralImageCohortReceipt>;
  admitItem(input: GeneralImageCohortItemAdmission, signal: AbortSignal): Promise<GeneralImageCohortItemReceipt>;
  continueCohort(input: GeneralImageCohortContinue, signal: AbortSignal): Promise<void>;
  stopCohort(input: GeneralImageCohortStop, signal: AbortSignal): Promise<void>;
  propose(input: GeneralImageModelRequest, signal: AbortSignal): Promise<GeneralImageModelTurnResult>;
  experiment(input: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome>;
  imageEdit(input: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
  prepareMethodRegion?(input: GeneralImageCohortItemPreparationRequest, signal: AbortSignal): Promise<GeneralImageMethodRegionPreparationResult>;
  cancel(taskId: string): Promise<void>;
}
