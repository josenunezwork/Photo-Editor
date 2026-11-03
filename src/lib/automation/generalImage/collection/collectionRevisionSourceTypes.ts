import type { DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';
import type { GeneralImageCapture } from '@/lib/automation/generalImage/types';
import type { CollectionArtifactIdentity, CollectionEdition, CollectionEditionStore } from './collectionEditionTypes';
import type { GeneralImageCollectionStorePort } from './collectionStoreTypes';
import type { CollectionLearningOpenReason } from './collectionLearningTypes';

declare const revisionRequestBrand: unique symbol;
export interface CollectionRevisionSourceRequest { readonly [revisionRequestBrand]: true }
export interface CollectionRevisionSourceContext {
  readonly projectId: string; readonly collectionId: string; readonly memberId: string;
  /** Exact store-issued object preserves its private current lifecycle access binding. */
  readonly edition: CollectionEdition;
  readonly editionId: string; readonly editionRevision: number; readonly editionDigest: string;
  readonly artifact: CollectionArtifactIdentity;
  readonly goal: string;
  readonly visualRequirements: readonly Readonly<{ id: string; text: string }>[];
}
export interface CollectionRevisionSourceLease {
  readonly pngBlob: Blob; readonly name: string; readonly width: number; readonly height: number;
  readonly sourcePixelDigest: string; readonly context: CollectionRevisionSourceContext;
  isCurrent(): boolean;
  validateCurrent(): Promise<boolean>;
  /** Drops held bytes while preserving selection validation for the opened task. */
  release(): void;
}
export interface CollectionRevisionSourceInput {
  readonly collectionStore: Pick<GeneralImageCollectionStorePort, 'read' | 'readPage' | 'readResult' | 'isResultCurrent' | 'readDestination'>;
  readonly editionStore: Pick<CollectionEditionStore, 'isCurrent' | 'readWrites' | 'readDestination' | 'readArtifactWrites' | 'readArtifactDestination'>;
  readonly edition: CollectionEdition;
  readonly memberId: string;
  readonly reattached?: File;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
}
export type IssueCollectionRevisionSourceResult =
  | Readonly<{ status: 'ready'; request: CollectionRevisionSourceRequest }>
  | Readonly<{ status: 'source-required' | 'refused' }>;
export type OpenCollectionRevisionSourceResult =
  | Readonly<{ status: 'ready'; owner: DocumentTabTransitionOwner; capture: GeneralImageCapture;
      context: CollectionRevisionSourceContext; isCurrent: () => boolean; validateCurrent: () => Promise<boolean> }>
  | Readonly<{ status: 'opened-without-capture'; owner: DocumentTabTransitionOwner; reason: CollectionLearningOpenReason }>
  | Readonly<{ status: 'not-opened'; reason: CollectionLearningOpenReason }>;
