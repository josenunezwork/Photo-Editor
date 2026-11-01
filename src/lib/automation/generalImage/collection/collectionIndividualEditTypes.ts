import type { DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';
import type { GeneralImageCapture } from '@/lib/automation/generalImage/types';
import type { CollectionLearningOpenReason } from './collectionLearningTypes';

declare const individualRequestBrand: unique symbol;
export interface CollectionIndividualSourceRequest { readonly [individualRequestBrand]: true }
export interface CollectionIndividualSourceContext {
  readonly projectId: string;
  readonly collectionId: string;
  readonly memberId: string;
  readonly goal: string;
  readonly visualRequirements: readonly Readonly<{ id: string; text: string }>[];
  readonly recordedFailure: Readonly<{ kind: 'recorded-collection-outcome'; outcome: 'needs-repair' | 'unresolved' }>;
}
export interface CollectionIndividualSourceLease {
  readonly pngBlob: Blob;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly sourcePixelDigest: string;
  readonly context: CollectionIndividualSourceContext;
  isCurrent(): boolean;
  validateCurrent(): Promise<boolean>;
  /** Releases staged bytes after opening; currentness remains available for the ordinary panel. */
  release(): void;
}
export type IssueCollectionIndividualSourceResult =
  | Readonly<{ status: 'ready'; request: CollectionIndividualSourceRequest }>
  | Readonly<{ status: 'source-required' }>
  | Readonly<{ status: 'refused' }>;
export type OpenCollectionIndividualSourceResult =
  | Readonly<{ status: 'ready'; owner: DocumentTabTransitionOwner; capture: GeneralImageCapture; context: CollectionIndividualSourceContext; isCurrent: () => boolean; validateCurrent: () => Promise<boolean> }>
  | Readonly<{ status: 'opened-without-capture'; owner: DocumentTabTransitionOwner; reason: CollectionLearningOpenReason }>
  | Readonly<{ status: 'not-opened'; reason: CollectionLearningOpenReason }>;
