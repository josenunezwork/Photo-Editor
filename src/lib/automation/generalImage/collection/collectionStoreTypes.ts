import type { GeneralImageFiniteQualityFields } from '@/lib/automation/generalImage/finiteQualityStorage';
import type { GeneralImageMethodFence } from '@/lib/automation/generalImage/methodLibrary';
import type { GeneralImageMethodPreparedReferenceCapability, GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageCollectionPreparedReference } from './collectionReferencePrepare';
import type { GeneralImageCollectionReferenceIdentity, GeneralImageCollectionReferenceRegistrationReceipt } from './collectionReferenceTypes';
import type { GeneralImageCollectionStoredReference } from './collectionReferenceStorage';
import type { GeneralImageCollectionStoredSelection } from './collectionSampleStorage';
import type { GeneralImageCollectionSelectionResult } from './collectionSelectionTypes';
import type { GeneralImageCollectionRepairTrace } from './collectionRepairTypes';
import type { GeneralImageCollectionBudgets, GeneralImageCollectionDeliveryIntent, GeneralImageCollectionDeliveryObservation,
  GeneralImageCollectionDeliveryState, GeneralImageCollectionExecutionState, GeneralImageCollectionItemReceipt,
  GeneralImageCollectionItemResultReceipt, GeneralImageCollectionManifest, GeneralImageCollectionMember,
  GeneralImageCollectionReceipt, GeneralImageCollectionResultIdentity, GeneralImageCollectionSourceIdentity } from './collectionTypes';

