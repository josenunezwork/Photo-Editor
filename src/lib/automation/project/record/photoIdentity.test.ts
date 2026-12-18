import { describe, expect, it } from 'vitest';

import { MAX_REPLACEMENT_EPOCHS } from '@/lib/library/projectPhotoHead';
import { PROJECT_METHOD_FILE_DECODER, PROJECT_METHOD_SNAPSHOT_DECODER, linkedWitnessFileSize } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import {
  MAX_RECORD_REPLACEMENT_EPOCH, SOURCE_DECODERS, decodePhotoPlace, decodeSourceHead, decodeSourceWitnessKey, sameSourceHead,
  sourceWitnessKeyFromTarget,
} from './photoIdentity';

const H = (c: string) => c.repeat(64);
const head = { headTileDocumentId: 'tile-1', revisionAtAdd: 3, versionCount: 2 };
const target = (source: unknown) => ({ ...head, sourceJson: JSON.stringify(source) });
const witness = (overrides: Record<string, unknown> = {}) => ({
  revision: 'file:1700000000000:4096', originalByteDigest: H('a'), pixelDigest: H('b'), width: 1200, height: 800,
  decoder: 'browser-srgb-file-v1', extra: 'ignored', ...overrides,
});

describe('photo identity copies', () => {
  it('keeps the replacement epoch limit equal to the library one', () => {
    expect(MAX_RECORD_REPLACEMENT_EPOCH).toBe(MAX_REPLACEMENT_EPOCHS);
  });

  it('keeps the decoder names equal to the source reader ones', () => {
    expect(SOURCE_DECODERS).toEqual([PROJECT_METHOD_SNAPSHOT_DECODER, PROJECT_METHOD_FILE_DECODER]);
  });

  it('reads the file size the same way as linkedWitnessFileSize', () => {
    const revisions = ['file:1700000000000:4096', 'file:5:1', 'file:-12:300', 'file:1700000000000', 'snapshot:tile-1:3', ''];
    for (const revision of revisions) {
      const key = sourceWitnessKeyFromTarget(target(witness({ revision })));
      const expected = linkedWitnessFileSize(revision);
      expect(key?.fileByteLength ?? null).toBe(expected === null ? null : Number(expected));
    }
  });
});

describe('sourceWitnessKeyFromTarget', () => {
  it('gives null file fields for a snapshot witness', () => {
    expect(sourceWitnessKeyFromTarget(target(witness({ decoder: 'library-snapshot-composite-v1', revision: 'snapshot:tile-1:3' })))).toEqual({
      head, decoder: 'library-snapshot-composite-v1', sourceRasterDigest: H('b'), fileDigest: null, fileByteLength: null, width: 1200, height: 800,
    });
  });

  it('gives the file digest and length for a file witness', () => {
    expect(sourceWitnessKeyFromTarget(target(witness()))).toEqual({
      head, decoder: 'browser-srgb-file-v1', sourceRasterDigest: H('b'), fileDigest: H('a'), fileByteLength: 4096, width: 1200, height: 800,
    });
  });

  it('gives null for an unknown decoder, broken JSON and a missing key', () => {
    expect(sourceWitnessKeyFromTarget(target(witness({ decoder: 'other-v1' })))).toBeNull();
    expect(sourceWitnessKeyFromTarget({ ...head, sourceJson: '{' })).toBeNull();
    const { pixelDigest: _dropped, ...missing } = witness();
    expect(sourceWitnessKeyFromTarget(target(missing))).toBeNull();
  });
});

describe('photo identity decoders', () => {
  it('decodes a place and refuses an epoch past the limit', () => {
    const place = { projectId: 'p', projectCreatedAt: 1, refId: 'r', replacementEpoch: 128 };
    expect(decodePhotoPlace(place)).toEqual(place);
    expect(decodePhotoPlace({ ...place, replacementEpoch: 129 })).toBeNull();
    expect(decodePhotoPlace({ ...place, extra: 1 })).toBeNull();
  });

  it('decodes a head and compares heads', () => {
    expect(decodeSourceHead(head)).toEqual(head);
    expect(decodeSourceHead({ headTileDocumentId: null, revisionAtAdd: null, versionCount: 0 })).not.toBeNull();
    expect(decodeSourceHead({ ...head, versionCount: -1 })).toBeNull();
    expect(sameSourceHead(head, { ...head })).toBe(true);
    expect(sameSourceHead(head, { ...head, versionCount: 3 })).toBe(false);
  });

  it('refuses file fields on a snapshot key and a side past 100,000', () => {
    const key = { head, decoder: 'library-snapshot-composite-v1', sourceRasterDigest: H('b'), fileDigest: null, fileByteLength: null, width: 1, height: 100_000 };
    expect(decodeSourceWitnessKey(key)).toEqual(key);
    expect(decodeSourceWitnessKey({ ...key, fileDigest: H('a') })).toBeNull();
    expect(decodeSourceWitnessKey({ ...key, height: 100_001 })).toBeNull();
    expect(decodeSourceWitnessKey({ ...key, width: 0 })).toBeNull();
  });
});
