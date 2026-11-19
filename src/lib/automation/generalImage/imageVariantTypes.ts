/** Closed same-task ORIGINAL image alternatives; broker proof remains private. */
import type {
  GENERAL_IMAGE_PROTOCOL, GeneralImageImageReceipt, GeneralImageAsset, GeneralImageImageServiceDescriptor,
  GeneralImageModelRequest, GeneralImageModelReceipt, GeneralImageServiceResult,
  GeneralImagePreview, GeneralImageRequirementInfo,
  GeneralImagePartialPreviewListener,
  GeneralImagePixels,
} from './types';
import type { GeneralImageImageServiceFailure } from './errors';
import type { GeneralImageQualityCoverage } from './qualityEvidenceTypes';

export const GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA = 'general-image-image-variants-v1' as const;
export const GENERAL_IMAGE_IMAGE_VARIANTS_REVISION = 'original-variants-reviewed-v1' as const;
export const GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION = 'accepted-restricted-selector-v1' as const;
export const GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION = 'task-intent-request-drain-v1' as const;
export type GeneralImageImageVariantCount = 1 | 2 | 3;

export interface GeneralImageImageVariantsCapability {
  readonly version: typeof GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA;
  readonly executionRevision: typeof GENERAL_IMAGE_IMAGE_VARIANTS_REVISION;
  readonly ready: boolean;
  readonly maxVariants: 3;
  readonly humanSelection?: true;
  readonly selection: typeof GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION;
  readonly revocation: typeof GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION;
}

/** Worker-reconstructed advisory capacity; no field grants execution or spending. */
export interface GeneralImageImageVariantsCapacity {
  readonly version: typeof GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA;
  readonly maxVariantsNow: 0 | 1 | 2 | 3;
  readonly remainingImageCalls: number;
  readonly imageCeilingMicros: number;
  readonly remainingImageMicros: number;
  readonly expertReviewCeilingMicros: number;
  readonly remainingReviewCalls: number;
  readonly remainingModelMicros: number;
  readonly candidateSlots: number;
  readonly selectorCalls: 1;
  readonly selectorCeilingMicros: number;
}

export interface GeneralImageImageVariantPrompt {
  readonly prompt: string;
  readonly explanation: string;
}
export interface GeneralImageImageVariantsProposal {
  readonly kind: 'image-edit-variants';
  readonly sourceAssetId: 'source';
  readonly maskAssetId: string | null;
  readonly variants: readonly GeneralImageImageVariantPrompt[];
  readonly explanation: string;
  readonly requirementIds?: readonly string[];
}

/** One common ORIGINAL+original-mask payload; prompts do not carry asset authority. */
export interface GeneralImageImageVariantsRequest {
  readonly humanSelection?: true;
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly requestId: string;
  readonly source: GeneralImageAsset;
  readonly mask: GeneralImageAsset | null;
  readonly maskOrigin?: import('./editScope').GeneralImageAreaOrigin;
  readonly editScope?: import('./editScope').GeneralImageEditScope;
  readonly variants: readonly GeneralImageImageVariantPrompt[];
  readonly imageService: GeneralImageImageServiceDescriptor;
  readonly maxCostMicrosPerCall: number;
  readonly reviewCeilingMicros: number;
  readonly selectorCeilingMicros: number;
}

/** Worker call accounting, not a fabricated provider invoice or provider-usage receipt. */
export interface GeneralImageImageVariantReceipt {
  readonly actual?: GeneralImageImageReceipt;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly batchId: string;
  readonly variantId: string;
  readonly ordinal: number;
  readonly reservedMicros: number;
  readonly retainedMicros: number;
  readonly dispatch: 'sent' | 'notSent' | 'unknown';
  readonly dispatchedAt: number | null;
  readonly settledAt: number;
}
export type GeneralImageImageVariantOutcome =
  | Readonly<{ kind: 'candidate'; receipt: GeneralImageImageVariantReceipt;
      result: GeneralImageServiceResult }>
  | Readonly<{ kind: 'failed'; receipt: GeneralImageImageVariantReceipt;
      failure: GeneralImageImageServiceFailure }>;

export interface GeneralImageImageVariantsResult {
  readonly humanSelection?: true;
  readonly version: typeof GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly requestId: string;
  readonly batchId: string;
  readonly selection: typeof GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION;
  readonly outcomes: readonly GeneralImageImageVariantOutcome[];
  readonly reviewHolds: readonly Readonly<{
    variantId: string; outputId: string; candidatePixelDigest: string; ceilingMicros: number;
  }>[];
  readonly selectorHoldMicros: number;
}

