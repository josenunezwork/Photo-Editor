import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageCollectionReferenceSet } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, type GeneralImageCollectionReferencePolicy, type GeneralImageCollectionReferenceRegistrationRequest } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { GENERAL_IMAGE_COLLECTION_DECODE_REVISION, type GeneralImageCollectionParentRequest } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { CollectionReferenceRegistry } from './collectionReferenceRegistry';

async function fixture(width = 2) {
  const rgba = new Uint8Array(width * 4);
  for (let x = 0; x < width; x += 1) rgba.set(x % 2 === 0 ? [123, 37, 229, 0] : [231, 98, 42, 1], x * 4);
  const png = encodeRgba8Png({ width, height: 1, data: rgba });
  const pngDigest = await sha256Bytes(png);
  const parent: GeneralImageCollectionParentRequest = { version: 'general-image-v14', collectionId: 'collection', manifestDigest: 'a'.repeat(64), ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1 };
  const policy: GeneralImageCollectionReferencePolicy = { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, source: { originalSha256: pngDigest, sourcePixelDigest: await sha256Bytes(rgba), width, height: 1, encodedBytes: png.length, decodeRevision: GENERAL_IMAGE_COLLECTION_DECODE_REVISION }, canonicalPngDigest: pngDigest, canonicalPngBytes: png.length, bindings: [{ name: 'logo', assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID }] };
  const referenceSetDigest = await digestGeneralImageCollectionReferenceSet(policy);
  const request: GeneralImageCollectionReferenceRegistrationRequest = { ...parent, referencePolicy: policy, referenceSetDigest, referencePngBase64: Buffer.from(png).toString('base64') };
  let current = true;
  const registry = new CollectionReferenceRegistry({ parent, referencePolicy: policy, referenceSetDigest, isCurrent: () => current });
  const source: GeneralImageAsset = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([4, 5, 6, 255]))!, id: 'source', name: 'Source', role: 'source' };
  return { parent, policy, request, registry, source, rgba, png, stop: () => { current = false; } };
}
const signal = new AbortController().signal;
describe('private fixed collection reference registry', () => {
  it('issues only verified immutable neutral inputs and preserves RGB beneath low or zero alpha', async () => {
    const f = await fixture();
    const receipt = await f.registry.register(f.request, signal);
    expect(receipt).not.toBeNull();
    const input = f.registry.read(receipt!, f.source)!;
    expect(input.assets).toHaveLength(2);
    expect(input.asset).toMatchObject({ id: 'collection-reference', name: 'Reference', role: 'reference' });
    expect(decodeGeneralImagePixels(input.asset)).toEqual(f.rgba);
    expect(input.preview).toMatchObject({ assetId: 'collection-reference', role: 'reference', width: 2, height: 1 });
    const preview = await decodeRgba8Png(Buffer.from(input.preview.dataUrl.split(',')[1]!, 'base64'));
    expect(preview.data).toEqual(f.rgba);
    expect(Object.isFrozen(input)).toBe(true);
    expect(Object.isFrozen(input.asset)).toBe(true);
    expect(Object.isFrozen(input.assets)).toBe(true);
    expect(f.registry.read({ ...receipt! }, f.source)).toBeNull();
  });
  it('never shares mutable decoded input arrays between children', async () => {
    const f = await fixture(); const receipt = await f.registry.register(f.request, signal);
    const first = f.registry.read(receipt!, f.source)!;
    const second = f.registry.read(receipt!, f.source)!;
    expect(first.asset).not.toBe(second.asset);
    decodeGeneralImagePixels(first.asset)!.fill(0);
    expect(decodeGeneralImagePixels(second.asset)).toEqual(f.rgba);
    expect(decodeGeneralImagePixels(f.registry.read(receipt!, f.source)!.asset)).toEqual(f.rgba);
  });
  it('consumes registration once, including refused and concurrent attempts', async () => {
    const f = await fixture();
    const pending = f.registry.register(f.request, signal);
    expect(await f.registry.register(f.request, signal)).toBeNull();
    const receipt = await pending;
    expect(receipt).not.toBeNull();
    expect(await f.registry.register(f.request, signal)).toBeNull();
    expect(f.registry.isCurrent(receipt!)).toBe(true);
    const invalid = await fixture();
    expect(await invalid.registry.register({ ...invalid.request, referenceSetDigest: 'b'.repeat(64) }, signal)).toBeNull();
    expect(await invalid.registry.register(invalid.request, signal)).toBeNull();
  });
  it('refuses substituted parent, policy, canonical PNG and pixel identity', async () => {
    for (const change of [
      (f: Awaited<ReturnType<typeof fixture>>) => ({ ...f.request, executionEpoch: 2 }),
      (f: Awaited<ReturnType<typeof fixture>>) => ({ ...f.request, referencePolicy: { ...f.policy, canonicalPngDigest: 'c'.repeat(64) } }),
      (f: Awaited<ReturnType<typeof fixture>>) => ({ ...f.request, referencePngBase64: Buffer.from(encodeRgba8Png({ width: 2, height: 1, data: new Uint8Array(8) })).toString('base64') }),
      (f: Awaited<ReturnType<typeof fixture>>) => ({ ...f.request, referencePolicy: { ...f.policy, source: { ...f.policy.source, sourcePixelDigest: 'd'.repeat(64) } } }),
    ]) {
      const f = await fixture(); expect(await f.registry.register(change(f), signal)).toBeNull();
    }
  });
  it('bounds the derived preview and excludes generic extra or oversize child assets', async () => {
    const f = await fixture(512); const receipt = await f.registry.register(f.request, signal);
    expect(f.registry.read(receipt!, f.source)!.preview).toMatchObject({ width: 256, height: 1 });
    expect(f.registry.read(receipt!, { ...f.source, id: 'other' })).toBeNull();
    expect(f.registry.read(receipt!, { ...f.source, role: 'reference' })).toBeNull();
    expect(f.registry.read(receipt!, { ...f.source, name: '/private/host/path' })).toBeNull();
    expect(f.registry.read(receipt!, { ...f.source, width: 2_000_001 })).toBeNull();
  });
  it('revokes issued reads and late registration on Stop, close and epoch loss', async () => {
    const late = await fixture(); const pending = late.registry.register(late.request, signal);
    late.registry.close(); expect(await pending).toBeNull();
    expect(await late.registry.register(late.request, signal)).toBeNull();
    const f = await fixture(); const receipt = await f.registry.register(f.request, signal);
    f.stop(); expect(f.registry.isCurrent(receipt!)).toBe(false);
    expect(f.registry.read(receipt!, f.source)).toBeNull();
    const aborted = await fixture();
    expect(await aborted.registry.register(aborted.request, AbortSignal.abort())).toBeNull();
    const good = await aborted.registry.register(aborted.request, signal);
    expect(good).not.toBeNull();
    expect(aborted.registry.read(good!, aborted.source, AbortSignal.abort())).toBeNull();
    expect(aborted.registry.isCurrent(good!)).toBe(true);
  });
});
