import type { GeneralImageFiniteQualityFields } from './finiteQualityStorage';
import type { CheckedRepairSource, RepairSourceRequest } from './repairTypes';
import type { GeneralImageMethodFence } from './methodLibrary';
import type { GeneralImageMethodInvocation } from './methodTypes';
import type { GeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationTypes';
import type { GeneralImageCohortSelectionReservation, GeneralImageCohortSelectionResult } from './cohortSelectionTypes';
import type { GeneralImageCohortBudgets, GeneralImageCohortManifest, GeneralImageStoredCohortManifest, GeneralImageCohortResultIdentity } from './cohortTypes';

declare const projectTicketBrand: unique symbol;
/** Captured before source preprocessing and never reconstructed from persisted metadata. */
export interface GeneralImageCohortProjectTicket { readonly [projectTicketBrand]: true }

declare const leaseBrand: unique symbol;
/** Valid only while the resource-scoped exclusive Web Lock callback is active. */
export interface GeneralImageCohortLease { readonly [leaseBrand]: true }
export type GeneralImageCohortItemState = 'queued' | 'working' | 'ready' | 'needs-repair' | 'unresolved';
export interface GeneralImageCohortFence {
  readonly projectId: string; readonly cohortId: string; readonly projectIncarnation: string;
  readonly forgetEpoch: string | null; readonly eraseEpoch: string | null; readonly cohortEpoch: string; readonly generation: number;
}
export interface GeneralImageCohortStoredItem extends GeneralImageFiniteQualityFields {
  readonly taskId?: string;
  readonly itemId: string; readonly revision: number; readonly state: GeneralImageCohortItemState;
  readonly sourcePixelDigest: string; readonly sourcePngDigest: string; readonly width: number; readonly height: number;
  readonly name: string; readonly thumbnail: Blob | null; readonly resultThumbnail: Blob | null;
  readonly preparation?: GeneralImageMethodRegionPreparationSummary;
  readonly preparationOverlayThumbnail?: Blob | null;
  readonly preparationOverlayPngDigest?: string | null;
  readonly identity: GeneralImageCohortResultIdentity | null; readonly reviewReceiptId: string | null;
  readonly reservedBytes: number; readonly reservedBudget: GeneralImageCohortBudgets;
  readonly dispatched: boolean; readonly opened: boolean; readonly reason: string | null;
}
export interface GeneralImageCohortSnapshot<Manifest extends GeneralImageStoredCohortManifest = GeneralImageStoredCohortManifest> {
  readonly fence: GeneralImageCohortFence; readonly manifest: Manifest; readonly manifestDigest: string;
  readonly createdAt: number; readonly stopped: boolean; readonly items: readonly GeneralImageCohortStoredItem[];
  readonly committedBytes: number; readonly reservedBytes: number;
  readonly reservedBudget: GeneralImageCohortBudgets;
  readonly selection?: GeneralImageCohortSelectionState;
  readonly selectionReservedBytes?: number;
}
/** Selection records are inert history; only a live lease and newly issued result may advance them. */
export type GeneralImageCohortSelectionState =
  | Readonly<{ status: 'pending'; revision: number }>
  | Readonly<{ status: 'selecting'; revision: number; reservation: GeneralImageCohortSelectionReservation }>
  | (Readonly<{ revision: number }> & GeneralImageCohortSelectionResult);
export interface GeneralImageCohortSelectionWrite {
  readonly fence: GeneralImageCohortFence; readonly expectedRevision: number; readonly stillAuthorized: () => boolean;
}
export interface GeneralImageCohortSelectionReserve extends GeneralImageCohortSelectionWrite { readonly admissionId: string }
export interface GeneralImageCohortSelectionRecord extends GeneralImageCohortSelectionWrite { readonly result: GeneralImageCohortSelectionResult }
export interface GeneralImageCohortSourceInput {
  readonly itemId: string; readonly name: string; readonly sourcePng: Blob; readonly thumbnail: Blob | null;
}
export interface GeneralImageCohortSubsetRequest {
  readonly fence: GeneralImageCohortFence;
  readonly manifestDigest: string;
  /** Members retain manifest order; duplicates and reordered selections fail closed. */
  readonly items: readonly Readonly<{ itemId: string; expectedRevision: number; sourcePixelDigest: string; sourcePngDigest: string }>[];
}
declare const checkedOriginalsBrand: unique symbol;
/** Issued by the local store; persisted metadata cannot recreate current originals. */
export interface CheckedGeneralImageCohortOriginals extends GeneralImageCohortSubsetRequest {
  readonly [checkedOriginalsBrand]: true;
  readonly goal: string;
  readonly sourceMethodDigest: string;
  readonly sources: readonly Readonly<{
    itemId: string; name: string; width: number; height: number; png: Blob;
    sourcePixelDigest: string; sourcePngDigest: string; invocation: GeneralImageMethodInvocation;
  }>[];
}
export interface GeneralImageCohortCreateInput {
  readonly projectId: string; readonly projectTicket: GeneralImageCohortProjectTicket; readonly manifest: GeneralImageCohortManifest; readonly manifestDigest: string;
  readonly sources: readonly GeneralImageCohortSourceInput[];
  readonly checkedOriginals?: CheckedGeneralImageCohortOriginals;
  /** Runtime-only preview bytes are never included in the persisted cohort row. */
  readonly selectionSheetPng?: Uint8Array;
}
export interface GeneralImageCohortItemWrite {
  readonly fence: GeneralImageCohortFence; readonly itemId: string; readonly expectedRevision: number;
}
export interface GeneralImageCohortReservation extends GeneralImageCohortItemWrite {
  readonly taskId?: string;
  readonly reservedBytes: number; readonly budget: GeneralImageCohortBudgets;
}
export interface GeneralImageCohortItemCommit extends GeneralImageCohortItemWrite, GeneralImageFiniteQualityFields {
  readonly state: 'ready' | 'needs-repair' | 'unresolved';
  readonly resultPng?: Blob; readonly resultThumbnail?: Blob | null;
  readonly preparation?: GeneralImageMethodRegionPreparationSummary;
  readonly preparationOverlayThumbnail?: Blob | null;
  readonly identity?: GeneralImageCohortResultIdentity; readonly reviewReceiptId?: string;
  readonly reason?: string;
  readonly stillAuthorized?: () => boolean;
  /** Host-summed full dispatched call ceilings; omitted for uncertain outcomes. */
  readonly retainedBudget?: GeneralImageCohortBudgets;
}
export interface GeneralImageCohortReadyResult {
  readonly fence: GeneralImageCohortFence; readonly itemId: string; readonly revision: number;
  readonly identity: GeneralImageCohortResultIdentity; readonly reviewReceiptId: string; readonly png: Blob;
}
/** Issued from a checked settled item; the overlay is display-only and cannot restore a region handle. */
export interface GeneralImageCohortPreparation extends GeneralImageCohortItemWrite {
  readonly preparation: GeneralImageMethodRegionPreparationSummary;
  readonly overlayThumbnail: Blob | null;
  readonly overlayPngDigest: string | null;
}
/** All writes require the same live lease; stored snapshots never restore external authority. */
export interface GeneralImageCohortStorePort {
  captureProjectTicket(projectId: string, methodFence: GeneralImageMethodFence): Promise<GeneralImageCohortProjectTicket | null>;
  withLease<T>(cohortId: string, work: (lease: GeneralImageCohortLease) => Promise<T>): Promise<T | null>;
  quarantineInflight(projectId: string, cohortId: string, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot | null>;
  create(input: GeneralImageCohortCreateInput, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot<GeneralImageCohortManifest>>;
  read(projectId: string, cohortId: string): Promise<GeneralImageCohortSnapshot | null>;
  list(projectId: string): Promise<readonly GeneralImageCohortSnapshot[]>;
  readSubsetOriginals(request: GeneralImageCohortSubsetRequest): Promise<CheckedGeneralImageCohortOriginals | null>;
  isSubsetOriginalsCurrent(originals: CheckedGeneralImageCohortOriginals): Promise<boolean>;
  readRepairSource(request: RepairSourceRequest): Promise<CheckedRepairSource | null>;
  isRepairSourceCurrent(source: CheckedRepairSource): Promise<boolean>;
  readSource(fence: GeneralImageCohortFence, itemId: string): Promise<Blob>;
  readPreparation(request: GeneralImageCohortItemWrite): Promise<GeneralImageCohortPreparation | null>;
  isPreparationCurrent(preparation: GeneralImageCohortPreparation): Promise<boolean>;
  reserveSelection(input: GeneralImageCohortSelectionReserve, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot>;
  recordSelection(input: GeneralImageCohortSelectionRecord, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot>;
  reserveItem(input: GeneralImageCohortReservation, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot>;
  markDispatched(input: GeneralImageCohortItemWrite, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot>;
  commitItem(input: GeneralImageCohortItemCommit, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot>;
  stop(fence: GeneralImageCohortFence, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot>;
  readReadyResult(projectId: string, cohortId: string, itemId: string): Promise<GeneralImageCohortReadyResult | null>;
  isReadyResultCurrent(result: GeneralImageCohortReadyResult): Promise<boolean>;
  markOpened(result: GeneralImageCohortReadyResult, lease: GeneralImageCohortLease): Promise<void>;
  delete(fence: GeneralImageCohortFence, lease: GeneralImageCohortLease): Promise<void>;
}
