import type { GeneralImageCollectionExecuteRequest } from './collectionExecuteTypes';
import type { GeneralImageCollectionReferencePolicy, GeneralImageCollectionReferenceRegistrationRequest, GeneralImageCollectionReferenceRegistrationReceipt } from './collectionReferenceTypes';
import type { GeneralImageCollectionSamplePolicy, GeneralImageCollectionSelectionState, GeneralImageCollectionSelectionRequest } from './collectionSelectionTypes';
import type { GeneralImageCollectionRepairPolicy, GeneralImageCollectionRepairProof, GeneralImageCollectionRepairTrace, GeneralImageCollectionRepairProposeRequest, GeneralImageCollectionRepairProposeResult, GeneralImageCollectionRepairExecuteRequest, GeneralImageCollectionRepairExecutionResult } from './collectionRepairTypes';
import type { GeneralImageAsset, GeneralImageExperimentOutcome, GeneralImageExperimentRequest, GeneralImageModelRequest, GeneralImageModelTurnResult, GeneralImageServiceRequest, GeneralImageServiceResult, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodInvocation, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageImageServiceDescriptor, GeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult, GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';

export const GENERAL_IMAGE_COLLECTION_SCHEMA = 'general-image-collection-v1' as const;
export const GENERAL_IMAGE_COLLECTION_SOURCE_NAME = 'Source' as const;
export const GENERAL_IMAGE_COLLECTION_DECODE_REVISION = 'general-image-raster-decode-v1' as const;
export const GENERAL_IMAGE_COLLECTION_LIMITS = Object.freeze({ members: 500, encodedBytesPerMember: 32 * 1024 * 1024, pixelsPerMember: 2_000_000, stagedMembers: 12, stagedPixels: 12_000_000, activeItems: 4, metadataBytes: 4 * 1024 * 1024, pixelBytes: 128 * 1024 * 1024, jobsPerProject: 2 });
export interface GeneralImageCollectionBudgets { readonly modelMicros: number; readonly imageMicros: number; readonly totalMicros: number }
export interface GeneralImageCollectionSourceIdentity {
  readonly originalSha256: string;
  readonly sourcePixelDigest: string;
  readonly width: number;
  readonly height: number;
  readonly encodedBytes: number;
  readonly decodeRevision: typeof GENERAL_IMAGE_COLLECTION_DECODE_REVISION;
}
interface MemberBase { readonly memberId: string; readonly index: number }
export type GeneralImageCollectionMember =
  | (MemberBase & Readonly<{ kind: 'image'; source: GeneralImageCollectionSourceIdentity; invocation: GeneralImageMethodInvocation; invocationDigest: string; duplicateOfMemberId?: string }>)
  | (MemberBase & Readonly<{ kind: 'unsupported'; originalSha256: string | null; encodedBytes: number; reason: 'unsupported-format' | 'file-too-large' | 'pixel-limit' | 'decode-failed' | 'read-failed' }>);
export type GeneralImageCollectionImageMember = Extract<GeneralImageCollectionMember, { kind: 'image' }>;
export interface GeneralImageCollectionManifest {
  readonly schema: typeof GENERAL_IMAGE_COLLECTION_SCHEMA;
  readonly collectionId: string;
  readonly members: readonly GeneralImageCollectionMember[];
  readonly method: GeneralImageMethodVersion;
  readonly goal: string;
  readonly visualRequirements: readonly Readonly<{ id: string; text: string }>[];
  readonly sharePreviews: true;
  readonly shareImageService: boolean;
  readonly imageService: GeneralImageImageServiceDescriptor | null;
  readonly serviceContextDigest: string | null;
  readonly routingPolicy: GeneralImageModelRoutingPolicy;
  readonly budgets: GeneralImageCollectionBudgets;
  readonly sharedReference?: GeneralImageCollectionReferencePolicy;
  readonly numericRepair?: GeneralImageCollectionRepairPolicy;
  readonly canaryPolicy: Readonly<{ kind: 'first-eligible' }> | GeneralImageCollectionSamplePolicy;
}
export interface GeneralImageCollectionCapability { readonly version: typeof GENERAL_IMAGE_COLLECTION_SCHEMA; readonly ready: boolean }
export interface GeneralImageCollectionExecutionBinding {
  readonly referenceSetDigest?: string;
  readonly collectionId: string;
  readonly manifestDigest: string;
  readonly admissionId: string;
  readonly executionEpoch: number;
  readonly memberId: string;
  readonly attemptId: string;
}
export interface GeneralImageCollectionComputeSourceBinding extends GeneralImageCollectionExecutionBinding {
  readonly kind: 'collection-asset';
  readonly source: GeneralImageCollectionSourceIdentity;
}
export interface GeneralImageCollectionAdmission { readonly version: 'general-image-v13'; readonly manifest: GeneralImageCollectionManifest; readonly manifestDigest: string }
export interface GeneralImageCollectionReceipt {
  readonly collectionId: string;
  readonly manifestDigest: string;
  readonly ledgerId: string;
  readonly admissionId: string;
  readonly executionEpoch: number;
  readonly ledgerRevision: number;
  readonly retained: GeneralImageCollectionBudgets;
  readonly authorizedMemberIds: readonly string[];
  readonly canaryMemberId: string | null;
  readonly selection?: GeneralImageCollectionSelectionState;
  readonly continued: boolean;
  readonly stopped: boolean;
}
export interface GeneralImageCollectionResume extends GeneralImageCollectionAdmission {
  readonly ledgerId: string;
  readonly expectedExecutionEpoch: number;
  readonly expectedLedgerRevision: number;
  readonly memberIds: readonly string[];
}
export interface GeneralImageCollectionParentRequest {
  readonly version: 'general-image-v13';
  readonly collectionId: string;
  readonly manifestDigest: string;
  readonly ledgerId: string;
  readonly admissionId: string;
  readonly executionEpoch: number;
}
export interface GeneralImageCollectionItemAdmission extends GeneralImageCollectionParentRequest {
  readonly memberId: string;
  readonly attemptId: string;
  readonly taskId: string;
  readonly source: GeneralImageAsset;
  readonly sourceIdentity: GeneralImageCollectionSourceIdentity;
  readonly deadlineAt: number;
}
export interface GeneralImageCollectionItemReceipt extends GeneralImageCollectionExecutionBinding {
  readonly ledgerId: string;
  readonly ledgerRevision: number;
  readonly taskId: string;
  readonly sourceIdentity: GeneralImageCollectionSourceIdentity;
  readonly methodContentDigest: string;
  readonly invocationDigest: string;
  readonly visualRequirementsDigest: string;
  readonly budgets: GeneralImageCollectionBudgets;
  readonly deadlineAt: number;
  readonly isCanary: boolean;
}
export type GeneralImageCollectionExecutionState = 'unattempted' | 'admitted' | 'preparing' | 'executing' | 'reviewing' | 'ready' | 'needs-repair' | 'unresolved' | 'unsupported';
export type GeneralImageCollectionDeliveryState = 'not-ready' | 'awaiting-destination' | 'write-intent' | 'written' | 'delivery-uncertain' | 'handoff-requested';
export interface GeneralImageCollectionResultIdentity {
  readonly referenceSetDigest?: string;
  readonly collectionId: string;
  readonly memberId: string;
  readonly attemptId: string;
  readonly executionEpoch: number;
  readonly manifestDigest: string;
  readonly sourceOriginalSha256: string;
  readonly sourcePixelDigest: string;
  readonly methodContentDigest: string;
  readonly invocationDigest: string;
  readonly repair?: GeneralImageCollectionRepairProof;
  readonly resolvedInvocationDigest?: string;
  readonly serviceContextDigest?: string;
  readonly preparation?: GeneralImageMethodRegionPreparationSummary;
  readonly candidatePixelDigest: string;
  readonly candidatePngDigest: string;
  readonly visualRequirementsDigest: string;
  readonly reviewReceiptId: string;
}
export interface GeneralImageCollectionContinue extends GeneralImageCollectionParentRequest {
  readonly canaryMemberId: string;
  readonly canaryAttemptId: string;
  readonly candidatePixelDigest: string;
  readonly reviewReceiptId: string;
}
export interface GeneralImageCollectionItemResultRequest {
  readonly version: 'general-image-v13';
  readonly collectionBinding: GeneralImageCollectionExecutionBinding;
  readonly taskId: string;
  readonly outcome: 'ready' | 'needs-repair' | 'unresolved';
  readonly result: GeneralImageCollectionResultIdentity | null;
  readonly repair?: GeneralImageCollectionRepairTrace;
  readonly reason: string | null;
}
export interface GeneralImageCollectionItemResultReceipt {
  readonly collectionBinding: GeneralImageCollectionExecutionBinding;
  readonly ledgerId: string;
  readonly ledgerRevision: number;
  readonly taskId: string;
  readonly outcome: 'ready' | 'needs-repair' | 'unresolved';
  readonly dispatch: 'never-dispatched' | 'dispatched' | 'unknown';
  readonly retained: GeneralImageCollectionBudgets;
  readonly conclusive: boolean;
  readonly result: GeneralImageCollectionResultIdentity | null;
  readonly repair?: GeneralImageCollectionRepairTrace;
}
export interface GeneralImageCollectionRetireRequest { readonly version: 'general-image-v13'; readonly collectionBinding: GeneralImageCollectionExecutionBinding; readonly taskId: string }
export interface GeneralImageCollectionRetireReceipt { readonly collectionBinding: GeneralImageCollectionExecutionBinding; readonly taskId: string; readonly retired: true; readonly ledgerRevision: number }
/** Planned entry metadata is inert; a browser-owned grant and issued permit supply write authority. */
export interface GeneralImageCollectionDeliveryIntent {
  readonly collectionId: string;
  readonly memberId: string;
  readonly attemptId: string;
  readonly resultDigest: string;
  readonly destinationId: string;
  readonly directoryName: string;
  readonly entryName: string;
  readonly candidatePngDigest: string;
  readonly pngBytes: number;
  readonly intentId: string;
}
export interface GeneralImageCollectionDeliveryObservation { readonly intent: GeneralImageCollectionDeliveryIntent; readonly observedPngDigest: string; readonly observedBytes: number }
export interface GeneralImageCollectionWorkerPort {
  executeItem?(input: GeneralImageCollectionExecuteRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome>;
  registerReference?(input: GeneralImageCollectionReferenceRegistrationRequest, signal: AbortSignal): Promise<GeneralImageCollectionReferenceRegistrationReceipt>;
  status(signal: AbortSignal): Promise<GeneralImageWorkerStatus>;
  setAsideCollectionJournal?(signal: AbortSignal): Promise<boolean>;
  selectTrial?(input: GeneralImageCollectionSelectionRequest, signal: AbortSignal): Promise<GeneralImageCollectionReceipt>;
  admitCollection(input: GeneralImageCollectionAdmission, signal: AbortSignal): Promise<GeneralImageCollectionReceipt>;
  resumeCollection(input: GeneralImageCollectionResume, signal: AbortSignal): Promise<GeneralImageCollectionReceipt>;
  admitItem(input: GeneralImageCollectionItemAdmission, signal: AbortSignal): Promise<GeneralImageCollectionItemReceipt>;
  continueCollection(input: GeneralImageCollectionContinue, signal: AbortSignal): Promise<GeneralImageCollectionReceipt>;
  stopCollection(input: GeneralImageCollectionParentRequest, signal: AbortSignal): Promise<GeneralImageCollectionReceipt>;
  settleItem(input: GeneralImageCollectionItemResultRequest, signal: AbortSignal): Promise<GeneralImageCollectionItemResultReceipt>;
  retireItem(input: GeneralImageCollectionRetireRequest, signal: AbortSignal): Promise<GeneralImageCollectionRetireReceipt>;
  proposeRepair?(input: GeneralImageCollectionRepairProposeRequest, signal: AbortSignal): Promise<GeneralImageCollectionRepairProposeResult>;
  executeRepair?(input: GeneralImageCollectionRepairExecuteRequest, signal: AbortSignal): Promise<GeneralImageCollectionRepairExecutionResult>;
  propose(input: GeneralImageModelRequest, signal: AbortSignal): Promise<GeneralImageModelTurnResult>;
  experiment(input: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome>;
  imageEdit(input: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
  prepareMethodRegion?(input: GeneralImageMethodRegionPreparationRequest & Readonly<{ collectionBinding: GeneralImageCollectionExecutionBinding }>, signal: AbortSignal, preparedReferenceCapability?: unknown): Promise<GeneralImageMethodRegionPreparationResult>;
  cancel(taskId: string): Promise<void>;
}
