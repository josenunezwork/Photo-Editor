/** Reference attachment reserves capacity before private byte copying; registration history never restores a worker asset. */
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png, isRgba8Png } from '@/lib/image/pngDecoder';
import { collectionSpoolKey } from '@/lib/library/imageCollectionSchema';
import { collectionSnapshot } from './collectionAccounting';
import { isPreparedGeneralImageCollectionReference, type GeneralImageCollectionPreparedReference } from './collectionReferencePrepare';
import { parseGeneralImageCollectionReferencePolicy } from './collectionReferenceProtocol';
import { isIssuedGeneralImageCollectionReferenceRegistrationReceipt } from './collectionProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_SPOOL_ENCODING, type GeneralImageCollectionStoredReferenceSpool } from './collectionReferenceStorage';
import type { GeneralImageCollectionReferencePolicy } from './collectionReferenceTypes';
import type { CollectionStoreInternals } from './collectionStoreInternals';
import type { GeneralImageCollectionCheckedReference, GeneralImageCollectionLease, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from './collectionStoreTypes';

const MAX_THUMBNAIL = 272 * 1024;
const same = (left: unknown, right: unknown) => canonicalStableJson(left, { maxDepth: 8, maxNodes: 200, maxStringCodeUnits: 6000, maxUtf8Bytes: 12000 }) === canonicalStableJson(right, { maxDepth: 8, maxNodes: 200, maxStringCodeUnits: 6000, maxUtf8Bytes: 12000 });
function immutable<T>(value: T): T { const copy = structuredClone(value); const freeze = (entry: unknown): void => { if (entry && typeof entry === 'object') { for (const child of Object.values(entry)) freeze(child); Object.freeze(entry); } }; freeze(copy); return copy; }
export function collectionReferenceReservationBytes(policy: GeneralImageCollectionReferencePolicy): number {
  return 6 * policy.canonicalPngBytes + 3 * policy.source.width * policy.source.height * 4 + 4 * MAX_THUMBNAIL;
}
export function matchesPreparedCollectionReference(prepared: GeneralImageCollectionPreparedReference, policy: GeneralImageCollectionReferencePolicy): boolean {
  return isPreparedGeneralImageCollectionReference(prepared) && same(prepared.identity, { assetId: policy.assetId, source: policy.source,
    canonicalPngDigest: policy.canonicalPngDigest, canonicalPngBytes: policy.canonicalPngBytes });
}
async function checkedAttachment(prepared: GeneralImageCollectionPreparedReference, policy: GeneralImageCollectionReferencePolicy, authorized: () => boolean) {
  const bytes = new Uint8Array(prepared.png); let pixels: Awaited<ReturnType<typeof decodeRgba8Png>> | null = null;
  let canonical: Uint8Array | null = null; let thumbPixels: Uint8Array | null = null; let thumbnail: Uint8Array | null = null;
  const current = () => { if (!authorized() || !isPreparedGeneralImageCollectionReference(prepared)) throw new Error('Reference attachment stopped.'); };
  try {
    current();
    if (bytes.length !== policy.canonicalPngBytes || !isRgba8Png(bytes)) throw new Error('Reference PNG identity changed.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(16) !== policy.source.width || view.getUint32(20) !== policy.source.height) throw new Error('Reference dimensions changed.');
    pixels = await decodeRgba8Png(bytes); current(); canonical = encodeRgba8Png(pixels);
    if (canonical.length !== bytes.length || !canonical.every((value, index) => value === bytes[index])) throw new Error('Reference PNG is not canonical.');
    const [pngDigest, pixelDigest] = await Promise.all([sha256Bytes(bytes), sha256Bytes(pixels.data)]); current();
    if (pngDigest !== policy.canonicalPngDigest || pixelDigest !== policy.source.sourcePixelDigest) throw new Error('Reference pixels changed.');
    const scale = Math.min(1, 256 / Math.max(pixels.width, pixels.height)); const width = Math.max(1, Math.round(pixels.width * scale)), height = Math.max(1, Math.round(pixels.height * scale));
    thumbPixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const from = (Math.min(pixels.height - 1, Math.floor((y + 0.5) * pixels.height / height)) * pixels.width + Math.min(pixels.width - 1, Math.floor((x + 0.5) * pixels.width / width))) * 4;
      thumbPixels.set(pixels.data.subarray(from, from + 4), (y * width + x) * 4);
    }
    thumbnail = encodeRgba8Png({ width, height, data: thumbPixels });
    if (thumbnail.length > MAX_THUMBNAIL) throw new Error('Reference thumbnail capacity exceeded.');
    const thumbnailPngDigest = await sha256Bytes(thumbnail); current();
    return { png: new Blob([uint8ArrayToArrayBuffer(bytes)], { type: 'image/png' }), thumbnail: new Blob([uint8ArrayToArrayBuffer(thumbnail)], { type: 'image/png' }), thumbnailPngDigest };
  } finally { bytes.fill(0); pixels?.data.fill(0); canonical?.fill(0); thumbPixels?.fill(0); thumbnail?.fill(0); }
}
interface ReferenceReads {
  isIssuedReference(reference: GeneralImageCollectionCheckedReference): boolean;
  isReferenceCurrent(reference: GeneralImageCollectionCheckedReference): Promise<boolean>;
}
export function createCollectionReferencePersistence(ports: CollectionStoreInternals, reads: ReferenceReads,
  assertLease: (lease: GeneralImageCollectionLease, collectionId: string) => string): Pick<GeneralImageCollectionStorePort, 'reattachReference' | 'recordReferenceRegistration'> & { attachInitialReference(input: Parameters<GeneralImageCollectionStorePort['reattachReference']>[0], lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionSnapshot> } {
  const attach = async (value: Parameters<GeneralImageCollectionStorePort['reattachReference']>[0], lease: GeneralImageCollectionLease, initial = false) => {
      const input = { ...value, fence: { ...value.fence } }; const prepared = input.preparedReference;
      assertLease(lease, input.fence.collectionId);
      const before = await ports.load(input.fence); const policy = parseGeneralImageCollectionReferencePolicy(before.header.manifest.sharedReference);
      if (!policy || !input.stillAuthorized() || !matchesPreparedCollectionReference(prepared, policy)) throw new Error('Exact prepared reference required.');
      const reserved = initial ? (() => {
        const reference = before.header.reference;
        if (!input.stillAuthorized() || before.header.ownerLeaseEpoch !== assertLease(lease, input.fence.collectionId) || before.header.parentReceipt !== null
          || !reference || reference.state !== 'reserved' || reference.revision !== input.expectedRevision || reference.reservedBytes !== collectionReferenceReservationBytes(policy)) throw new Error('Initial reference reservation changed.');
        return reference;
      })() : await ports.mutate(input.fence, state => {
        assertLease(lease, input.fence.collectionId); const reference = state.header.reference;
        if (!input.stillAuthorized() || !reference || reference.revision !== input.expectedRevision || reference.state === 'reserved' || !matchesPreparedCollectionReference(prepared, policy)) throw new Error('Reference attachment changed.');
        const next = { ...reference, revision: reference.revision + 1, state: 'reserved' as const, reservedBytes: collectionReferenceReservationBytes(policy) };
        return { header: { ...state.header, reference: next }, result: () => next };
      });
      try {
        if (!input.stillAuthorized()) throw new Error('Reference attachment stopped.');
        const proof = await checkedAttachment(prepared, policy, input.stillAuthorized);
        return await ports.mutate(input.fence, state => {
          assertLease(lease, input.fence.collectionId); const reference = state.header.reference;
          if (!input.stillAuthorized() || !matchesPreparedCollectionReference(prepared, policy) || !reference || reference.state !== 'reserved' || reference.revision !== reserved.revision) throw new Error('Reference reservation changed.');
          const spool: GeneralImageCollectionStoredReferenceSpool = { id: collectionSpoolKey(input.fence.projectId, input.fence.collectionId, '$reference'), storageVersion: 1,
            sourcePng: proof.png, previewPng: proof.thumbnail, resultPng: null, overlayPng: null, referenceEncoding: GENERAL_IMAGE_COLLECTION_REFERENCE_SPOOL_ENCODING };
          return { header: { ...state.header, reference: { ...reference, revision: reference.revision + 1, state: 'ready', reservedBytes: 0, thumbnailPngDigest: proof.thumbnailPngDigest } },
            spool: [spool], result: fresh => immutable(collectionSnapshot(fresh)) };
        });
      } catch (error) {
        try { await ports.mutate(input.fence, state => { const reference = state.header.reference;
          if (!reference || reference.state !== 'reserved' || reference.revision !== reserved.revision) throw new Error('Reference reservation changed.');
          return { header: { ...state.header, reference: { ...reference, revision: reference.revision + 1, state: 'missing', reservedBytes: 0 } }, result: () => undefined }; }); } catch { /* A newer lifecycle owns its own reservation. */ }
        throw error;
      }
  };
  return { reattachReference: (value, lease) => attach(value, lease), attachInitialReference: (value, lease) => attach(value, lease, true),
    async recordReferenceRegistration(value, lease) {
      const reference = value.reference; const receipt = value.receipt; const authorized = value.stillAuthorized;
      const owner = assertLease(lease, reference.fence.collectionId);
      if (!authorized() || !reads.isIssuedReference(reference) || !isIssuedGeneralImageCollectionReferenceRegistrationReceipt(receipt) || !await reads.isReferenceCurrent(reference)) throw new Error('Current issued reference registration required.');
      return ports.mutate(reference.fence, state => {
        assertLease(lease, reference.fence.collectionId); const marker = state.header.reference; const parent = state.header.parentReceipt;
        if (!authorized() || !reads.isIssuedReference(reference) || !isIssuedGeneralImageCollectionReferenceRegistrationReceipt(receipt)
          || state.header.ownerLeaseEpoch !== owner || state.header.stopped || !parent || parent.stopped || !marker || marker.state !== 'ready' || marker.revision !== reference.revision
          || receipt.collectionId !== parent.collectionId || receipt.manifestDigest !== parent.manifestDigest || receipt.ledgerId !== parent.ledgerId || receipt.admissionId !== parent.admissionId || receipt.executionEpoch !== parent.executionEpoch
          || receipt.referenceSetDigest !== marker.referenceSetDigest || receipt.referenceSetDigest !== reference.referenceSetDigest) throw new Error('Reference registration belongs to another live parent.');
        const prior = marker.lastRegistration;
        if (prior && prior.admissionId === receipt.admissionId && prior.executionEpoch === receipt.executionEpoch && !same(prior, receipt)) throw new Error('Reference registration cannot be replaced within an epoch.');
        return { header: { ...state.header, reference: { ...marker, lastRegistration: receipt } }, result: fresh => immutable(collectionSnapshot(fresh)) };
      });
    },
  };
}
