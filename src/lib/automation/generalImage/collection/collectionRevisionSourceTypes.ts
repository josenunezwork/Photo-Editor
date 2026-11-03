import type { DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';
import type { GeneralImageCapture } from '@/lib/automation/generalImage/types';
import type { CollectionArtifactIdentity, CollectionEdition, CollectionEditionStore } from './collectionEditionTypes';
import type { GeneralImageCollectionStorePort } from './collectionStoreTypes';
import type { CollectionLearningOpenReason } from './collectionLearningTypes';

declare const revisionRequestBrand: unique symbol;
export interface CollectionRevisionSourceRequest { readonly [revisionRequestBrand]: true }
export interface CollectionRevisionSourceContext {
  readonly projectId: string; readonly collectionId: string; readonly memberId: string;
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
export interface CollectionRevisionByteLease {
  readonly pngBlob: Blob;
  isCurrent(): boolean;
  validateCurrent(): Promise<boolean>;
  release(): void;
}
export interface CollectionRevisionSourceControl { readonly signal?: AbortSignal; readonly isCurrent: () => boolean }
/** A byte provider grants no identity or publication authority; acquisition verifies every byte. */
export type CollectionRevisionByteResolver = (input: Readonly<{
  edition: CollectionEdition; memberId: string; artifact: CollectionArtifactIdentity;
}> & CollectionRevisionSourceControl) => Promise<CollectionRevisionByteLease | null>;
export interface CollectionRevisionSourceInput extends CollectionRevisionSourceControl {
  readonly store: Pick<GeneralImageCollectionStorePort, 'read' | 'readPage'>;
  readonly editions: Pick<CollectionEditionStore, 'read' | 'isCurrent'>;
  readonly edition: CollectionEdition; readonly memberId: string;
  readonly artifact?: CollectionArtifactIdentity;
  readonly resolveBytes?: CollectionRevisionByteResolver;
  readonly reattached?: File;
}
export type IssueCollectionRevisionSourceResult =
  | Readonly<{ status: 'ready'; request: CollectionRevisionSourceRequest }>
  | Readonly<{ status: 'source-required' | 'refused' }>;
export type OpenCollectionRevisionSourceResult =
  | Readonly<{ status: 'ready'; owner: DocumentTabTransitionOwner; capture: GeneralImageCapture;
      context: CollectionRevisionSourceContext; isCurrent: () => boolean; validateCurrent: () => Promise<boolean> }>
  | Readonly<{ status: 'opened-without-capture'; owner: DocumentTabTransitionOwner; reason: CollectionLearningOpenReason }>
  | Readonly<{ status: 'not-opened'; reason: CollectionLearningOpenReason }>;
