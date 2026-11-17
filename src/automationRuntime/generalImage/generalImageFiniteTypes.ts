import type { GeneralImageQualityEvidenceCapability, GeneralImageQualityEvidence, GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { VerifiedGeneralImageCollectionReference } from './generalImageCollectionReference';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageExperimentOutcome, type GeneralImageImageServiceDescriptor, type GeneralImageMeasurement, type GeneralImageModelRequest, type GeneralImageModelRoutingPolicy, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageCollectionRepairNegative } from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import type { GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageMethodInvocation, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { VerifiedGeneralImageMethodPreparation } from './generalImageMethodPreparation';
import { createGeneralImagePreview, createGeneralImagePreviewCrop } from '@/lib/automation/generalImage/pixels';
export const GENERAL_IMAGE_FINITE_MAX_EXPERT_CALLS = 2;
/** Reservations are made durably before dispatch and retained unless a trusted result proves no dispatch. */
export interface GeneralImageFiniteCallBudget {
  reserve(kind: 'model' | 'image', micros: number): Promise<{ dispatched(): Promise<void>; releaseNotSent(): Promise<void> } | null>;
}
export type GeneralImageFiniteMethodResult = (
  | Readonly<{ status: 'ready'; taskId: string; pixels: GeneralImagePixels; candidateDigest: string; measurement: GeneralImageMeasurement; summary: string; reviewReceiptId: string }>
  | Readonly<{ status: 'needs-repair' | 'unresolved'; taskId: string; reason: string; providerBlocked?: boolean; settlementEligible?: boolean; checkedNegative?: CheckedGeneralImageFiniteNegative }>) & Readonly<{ imageReceipt?: import('@/lib/automation/generalImage/types').GeneralImageImageReceipt; qualityEvidence?: GeneralImageQualityEvidence; qualityReviewContext?: GeneralImageQualityReviewContext; preparation?: GeneralImageMethodRegionPreparationSummary; preparationOverlayPixels?: GeneralImagePixels }>;
export interface GeneralImageFiniteMethodTask {
  readonly method: GeneralImageMethodVersion;
  readonly goal: string;
  readonly visualRequirements: readonly Readonly<{ id: string; text: string }>[];
  readonly routingPolicy: GeneralImageModelRoutingPolicy;
  readonly imageService: GeneralImageImageServiceDescriptor | null;
  readonly serviceContextDigest: string | null;
  readonly budgets: Readonly<{ modelMicros: number; imageMicros: number; totalMicros: number }>;
}
export interface GeneralImageFiniteReviewCounters { modelCalls: number; inspections: number; experiments: number }
export interface CheckedGeneralImageFiniteNegative { readonly taskId: string; readonly negative: GeneralImageCollectionRepairNegative }
export interface GeneralImageFiniteMethodInput {
  readonly qualityEvidenceCapability?: GeneralImageQualityEvidenceCapability;
  readonly kind: 'collection';
  readonly task: GeneralImageFiniteMethodTask;
  readonly invocation: GeneralImageMethodInvocation;
  readonly invocationDigest: string;
  readonly requirementsDigest: string;
  readonly taskId: string;
  readonly source: GeneralImageAsset;
  readonly reference?: VerifiedGeneralImageCollectionReference;
  readonly signal: AbortSignal;
  readonly budget: GeneralImageFiniteCallBudget;
  readonly isCanary: boolean;
  readonly executeOriginalPython?: () => Promise<GeneralImageExperimentOutcome>;
  readonly prepare?: () => Promise<VerifiedGeneralImageMethodPreparation | null>;
  readonly reviewCounters?: GeneralImageFiniteReviewCounters;
  readonly collectNegative?: boolean;
  readonly rejectedCandidateDigest?: string;
  readonly preview?: typeof createGeneralImagePreview;
  readonly previewCrop?: typeof createGeneralImagePreviewCrop;
}
export type GeneralImageFiniteMethodWorker = Pick<GeneralImageWorkerPort, 'experiment' | 'imageEdit'> & Readonly<{ propose: (request: GeneralImageModelRequest, signal: AbortSignal, candidatePixelDigest: string) => ReturnType<GeneralImageWorkerPort['propose']> }>;

/** Per-attempt holds cover only the finite route sequence within the original parent allowance. */
export function generalImageFiniteItemBudget(task: Pick<GeneralImageFiniteMethodTask, 'routingPolicy' | 'method' | 'imageService'>, isCanary: boolean) {
  const critic = task.routingPolicy.critic.maxCostMicrosPerCall, expert = task.routingPolicy['expert-critic'].maxCostMicrosPerCall;
  const modelMicros = isCanary ? GENERAL_IMAGE_FINITE_MAX_EXPERT_CALLS * expert : Math.max((GENERAL_IMAGE_LIMITS.maxInspections + 1) * critic + expert, GENERAL_IMAGE_LIMITS.maxInspections * critic + GENERAL_IMAGE_FINITE_MAX_EXPERT_CALLS * expert);
  const imageMicros = task.method.definition.artifact.kind === 'image-service' ? task.imageService?.maxCostMicrosPerCall ?? 0 : 0;
  return Object.freeze({ modelMicros, imageMicros, totalMicros: modelMicros + imageMicros });
}
