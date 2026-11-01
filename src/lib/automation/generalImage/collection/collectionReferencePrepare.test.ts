import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import * as pngWriter from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { isPreparedGeneralImageCollectionReference, prepareGeneralImageCollectionReference, reattachGeneralImageCollectionReference } from './collectionReferencePrepare';

const current = { isCurrent: () => true };
const rgba = new Uint8Array([200, 100, 37, 1, 111, 99, 88, 0]);
function file(data = rgba, name = 'private-logo-name.png'): File {
  return new File([Uint8Array.from(pngWriter.encodeRgba8Png({ width: 2, height: 1, data })).buffer], name, { type: 'image/png' });
}
afterEach(() => vi.restoreAllMocks());

describe('explicit fixed collection PNG reference preparation', () => {
  it('binds original bytes and exact straight-alpha canonical pixels without retaining private names', async () => {
    const original = file(); const token = await prepareGeneralImageCollectionReference(original, current);
    expect(token.identity).toMatchObject({ assetId: 'collection-reference', source: { originalSha256: await sha256Bytes(new Uint8Array(await original.arrayBuffer())), sourcePixelDigest: await sha256Bytes(rgba), width: 2, height: 1, encodedBytes: original.size, decodeRevision: 'general-image-raster-decode-v1' }, canonicalPngDigest: await sha256Bytes(token.png), canonicalPngBytes: token.png.length });
    expect((await decodeRgba8Png(token.png)).data).toEqual(rgba);
    expect((await decodeRgba8Png(token.thumbnailPng)).data).toEqual(rgba);
    expect(JSON.stringify(token.identity)).not.toContain('private-logo-name');
    expect(isPreparedGeneralImageCollectionReference(token)).toBe(true);
    const png = token.png; const thumbnail = token.thumbnailPng;
    token.release(); token.release();
    expect(png.every(value => value === 0)).toBe(true);
    expect(thumbnail.every(value => value === 0)).toBe(true);
    expect(isPreparedGeneralImageCollectionReference(token)).toBe(false);
    expect(() => token.png).toThrow('collection-reference-released');
    expect(() => token.thumbnailPng).toThrow('collection-reference-released');
  });

  it('requires exact original identity for reattachment and does not treat filename equality as evidence', async () => {
    const original = file(); const token = await prepareGeneralImageCollectionReference(original, current);
    const same = await reattachGeneralImageCollectionReference(file(rgba, 'renamed.png'), token.identity, current);
    expect(same.identity).toEqual(token.identity);
    await expect(reattachGeneralImageCollectionReference(file(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255])), token.identity, current)).rejects.toMatchObject({ reason: 'source-required' });
    const equivalentBytes = pngWriter.encodeRgba8Png({ width: 2, height: 1, data: rgba }, { level: 0 });
    const equivalentPixels = new File([Uint8Array.from(equivalentBytes).buffer], original.name, { type: 'image/png' });
    await expect(reattachGeneralImageCollectionReference(equivalentPixels, token.identity, current)).rejects.toMatchObject({ reason: 'source-required' });
    same.release(); token.release();
  });

  it('bounds thumbnail geometry independently of full reference dimensions', async () => {
    const data = new Uint8Array(1024 * 512 * 4); data.fill(255);
    const original = new File([Uint8Array.from(pngWriter.encodeRgba8Png({ width: 1024, height: 512, data })).buffer], 'wide.png', { type: 'image/png' });
    const token = await prepareGeneralImageCollectionReference(original, current);
    const thumbnail = await decodeRgba8Png(token.thumbnailPng);
    expect([thumbnail.width, thumbnail.height]).toEqual([256, 128]);
    expect(token.thumbnailPng.length).toBeLessThanOrEqual(272 * 1024);
    token.release();
  });

  it('refuses non-PNG, spoofed signatures, original byte overflow and oversized dimensions', async () => {
    await expect(prepareGeneralImageCollectionReference(new File(['jpeg'], 'logo.png', { type: 'image/jpeg' }), current)).rejects.toMatchObject({ reason: 'type' });
    await expect(prepareGeneralImageCollectionReference(new File(['broken'], 'logo.png', { type: 'image/png' }), current)).rejects.toMatchObject({ reason: 'decode' });
    const oversized = file(); Object.defineProperty(oversized, 'size', { value: 32 * 1024 * 1024 + 1 });
    await expect(prepareGeneralImageCollectionReference(oversized, current)).rejects.toMatchObject({ reason: 'file-size' });
    const encoded = new Uint8Array(await file().arrayBuffer()); const header = new DataView(encoded.buffer); header.setUint32(16, 2001); header.setUint32(20, 1000);
    await expect(prepareGeneralImageCollectionReference(new File([encoded.buffer], 'huge.png', { type: 'image/png' }), current)).rejects.toMatchObject({ reason: 'dimensions' });
  });

  it('refuses canonical byte overflow and revokes preparation after an awaited original read', async () => {
    const original = file();
    vi.spyOn(pngWriter, 'encodeRgba8Png').mockReturnValue(new Uint8Array(8 * 1024 * 1024 + 1));
    await expect(prepareGeneralImageCollectionReference(original, current)).rejects.toMatchObject({ reason: 'canonical-size' });
    vi.restoreAllMocks();
    const abort = new AbortController(); const bytes = await original.arrayBuffer();
    vi.spyOn(original, 'arrayBuffer').mockImplementation(async () => { abort.abort(); return bytes.slice(0); });
    await expect(prepareGeneralImageCollectionReference(original, { signal: abort.signal, isCurrent: () => true })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
