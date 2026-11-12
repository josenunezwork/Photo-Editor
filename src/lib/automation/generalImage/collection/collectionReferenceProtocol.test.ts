import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { GENERAL_IMAGE_COLLECTION_DECODE_REVISION, type GeneralImageCollectionParentRequest } from './collectionTypes';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA as SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION as REVISION, GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA as REGISTRATION, GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID as ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_LIMITS as LIMIT, type GeneralImageCollectionReferencePolicy, type GeneralImageCollectionReferenceRegistrationReceipt } from './collectionReferenceTypes';
import { checkGeneralImageCollectionReferenceRegistration, decodeGeneralImageCollectionReferencePng, digestGeneralImageCollectionReferenceSet, matchesGeneralImageCollectionReferenceInvocation, matchesGeneralImageCollectionReferenceMethod, parseGeneralImageCollectionReferenceCapability, parseGeneralImageCollectionReferencePolicy, parseGeneralImageCollectionReferenceRegistrationReceipt, parseGeneralImageCollectionReferenceRegistrationRequest, verifyGeneralImageCollectionReferenceRegistrationReceipt } from './collectionReferenceProtocol';

const h = (value: string) => value.repeat(64);
const parent: GeneralImageCollectionParentRequest = { version: 'general-image-v14', collectionId: 'collection-1', manifestDigest: h('a'), ledgerId: 'ledger-1', admissionId: 'admission-1', executionEpoch: 1 };
const method: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'New logo', purpose: 'Use the selected reference', appliesWhen: 'Known placement', excludes: '', guidance: '', parameters: [], referenceSlots: [{ name: 'logo', required: true }], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
async function fixture() {
  const data = Uint8Array.from([230, 20, 5, 0, 14, 7, 200, 1]);
  const png = encodeRgba8Png({ width: 2, height: 1, data });
  const policy: GeneralImageCollectionReferencePolicy = { version: SCHEMA, executionRevision: REVISION, assetId: ASSET_ID,
    source: { originalSha256: await sha256Bytes(png), sourcePixelDigest: await digestGeneralImagePixelBytes(data), width: 2, height: 1, encodedBytes: png.length, decodeRevision: GENERAL_IMAGE_COLLECTION_DECODE_REVISION },
    canonicalPngDigest: await sha256Bytes(png), canonicalPngBytes: png.length, bindings: [{ name: 'logo', assetId: ASSET_ID }] };
  const request = { ...parent, referencePolicy: policy, referenceSetDigest: await digestGeneralImageCollectionReferenceSet(policy), referencePngBase64: base64(png) };
  const receipt: GeneralImageCollectionReferenceRegistrationReceipt = { ...parent, schema: REGISTRATION, referenceSetDigest: request.referenceSetDigest, registrationId: 'registration-1' };
  return { data, png, policy, request, receipt };
}

