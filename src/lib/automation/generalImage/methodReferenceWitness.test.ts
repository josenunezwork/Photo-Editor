import { afterEach, describe, expect, it, vi } from 'vitest';
import * as writer from '@/lib/export/pngWriter';
import * as pixels from './pixels';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestGeneralImageCollectionReferenceSet } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, type GeneralImageCollectionReferenceIdentity } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import type { GeneralImageAsset } from './types';
import { GENERAL_IMAGE_METHOD_REFERENCE_DECODE_REVISION as DECODE, GENERAL_IMAGE_METHOD_REFERENCE_LIMITS as LIMIT, GENERAL_IMAGE_METHOD_REFERENCE_WITNESS_DOMAIN as DOMAIN } from './methodReferenceWitnessTypes';
import { createGeneralImageMethodReferenceWitness, createGeneralImageMethodReferenceWitnessFromCollection, digestGeneralImageMethodReferenceWitness, parseGeneralImageMethodReferenceWitness, verifyGeneralImageMethodReferenceWitness } from './methodReferenceWitness';

async function fixture() {
  const data = Uint8Array.from([222, 7, 3, 0, 13, 240, 80, 1]);
  const asset: GeneralImageAsset = { id: 'reference-1', name: 'Original reference.jpeg', role: 'reference', ...pixels.encodeGeneralImagePixels(2, 1, data)! };
  const png = writer.encodeRgba8Png({ width: 2, height: 1, data });
  const identity: GeneralImageCollectionReferenceIdentity = { assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, source: { originalSha256: 'a'.repeat(64), sourcePixelDigest: await sha256Bytes(data), width: 2, height: 1, encodedBytes: 123, decodeRevision: DECODE }, canonicalPngDigest: await sha256Bytes(png), canonicalPngBytes: png.length };
  return { data, asset, png, identity };
}
afterEach(() => vi.restoreAllMocks());

