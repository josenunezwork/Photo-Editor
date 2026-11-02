import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { issueGeneralImageCollectionReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, type GeneralImageCollectionReferencePolicy, type GeneralImageCollectionReferenceRegistrationRequest } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { isVerifiedGeneralImageCollectionReference, registerGeneralImageCollectionReference } from './generalImageCollectionReference';

async function fixture() {
  const rgba = new Uint8Array([200, 100, 50, 1]);
  const png = new Uint8Array(encodeRgba8Png({ width: 1, height: 1, data: rgba }));
  const policy: GeneralImageCollectionReferencePolicy = { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, source: { originalSha256: await sha256Bytes(png), sourcePixelDigest: await sha256Bytes(rgba), width: 1, height: 1, encodedBytes: png.length, decodeRevision: 'general-image-raster-decode-v1' }, canonicalPngDigest: await sha256Bytes(png), canonicalPngBytes: png.length, bindings: [{ name: 'logo', assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID }] };
  const parent = issueGeneralImageCollectionReceipt({ collectionId: 'collection', manifestDigest: 'b'.repeat(64), ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: ['member'], canaryMemberId: 'member', continued: false, stopped: false })!;
  const worker = { registerReference: vi.fn(async (request: GeneralImageCollectionReferenceRegistrationRequest, _signal: AbortSignal) => ({ version: request.version, collectionId: request.collectionId, manifestDigest: request.manifestDigest, ledgerId: request.ledgerId, admissionId: request.admissionId, executionEpoch: request.executionEpoch, schema: GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, referenceSetDigest: request.referenceSetDigest, registrationId: 'registration' })) };
  const capability = { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, ready: true };
  const control = new AbortController();
  return { rgba, png, policy, parent, worker, capability, control, current: () => !control.signal.aborted };
}

describe('current collection reference registration', () => {
  it('binds exact straight-alpha reference pixels to one parent epoch and revokes its private token', async () => {
    const f = await fixture();
    const token = (await registerGeneralImageCollectionReference(f.worker, f.parent, f.policy, f.png, f.capability, f.control.signal, f.current))!;
    expect(isVerifiedGeneralImageCollectionReference(token, f.parent, f.policy)).toBe(true);
    expect(token.asset).toMatchObject({ id: 'collection-reference', name: 'Reference', role: 'reference', width: 1, height: 1 });
    expect(decodeGeneralImagePixels(token.asset)).toEqual(f.rgba);
    expect(isVerifiedGeneralImageCollectionReference(JSON.parse(JSON.stringify(token)), f.parent, f.policy)).toBe(false);
    expect(isVerifiedGeneralImageCollectionReference(token, { ...f.parent, executionEpoch: 2 }, f.policy)).toBe(false);
    expect(isVerifiedGeneralImageCollectionReference(token, f.parent, { ...f.policy, canonicalPngDigest: 'c'.repeat(64) })).toBe(false);
    expect(f.worker.registerReference).toHaveBeenCalledOnce();
    token.release(); expect(isVerifiedGeneralImageCollectionReference(token)).toBe(false); expect(() => token.asset).toThrow();
    expect(f.png.some(byte => byte !== 0)).toBe(true);
  });
  it('refuses missing capability, changed PNG bytes, and a receipt for another epoch', async () => {
    const f = await fixture();
    expect(await registerGeneralImageCollectionReference(f.worker, f.parent, f.policy, f.png, undefined, f.control.signal, f.current)).toBeNull();
    expect(await registerGeneralImageCollectionReference(f.worker, { ...f.parent }, f.policy, f.png, f.capability, f.control.signal, f.current)).toBeNull();
    expect(f.worker.registerReference).not.toHaveBeenCalled();
    const changed = new Uint8Array(f.png); changed[changed.length - 1] = (changed[changed.length - 1] ?? 0) ^ 1;
    expect(await registerGeneralImageCollectionReference(f.worker, f.parent, f.policy, changed, f.capability, f.control.signal, f.current)).toBeNull();
    expect(f.worker.registerReference).not.toHaveBeenCalled();
    f.worker.registerReference.mockImplementation(async request => ({ version: request.version, collectionId: request.collectionId, manifestDigest: request.manifestDigest, ledgerId: request.ledgerId, admissionId: request.admissionId, executionEpoch: 2, schema: GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, referenceSetDigest: request.referenceSetDigest, registrationId: 'other-registration' }));
    expect(await registerGeneralImageCollectionReference(f.worker, f.parent, f.policy, f.png, f.capability, f.control.signal, f.current)).toBeNull();
  });
  it('does not promote a late registration response after Stop', async () => {
    const f = await fixture();
    let finish!: () => void;
    const original = f.worker.registerReference.getMockImplementation()!;
    f.worker.registerReference.mockImplementation(async (request, signal) => { await new Promise<void>(resolve => { finish = resolve; }); return original(request, signal); });
    const pending = registerGeneralImageCollectionReference(f.worker, f.parent, f.policy, f.png, f.capability, f.control.signal, f.current);
    await vi.waitFor(() => expect(f.worker.registerReference).toHaveBeenCalledOnce());
    f.control.abort(); finish(); expect(await pending).toBeNull();
  });
});
