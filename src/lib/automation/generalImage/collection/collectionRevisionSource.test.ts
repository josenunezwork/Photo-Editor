import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { checkCollectionRevisionPng } from './collectionRevisionSource';
import type { CollectionArtifactIdentity } from './collectionEditionTypes';

const rgba = new Uint8Array([91, 23, 177, 0, 111, 37, 219, 1, 10, 20, 30, 255]);
async function fixture() {
  const encoded = encodeRgba8Png({ width: 3, height: 1, data: rgba });
  const blob = new Blob([encoded], { type: 'image/png' });
  const identity: CollectionArtifactIdentity = { artifactId: 'artifact', width: 3, height: 1, pngBytes: encoded.length, pngDigest: await sha256Bytes(encoded), pixelDigest: await digestGeneralImagePixelBytes(rgba) };
  return { encoded, blob, identity };
}
afterEach(() => vi.restoreAllMocks());

describe('collection revision exact PNG bytes', () => {
  it('snapshots the original encoded bytes before clearing both owned buffers and preserves hidden RGB at alpha 0 and 1', async () => {
    const f = await fixture(), backing = await f.blob.arrayBuffer();
    vi.spyOn(f.blob, 'arrayBuffer').mockResolvedValue(backing);
    const cleared: Uint8Array[] = [], fill = Uint8Array.prototype.fill;
    vi.spyOn(Uint8Array.prototype, 'fill').mockImplementation(function (this: Uint8Array, ...args) {
      if (args[0] === 0) cleared.push(this);
      return fill.apply(this, args);
    });
    const checked = await checkCollectionRevisionPng(f.blob, f.identity, async () => true);
    expect(checked).not.toBeNull();
    expect(new Uint8Array(await checked!.arrayBuffer())).toEqual(f.encoded);
    expect(cleared).toHaveLength(2);
    expect(cleared.every(bytes => bytes.every(byte => byte === 0))).toBe(true);
    expect(new Uint8Array(backing).every(byte => byte === 0)).toBe(true);
    expect((await decodeRgba8Png(new Uint8Array(await checked!.arrayBuffer()))).data).toEqual(rgba);
  });

  it('requires encoded identity and native pixel identity independently', async () => {
    const f = await fixture();
    expect(await checkCollectionRevisionPng(f.blob, { ...f.identity, pixelDigest: 'f'.repeat(64) }, async () => true)).toBeNull();
    const alternate = encodeRgba8Png({ width: 3, height: 1, data: rgba }, { level: 0 });
    expect(alternate).not.toEqual(f.encoded);
    expect((await decodeRgba8Png(alternate)).data).toEqual(rgba);
    expect(await checkCollectionRevisionPng(new Blob([alternate]), f.identity, async () => true)).toBeNull();
    expect(await checkCollectionRevisionPng(f.blob, { ...f.identity, width: 2 }, async () => true)).toBeNull();
  });

  it.each([1, 2, 3, 4, 5])('refuses currentness loss at check %i and clears any acquired buffer', async at => {
    const f = await fixture(), backing = await f.blob.arrayBuffer();
    vi.spyOn(f.blob, 'arrayBuffer').mockResolvedValue(backing);
    let checks = 0;
    expect(await checkCollectionRevisionPng(f.blob, f.identity, async () => ++checks < at)).toBeNull();
    if (at > 1) expect(new Uint8Array(backing).every(byte => byte === 0)).toBe(true);
  });
});
