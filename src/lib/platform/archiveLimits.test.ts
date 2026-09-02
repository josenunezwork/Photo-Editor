import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  ArchiveLimitError,
  assertArchiveCompressedSize,
  limitedUnzipSync,
} from './archiveLimits';

describe('limitedUnzipSync', () => {
  it('preserves ordinary ZIP entries within every ceiling', () => {
    const archive = zipSync({
      'manifest.json': strToU8('{"ok":true}'),
      'layers/base.bin': new Uint8Array([1, 2, 3, 4]),
    });
    const files = limitedUnzipSync(archive, 'Test archive', {
      maxCompressedBytes: archive.byteLength,
      maxEntries: 2,
      maxEntryExpandedBytes: 16,
      maxTotalExpandedBytes: 32,
    });

    expect(files['manifest.json']).toEqual(strToU8('{"ok":true}'));
    expect(files['layers/base.bin']).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it('rejects the compressed file before decompression', () => {
    expect(() => assertArchiveCompressedSize(11, 'Test archive', { maxCompressedBytes: 10 })).toThrowError(
      expect.objectContaining<Partial<ArchiveLimitError>>({
        actual: 11,
        code: 'compressed-file-limit',
        limit: 10,
      }),
    );
  });

  it('rejects excess central-directory entries before expanding them', () => {
    const archive = zipSync({ a: new Uint8Array(), b: new Uint8Array(), c: new Uint8Array() });

    expect(() => limitedUnzipSync(archive, 'Test archive', { maxEntries: 2 })).toThrowError(
      expect.objectContaining<Partial<ArchiveLimitError>>({
        actual: 3,
        code: 'entry-count-limit',
        limit: 2,
      }),
    );
  });

  it('rejects an oversized expanded entry before fflate allocates it', () => {
    const archive = zipSync({ 'large.bin': new Uint8Array(9) });

    expect(() => limitedUnzipSync(archive, 'Test archive', { maxEntryExpandedBytes: 8 })).toThrowError(
      expect.objectContaining<Partial<ArchiveLimitError>>({
        actual: 9,
        code: 'entry-expanded-limit',
        entryName: 'large.bin',
        limit: 8,
      }),
    );
  });

  it('rejects excessive aggregate expanded bytes before allocation', () => {
    const archive = zipSync({ a: new Uint8Array(5), b: new Uint8Array(4) });

    expect(() => limitedUnzipSync(archive, 'Test archive', { maxTotalExpandedBytes: 8 })).toThrowError(
      expect.objectContaining<Partial<ArchiveLimitError>>({
        actual: 9,
        code: 'total-expanded-limit',
        entryName: 'b',
        limit: 8,
      }),
    );
  });

  it('can inspect one entry while applying a stricter named-entry ceiling', () => {
    const archive = zipSync({
      'manifest.json': strToU8('{"ok":true}'),
      'profiles/source.icc': new Uint8Array(9),
    });

    expect(() => limitedUnzipSync(archive, 'Test archive', { maxEntryExpandedBytes: 32 }, {
      include: (name) => name === 'manifest.json',
      maxEntryExpandedBytes: (name) => name === 'profiles/source.icc' ? 8 : undefined,
    })).toThrowError(expect.objectContaining<Partial<ArchiveLimitError>>({
      actual: 9,
      code: 'entry-expanded-limit',
      entryName: 'profiles/source.icc',
      limit: 8,
    }));
  });

  it('rejects invalid byte lengths and every invalid caller-supplied ceiling', () => {
    expect(() => assertArchiveCompressedSize(Number.NaN, 'Test archive')).toThrow(/non-negative finite number/);
    expect(() => assertArchiveCompressedSize(-1, 'Test archive')).toThrow(/non-negative finite number/);

    for (const [limit, value] of [
      ['Compressed archive byte limit', 0],
      ['Archive entry limit', 1.5],
      ['Expanded archive entry byte limit', Number.POSITIVE_INFINITY],
      ['Total expanded archive byte limit', Number.MAX_SAFE_INTEGER + 1],
    ] as const) {
      const limits = limit === 'Compressed archive byte limit'
        ? { maxCompressedBytes: value }
        : limit === 'Archive entry limit'
          ? { maxEntries: value }
          : limit === 'Expanded archive entry byte limit'
            ? { maxEntryExpandedBytes: value }
            : { maxTotalExpandedBytes: value };

      expect(() => assertArchiveCompressedSize(0, 'Test archive', limits)).toThrow(`${limit} must be a positive safe integer.`);
    }
  });

  it('rejects an invalid named-entry override before decompression', () => {
    const archive = zipSync({ 'profile.icc': new Uint8Array([1]) });

    expect(() => limitedUnzipSync(archive, 'Test archive', {}, {
      maxEntryExpandedBytes: () => 0,
    })).toThrow('Expanded limit for profile.icc must be a positive safe integer.');
  });

  it('uses the tighter of the archive and named-entry ceilings', () => {
    const archive = zipSync({ 'profile.icc': new Uint8Array(5) });

    expect(() => limitedUnzipSync(archive, 'Test archive', { maxEntryExpandedBytes: 4 }, {
      maxEntryExpandedBytes: () => 20,
    })).toThrowError(expect.objectContaining<Partial<ArchiveLimitError>>({
      actual: 5,
      code: 'entry-expanded-limit',
      limit: 4,
    }));
  });

  it('sanitizes and bounds untrusted entry names in limit messages', () => {
    const hostileName = `bad\u0000name-${'x'.repeat(200)}`;
    const error = new ArchiveLimitError({
      actual: 9,
      code: 'entry-expanded-limit',
      entryName: hostileName,
      label: 'Test archive',
      limit: 8,
    });
    const total = new ArchiveLimitError({
      actual: 9,
      code: 'total-expanded-limit',
      label: 'Test archive',
      limit: 8,
    });

    expect(error.message).toContain('bad�name-');
    expect(error.message).toContain('…');
    expect(error.message).not.toContain('\u0000');
    expect(total.message).toMatch(/^Test archive expands to .+ in total while reading, above the .+ total-expanded limit\.$/);
    expect(total.message).not.toContain(' entry ');
  });
});
