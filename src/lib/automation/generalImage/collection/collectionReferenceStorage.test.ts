import { describe, expect, it } from 'vitest';
import { collectionSpoolKey, type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,
  GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, type GeneralImageCollectionReferencePolicy } from './collectionReferenceTypes';
import type { GeneralImageCollectionReceipt } from './collectionTypes';
import type { StoredCollectionHeader } from './collectionStoredRecords';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_SPOOL_ENCODING, GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, parseStoredCollectionReference,
  readStoredCollectionReferenceSpool, type GeneralImageCollectionStoredReference } from './collectionReferenceStorage';

const hash = (digit: string) => digit.repeat(64);
const policy: GeneralImageCollectionReferencePolicy = { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,
  assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, source: { originalSha256: hash('a'), sourcePixelDigest: hash('b'), width: 2, height: 1, encodedBytes: 64, decodeRevision: 'general-image-raster-decode-v1' },
  canonicalPngDigest: hash('c'), canonicalPngBytes: 64, bindings: [{ name: 'logo', assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID }] };
const parent: GeneralImageCollectionReceipt = { collectionId: 'collection', manifestDigest: hash('d'), ledgerId: 'ledger', admissionId: 'current', executionEpoch: 3, ledgerRevision: 9,
  retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: ['member'], canaryMemberId: 'member', continued: false, stopped: false };
const registration = { version: 'general-image-v13' as const, schema: GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, collectionId: 'collection', manifestDigest: hash('d'), ledgerId: 'ledger',
  admissionId: 'earlier', executionEpoch: 1, referenceSetDigest: hash('e'), registrationId: 'registration' };
const metadata: GeneralImageCollectionStoredReference = { storageTag: GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, revision: 1, state: 'ready', referenceSetDigest: hash('e'), reservedBytes: 0,
  thumbnailPngDigest: hash('f'), lastRegistration: registration };
