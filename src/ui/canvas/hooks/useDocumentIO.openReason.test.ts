// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { useDocumentIO } from './useDocumentIO';

afterEach(() => {
  useEditorStore.setState({ hubOpen: true, document: null });
});

/** `openImage` rejects as the decoder would; the toast is what the person reads. */
function documentIO(openImage: (file: File) => Promise<void>, showToast = vi.fn()) {
  const io = renderHook(() => useDocumentIO({
    activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
    documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
    isOpenable: () => true, isOpenableName: () => true, isPhotoshop: () => false, isProjectArchive: () => false,
    librarySnapshotIdentityMatches: () => true, openImage, openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() },
    latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
    remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast,
    snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
  })).result;
  return { io, showToast };
}

const toastText = (showToast: ReturnType<typeof vi.fn>) => showToast.mock.calls.map(([message]) => String(message)).join('\n');

// A TIFF refusal as the decode worker relays it: a plain Error carrying the decoder's name and code.
const bigTiff = () => Object.assign(new Error('BigTIFF files are not supported.'), { name: 'TiffDecodeError', code: 'unsupported' });

describe('a single file the decoder refuses with a plain reason', () => {
  it('says the TIFF layout is unreadable and asks for a PNG or JPEG copy, not to check it elsewhere', async () => {
    const { io, showToast } = documentIO(async () => { throw bigTiff(); });
    await io.current.openPickedFiles([new File(['II+'], 'scan.tif', { type: 'image/tiff' })], 'open');
    const text = toastText(showToast);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(text).not.toContain('opened elsewhere');
    expect(text).toContain('“scan.tif” uses a TIFF layout the editor can’t read.');
    expect(text).toContain('PNG or JPEG');
    expect(text).toContain('The file is unchanged.');
  });

  it('tells a camera RAW the decoder does not read to convert, and a damaged one to be checked', async () => {
    const refusal = (code: string) => Object.assign(new Error('This camera RAW file could not be decoded.'), { name: 'RawImageDecodeError', code });
    const { io, showToast } = documentIO(async () => { throw refusal('unsupported'); });
    await io.current.openPickedFiles([new File(['II*'], 'shot.nef', { type: 'image/x-nikon-nef' })], 'open');
    const text = toastText(showToast);
    expect(text).toContain('“shot.nef” is a camera RAW file the editor can’t read yet.');
    expect(text).toContain('Convert it to JPEG, PNG or TIFF');
    expect(text).not.toContain('DNG');
    expect(text).not.toContain('opened elsewhere');

    const dng = documentIO(async () => { throw refusal('damaged'); });
    await dng.io.current.openPickedFiles([new File(['II*'], 'shot.dng', { type: 'image/x-adobe-dng' })], 'open');
    const dngText = toastText(dng.showToast);
    expect(dngText).toBe('“shot.dng” could not be opened. The file is unchanged. Check that it can be opened elsewhere, then try again.');
  });

  it('keeps the generic advice for a damaged TIFF', async () => {
    const corrupt = Object.assign(new Error('The TIFF LZW data is corrupt.'), { name: 'TiffDecodeError', code: 'corrupt' });
    const { io, showToast } = documentIO(async () => { throw corrupt; });
    await io.current.openPickedFiles([new File(['II*'], 'bad.tif', { type: 'image/tiff' })], 'open');
    expect(toastText(showToast)).not.toContain('TIFF layout');
  });

  it('asks for a connection when the HEIC decoder could not be downloaded, alone and in a batch', async () => {
    const offline = async () => { throw Object.assign(new Error('x'), { name: 'HeicDecoderUnavailableError' }); };
    const photo = (name: string) => new File(['ftypheic'], name, { type: 'image/heic' });
    const single = documentIO(offline);
    await single.io.current.openPickedFiles([photo('a.heic')], 'open');
    expect(toastText(single.showToast)).toBe('“a.heic” was not opened because HEIC photos need a one-time download. The file is unchanged. Check your internet connection, then open it again.');
    const batch = documentIO(offline);
    await batch.io.current.openPickedFiles([photo('a.heic'), photo('b.heic')], 'open');
    expect(toastText(batch.showToast)).toContain('a.heic (HEIC needs an internet connection the first time)');
    expect(toastText(batch.showToast)).not.toContain('damaged');
  });

  it('names the reasons in a batch', async () => {
    const { io, showToast } = documentIO(async (file) => {
      if (file.name === 'scan.tif') throw bigTiff();
      if (file.name === 'shot.nef') throw Object.assign(new Error('x'), { name: 'RawImageDecodeError', code: 'unsupported' });
      if (file.name === 'shot.dng') throw Object.assign(new Error('x'), { name: 'RawImageDecodeError', code: 'damaged' });
    });
    await io.current.openPickedFiles([
      new File(['II+'], 'scan.tif', { type: 'image/tiff' }),
      new File(['II*'], 'shot.nef', { type: 'image/x-nikon-nef' }),
      new File(['II*'], 'shot.dng', { type: 'image/x-adobe-dng' }),
    ], 'open');
    const text = toastText(showToast);
    expect(text).toContain('scan.tif (file type not supported)');
    expect(text).toContain('shot.nef (camera RAW: convert to JPEG, PNG or TIFF)');
    expect(text).toContain('shot.dng (empty or damaged)');
  });
});