declare const ticketBrand: unique symbol;
declare const leaseBrand: unique symbol;
declare const permitBrand: unique symbol;
export interface GeneralImageCollectionProjectTicket { readonly [ticketBrand]: true }
export interface GeneralImageCollectionLease { readonly [leaseBrand]: true }
export interface GeneralImageCollectionDeliveryPermit { readonly [permitBrand]: true }
export interface GeneralImageCollectionFence {
  readonly projectId: string; readonly projectIncarnation: string; readonly collectionId: string;
  readonly forgetEpoch: string | null; readonly eraseEpoch: string | null; readonly collectionEpoch: string; readonly generation: number;
}
export interface GeneralImageCollectionCounts {
  readonly total: number; readonly images: number; readonly unsupported: number; readonly duplicates: number;
  readonly unattempted: number; readonly active: number; readonly ready: number; readonly needsRepair: number; readonly unresolved: number;
  readonly awaitingDelivery: number; readonly written: number; readonly deliveryUncertain: number; readonly handoffRequested: number; readonly sourceRequired: number;
}
export interface GeneralImageCollectionSnapshot {
  readonly fence: GeneralImageCollectionFence; readonly revision: number; readonly manifest: GeneralImageCollectionManifest;
  readonly manifestDigest: string; readonly createdAt: number; readonly stopped: boolean; readonly counts: GeneralImageCollectionCounts;
  readonly reference?: GeneralImageCollectionStoredReference;
  readonly selection?: GeneralImageCollectionStoredSelection;
  readonly parentReceipt: GeneralImageCollectionReceipt | null; readonly retainedBudget: GeneralImageCollectionBudgets;
  readonly ledgerRevision: number;
  readonly heldBudget: GeneralImageCollectionBudgets; readonly remainingBudget: GeneralImageCollectionBudgets;
  readonly committedBytes: number; readonly reservedBytes: number; readonly metadataBytes: number;
}
export interface GeneralImageCollectionItemSnapshot extends GeneralImageFiniteQualityFields {
  readonly member: GeneralImageCollectionMember; readonly memberId: string; readonly name: string; readonly revision: number;
  readonly executionState: GeneralImageCollectionExecutionState; readonly deliveryState: GeneralImageCollectionDeliveryState;
  readonly sourceRequired: boolean; readonly attemptId: string | null; readonly taskId: string | null; readonly deadlineAt: number | null;
  readonly result: GeneralImageCollectionResultIdentity | null; readonly repair?: GeneralImageCollectionRepairTrace; readonly preparation?: GeneralImageMethodRegionPreparationSummary;
  readonly reason: string | null; readonly deliveryIntent: GeneralImageCollectionDeliveryIntent | null;
}
export interface GeneralImageCollectionCreateInput {
  readonly projectId: string; readonly projectTicket: GeneralImageCollectionProjectTicket;
  readonly manifest: GeneralImageCollectionManifest; readonly manifestDigest: string;
  readonly names: readonly Readonly<{ memberId: string; name: string }>[];
  readonly preparedReference?: GeneralImageCollectionPreparedReference; readonly stillAuthorized?: () => boolean;
  readonly preparedReferenceCapability?: GeneralImageMethodPreparedReferenceCapability;
}
export interface GeneralImageCollectionItemWrite {
  readonly fence: GeneralImageCollectionFence; readonly memberId: string; readonly expectedRevision: number; readonly stillAuthorized: () => boolean;
}
export interface GeneralImageCollectionStageInput extends GeneralImageCollectionItemWrite {
  readonly sourceIdentity: GeneralImageCollectionSourceIdentity; readonly sourcePng: Blob; readonly previewPng?: Blob | null;
}
export interface GeneralImageCollectionAttemptReservation extends GeneralImageCollectionItemWrite {
  readonly attemptId: string; readonly taskId: string; readonly deadlineAt: number; readonly budget: GeneralImageCollectionBudgets;
}
export interface GeneralImageCollectionAttemptCommit extends GeneralImageCollectionItemWrite, GeneralImageFiniteQualityFields {
  readonly receipt: GeneralImageCollectionItemResultReceipt; readonly resultPng?: Blob; readonly previewPng?: Blob | null;
  readonly preparation?: GeneralImageMethodRegionPreparationSummary; readonly preparationOverlayThumbnail?: Blob | null; readonly reason?: string;
}
export interface GeneralImageCollectionCheckedSource {
  readonly fence: GeneralImageCollectionFence; readonly memberId: string; readonly revision: number;
  readonly sourceIdentity: GeneralImageCollectionSourceIdentity; readonly png: Blob;
}
export interface GeneralImageCollectionCheckedResult {
  readonly fence: GeneralImageCollectionFence; readonly memberId: string; readonly revision: number;
  readonly identity: GeneralImageCollectionResultIdentity; readonly png: Blob;
}
export interface GeneralImageCollectionCanaryPreviewToken extends GeneralImageCollectionCheckedResult {
  readonly source: Blob; readonly result: Blob; readonly preparation?: GeneralImageMethodRegionPreparationSummary; readonly overlay: Blob | null;
}
/** Display-only pixels never satisfy result, canary, delivery or execution token checks. */
export interface GeneralImageCollectionReviewRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface GeneralImageCollectionReviewPreview {
  readonly fence: GeneralImageCollectionFence; readonly memberId: string; readonly revision: number; readonly png: Blob;
  readonly kind: 'before-after' | 'result-only'; readonly width: number; readonly height: number;
  readonly beforeRect: GeneralImageCollectionReviewRect | null; readonly afterRect: GeneralImageCollectionReviewRect;
}
export interface GeneralImageCollectionReviewEntry { readonly item: GeneralImageCollectionItemSnapshot; readonly preview: GeneralImageCollectionReviewPreview | null }
export interface GeneralImageCollectionCheckedReference {
  readonly fence: GeneralImageCollectionFence; readonly revision: number; readonly referenceSetDigest: string;
  readonly identity: GeneralImageCollectionReferenceIdentity; readonly png: Blob; readonly thumbnail: Blob;
}
export interface GeneralImageCollectionWriteIntent {
  readonly fence: GeneralImageCollectionFence; readonly memberId: string; readonly revision: number;
  readonly intent: GeneralImageCollectionDeliveryIntent;
}
export interface GeneralImageCollectionDestinationRecord {
  readonly destinationId: string; readonly directoryName: string; readonly handle: FileSystemDirectoryHandle;
}
export interface GeneralImageCollectionStorePort {
  captureProjectTicket(projectId: string, methodFence: GeneralImageMethodFence): Promise<GeneralImageCollectionProjectTicket | null>;
  withLease<T>(collectionId: string, work: (lease: GeneralImageCollectionLease) => Promise<T>): Promise<T | null>;
  create(input: GeneralImageCollectionCreateInput, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionSnapshot>;
  read(projectId: string, collectionId: string): Promise<GeneralImageCollectionSnapshot | null>;
  /** One collection that cannot be read is left out and named to `onUnreadable`; when none can be read this rejects. */
  list(projectId: string, onUnreadable?: (collectionId: string) => void): Promise<readonly GeneralImageCollectionSnapshot[]>;
  readPage(input: Readonly<{ fence: GeneralImageCollectionFence; offset: number; limit: number }>): Promise<readonly GeneralImageCollectionItemSnapshot[]>;
  readReviewPage(input: Readonly<{ fence: GeneralImageCollectionFence; offset: number; limit: number }>): Promise<readonly GeneralImageCollectionReviewEntry[]>;
  isReviewPreviewCurrent(preview: GeneralImageCollectionReviewPreview): Promise<boolean>;
  recordParentReceipt(input: Readonly<{ fence: GeneralImageCollectionFence; expectedRevision: number; receipt: GeneralImageCollectionReceipt; stillAuthorized: () => boolean }>, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionSnapshot>;
  readReference(input: Readonly<{ fence: GeneralImageCollectionFence; expectedRevision: number }>): Promise<GeneralImageCollectionCheckedReference | null>;
  isReferenceCurrent(reference: GeneralImageCollectionCheckedReference): Promise<boolean>;
  reattachReference(input: Readonly<{ fence: GeneralImageCollectionFence; expectedRevision: number; preparedReference: GeneralImageCollectionPreparedReference; stillAuthorized: () => boolean }>, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionSnapshot>;
  recordReferenceRegistration(input: Readonly<{ reference: GeneralImageCollectionCheckedReference; receipt: GeneralImageCollectionReferenceRegistrationReceipt; stillAuthorized: () => boolean }>, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionSnapshot>;
  reserveSampleSelection(input: Readonly<{ fence: GeneralImageCollectionFence; expectedRevision: number; stillAuthorized: () => boolean }>, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionSnapshot>;
  recordSampleSelection(input: Readonly<{ fence: GeneralImageCollectionFence; expectedRevision: number; result: GeneralImageCollectionSelectionResult; stillAuthorized: () => boolean }>, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionSnapshot>;
  reserveStage(input: GeneralImageCollectionItemWrite & Readonly<{ sourceIdentity: GeneralImageCollectionSourceIdentity }>, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionItemSnapshot>;
  noteSourceIssue(input: GeneralImageCollectionItemWrite & Readonly<{ reason: string }>, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionItemSnapshot>;
  stageItem(input: GeneralImageCollectionStageInput, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionItemSnapshot>;
  reserveAttempt(input: GeneralImageCollectionAttemptReservation, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionItemSnapshot>;
  recordItemReceipt(input: GeneralImageCollectionItemWrite & Readonly<{ receipt: GeneralImageCollectionItemReceipt }>, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionItemSnapshot>;
  recordRepairTrace(input: GeneralImageCollectionItemWrite & Readonly<{ trace: GeneralImageCollectionRepairTrace }>, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionItemSnapshot>;
  markDispatched(input: GeneralImageCollectionItemWrite, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionItemSnapshot>;
  commitAttempt(input: GeneralImageCollectionAttemptCommit, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionItemSnapshot>;
  releaseStagedSource(input: GeneralImageCollectionItemWrite, lease: GeneralImageCollectionLease): Promise<void>;
  stop(fence: GeneralImageCollectionFence, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionSnapshot>;
  quarantineInflight(projectId: string, collectionId: string, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionSnapshot | null>;
  readSource(input: Readonly<{ fence: GeneralImageCollectionFence; memberId: string; expectedRevision: number }>): Promise<GeneralImageCollectionCheckedSource | null>;
  isSourceCurrent(source: GeneralImageCollectionCheckedSource): Promise<boolean>;
  readResult(input: Readonly<{ fence: GeneralImageCollectionFence; memberId: string; expectedRevision: number }>): Promise<GeneralImageCollectionCheckedResult | null>;
  isResultCurrent(result: GeneralImageCollectionCheckedResult): Promise<boolean>;
  readCanary(input: Readonly<{ fence: GeneralImageCollectionFence; memberId: string; expectedRevision: number }>): Promise<GeneralImageCollectionCanaryPreviewToken | null>;
  isCanaryCurrent(token: GeneralImageCollectionCanaryPreviewToken): Promise<boolean>;
  saveSourceHandle(input: GeneralImageCollectionItemWrite & Readonly<{ handle: FileSystemFileHandle }>): Promise<void>;
  readSourceHandle(fence: GeneralImageCollectionFence, memberId: string): Promise<FileSystemFileHandle | null>;
  saveDestination(fence: GeneralImageCollectionFence, destination: GeneralImageCollectionDestinationRecord): Promise<void>;
  readDestination(fence: GeneralImageCollectionFence): Promise<GeneralImageCollectionDestinationRecord | null>;
  issueDeliveryPermit(result: GeneralImageCollectionCheckedResult): Promise<GeneralImageCollectionDeliveryPermit | null>;
  issueReviewedDeliveryRetryPermit(result: GeneralImageCollectionCheckedResult, expectedIntentId: string): Promise<GeneralImageCollectionDeliveryPermit | null>;
  beginWriteIntent(permit: GeneralImageCollectionDeliveryPermit, intent: GeneralImageCollectionDeliveryIntent, stillAuthorized: () => boolean): Promise<GeneralImageCollectionWriteIntent>;
  isWriteIntentCurrent(intent: GeneralImageCollectionWriteIntent): Promise<boolean>;
  readWriteIntent(fence: GeneralImageCollectionFence, memberId: string): Promise<GeneralImageCollectionWriteIntent | null>;
  verifyWritten(intent: GeneralImageCollectionWriteIntent, observation: GeneralImageCollectionDeliveryObservation, stillAuthorized: () => boolean): Promise<void>;
  markDeliveryUncertain(intent: GeneralImageCollectionWriteIntent, reason: string): Promise<void>;
  recordHandoff(permit: GeneralImageCollectionDeliveryPermit, stillAuthorized: () => boolean): Promise<void>;
  delete(fence: GeneralImageCollectionFence, lease: GeneralImageCollectionLease): Promise<void>;
}
