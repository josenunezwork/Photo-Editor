import { describe, expect, it } from 'vitest';

import { FolderLinkedReadError } from './linkedSource';
import { PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE } from './libraryRecordGuards';
import { classifyError, INGEST_SKIP_REASONS, skippedFolderImageReason } from './bulkIngestSummary';

describe('the reason an imported file was skipped', () => {
  it('asks for a connection when the HEIC or Photoshop decoder did not download', () => {
    const heic = Object.assign(new Error('HEIC photos need a one-time download before they open.'), { name: 'HeicDecoderUnavailableError' });
    const psd = Object.assign(new Error('Photoshop support failed to load'), { name: 'PhotoshopSupportUnavailableError' });
    expect(classifyError(heic)).toBe(INGEST_SKIP_REASONS.heicOffline);
    expect(classifyError(new Error('wrapped', { cause: heic }))).toBe(INGEST_SKIP_REASONS.heicOffline);
    expect(classifyError(psd)).toBe(INGEST_SKIP_REASONS.photoshopOffline);
  });

  it('explains unsupported TIFF layouts, missing files, permission denials, and oversized snapshots plainly', () => {
    const unsupportedTiff = Object.assign(new Error('BigTIFF files are not supported.'), { name: 'TiffDecodeError', code: 'unsupported' });
    const corruptTiff = Object.assign(new Error('TIFF LZW data is corrupt.'), { name: 'TiffDecodeError', code: 'corrupt' });
    expect(classifyError(unsupportedTiff)).toBe(INGEST_SKIP_REASONS.unsupportedTiff);
    expect(classifyError(corruptTiff)).toBe(INGEST_SKIP_REASONS.damagedOrUnreadable);
    expect(classifyError(new DOMException('missing', 'NotFoundError'))).toBe(INGEST_SKIP_REASONS.notFound);
    expect(classifyError(new DOMException('denied', 'NotAllowedError'))).toBe(INGEST_SKIP_REASONS.permissionDenied);
    expect(classifyError(new DOMException('blocked', 'SecurityError'))).toBe(INGEST_SKIP_REASONS.permissionDenied);
    expect(classifyError(new Error(PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE))).toBe(
      INGEST_SKIP_REASONS.tooLargeToStore,
    );
  });

  it('reports ArchiveLimitError and PhotoshopLimitError as above the 512 MB import limit', () => {
    const archiveLimit = Object.assign(new Error('OpenRaster ZIP archive is 600 MB, above the 512 MB compressed-file limit.'), {
      name: 'ArchiveLimitError',
      code: 'compressed-file-limit',
    });
    const psdLimit = Object.assign(new Error('PSD file is 600.0 MB, above the 512.0 MB import limit.'), {
      name: 'PhotoshopLimitError',
      code: 'file-size',
    });
    expect(classifyError(archiveLimit)).toBe(INGEST_SKIP_REASONS.exceedsImportLimit);
    expect(classifyError(new Error('wrapped', { cause: archiveLimit }))).toBe(INGEST_SKIP_REASONS.exceedsImportLimit);
    expect(classifyError(psdLimit)).toBe(INGEST_SKIP_REASONS.exceedsImportLimit);
    expect(classifyError(new Error('wrapped', { cause: psdLimit }))).toBe(INGEST_SKIP_REASONS.exceedsImportLimit);
  });

  it('does not call an unpacked-size or entry-count limit the 512 MB import limit', () => {
    const entries = Object.assign(new Error('too many entries'), { name: 'ArchiveLimitError', code: 'entry-count-limit' });
    const expanded = Object.assign(new Error('too big unpacked'), { name: 'ArchiveLimitError', code: 'total-expanded-limit' });
    const memory = Object.assign(new Error('decoded-memory limit'), { name: 'PhotoshopLimitError', code: 'decoded-memory' });
    for (const error of [entries, expanded, memory]) {
      expect(classifyError(error)).toBe(INGEST_SKIP_REASONS.exceedsUnpackedLimit);
    }
  });

  it('classifies FolderLinkedReadError codes plainly instead of as damaged', () => {
    expect(classifyError(new FolderLinkedReadError('too-large'))).toBe(INGEST_SKIP_REASONS.exceedsImportLimit);
    expect(classifyError(new FolderLinkedReadError('not-found'))).toBe(INGEST_SKIP_REASONS.notFound);
    expect(classifyError(new FolderLinkedReadError('denied'))).toBe(INGEST_SKIP_REASONS.permissionDenied);
    expect(classifyError(new FolderLinkedReadError('failed'))).toBe(INGEST_SKIP_REASONS.damagedOrUnreadable);
  });

  it('never leaks raw parser or browser exception text for unknown failures', () => {
    for (const raw of [
      new Error('TypeError: bad offset 0x42'),
      new Error(''),
      'raw string failure',
      { unexpected: true },
    ]) {
      const reason = classifyError(raw);
      expect(reason).toBe(INGEST_SKIP_REASONS.damagedOrUnreadable);
      expect(reason).not.toContain('0x42');
      expect(reason).not.toContain('raw string');
    }
  });
});

describe('a camera RAW that did not import', () => {
  it('tells an unsupported kind, an oversized one, a decoder not downloaded yet and a damaged file apart', () => {
    const raw = (code: string, name = 'RawImageDecodeError') => classifyError(Object.assign(new Error('x'), { name, code }));
    expect(raw('unsupported')).toBe(INGEST_SKIP_REASONS.rawConvert);
    expect(raw('too-large')).toBe(INGEST_SKIP_REASONS.exceedsUnpackedLimit);
    expect(raw('unavailable', 'RawDecoderUnavailableError')).toBe(INGEST_SKIP_REASONS.rawOffline);
    expect(raw('damaged')).toBe(INGEST_SKIP_REASONS.damagedOrUnreadable);
  });
});

describe('skippedFolderImageReason', () => {
  it('reports camera RAW files with the RAW conversion reason', () => {
    for (const name of ['shot.cr2', 'IMG_001.NEF', 'frame.arw', 'scan.dng']) {
      expect(skippedFolderImageReason(name)).toBe(INGEST_SKIP_REASONS.rawConvert);
    }
  });

  it('reports recognised unsupported image and design files as unsupported', () => {
    for (const name of ['logo.svg', 'draft.xcf', 'vector.ai', 'print.eps', 'next.jxl', 'scan.jp2']) {
      expect(skippedFolderImageReason(name)).toBe(INGEST_SKIP_REASONS.unsupportedFileType);
    }
  });

  it('returns null for OS clutter and non-image sidecars', () => {
    for (const name of ['.DS_Store', 'Thumbs.db', 'photo.xmp', 'notes.txt', 'catalogue.csv', 'meta.json']) {
      expect(skippedFolderImageReason(name)).toBeNull();
    }
  });
});
