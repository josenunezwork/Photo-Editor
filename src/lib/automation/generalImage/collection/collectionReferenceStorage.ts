/** Inert shared-reference metadata and its single quota-counted Library spool; byte verification remains a checked read. */
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { collectionSpoolKey, IMAGE_COLLECTION_REFERENCE_STORAGE_TAG as GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG,
  IMAGE_COLLECTION_REFERENCE_SPOOL_TAG as GENERAL_IMAGE_COLLECTION_REFERENCE_SPOOL_ENCODING, type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { collectionCount, collectionHash } from './collectionGuards';
import { parseGeneralImageCollectionReferencePolicy, parseGeneralImageCollectionReferenceRegistrationReceipt } from './collectionReferenceProtocol';
import type { GeneralImageCollectionReferencePolicy, GeneralImageCollectionReferenceRegistrationReceipt } from './collectionReferenceTypes';
import { parseGeneralImageCollectionReceipt } from './collectionProtocol';
import type { GeneralImageCollectionReceipt } from './collectionTypes';
import type { StoredCollectionHeader, StoredCollectionSpool } from './collectionStoredRecords';

export { GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, GENERAL_IMAGE_COLLECTION_REFERENCE_SPOOL_ENCODING };
export interface GeneralImageCollectionStoredReference {
  readonly storageTag: typeof GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG;
  readonly revision: number;
  readonly state: 'missing' | 'reserved' | 'ready';
  readonly referenceSetDigest: string;
  readonly reservedBytes: number;
  readonly thumbnailPngDigest: string | null;
  readonly lastRegistration: GeneralImageCollectionReferenceRegistrationReceipt | null;
}
export interface GeneralImageCollectionStoredReferenceSpool extends StoredCollectionSpool {
  readonly referenceEncoding: typeof GENERAL_IMAGE_COLLECTION_REFERENCE_SPOOL_ENCODING;
  readonly resultPng: null;
  readonly overlayPng: null;
}

/** Registration metadata binds stable lineage only; the live epoch comparison belongs to current admission guards. */
export function parseStoredCollectionReference(value: unknown, policyValue: GeneralImageCollectionReferencePolicy,
  parentValue?: GeneralImageCollectionReceipt | null): GeneralImageCollectionStoredReference | null {
  const v = readExactDataRecord(value, { required: ['storageTag', 'revision', 'state', 'referenceSetDigest', 'reservedBytes', 'thumbnailPngDigest', 'lastRegistration'] });
  const policy = parseGeneralImageCollectionReferencePolicy(policyValue);
  const parent = parentValue === undefined || parentValue === null ? null : parseGeneralImageCollectionReceipt(parentValue);
  const registration = v?.lastRegistration === null ? null : parseGeneralImageCollectionReferenceRegistrationReceipt(v?.lastRegistration);
  if (!v || !policy || parentValue !== undefined && parentValue !== null && !parent
    || v.storageTag !== GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG || !collectionCount(v.revision) || v.revision < 1 || !collectionHash(v.referenceSetDigest)
    || !collectionCount(v.reservedBytes, 128 * 1024 * 1024) || !(v.thumbnailPngDigest === null || collectionHash(v.thumbnailPngDigest))
    || v.lastRegistration !== null && !registration) return null;
  const state = v.state;
  if (state !== 'missing' && state !== 'reserved' && state !== 'ready') return null;
  if (state === 'reserved' ? v.reservedBytes < 1 : v.reservedBytes !== 0) return null;
  if (state === 'ready' && v.thumbnailPngDigest === null) return null;
  if (registration && (registration.referenceSetDigest !== v.referenceSetDigest || parent && (registration.collectionId !== parent.collectionId
    || registration.manifestDigest !== parent.manifestDigest || registration.ledgerId !== parent.ledgerId))) return null;
  return Object.freeze({ storageTag: GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, revision: v.revision, state,
    referenceSetDigest: v.referenceSetDigest, reservedBytes: v.reservedBytes, thumbnailPngDigest: v.thumbnailPngDigest, lastRegistration: registration });
}

/** Only the reserved reference key admits this tag; ordinary item spools keep their exact legacy shape. */
export function readStoredCollectionReferenceSpool(rows: ImageCollectionRows, header: StoredCollectionHeader): GeneralImageCollectionStoredReferenceSpool | null {
  const id = collectionSpoolKey(header.fence.projectId, header.fence.collectionId, '$reference');
  const matches = rows.spool.filter(value => {
    if (value === null || typeof value !== 'object') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, 'id');
    return descriptor && 'value' in descriptor && descriptor.value === id;
  });
  if (matches.length === 0) return null;
  if (matches.length !== 1 || !header.manifest.sharedReference || !header.reference) throw new Error('Corrupt collection reference spool.');
  const v = readExactDataRecord(matches[0], { required: ['id', 'storageVersion', 'sourcePng', 'resultPng', 'previewPng', 'overlayPng', 'referenceEncoding'] });
  const policy = parseGeneralImageCollectionReferencePolicy(header.manifest.sharedReference);
  const png = (value: unknown, maximum: number): value is Blob | null => value === null || value instanceof Blob && value.type === 'image/png' && value.size >= 33 && value.size <= maximum;
  if (!v || !policy || v.storageVersion !== 1 || v.referenceEncoding !== GENERAL_IMAGE_COLLECTION_REFERENCE_SPOOL_ENCODING
    || !png(v.sourcePng, 8 * 1024 * 1024) || !png(v.previewPng, 272 * 1024) || v.resultPng !== null || v.overlayPng !== null
    || v.sourcePng instanceof Blob && v.sourcePng.size !== policy.canonicalPngBytes
    || header.reference.state === 'ready' && (!v.sourcePng || !v.previewPng)) throw new Error('Corrupt collection reference spool.');
  return Object.freeze({ id, storageVersion: 1, sourcePng: v.sourcePng, resultPng: null, previewPng: v.previewPng, overlayPng: null,
    referenceEncoding: GENERAL_IMAGE_COLLECTION_REFERENCE_SPOOL_ENCODING });
}
