import type { GeneralImageExperimentOutcome, GeneralImageModelReceipt, GeneralImagePreview } from '@/lib/automation/generalImage/types';
import type { GeneralImageCollectionExecutionBinding } from './collectionTypes';

export const GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA = 'general-image-collection-numeric-repair-v1' as const;
export const GENERAL_IMAGE_COLLECTION_REPAIR_LIMITS = /*#__PURE__*/ Object.freeze({ parameters: 8, changes: 2, modelCalls: 13, experiments: 2, summary: 400, issues: 4, issueCharacters: 160, metadataBytes: 4096 });
export interface GeneralImageCollectionRepairPolicy { readonly version: typeof GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA; readonly numericParameters: readonly string[] }
export interface GeneralImageCollectionRepairCapability { readonly version: typeof GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA; readonly ready: boolean }
export interface GeneralImageCollectionRepairChange { readonly name: string; readonly value: number }
export type GeneralImageCollectionRepairDeclineReason = 'not-numeric' | 'insufficient-evidence' | 'no-useful-adjustment' | 'invalid-proposal' | 'unavailable';
export type GeneralImageCollectionRepairProposal =
  | Readonly<{ kind: 'adjust'; changes: readonly GeneralImageCollectionRepairChange[]; reason: null }>
  | Readonly<{ kind: 'decline'; changes: readonly []; reason: 'not-numeric' | 'insufficient-evidence' | 'no-useful-adjustment' }>;
export interface GeneralImageCollectionRepairNegative {
  readonly candidatePixelDigest: string;
  readonly reviewReceiptId: string;
  readonly verdict: 'revise' | 'reject';
  readonly summary: string;
  readonly issues: readonly string[];
  readonly metRequirementIds: readonly string[];
  readonly unmetRequirementIds: readonly string[];
}
/** Retained provenance describes the private variant without recreating its one-use execution entry. */
export interface GeneralImageCollectionRepairProof {
  readonly schema: typeof GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA;
  readonly variantId: string;
  readonly sourcePixelDigest: string;
  readonly methodContentDigest: string;
  readonly originalInvocationDigest: string;
  readonly variantInvocationDigest: string;
  readonly negative: GeneralImageCollectionRepairNegative;
  readonly negativeDigest: string;
  readonly changes: readonly GeneralImageCollectionRepairChange[];
  readonly proposalReceipt: GeneralImageModelReceipt;
  readonly deadlineAt: number;
}
export interface GeneralImageCollectionRepairVariantReceipt extends GeneralImageCollectionRepairProof {
  readonly collectionBinding: GeneralImageCollectionExecutionBinding;
  readonly taskId: string;
}
export interface GeneralImageCollectionRepairProposeRequest {
  readonly version: 'general-image-v13';
  readonly collectionBinding: GeneralImageCollectionExecutionBinding;
  readonly taskId: string;
  readonly originalCandidateDigest: string;
  readonly originalReviewReceiptId: string;
}
export type GeneralImageCollectionRepairProposeResult =
  | Readonly<{ status: 'variant-issued'; variant: GeneralImageCollectionRepairVariantReceipt }>
  | Readonly<{ status: 'declined'; negative: GeneralImageCollectionRepairNegative; reason: GeneralImageCollectionRepairDeclineReason; proposalReceipt: GeneralImageModelReceipt | null }>;
export interface GeneralImageCollectionRepairExecuteRequest { readonly version: 'general-image-v13'; readonly collectionBinding: GeneralImageCollectionExecutionBinding; readonly taskId: string; readonly variantId: string }
export interface GeneralImageCollectionRepairExecutionResult { readonly variant: GeneralImageCollectionRepairVariantReceipt; readonly outcome: GeneralImageExperimentOutcome }
export type GeneralImageCollectionRepairPhase = 'original' | 'original-negative' | 'proposing-repair' | 'variant-issued' | 'repair-executing' | 'repair-reviewing' | 'terminal';
export type GeneralImageCollectionRepairTrace =
  | Readonly<{ phase: 'original-negative'; negative: GeneralImageCollectionRepairNegative }>
  | Readonly<{ phase: 'declined'; negative: GeneralImageCollectionRepairNegative; declineReason: GeneralImageCollectionRepairDeclineReason; proposalReceipt: GeneralImageModelReceipt | null }>
  | Readonly<{ phase: 'variant-issued' | 'repair-executed'; variant: GeneralImageCollectionRepairProof }>;
export interface GeneralImageCollectionRepairModelParameter { readonly name: string; readonly min: number; readonly max: number; readonly current: number }
export interface GeneralImageCollectionRepairModelRequest {
  readonly taskId: string;
  readonly intentEpoch: 0;
  readonly routingPolicyId: string;
  readonly model: string;
  readonly modelCeilingMicros: number;
  readonly goal: string;
  readonly visualRequirements: readonly Readonly<{ id: string; text: string }>[];
  readonly method: Readonly<{ name: string; purpose: string; appliesWhen: string; excludes: string }>;
  readonly parameters: readonly GeneralImageCollectionRepairModelParameter[];
  readonly negative: Readonly<{ verdict: 'revise' | 'reject'; summary: string; issues: readonly string[] }>;
  readonly previews: Readonly<{ source: GeneralImagePreview; rejectedResult: GeneralImagePreview }>;
}
export interface GeneralImageCollectionRepairModelResult { readonly proposal: GeneralImageCollectionRepairProposal | null; readonly receipt: GeneralImageModelReceipt }
export interface GeneralImageCollectionRepairBackend { proposeCollectionRepair(request: GeneralImageCollectionRepairModelRequest, signal: AbortSignal, deadlineAt: number): Promise<GeneralImageCollectionRepairModelResult> }

/** Host-only issuance context is compared privately and is not persisted inside trace JSON. */
export interface GeneralImageCollectionRepairContext {
  readonly collectionBinding: GeneralImageCollectionExecutionBinding;
  readonly taskId: string;
  readonly sourcePixelDigest: string;
  readonly methodContentDigest: string;
  readonly originalInvocationDigest: string;
  readonly deadlineAt: number;
}
