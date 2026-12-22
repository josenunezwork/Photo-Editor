import { describe, expect, it } from 'vitest';

import { DOCUMENT_IO_ERROR_COPY } from './documentIoErrorCopy';
import { nothingOpenableMessage, OPEN_FILE_ACCEPT_TYPES, OPEN_FILE_INPUT_ACCEPT, openTabLimitMessage, PLACE_IMAGE_UNAVAILABLE_MESSAGE, UNSUPPORTED_OPEN_FILE_MESSAGE, openBatchFailureMessage, openDecodeFailureMessage, openDecodeReason, unsupportedOpenFileMessage } from './openImportCopy';

describe('notices for a pick or drop as a whole', () => {
  it('keeps one file its own reason and counts several', () => {
    const text = { name: 'notes.txt', type: 'text/plain' };
    expect(nothingOpenableMessage([text])).toBe('“notes.txt” is not a kind of file the editor opens. The file is unchanged. Open a JPEG, PNG, WebP, HEIC, TIFF or camera RAW (DNG, NEF or ARW) photo, or a GIMPshop, Photoshop or OpenRaster file.');
    expect(nothingOpenableMessage([{ name: 'edit.xcf', type: '' }])).toContain('GIMP .xcf');
    expect(nothingOpenableMessage([text, text, text])).toMatch(/^None of these 3 files can be opened\. The files are unchanged\. Open a JPEG/u);
  });

  it('says what the tab limit left out and what to do', () => {
    expect(openTabLimitMessage(1, 24)).toBe('1 file not opened. Up to 24 documents can stay open at once. Close some tabs, then open the rest.');
  });
});

