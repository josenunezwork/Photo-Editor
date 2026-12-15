import { describe, expect, it } from 'vitest';

import { UNSUPPORTED_OPEN_FILE_MESSAGE, openBatchFailureMessage, openDecodeFailureMessage, openDecodeReason } from './openImportCopy';

describe('open failure copy', () => {
  it('names DNG for a camera RAW in a batch', () => {
    expect(openBatchFailureMessage([{ name: 'a.nef', reason: 'raw' }])).toBe(
      '1 file was not opened: a.nef (camera RAW: convert to DNG). Your open work is unchanged.',
    );
  });

  it('treats a RAW refused by type or failed in decode as a RAW, not as "not a photo"', () => {
    const message = openBatchFailureMessage([{ name: 'b.CR3', reason: 'unsupported' }, { name: 'c.arw', reason: 'damaged' }, { name: 'notes.txt', reason: 'unsupported' }]);
    expect(message).toBe('3 files were not opened: b.CR3 (camera RAW: convert to DNG), c.arw (camera RAW: convert to DNG), notes.txt (file type not supported). Your open work is unchanged.');
    expect(message).not.toContain('not a photo');
  });

  it('lists DNG among the types that open', () => {
    expect(UNSUPPORTED_OPEN_FILE_MESSAGE).toContain('DNG');
  });

  it('recognises plain-reason decode failures by name, code and cause, never a damaged file', () => {
    const tiff = (code: string) => Object.assign(new Error('x'), { name: 'TiffDecodeError', code });
    expect(openDecodeReason(tiff('unsupported'), 'a.tif')).toBe('tiff-layout');
    expect(openDecodeReason(tiff('corrupt'), 'a.tif')).toBeNull();
    expect(openDecodeReason(new Error('wrapped', { cause: new Error('Camera RAW (CR2) is not supported yet; convert it to DNG first.') }), 'x.tif')).toBe('raw');
    expect(openDecodeReason(new Error('decode failed'), 'shot.NEF')).toBe('raw');
    expect(openDecodeReason(new Error('decode failed'), 'shot.dng')).toBeNull();
    expect(openDecodeReason(new Error('decode failed'))).toBeNull();
    expect(openDecodeReason('not an error', 'a.png')).toBeNull();
  });

  it('says what happened, keeps the file unchanged, then gives one action', () => {
    expect(openDecodeFailureMessage('tiff-layout', 'scan.tif')).toBe(
      '“scan.tif” uses a TIFF layout the editor can’t read. The file is unchanged. Save it as a standard TIFF, PNG or JPEG, then open that copy.',
    );
    expect(openDecodeFailureMessage('raw', 'shot.nef')).toBe(
      '“shot.nef” is a camera RAW file the editor can’t read yet. The file is unchanged. Convert it to DNG, then open it.',
    );
    expect(openDecodeFailureMessage('raw')).toMatch(/^This file is a camera RAW/);
  });

  it('asks for a connection when the HEIC decoder did not download', () => {
    const error = Object.assign(new Error('x'), { name: 'HeicDecoderUnavailableError' });
    expect(openDecodeReason(error, 'IMG_1.heic')).toBe('heic-download');
    expect(openDecodeFailureMessage('heic-download', 'IMG_1.heic')).toBe(
      '“IMG_1.heic” was not opened because HEIC photos need a one-time download. Check your internet connection, then open it again.',
    );
    expect(openBatchFailureMessage([{ name: 'IMG_1.heic', reason: 'heic-download' }]))
      .toContain('IMG_1.heic (HEIC needs an internet connection the first time)');
  });
});