export interface GeneralImageImageVariantsSelectRequest {
  readonly version: typeof GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly batchId: string;
  readonly candidates: readonly Readonly<{ variantId: string; pixels: GeneralImagePixels }>[];
}
export interface GeneralImageImageVariantsSelectResult {
  readonly version: typeof GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly batchId: string;
  readonly outcome: 'selected' | 'single-eligible' | 'none-eligible' | 'declined' | 'invalid-choice' | 'uncertain';
  readonly selectedVariantId: string | null;
  readonly receipt: GeneralImageModelReceipt | null;
}

/** Worker-built sanitized comparative request; private alias map never reaches the model. */
export interface GeneralImageImageVariantSelectionRequest {
  readonly version: typeof GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly batchId: string;
  readonly selectionId: string;
  readonly requestDigest: string;
  readonly routingPolicyId: string;
  readonly goal: string;
  readonly userDirections: readonly string[];
  readonly requirements: readonly GeneralImageRequirementInfo[];
  readonly source: GeneralImagePreview;
  readonly candidates: readonly Readonly<{ alias: string; preview: GeneralImagePreview; coverage: GeneralImageQualityCoverage; detailAvailability: 'available' | 'unavailable' }>[];
  readonly maxModelCostMicros: number;
}
export interface GeneralImageImageVariantSelectionChoice {
  readonly selectedAlias: string | null;
  readonly explanation: string;
}
export interface GeneralImageImageVariantSelectionResult {
  readonly batchId: string;
  readonly selectionId: string;
  readonly requestDigest: string;
  readonly choice: GeneralImageImageVariantSelectionChoice | null;
  readonly receipt: GeneralImageModelReceipt;
}
export interface GeneralImageImageVariantSelectionBackend {
  selectImageVariant(request: GeneralImageImageVariantSelectionRequest, signal: AbortSignal, deadlineAt?: number): Promise<GeneralImageImageVariantSelectionResult>;
}

export interface GeneralImageImageVariantsFinishRequest {
  readonly version: typeof GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly batchId: string;
}
export interface GeneralImageImageVariantsFinishResult extends GeneralImageImageVariantsFinishRequest {
  readonly finished: true;
}

export interface GeneralImageImageVariantsWorkerPort {
  imageVariants(request: GeneralImageImageVariantsRequest, signal: AbortSignal, onOutcome?: (outcome: GeneralImageImageVariantOutcome) => Promise<void>, onPartial?: GeneralImagePartialPreviewListener): Promise<GeneralImageImageVariantsResult>;
  selectImageVariants(request: GeneralImageImageVariantsSelectRequest, signal: AbortSignal): Promise<GeneralImageImageVariantsSelectResult>;
  finishImageVariants(request: GeneralImageImageVariantsFinishRequest, signal: AbortSignal): Promise<GeneralImageImageVariantsFinishResult>;
  revokeImageVariants(request: GeneralImageImageVariantsRevokeRequest, signal: AbortSignal): Promise<GeneralImageImageVariantsRevokeResult>;
}

/** The host keeps the original intent fixed until exact batch drain acknowledgment. */
export interface GeneralImageImageVariantsRevokeRequest {
  readonly version: typeof GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly requestId: string;
}
export interface GeneralImageImageVariantsRevokeResult extends GeneralImageImageVariantsRevokeRequest {
  readonly revoked: true;
  readonly drained: true;
  readonly generationAdmitted: boolean;
  readonly imageReceipts: readonly GeneralImageImageVariantReceipt[];
  readonly drainedAt: number;
}

/** Pure size admission: no decode, provider request, mutation or automatic width reduction. */
export interface GeneralImageImageVariantsBounds {
  readonly width: number;
  readonly height: number;
  readonly hasMask: boolean;
  readonly variants: GeneralImageImageVariantCount;
  readonly availableCandidateSlots: number;
}

/** Controller-owned pending holds, transferred to existing actual model-call accounting. */
export interface GeneralImageImageVariantsReviewHolds {
  reserve(taskId: string, intentEpoch: number, count: GeneralImageImageVariantCount, reviewCeilingMicros: number, selectorCeilingMicros: number): boolean;
  bind(result: GeneralImageImageVariantsResult): boolean;
  snapshot(): Readonly<{ heldModelCalls: number; heldModelMicros: number }>;
  consume(request: GeneralImageModelRequest, ceilingMicros: number): number;
  consumeSelector(taskId: string, intentEpoch: number, batchId: string, ceilingMicros: number): number;
  clear(): void;
}

export interface GeneralImageImageVariantReviewedChoice {
  readonly ordinal: number;
  readonly candidateId: string;
  readonly hardChecksPassed: boolean;
  readonly changedPixels: number;
  readonly review: 'accepted' | 'revise' | 'rejected' | 'unreviewed';
  readonly reviewRevision: number | null;
  readonly metRequirementIds: readonly string[];
  readonly canonicalReviewBound: boolean;
  readonly modelReceipt: GeneralImageModelReceipt | null;
}
