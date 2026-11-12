import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { collectionSpoolKey } from '@/lib/library/imageCollectionSchema';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { digestGeneralImageCollectionManifest, isIssuedGeneralImageCollectionReferenceRegistrationReceipt } from './collectionProtocol';
import { digestGeneralImageCollectionReferenceSet } from './collectionReferenceProtocol';
import { createCollectionReferenceReadPorts } from './collectionReferenceReadPorts';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, GENERAL_IMAGE_COLLECTION_REFERENCE_SPOOL_ENCODING } from './collectionReferenceStorage';
import type { CollectionStoreInternals, CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionReferencePolicy } from './collectionReferenceTypes';
import type { GeneralImageCollectionManifest } from './collectionTypes';
import type { StoredCollectionHeader } from './collectionStoredRecords';

const pixels = new Uint8Array([255, 120, 3, 1, 111, 99, 88, 0]);
const hash = (n: number) => n.toString(16).padStart(64, '0');
const png = (bytes: Uint8Array) => new Blob([Uint8Array.from(bytes).buffer], { type: 'image/png' });
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
async function fixture() {
  const bytes = encodeRgba8Png({ width: 2, height: 1, data: pixels });
  const policy: GeneralImageCollectionReferencePolicy = { version: 'general-image-collection-reference-v1', executionRevision: 'fixed-png-reference-v1',
    assetId: 'collection-reference', source: { originalSha256: hash(1), sourcePixelDigest: await sha256Bytes(pixels), width: 2, height: 1,
      encodedBytes: bytes.length + 10, decodeRevision: 'general-image-raster-decode-v1' }, canonicalPngDigest: await sha256Bytes(bytes),
    canonicalPngBytes: bytes.length, bindings: [{ name: 'logo', assetId: 'collection-reference' }] };
  const definition = { schema: 'general-image-method-v1' as const, name: 'Logo', purpose: 'Use the fixed logo', appliesWhen: 'A photo is present',
    excludes: '', guidance: '', parameters: [], referenceSlots: [{ name: 'logo', required: true }],
    artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [], referenceBindings: [{ name: 'logo', assetId: 'collection-reference' }] };
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection',
    members: [{ kind: 'image', index: 0, memberId: 'member', source: { originalSha256: hash(2), sourcePixelDigest: hash(3), width: 1,
      height: 1, encodedBytes: 4, decodeRevision: 'general-image-raster-decode-v1' }, invocation,
      invocationDigest: await digestGeneralImageMethodInvocation(invocation) }], method: { methodId: 'method', version: 1,
      contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } },
    goal: 'Use the fixed logo', visualRequirements: [{ id: 'look', text: 'The logo is visible' }], sharePreviews: true, shareImageService: false,
    imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY,
    budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 }, canaryPolicy: { kind: 'first-eligible' }, sharedReference: policy };
  const fence = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', collectionEpoch: 'epoch',
    forgetEpoch: null, eraseEpoch: null, generation: 1 };
  const referenceSetDigest = await digestGeneralImageCollectionReferenceSet(policy);
  const header: StoredCollectionHeader = { fence, revision: 1, manifest, manifestDigest: await digestGeneralImageCollectionManifest(manifest),
    createdAt: 1, stopped: false, parentReceipt: null, retainedBudget: { modelMicros: 0, imageMicros: 0, totalMicros: 0 },
    ledgerRevision: 0, balanceRevision: 0, ownerLeaseEpoch: 'lease', metadataReservedBytes: 0,
    reference: { storageTag: GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, revision: 3, state: 'ready', referenceSetDigest,
      reservedBytes: 0, thumbnailPngDigest: await sha256Bytes(bytes), lastRegistration: null } };
  const spool = { id: collectionSpoolKey('project', 'collection', '$reference'), storageVersion: 1 as const,
    referenceEncoding: GENERAL_IMAGE_COLLECTION_REFERENCE_SPOOL_ENCODING, sourcePng: png(bytes), resultPng: null, previewPng: png(bytes), overlayPng: null };
  const holder = { value: { header, items: [], rows: { headers: [], items: [], sources: [], spool: [spool] } } as CollectionStoreState, current: true };
  const casMembers: string[] = [];
  const ports: CollectionStoreInternals = { load: async () => holder.value,
    isCurrent: async (expectedFence, memberId, revision) => { casMembers.push(memberId); return holder.current && memberId === '$reference'
      && JSON.stringify(expectedFence) === JSON.stringify(holder.value.header.fence) && revision === holder.value.header.reference?.revision; },
    mutate: async () => { throw new Error('Reference readers do not mutate storage.'); } };
  return { api: createCollectionReferenceReadPorts(ports), holder, bytes, policy, header, spool, casMembers,
    input: { fence, expectedRevision: header.reference!.revision } };
}

