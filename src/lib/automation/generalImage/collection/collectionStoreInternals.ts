import type { ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import type { GeneralImageCollectionCheckedResult, GeneralImageCollectionFence } from './collectionStoreTypes';
import type { StoredCollectionHeader, StoredCollectionItem, StoredCollectionSpool } from './collectionStoredRecords';

/** Private storage composition ports; they are never exposed to model requests or UI actions. */
export interface CollectionStoreState {
  readonly header: StoredCollectionHeader; readonly items: readonly StoredCollectionItem[]; readonly rows: ImageCollectionRows;
}
export interface CollectionStoreMutation<T> {
  readonly header?: StoredCollectionHeader; readonly items?: readonly StoredCollectionItem[]; readonly spool?: readonly StoredCollectionSpool[];
  readonly sources?: readonly unknown[]; readonly deleteSpool?: readonly string[]; readonly deleteSources?: readonly string[];
  readonly result: (state: CollectionStoreState) => T;
}
export interface CollectionStoreInternals {
  load(fence: GeneralImageCollectionFence): Promise<CollectionStoreState>;
  mutate<T>(fence: GeneralImageCollectionFence, work: (state: CollectionStoreState) => CollectionStoreMutation<T>): Promise<T>;
  isCurrent(fence: GeneralImageCollectionFence, memberId: string, revision: number): Promise<boolean>;
}
export interface CollectionResultIssuance {
  isIssuedResult(result: GeneralImageCollectionCheckedResult): boolean;
}
