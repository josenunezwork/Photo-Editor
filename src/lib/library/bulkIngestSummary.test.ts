import { describe, expect, it } from 'vitest';

import { classifyError, INGEST_SKIP_REASONS } from './bulkIngestSummary';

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
    expect(classifyError(new Error('Project document snapshot exceeds the per-record storage budget.'))).toBe(
      INGEST_SKIP_REASONS.tooLargeToStore,
    );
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
