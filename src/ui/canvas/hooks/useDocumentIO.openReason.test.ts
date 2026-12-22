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

describe('a single file the decoder refuses with a plain reason', () => {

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
});