describe('one fixed collection PNG reference contract', () => {
  it('detaches and freezes exact identity and bindings while keeping all bytes outside metadata', async () => {
    const f = await fixture(); const parsed = parseGeneralImageCollectionReferencePolicy(f.policy)!;
    expect(parsed).toEqual(f.policy); expect(parsed.source).not.toBe(f.policy.source); expect(parsed.bindings).not.toBe(f.policy.bindings);
    expect(Object.isFrozen(parsed)).toBe(true); expect(Object.isFrozen(parsed.source)).toBe(true); expect(Object.isFrozen(parsed.bindings[0])).toBe(true);
    expect(JSON.stringify(parsed)).not.toContain(f.request.referencePngBase64);
    expect(parseGeneralImageCollectionReferencePolicy({ ...f.policy, name: 'private.png' })).toBeNull();
    expect(parseGeneralImageCollectionReferencePolicy({ ...f.policy, source: { ...f.policy.source, path: '/private/logo.png' } })).toBeNull();
    expect(parseGeneralImageCollectionReferencePolicy({ ...f.policy, rgbaBase64: 'AAAAAA==' })).toBeNull();
  });
  it('requires exact current capability and bounded nonempty unique same-asset bindings', async () => {
    const f = await fixture(); const capability = { version: SCHEMA, executionRevision: REVISION, ready: true };
    expect(parseGeneralImageCollectionReferenceCapability(capability)).toEqual(capability);
    expect(parseGeneralImageCollectionReferenceCapability({ ...capability, executionRevision: 'old' })).toBeNull();
    expect(parseGeneralImageCollectionReferenceCapability({ ...capability, extra: true })).toBeNull();
    const sparse = [...f.policy.bindings]; delete sparse[0];
    const getter = vi.fn(() => f.policy.bindings[0]); const accessor = [...f.policy.bindings]; Object.defineProperty(accessor, '0', { get: getter, enumerable: true });
    for (const bindings of [[], sparse, accessor, Object.assign([...f.policy.bindings], { extra: true }), [...f.policy.bindings, ...f.policy.bindings], [{ name: 'logo', assetId: 'source' }], Array.from({ length: 5 }, (_, index) => ({ name: `slot${index}`, assetId: ASSET_ID }))]) {
      expect(parseGeneralImageCollectionReferencePolicy({ ...f.policy, bindings })).toBeNull();
    }
    expect(getter).not.toHaveBeenCalled();
    expect(parseGeneralImageCollectionReferencePolicy({ ...f.policy, canonicalPngBytes: LIMIT.pngBytes + 1 })).toBeNull();
    expect(parseGeneralImageCollectionReferencePolicy({ ...f.policy, source: { ...f.policy.source, width: LIMIT.pixels + 1 } })).toBeNull();
  });
  it('admits only fixed V1 Python named bindings and refuses V2, V3, native or changed invocation bindings', async () => {
    const f = await fixture(); const invocation = { parameters: [], referenceBindings: f.policy.bindings };
    expect(matchesGeneralImageCollectionReferenceMethod(f.policy, method)).toBe(true);
    expect(matchesGeneralImageCollectionReferenceInvocation(f.policy, method, invocation)).toBe(true);
    expect(matchesGeneralImageCollectionReferenceInvocation(f.policy, method, { ...invocation, referenceBindings: [] })).toBe(false);
    expect(matchesGeneralImageCollectionReferenceInvocation(f.policy, method, { ...invocation, targetRegionId: 'region-1' })).toBe(false);
    expect(matchesGeneralImageCollectionReferenceInvocation(f.policy, method, { ...invocation, referenceBindings: [{ name: 'logo', assetId: 'other' }] })).toBe(false);
    expect(matchesGeneralImageCollectionReferenceMethod(f.policy, { ...method, referenceSlots: [] })).toBe(false);
    expect(matchesGeneralImageCollectionReferenceMethod(f.policy, { ...method, schema: 'general-image-method-v2', referenceSlots: [], artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Logo' }] } })).toBe(false);
    expect(matchesGeneralImageCollectionReferenceMethod(f.policy, { ...method, schema: 'general-image-method-v3', referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' }, regionPreparation: { kind: 'sam-text', model: { modelId: 'sam3', checkpointSha256: h('a'), executionRevision: 'native-v1' }, queryParts: [{ kind: 'literal', text: 'chair' }], matches: 'exactly-one', target: 'inside' } })).toBe(false);
    expect(matchesGeneralImageCollectionReferenceMethod(f.policy, { ...method, referenceSlots: [], artifact: { kind: 'composition', plan: { kind: 'source-cutout', regionId: 'method-region', name: 'Cutout' }, bindings: [] } })).toBe(false);
    const four = { ...f.policy, bindings: ['a', 'b', 'c', 'd'].map(name => ({ name, assetId: ASSET_ID })) };
    const fourMethod = { ...method, referenceSlots: four.bindings.map(binding => ({ name: binding.name, required: true })) };
    expect(matchesGeneralImageCollectionReferenceInvocation(four, fourMethod, { parameters: [], referenceBindings: four.bindings })).toBe(true);
  });
  it('binds every metadata change into the reference set digest', async () => {
    const f = await fixture();
    for (const policy of [
      { ...f.policy, source: { ...f.policy.source, originalSha256: h('b') } },
      { ...f.policy, source: { ...f.policy.source, sourcePixelDigest: h('c') } },
      { ...f.policy, source: { ...f.policy.source, encodedBytes: f.policy.source.encodedBytes + 1 } },
      { ...f.policy, canonicalPngDigest: h('d') }, { ...f.policy, canonicalPngBytes: f.policy.canonicalPngBytes + 1 },
      { ...f.policy, bindings: [{ name: 'alternate', assetId: ASSET_ID }] },
    ]) expect(await digestGeneralImageCollectionReferenceSet(policy)).not.toBe(f.request.referenceSetDigest);
  });
  it('verifies canonical PNG and exact low-alpha RGBA against the admitted parent and policy', async () => {
    const f = await fixture(); const checked = (await checkGeneralImageCollectionReferenceRegistration(f.request, parent, f.policy))!;
    expect(checked.png).toEqual(f.png); expect(checked.pixels.data).toEqual(f.data);
    expect(checked.pixels.data).not.toBe(f.data);
    expect(parseGeneralImageCollectionReferenceRegistrationRequest({ ...f.request, extra: true })).toBeNull();
    for (const key of ['collectionId', 'ledgerId', 'admissionId'] as const) expect(await checkGeneralImageCollectionReferenceRegistration({ ...f.request, [key]: 'other' }, parent, f.policy)).toBeNull();
    expect(await checkGeneralImageCollectionReferenceRegistration({ ...f.request, executionEpoch: 2 }, parent, f.policy)).toBeNull();
    expect(await checkGeneralImageCollectionReferenceRegistration({ ...f.request, referenceSetDigest: h('e') }, parent, f.policy)).toBeNull();
    const wrongPixels = encodeRgba8Png({ width: 2, height: 1, data: Uint8Array.from([230, 20, 6, 0, 14, 7, 200, 1]) });
    expect(await checkGeneralImageCollectionReferenceRegistration({ ...f.request, referencePngBase64: base64(wrongPixels) }, parent, f.policy)).toBeNull();
    const wrongIdentity = { ...f.policy, source: { ...f.policy.source, sourcePixelDigest: h('f') } };
    expect(await checkGeneralImageCollectionReferenceRegistration({ ...f.request, referencePolicy: wrongIdentity, referenceSetDigest: await digestGeneralImageCollectionReferenceSet(wrongIdentity) }, parent, wrongIdentity)).toBeNull();
    const suffix = new Uint8Array(f.png.length + 1); suffix.set(f.png);
    const noncanonical = { ...f.policy, canonicalPngBytes: suffix.length, canonicalPngDigest: await sha256Bytes(suffix) };
    expect(await checkGeneralImageCollectionReferenceRegistration({ ...f.request, referencePolicy: noncanonical, referenceSetDigest: await digestGeneralImageCollectionReferenceSet(noncanonical), referencePngBase64: base64(suffix) }, parent, noncanonical)).toBeNull();
    expect(decodeGeneralImageCollectionReferencePng('AAAA')).toBeNull();
  });
  it('snapshots request and expected identity before asynchronous verification', async () => {
    const f = await fixture(); const source = { ...f.policy.source }; const policy = { ...f.policy, source };
    const input = { ...f.request, referencePolicy: policy };
    const pending = checkGeneralImageCollectionReferenceRegistration(input, parent, policy);
    source.sourcePixelDigest = h('e'); policy.canonicalPngDigest = h('f'); input.referencePngBase64 = 'AAAA';
    const checked = (await pending)!;
    expect(checked).not.toBeNull(); expect(checked.pixels.data).toEqual(f.data);
    expect(checked.request.referencePolicy.source.sourcePixelDigest).toBe(f.policy.source.sourcePixelDigest);
  });
  it('checks receipt response identity without treating historical JSON as issuance', async () => {
    const f = await fixture();
    expect(parseGeneralImageCollectionReferenceRegistrationReceipt(f.receipt)).toEqual(f.receipt);
    expect(await verifyGeneralImageCollectionReferenceRegistrationReceipt(JSON.parse(JSON.stringify(f.receipt)), f.request)).toBe(true);
    expect(await verifyGeneralImageCollectionReferenceRegistrationReceipt({ ...f.receipt, referenceSetDigest: h('b') }, f.request)).toBe(false);
    expect(await verifyGeneralImageCollectionReferenceRegistrationReceipt({ ...f.receipt, executionEpoch: 2 }, f.request)).toBe(false);
    expect(parseGeneralImageCollectionReferenceRegistrationReceipt({ ...f.receipt, referencePngBase64: f.request.referencePngBase64 })).toBeNull();
  });
});
