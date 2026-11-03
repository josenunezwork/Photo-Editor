import type { GeneralImageCollectionFence } from './collectionStoreTypes';

/** Inert local edition records never restore task, publication or filesystem authority. */
export const COLLECTION_EDITION_LIMITS = Object.freeze({ slots: 500, reviewsPerSlot: 4, findings: 32, editions: 32, revisions: 64, writes: 502 });
export interface CollectionArtifactIdentity {
  readonly artifactId: string; readonly pngDigest: string; readonly pngBytes: number;
  readonly pixelDigest: string; readonly width: number; readonly height: number;
}
export type CollectionArtifactOrigin =
  | Readonly<{ kind: 'collection-result'; resultDigest: string; deliveryIntentId: string | null }>
  | Readonly<{ kind: 'individual-revision'; parentArtifactId: string; parentPngDigest: string; taskId: string; candidateId: string; publicationId: string }>;
export interface CollectionEditionArtifact { readonly identity: CollectionArtifactIdentity; readonly origin: CollectionArtifactOrigin }
export interface CollectionArtifactReview {
  readonly reviewId: string; readonly artifactId: string; readonly pngDigest: string; readonly revision: number;
  readonly scope: 'whole-image' | 'region' | 'unknown'; readonly maskDigest: string | null;
  readonly verdict: 'not-reviewed' | 'partial' | 'needs-repair' | 'accepted'; readonly basis: 'automation' | 'human' | 'unknown';
  readonly independent: boolean | null; readonly criteriaDigest: string | null;
  readonly openFindingIds: readonly string[]; readonly resolvedFindingIds: readonly string[]; readonly evidenceIds: readonly string[];
}
export interface CollectionEditionSlot {
  readonly memberId: string; readonly groupId: string | null; readonly label: string; readonly sourceDigest: string | null;
  readonly artifact: CollectionEditionArtifact | null; readonly reviews: readonly CollectionArtifactReview[]; readonly selectionReason: string;
}
export interface CollectionEdition {
  readonly schema: 'collection-edition-v1'; readonly editionId: string; readonly fence: GeneralImageCollectionFence;
  readonly manifestDigest: string; readonly revision: number; readonly parentEditionDigest: string | null;
  readonly state: 'draft' | 'frozen'; readonly slots: readonly CollectionEditionSlot[]; readonly contentDigest: string;
}
export type CollectionEditionDraft = Omit<CollectionEdition, 'contentDigest'>;
export interface CollectionEditionExpectation { readonly revision: number; readonly contentDigest: string }
export interface CollectionEditionWrite {
  readonly schema: 'collection-edition-write-v1'; readonly editionId: string; readonly editionDigest: string;
  readonly memberId: string; readonly artifact: CollectionArtifactIdentity; readonly destinationId: string;
  readonly directoryName: string; readonly entryName: string; readonly intentId: string; readonly revision: number;
  readonly state: 'write-intent' | 'written' | 'uncertain' | 'cancelled';
  readonly observedPngDigest: string | null; readonly observedBytes: number | null;
}
/** Callers consume their private checked host witnesses before committing inert records. */
export interface CollectionEditionStore {
  list(fence: GeneralImageCollectionFence): Promise<readonly CollectionEdition[]>;
  read(fence: GeneralImageCollectionFence, editionId: string, revision?: number): Promise<CollectionEdition | null>;
  isCurrent(edition: CollectionEdition): Promise<boolean>;
  commit(input: Readonly<{ edition: CollectionEdition; expected: CollectionEditionExpectation | null; stillAuthorized: () => boolean }>): Promise<CollectionEdition>;
  readWrites(edition: CollectionEdition): Promise<readonly CollectionEditionWrite[]>;
  commitWrite(input: Readonly<{ edition: CollectionEdition; write: CollectionEditionWrite; expectedRevision: number | null; stillAuthorized: () => boolean }>): Promise<CollectionEditionWrite>;
}