const png = (size = 64) => new Blob([new Uint8Array(size)], { type: 'image/png' });
function fixture() {
  const header: StoredCollectionHeader = { fence: { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', generation: 1, collectionEpoch: 'epoch', eraseEpoch: null, forgetEpoch: null }, revision: 1,
    manifest: { schema: 'general-image-collection-v1', collectionId: 'collection', members: [{ memberId: 'member', index: 0, kind: 'image', source: { ...policy.source }, invocation: { parameters: [], referenceBindings: policy.bindings.map(binding => ({ ...binding })) }, invocationDigest: hash('1') }],
      method: { methodId: 'method', version: 1, contentDigest: hash('2'), parentDigest: null, provenance: { model: 'test', route: 'repair' }, definition: { schema: 'general-image-method-v1', name: 'Logo', purpose: 'Use the logo', appliesWhen: 'A photo is present', excludes: '', guidance: '', parameters: [], referenceSlots: [{ name: 'logo', required: true }], artifact: { kind: 'python', program: 'def edit(images, context): pass' } } },
      goal: 'Use the supplied logo', visualRequirements: [{ id: 'req', text: 'Use the exact logo' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY,
      budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 }, canaryPolicy: { kind: 'first-eligible' }, sharedReference: policy },
    manifestDigest: hash('d'), createdAt: 1, stopped: false, parentReceipt: parent, retainedBudget: parent.retained, ledgerRevision: 9, balanceRevision: 9, ownerLeaseEpoch: 'owner', metadataReservedBytes: 0, reference: metadata };
  const spool = { id: collectionSpoolKey('project', 'collection', '$reference'), storageVersion: 1 as const, sourcePng: png(), resultPng: null, previewPng: png(), overlayPng: null, referenceEncoding: GENERAL_IMAGE_COLLECTION_REFERENCE_SPOOL_ENCODING };
  const rows = (value: unknown = spool): ImageCollectionRows => ({ headers: [], items: [], sources: [], spool: [value] });
  return { header, spool, rows };
}

describe('inert collection reference storage', () => {
  it('reads closed metadata while preserving an old registration across Stop and a newer epoch', () => {
    const before = JSON.stringify(metadata);
    const loaded = parseStoredCollectionReference(metadata, policy, { ...parent, stopped: true })!;
    expect(loaded).toEqual(metadata); expect(Object.isFrozen(loaded)).toBe(true);
    expect(loaded.lastRegistration!.admissionId).toBe('earlier'); expect(loaded.lastRegistration!.executionEpoch).toBe(1);
    expect(loaded.lastRegistration).not.toBe(registration); expect(JSON.stringify(metadata)).toBe(before);
  });

  it('validates state, counters, tags, digests and required ready thumbnail without defaults', () => {
    for (const patch of [{ storageTag: 'old' }, { revision: 0 }, { state: 'unknown' }, { referenceSetDigest: 'bad' }, { reservedBytes: -1 }, { reservedBytes: 1 }, { thumbnailPngDigest: null }, { extra: true }]) {
      expect(parseStoredCollectionReference({ ...metadata, ...patch }, policy, parent)).toBeNull();
    }
    expect(parseStoredCollectionReference({ ...metadata, state: 'missing', thumbnailPngDigest: null, lastRegistration: null }, policy)).not.toBeNull();
    expect(parseStoredCollectionReference({ ...metadata, state: 'reserved', reservedBytes: 1 }, policy, parent)).not.toBeNull();
    expect(parseStoredCollectionReference({ ...metadata, state: 'reserved', reservedBytes: 0 }, policy, parent)).toBeNull();
    expect(parseStoredCollectionReference({ ...metadata, state: 'reserved', reservedBytes: 128 * 1024 * 1024 + 1 }, policy, parent)).toBeNull();
  });

  it('rejects registration digest and stable lineage substitutions while leaving epochs inert', () => {
    for (const patch of [{ referenceSetDigest: hash('0') }, { collectionId: 'other' }, { manifestDigest: hash('0') }, { ledgerId: 'other' }]) {
      expect(parseStoredCollectionReference({ ...metadata, lastRegistration: { ...registration, ...patch } }, policy, parent)).toBeNull();
    }
    expect(parseStoredCollectionReference(metadata, { ...policy, canonicalPngBytes: 8 * 1024 * 1024 + 1 }, parent)).toBeNull();
    expect(parseStoredCollectionReference({ ...metadata, lastRegistration: { ...registration, unknown: true } }, policy, parent)).toBeNull();
  });

  it('does not evaluate metadata accessors or accept binary and handle fields', () => {
    let reads = 0; const value = { ...metadata }; Object.defineProperty(value, 'state', { enumerable: true, get: () => { reads++; return 'ready'; } });
    expect(parseStoredCollectionReference(value, policy, parent)).toBeNull(); expect(reads).toBe(0);
    expect(parseStoredCollectionReference({ ...metadata, png: png() }, policy, parent)).toBeNull();
    expect(parseStoredCollectionReference({ ...metadata, handle: { kind: 'file' } }, policy, parent)).toBeNull();
  });

  it('admits only the tagged reserved spool key and returns immutable Blob references without decoding', () => {
    const f = fixture(); const value = readStoredCollectionReferenceSpool(f.rows(), f.header)!;
    expect(value).toEqual(f.spool); expect(value.sourcePng).toBe(f.spool.sourcePng); expect(Object.isFrozen(value)).toBe(true);
    expect(readStoredCollectionReferenceSpool({ ...f.rows(), spool: [] }, f.header)).toBeNull();
    expect(readStoredCollectionReferenceSpool(f.rows({ ...f.spool, id: collectionSpoolKey('project', 'other', '$reference') }), f.header)).toBeNull();
    expect(() => readStoredCollectionReferenceSpool({ ...f.rows(), spool: [f.spool, f.spool] }, f.header)).toThrow();
  });

  it('rejects untagged, extra, result, overlay, malformed and oversized reference spool fields', () => {
    const f = fixture(); const { referenceEncoding: _encoding, ...untagged } = f.spool;
    for (const value of [untagged, { ...f.spool, referenceEncoding: 'old' }, { ...f.spool, resultPng: png() }, { ...f.spool, overlayPng: png() }, { ...f.spool, mask: png() },
      { ...f.spool, sourcePng: png(65) }, { ...f.spool, sourcePng: png(8 * 1024 * 1024 + 1) }, { ...f.spool, previewPng: png(272 * 1024 + 1) }, { ...f.spool, previewPng: null },
      { ...f.spool, sourcePng: new Blob([new Uint8Array(64)]) }]) expect(() => readStoredCollectionReferenceSpool(f.rows(value), f.header)).toThrow();
    const { reference: _reference, ...missing } = f.header;
    expect(() => readStoredCollectionReferenceSpool(f.rows(), missing)).toThrow();
  });
});