describe('open failure copy', () => {
  it('tells a GIMP .xcf apart from other unsupported files and says how to export it', () => {
    const message = 'GIMP .xcf files can’t be opened yet. In GIMP, export “edit.xcf” as OpenRaster (.ora), Photoshop (.psd) or PNG, then open that copy.';
    expect(unsupportedOpenFileMessage({ name: 'edit.xcf', type: '' })).toBe(message);
    expect(unsupportedOpenFileMessage({ name: 'edit', type: 'image/x-xcf' })).toContain('OpenRaster (.ora)');
    expect(unsupportedOpenFileMessage({ name: 'logo.svg', type: 'image/svg+xml' })).toBe(
      '“logo.svg” is a drawing or page, not a photo, so the editor can’t open it. The file is unchanged. Export it as PNG, then open that copy.',
    );
    expect(unsupportedOpenFileMessage({ name: 'shot.cr2', type: '' })).toBe(openDecodeFailureMessage('raw', 'shot.cr2'));
    expect(openBatchFailureMessage([{ name: 'edit.XCF', reason: 'unsupported' }, { name: 'logo.svg', reason: 'unsupported' }])).toBe(
      '2 files were not opened: edit.XCF (GIMP file: export it as .ora, .psd or PNG), logo.svg (drawing or page: export it as PNG). Your open work is unchanged.',
    );
    expect(openBatchFailureMessage([{ name: 'edit.xcf', reason: 'damaged' }])).not.toContain('damaged');
  });

  it('names JPEG, PNG or TIFF for a camera RAW in a batch', () => {
    expect(openBatchFailureMessage([{ name: 'a.cr2', reason: 'raw' }])).toBe(
      '1 file was not opened: a.cr2 (camera RAW: convert to JPEG, PNG or TIFF). Your open work is unchanged.',
    );
  });

  it('names an unread RAW kind as RAW, and a damaged DNG, NEF or ARW as damaged', () => {
    const message = openBatchFailureMessage([
      { name: 'b.CR3', reason: 'unsupported' },
      { name: 'c.arw', reason: 'damaged' },
      { name: 'notes.txt', reason: 'unsupported' },
    ]);
    expect(message).toBe('3 files were not opened: b.CR3 (camera RAW: convert to JPEG, PNG or TIFF), c.arw (may be damaged), notes.txt (file type not supported). Your open work is unchanged.');
    // A DNG variant the decoder does not read is still a RAW to convert.
    expect(openBatchFailureMessage([{ name: 'shot.dng', reason: 'raw' }]))
      .toBe('1 file was not opened: shot.dng (camera RAW: convert to JPEG, PNG or TIFF). Your open work is unchanged.');
  });

  it('names the camera RAW kinds that open, in the notice and in both pickers', () => {
    expect(UNSUPPORTED_OPEN_FILE_MESSAGE).toBe(
      'This file type can’t be opened. The file is unchanged. Open a JPEG, PNG, WebP, HEIC, TIFF or camera RAW (DNG, NEF or ARW) photo, or a GIMPshop, Photoshop or OpenRaster file.',
    );
    const images = Object.values(OPEN_FILE_ACCEPT_TYPES[0]!.accept!).flat();
    for (const extension of ['.dng', '.nef', '.arw']) {
      expect(images).toContain(extension);
      expect(OPEN_FILE_INPUT_ACCEPT.split(',')).toContain(extension);
    }
    for (const extension of ['.cr2', '.cr3', '.raf']) expect(images).not.toContain(extension);
  });

  it('says the file is unchanged as sentence two in the unsupported, place, HEIC and place-file refusals', () => {
    expect(PLACE_IMAGE_UNAVAILABLE_MESSAGE).toBe('The image could not be placed. Your photo is unchanged. Choose the image again.');
    for (const message of [UNSUPPORTED_OPEN_FILE_MESSAGE, openDecodeFailureMessage('heic-download', 'IMG_1.heic'), DOCUMENT_IO_ERROR_COPY.placeFile('a.png')]) {
      expect(message.split('. ')[1]).toBe('The file is unchanged');
    }
  });

  it('recognises plain-reason decode failures by name, code and cause, never a damaged file', () => {
    const tiff = (code: string) => Object.assign(new Error('x'), { name: 'TiffDecodeError', code });
    expect(openDecodeReason(tiff('unsupported'), 'a.tif')).toBe('tiff-layout');
    expect(openDecodeReason(tiff('unsupported'), 'shot.dng')).toBe('raw');
    expect(openDecodeReason(tiff('unsupported'), 'shot.CR2')).toBe('raw');
    expect(openDecodeReason(tiff('corrupt'), 'a.tif')).toBeNull();
    const raw = (code: string) => Object.assign(new Error('x'), { name: 'RawImageDecodeError', code });
    expect(openDecodeReason(new Error('wrapped', { cause: raw('unsupported') }), 'x.tif')).toBe('raw');
    expect(openDecodeReason(raw('too-large'), 'shot.dng')).toBe('too-large');
    expect(openDecodeReason(raw('damaged'), 'shot.dng')).toBeNull();
    expect(openDecodeReason(Object.assign(new Error('x'), { name: 'RawDecoderUnavailableError' }), 'shot.dng')).toBe('raw-download');
    expect(openDecodeReason(new Error('decode failed'), 'shot.CR2')).toBe('raw');
    expect(openDecodeReason(new Error('decode failed'))).toBeNull();
    expect(openDecodeReason('not an error', 'a.png')).toBeNull();
  });

  it('says what happened, keeps the file unchanged, then gives one action', () => {
    expect(openDecodeFailureMessage('tiff-layout', 'scan.tif')).toBe(
      '“scan.tif” uses a TIFF layout the editor can’t read. The file is unchanged. Save it as a standard TIFF, PNG or JPEG, then open that copy.',
    );
    expect(openDecodeFailureMessage('raw', 'shot.nef')).toBe(
      '“shot.nef” is a camera RAW file the editor can’t read yet. The file is unchanged. Convert it to JPEG, PNG or TIFF, then open it.',
    );
    expect(openDecodeFailureMessage('raw', 'shot.dng')).toBe(
      '“shot.dng” is a camera RAW file the editor can’t read yet. The file is unchanged. Convert it to JPEG, PNG or TIFF, then open it.',
    );
    expect(openDecodeFailureMessage('raw')).toMatch(/^This file is a camera RAW/);
  });

  it('asks for a connection when the camera RAW decoder did not download, and for a smaller copy of one too large', () => {
    expect(openDecodeFailureMessage('raw-download', 'shot.dng')).toBe(
      '“shot.dng” was not opened because camera RAW photos need a one-time download. The file is unchanged. Check your internet connection, then open it again.',
    );
    expect(openBatchFailureMessage([{ name: 'shot.dng', reason: 'raw-download' }]))
      .toContain('shot.dng (camera RAW needs an internet connection the first time)');
    expect(openDecodeFailureMessage('too-large', 'shot.dng')).toBe(
      '“shot.dng” is larger than the editor can open. The file is unchanged. Export a smaller copy, then open that.',
    );
  });

  it('asks for a connection when the HEIC decoder did not download', () => {
    const error = Object.assign(new Error('x'), { name: 'HeicDecoderUnavailableError' });
    expect(openDecodeReason(error, 'IMG_1.heic')).toBe('heic-download');
    expect(openDecodeFailureMessage('heic-download', 'IMG_1.heic')).toBe(
      '“IMG_1.heic” was not opened because HEIC photos need a one-time download. The file is unchanged. Check your internet connection, then open it again.',
    );
    expect(openBatchFailureMessage([{ name: 'IMG_1.heic', reason: 'heic-download' }]))
      .toContain('IMG_1.heic (HEIC needs an internet connection the first time)');
  });
});
