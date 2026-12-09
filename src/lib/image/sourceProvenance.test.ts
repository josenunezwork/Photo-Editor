import { describe, expect, it, vi } from 'vitest';

import {
  createRasterSourceProvenance,
  parseRasterSourceProvenance,
  sourceByteSizeLabel,
  sourceFingerprintLabel,
} from './sourceProvenance';

describe('raster source provenance', () => {
  it('records stable file facts without claiming a retained file or live link', async () => {
    const file = new File(['hello'], 'portrait.PNG', {
      lastModified: 1_725_000_000_000,
      type: 'image/png',
    });
    const provenance = await createRasterSourceProvenance(file, 'place');

    expect(provenance).toMatchObject({
      version: 1,
      importMode: 'place',
      original: {
        name: 'portrait.PNG',
        type: 'image/png',
        byteSize: 5,
        lastModified: 1_725_000_000_000,
      },
      capabilities: {
        pixelStorage: 'embedded',
        originalFileBytes: 'not-retained',
        linkedFile: 'not-linked',
        refresh: 'reimport-required',
      },
    });

    const fingerprint = provenance.original.fingerprint!;
    expect(fingerprint.value).toMatch(fingerprint.algorithm === 'sha-256' ? /^[a-f0-9]{64}$/ : /^[a-f0-9]{8}$/);
    expect(await createRasterSourceProvenance(file, 'place')).toEqual(provenance);
  });

  it('takes a caller\'s SHA-256 of the file instead of reading and hashing it again, and ignores a malformed one', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'photo.png', { type: 'image/png' });
    const read = vi.spyOn(file, 'arrayBuffer');
    const known = 'ab'.repeat(32);

    const reused = await createRasterSourceProvenance(file, 'open', undefined, known);
    expect(reused.original.fingerprint).toEqual({ algorithm: 'sha-256', value: known });
    expect(read).not.toHaveBeenCalled();

    const hashed = await createRasterSourceProvenance(file, 'open', undefined, 'not-a-digest');
    expect(hashed.original.fingerprint).toEqual({
      algorithm: 'sha-256', value: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
    });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('still fingerprints a file whose bytes were handed to a worker before a failed digest fell back', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'photo.png', { type: 'image/png' });
    vi.spyOn(crypto.subtle, 'digest').mockRejectedValue(new Error('blocked'));
    const intact = await createRasterSourceProvenance(file, 'open', await file.arrayBuffer());

    const content = await file.arrayBuffer();
    const pending = createRasterSourceProvenance(file, 'open', content);
    structuredClone(content, { transfer: [content] });
    expect(content.byteLength).toBe(0);

    expect((await pending).original.fingerprint).toEqual(intact.original.fingerprint);
    expect(intact.original.fingerprint?.algorithm).toBe('fnv1a-32');
    vi.restoreAllMocks();
  });

  it('hashes the file, never an empty buffer, when its bytes are handed over right after the hash starts or before', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'photo.png', { type: 'image/png' });
    const expected = { algorithm: 'sha-256', value: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81' };

    // As the open does: the buffer goes to the decode worker in the same task, after the hash started.
    const after = await file.arrayBuffer();
    const read = vi.spyOn(file, 'arrayBuffer');
    const pendingAfter = createRasterSourceProvenance(file, 'open', after);
    structuredClone(after, { transfer: [after] });
    expect((await pendingAfter).original.fingerprint).toEqual(expected);
    // The digest took its copy before the hand-over, so nothing was read again.
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();

    // Handed over before the hash started: an empty buffer for a non-empty file is read again, not hashed.
    const before = await file.arrayBuffer();
    structuredClone(before, { transfer: [before] });
    expect((await createRasterSourceProvenance(file, 'open', before)).original.fingerprint).toEqual(expected);
  });

  it('records no fingerprint, rather than failing or hashing nothing, when the file can no longer be read', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'photo.png', { type: 'image/png' });
    const content = await file.arrayBuffer();
    structuredClone(content, { transfer: [content] });
    vi.spyOn(file, 'arrayBuffer').mockRejectedValue(new Error('file moved'));

    const provenance = await createRasterSourceProvenance(file, 'open', content);

    expect(provenance.original.fingerprint).toBeNull();
    expect(parseRasterSourceProvenance(JSON.parse(JSON.stringify(provenance)))).toEqual(provenance);
    expect(sourceFingerprintLabel(provenance)).toBe('Unavailable');
    vi.restoreAllMocks();
  });

  it('infers a useful media type when the browser did not provide one', async () => {
    const provenance = await createRasterSourceProvenance(new File(['x'], 'scan.JPEG'), 'open');

    expect(provenance.original.type).toBe('image/jpeg');
    expect(provenance.importMode).toBe('open');
  });

  it('accepts the current truthful capability contract and drops malformed claims', async () => {
    const provenance = await createRasterSourceProvenance(new File(['x'], 'source.webp', { type: 'image/webp' }), 'open');

    expect(parseRasterSourceProvenance(provenance)).toEqual(provenance);
    expect(parseRasterSourceProvenance({ ...provenance, version: 2 })).toBeUndefined();
    expect(parseRasterSourceProvenance({
      ...provenance,
      capabilities: { ...provenance.capabilities, linkedFile: 'linked' },
    })).toBeUndefined();
    expect(parseRasterSourceProvenance({
      ...provenance,
      original: {
        ...provenance.original,
        fingerprint: { algorithm: 'sha-256', value: 'not-a-digest' },
      },
    })).toBeUndefined();
    expect(parseRasterSourceProvenance({
      ...provenance,
      original: { ...provenance.original, lastModified: Number.MAX_SAFE_INTEGER },
    })).toBeUndefined();
  });

  it('formats compact inspector labels', async () => {
    const provenance = await createRasterSourceProvenance(new File([new Uint8Array(1536)], 'source.png'), 'open');

    expect(sourceByteSizeLabel(provenance.original.byteSize)).toBe('1.5 KB');
    expect(sourceFingerprintLabel(provenance)).toMatch(/^(SHA-256|FNV1A-32) · [a-f0-9]{8,12}…$/);
  });
});