describe('checked retained collection reference reads', () => {
  it('issues frozen canonical low-alpha bytes and rejects copied tokens without claiming original-file verification', async () => {
    const { api, input, bytes, policy, spool, casMembers } = await fixture();
    const token = (await api.readReference(input))!;
    expect(Object.isFrozen(token)).toBe(true); expect(Object.isFrozen(token.identity.source)).toBe(true);
    expect(Object.isFrozen(token.png)).toBe(true); expect(Object.isFrozen(token.thumbnail)).toBe(true);
    expect(token.png).not.toBe(spool.sourcePng); expect(new Uint8Array(await token.png.arrayBuffer())).toEqual(bytes);
    expect((await decodeRgba8Png(new Uint8Array(await token.png.arrayBuffer()))).data).toEqual(pixels);
    expect(token.identity.source.originalSha256).toBe(policy.source.originalSha256);
    expect(token.identity.source.originalSha256).not.toBe(token.identity.canonicalPngDigest);
    expect(api.isIssuedReference(token)).toBe(true); expect(await api.isReferenceCurrent(token)).toBe(true);
    expect(api.isIssuedReference({ ...token })).toBe(false); expect(await api.isReferenceCurrent({ ...token })).toBe(false);
    expect(casMembers.every(memberId => memberId === '$reference')).toBe(true);
  });

  it('keeps reference tokens current across unrelated header/item progress and rejects a reference revision or generation change', async () => {
    const { api, input, holder, header } = await fixture(); const token = (await api.readReference(input))!;
    holder.value = { ...holder.value, header: { ...header, revision: header.revision + 1 } };
    expect(await api.isReferenceCurrent(token)).toBe(true);
    holder.value = { ...holder.value, header: { ...holder.value.header, reference: { ...header.reference!, revision: header.reference!.revision + 1 } } };
    expect(await api.isReferenceCurrent(token)).toBe(false); expect(await api.readReference(input)).toBeNull();
    holder.value = { ...holder.value, header: { ...header, fence: { ...header.fence, generation: header.fence.generation + 1 } } };
    expect(await api.isReferenceCurrent(token)).toBe(false);
  });

  it('rejects missing/reserved state, absent spool, thumbnail substitution and mismatched reference set metadata', async () => {
    for (const change of ['missing', 'reserved', 'spool', 'thumbnail', 'digest'] as const) {
      const { api, input, holder, header, spool } = await fixture();
      const altered = { ...header.reference!, ...(change === 'missing' ? { state: 'missing' as const } : {}),
        ...(change === 'reserved' ? { state: 'reserved' as const, reservedBytes: 1000 } : {}),
        ...(change === 'digest' ? { referenceSetDigest: hash(95) } : {}) };
      holder.value = { ...holder.value, header: { ...header, reference: altered }, rows: { ...holder.value.rows,
        spool: change === 'spool' ? [] : [{ ...spool, ...(change === 'thumbnail' ? { previewPng: png(encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) })) } : {}) }] } };
      expect(await api.readReference(input)).toBeNull();
    }
  });

  it('rejects noncanonical encodings, altered PNG identity, substituted pixels and wrong decoded dimensions', async () => {
    for (const change of ['encoding', 'digest', 'pixels', 'dimensions'] as const) {
      const { api, input, holder, header, policy, spool } = await fixture();
      const bytes = change === 'encoding' ? encodeRgba8Png({ width: 2, height: 1, data: pixels }, { level: 0 })
        : encodeRgba8Png({ width: 2, height: 1, data: new Uint8Array([3, 4, 5, 255, 6, 7, 8, 255]) });
      const altered: GeneralImageCollectionReferencePolicy = { ...policy,
        ...(change === 'encoding' ? { canonicalPngDigest: await sha256Bytes(bytes), canonicalPngBytes: bytes.length } : {}),
        ...(change === 'digest' ? { canonicalPngDigest: hash(96) } : {}),
        ...(change === 'dimensions' ? { source: { ...policy.source, width: 1, height: 2 } } : {}) };
      holder.value = { ...holder.value, header: { ...header, manifest: { ...header.manifest, sharedReference: altered },
        reference: { ...header.reference!, referenceSetDigest: await digestGeneralImageCollectionReferenceSet(altered) } },
        rows: { ...holder.value.rows, spool: [{ ...spool, ...(change === 'encoding' || change === 'pixels' ? { sourcePng: png(bytes) } : {}) }] } };
      expect(await api.readReference(input)).toBeNull();
    }
  });

  it('rechecks reference currentness after asynchronous Blob decoding and refuses released bytes', async () => {
    const { api, input, holder, header, spool, bytes } = await fixture(); const entered = deferred(); const gate = deferred();
    class PendingBlob extends Blob { override async arrayBuffer(): Promise<ArrayBuffer> { entered.resolve(); await gate.promise; return super.arrayBuffer(); } }
    holder.value = { ...holder.value, rows: { ...holder.value.rows, spool: [{ ...spool, sourcePng: new PendingBlob([Uint8Array.from(bytes).buffer], { type: 'image/png' }) }] } };
    const pending = api.readReference(input); await entered.promise;
    holder.value = { ...holder.value, header: { ...header, reference: { ...header.reference!, revision: header.reference!.revision + 1 } } };
    gate.resolve(); expect(await pending).toBeNull();
    holder.value = { ...holder.value, header, rows: { ...holder.value.rows, spool: [spool] } };
    const token = (await api.readReference(input))!;
    holder.value = { ...holder.value, rows: { ...holder.value.rows, spool: [] } };
    expect(await api.isReferenceCurrent(token)).toBe(false);
  });

  it('reads stopped reference history without reissuing an old worker registration', async () => {
    const { api, input, holder, header } = await fixture();
    const registration = { version: 'general-image-v14' as const, schema: 'general-image-collection-reference-registration-v1' as const,
      collectionId: header.fence.collectionId, manifestDigest: header.manifestDigest, ledgerId: 'ledger', admissionId: 'old-admission',
      executionEpoch: 1, referenceSetDigest: header.reference!.referenceSetDigest, registrationId: 'old-registration' };
    holder.value = { ...holder.value, header: { ...header, stopped: true, ledgerRevision: 2, balanceRevision: 2,
      parentReceipt: { collectionId: header.fence.collectionId, manifestDigest: header.manifestDigest, ledgerId: 'ledger',
        admissionId: 'new-admission', executionEpoch: 2, ledgerRevision: 2, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 },
        authorizedMemberIds: ['member'], canaryMemberId: 'member', continued: false, stopped: true },
      reference: { ...header.reference!, lastRegistration: registration } } };
    expect(isIssuedGeneralImageCollectionReferenceRegistrationReceipt(registration)).toBe(false);
    const token = (await api.readReference(input))!;
    expect(await api.isReferenceCurrent(token)).toBe(true); expect(token).not.toHaveProperty('lastRegistration');
    expect(isIssuedGeneralImageCollectionReferenceRegistrationReceipt(registration)).toBe(false);
  });

  it('keeps an issued payload token current when only registration history and the header revision advance', async () => {
    const { api, input, holder, header } = await fixture();
    const token = (await api.readReference(input))!;
    const registration = { version: 'general-image-v14' as const, schema: 'general-image-collection-reference-registration-v1' as const,
      collectionId: header.fence.collectionId, manifestDigest: header.manifestDigest, ledgerId: 'ledger', admissionId: 'admission',
      executionEpoch: 1, referenceSetDigest: header.reference!.referenceSetDigest, registrationId: 'registration' };
    holder.value = { ...holder.value, header: { ...header, revision: header.revision + 1,
      reference: { ...header.reference!, lastRegistration: registration } } };
    expect(await api.isReferenceCurrent(token)).toBe(true);
    expect(isIssuedGeneralImageCollectionReferenceRegistrationReceipt(registration)).toBe(false);
    holder.value = { ...holder.value, header: { ...holder.value.header,
      reference: { ...header.reference!, lastRegistration: { ...registration, referenceSetDigest: hash(99) } } } };
    expect(await api.isReferenceCurrent(token)).toBe(false);
    holder.value = { ...holder.value, header: { ...holder.value.header,
      reference: { ...header.reference!, revision: header.reference!.revision + 1, lastRegistration: registration } } };
    expect(await api.isReferenceCurrent(token)).toBe(false);
    holder.value = { ...holder.value, header: { ...header, fence: { ...header.fence, generation: header.fence.generation + 1 } } };
    expect(await api.isReferenceCurrent(token)).toBe(false);
  });

  it('refuses an oversized canonical reference before reading its Blob', async () => {
    const { api, input, holder, header, policy, spool } = await fixture(); let read = false;
    class UnreadableBlob extends Blob { override async arrayBuffer(): Promise<ArrayBuffer> { read = true; throw new Error('Unexpected Blob read.'); } }
    const oversized = new UnreadableBlob([new Uint8Array(8 * 1024 * 1024 + 1)], { type: 'image/png' });
    holder.value = { ...holder.value, header: { ...header, manifest: { ...header.manifest,
      sharedReference: { ...policy, canonicalPngBytes: oversized.size } } }, rows: { ...holder.value.rows, spool: [{ ...spool, sourcePng: oversized }] } };
    expect(await api.readReference(input)).toBeNull(); expect(read).toBe(false);
  });
});