describe('stable content witness for one prepared method reference', () => {
  it('binds exact straight RGBA and deterministic canonical PNG without asserting an original PNG file', async () => {
    const f = await fixture(); const witness = (await createGeneralImageMethodReferenceWitness('logo', f.asset))!;
    expect(witness).toEqual({ slotName: 'logo', width: 2, height: 1, pixelDigest: await sha256Bytes(f.data), canonicalPngDigest: await sha256Bytes(f.png), canonicalPngBytes: f.png.length, decodeRevision: DECODE });
    expect(Object.isFrozen(witness)).toBe(true);
    expect(await verifyGeneralImageMethodReferenceWitness(witness, f.asset)).toBe(true);
    const recolored = { ...f.asset, ...pixels.encodeGeneralImagePixels(2, 1, Uint8Array.from([223, 7, 3, 0, 13, 240, 80, 1]))! };
    expect(await verifyGeneralImageMethodReferenceWitness(witness, recolored)).toBe(false);
    expect(f.data).toEqual(Uint8Array.from([222, 7, 3, 0, 13, 240, 80, 1]));
  });
  it('excludes asset IDs and filenames from stable content while binding the declared slot and digest domain', async () => {
    const f = await fixture(); const witness = (await createGeneralImageMethodReferenceWitness('logo', f.asset))!;
    const renamed = await createGeneralImageMethodReferenceWitness('logo', { ...f.asset, id: 'other-reference', name: '/private/other/reference.png' });
    expect(renamed).toEqual(witness);
    const otherSlot = (await createGeneralImageMethodReferenceWitness('emblem', f.asset))!;
    expect(await digestGeneralImageMethodReferenceWitness(otherSlot)).not.toBe(await digestGeneralImageMethodReferenceWitness(witness));
    const canonical = canonicalStableJson(witness, { maxDepth: 2, maxNodes: 16, maxStringCodeUnits: 1024, maxUtf8Bytes: 2048 });
    expect(await digestGeneralImageMethodReferenceWitness(witness)).toBe(await sha256Text(canonical, { domain: DOMAIN }));
    expect(await digestGeneralImageMethodReferenceWitness(witness)).not.toBe(await sha256Text(canonical));
    expect(JSON.stringify(witness)).not.toContain(f.asset.name); expect(witness).not.toHaveProperty('assetId');
  });
  it('uses the existing method slot grammar for every valid leading character', async () => {
    const f = await fixture();
    for (const slotName of ['1logo', '_logo', '-logo', 'logo', 'a'.repeat(80)]) {
      const witness = (await createGeneralImageMethodReferenceWitness(slotName, f.asset))!;
      expect(witness.slotName).toBe(slotName); expect(parseGeneralImageMethodReferenceWitness(witness)).toEqual(witness);
    }
    for (const slotName of ['', 'logo.name', 'logo/name', 'logo name', 'a'.repeat(81)]) expect(await createGeneralImageMethodReferenceWitness(slotName, f.asset)).toBeNull();
  });
  it('rejects extra, missing, accessor, nonfinite, oversized and unsupported witness identities', async () => {
    const f = await fixture(); const witness = (await createGeneralImageMethodReferenceWitness('logo', f.asset))!;
    for (const key of Object.keys(witness)) { const missing: Record<string, unknown> = { ...witness }; delete missing[key]; expect(parseGeneralImageMethodReferenceWitness(missing)).toBeNull(); }
    for (const extra of [{ filename: 'logo.png' }, { path: '/private/logo' }, { assetId: 'reference-1' }, { issued: true }]) expect(parseGeneralImageMethodReferenceWitness({ ...witness, ...extra })).toBeNull();
    for (const changes of [{ slotName: '' }, { slotName: 'logo/other' }, { width: 0 }, { width: LIMIT.pixels + 1 }, { width: 2000, height: 1001 }, { height: 1.5 }, { width: NaN }, { canonicalPngBytes: Infinity }, { canonicalPngBytes: 32 }, { canonicalPngBytes: LIMIT.pngBytes + 1 }, { pixelDigest: 'A'.repeat(64) }, { decodeRevision: 'unknown' }]) expect(parseGeneralImageMethodReferenceWitness({ ...witness, ...changes })).toBeNull();
    const getter = vi.fn(() => witness.pixelDigest); const hostile = { ...witness }; Object.defineProperty(hostile, 'pixelDigest', { get: getter, enumerable: true });
    expect(parseGeneralImageMethodReferenceWitness(hostile)).toBeNull(); expect(getter).not.toHaveBeenCalled();
    await expect(digestGeneralImageMethodReferenceWitness({ ...witness, canonicalPngBytes: 0 })).rejects.toThrow();
  });
  it('bounds and snapshots admitted reference inputs before awaits', async () => {
    const f = await fixture(); const mutable = { ...f.asset };
    const pending = createGeneralImageMethodReferenceWitness('logo', mutable);
    mutable.rgbaBase64 = 'AAAA'; mutable.width = 7; mutable.name = 'changed';
    const witness = (await pending)!;
    expect(witness.width).toBe(2); expect(witness.pixelDigest).toBe(await sha256Bytes(f.data));
    const expected = { ...witness }; const checking = verifyGeneralImageMethodReferenceWitness(expected, f.asset); expected.pixelDigest = 'f'.repeat(64);
    expect(await checking).toBe(true);
    const decode = vi.spyOn(pixels, 'decodeGeneralImagePixels');
    expect(await createGeneralImageMethodReferenceWitness('logo', { ...f.asset, width: LIMIT.pixels + 1 })).toBeNull();
    expect(decode).not.toHaveBeenCalled();
    expect(await createGeneralImageMethodReferenceWitness('logo', { ...f.asset, role: 'source' })).toBeNull();
    expect(await createGeneralImageMethodReferenceWitness('logo', { ...f.asset, rgbaBase64: 'AAAA' })).toBeNull();
    expect(await createGeneralImageMethodReferenceWitness('logo', { ...f.asset, extra: true } as GeneralImageAsset)).toBeNull();
  });
  it('clears only its owned decoded and canonical scratch on success and PNG-limit refusal', async () => {
    const f = await fixture(); const decoding = vi.spyOn(pixels, 'decodeGeneralImagePixels'), encoding = vi.spyOn(writer, 'encodeRgba8Png');
    expect(await createGeneralImageMethodReferenceWitness('logo', f.asset)).not.toBeNull();
    const decoded: unknown = decoding.mock.results[0]?.value, canonical: unknown = encoding.mock.results[0]?.value;
    if (!(decoded instanceof Uint8Array) || !(canonical instanceof Uint8Array)) throw new Error('Expected owned raster scratch.');
    expect(decoded.every(value => value === 0)).toBe(true); expect(canonical.every(value => value === 0)).toBe(true);
    expect(pixels.decodeGeneralImagePixels(f.asset)).toEqual(f.data);
    const oversized = new Uint8Array(LIMIT.pngBytes + 1).fill(123); encoding.mockReturnValueOnce(oversized);
    expect(await createGeneralImageMethodReferenceWitness('logo', f.asset)).toBeNull(); expect(oversized.every(value => value === 0)).toBe(true);
  });
  it('derives collection content from the registered fixed PNG without changing its reference-set identity', async () => {
    const f = await fixture(); const reference = { ...f.asset, id: f.identity.assetId };
    const policy = { ...f.identity, version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, bindings: [{ name: 'logo', assetId: f.identity.assetId }] };
    const referenceSetDigest = await digestGeneralImageCollectionReferenceSet(policy), before = JSON.stringify(policy);
    const witness = await createGeneralImageMethodReferenceWitnessFromCollection('logo', f.identity, reference);
    expect(witness).toEqual(await createGeneralImageMethodReferenceWitness('logo', reference));
    expect(await digestGeneralImageCollectionReferenceSet(policy)).toBe(referenceSetDigest); expect(JSON.stringify(policy)).toBe(before);
    for (const identity of [{ ...f.identity, canonicalPngDigest: 'b'.repeat(64) }, { ...f.identity, canonicalPngBytes: f.identity.canonicalPngBytes + 1 }, { ...f.identity, source: { ...f.identity.source, sourcePixelDigest: 'c'.repeat(64) } }]) expect(await createGeneralImageMethodReferenceWitnessFromCollection('logo', identity, reference)).toBeNull();
    expect(await createGeneralImageMethodReferenceWitnessFromCollection('logo', f.identity, f.asset)).toBeNull();
    const differentOriginal = { ...f.identity, source: { ...f.identity.source, originalSha256: 'd'.repeat(64), encodedBytes: 456 } };
    expect(await createGeneralImageMethodReferenceWitnessFromCollection('logo', differentOriginal, reference)).toEqual(witness);
  });
});
