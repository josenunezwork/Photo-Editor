/** Delivery releases full-size proof bytes while a bound review tile remains quota-counted display data. */
import { isCollectionReviewPreviewThumbnailOnly } from './collectionReviewPreview';
import type { StoredCollectionHeader, StoredCollectionItem, StoredCollectionSpool } from './collectionStoredRecords';

export function retainedCollectionReviewSpool(header: StoredCollectionHeader, item: StoredCollectionItem, spool: StoredCollectionSpool): StoredCollectionSpool | null {
  const previewOnly: StoredCollectionSpool = { ...spool, sourcePng: null, resultPng: null, overlayPng: null };
  return isCollectionReviewPreviewThumbnailOnly(header, item, previewOnly) ? previewOnly : null;
}
