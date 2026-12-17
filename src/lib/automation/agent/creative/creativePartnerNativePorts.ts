import type { Document } from '@/model/Document';
import type { HistoryState } from '@/state/history';
import type { CreativeAssignmentCompiledV1, CreativeAssignmentCompileInputV1, CreativeAssignmentNativeIdsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentDraftV1, CreativeAssignmentPublicationReviewV1, CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

/** Canvas-owned runtime identities. Never persist or expose through the assignment client. */
export interface CreativePartnerNativeEnvironmentV1 {
  readonly document: Document;
  readonly history: HistoryState;
  readonly renderer: object;
  readonly bridge: object;
  readonly documentEpoch: number;
  readonly contextGeneration: number;
}

/** The owner must compensate partial native operations before returning or quarantine. */
export interface CreativePartnerResourceOwnerV1 {
  readonly retainedMemoryBytes: number;
  prepare(): boolean;
  prepareAsync?(signal?: AbortSignal): Promise<boolean>;
  verifyInstalled(): boolean;
  rollbackUnpublished(): boolean;
  undo(): void;
  redo(): void;
  disposeRetainedData(): void;
  isBlocked(): boolean;
}

export interface CreativePartnerAcceptedMaskV1 {
  readonly region: CreativeAssignmentRegionV1;
  readonly alpha8: Uint8Array;
  readonly localPreview?: boolean;
  /** Set on a mask a crop cut down to the area alone. */
  readonly coversFrame?: true;
}

/** Opaque by identity; only an adapter-private registry can resolve or consume this ticket. */
export interface CreativePartnerKeepTicketV1 { readonly token: object; }

/** Private compiler inputs, held behind a ticket; no generic Document publication entry point. */
export interface CreativePartnerKeepPreparationV1 {
  readonly review: CreativeAssignmentPublicationReviewV1;
  readonly attempt: CreativeAssignmentAttemptV1;
  readonly draft: CreativeAssignmentDraftV1;
  readonly compileInput: CreativeAssignmentCompileInputV1;
  readonly preview: CreativeAssignmentCompiledV1;
  readonly previewIds: CreativeAssignmentNativeIdsV1;
  readonly commitIds: CreativeAssignmentNativeIdsV1;
  readonly anchor: CreativePartnerNativeEnvironmentV1;
  readonly masks: readonly CreativePartnerAcceptedMaskV1[];
  readonly signal: AbortSignal;
}
