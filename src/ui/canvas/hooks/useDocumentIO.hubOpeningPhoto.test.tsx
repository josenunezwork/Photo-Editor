// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearHubOpenTransitionFrame, getHubOpenTransitionFrame } from '@/lib/shell/hubOpenTransition';
import { useEditorStore } from '@/state/editorStore';
import { getHubOpeningPhoto, resetHubOpeningPhotoForTests } from '@/ui/hub/hubOpeningPhotoStore';
import { useDocumentIO } from './useDocumentIO';

const live = new Set<string>();
let serial = 0;
const { createObjectURL, revokeObjectURL } = URL;

beforeEach(() => {
  live.clear();
  resetHubOpeningPhotoForTests();
  URL.createObjectURL = vi.fn(() => { const url = `blob:photo-${String(++serial)}`; live.add(url); return url; });
  URL.revokeObjectURL = vi.fn((url: string) => { live.delete(url); });
  useEditorStore.setState({ hubOpen: true, document: null });
});

afterEach(() => {
  clearHubOpenTransitionFrame();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  useEditorStore.setState({ hubOpen: true, document: null });
});

/** `openImage` decides the outcome: it sees the photo on the Hub, then opens (closing the Hub) or fails. */
function documentIO(openImage: (file: File) => Promise<void>) {
  return renderHook(() => useDocumentIO({
    activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
    documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
    isOpenable: (file) => file.type.startsWith('image/'), isOpenableName: (name) => /\.(png|heic)$/.test(name), isPhotoshop: () => false, isProjectArchive: () => false,
    librarySnapshotIdentityMatches: () => true, openImage, openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() },
    latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
    remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast: vi.fn(),
    snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
  })).result;
}

const png = (name = 'mug.png') => new File(['png'], name, { type: 'image/png' });

describe('a single photo dropped on the Hub', () => {
  it('is on the Hub while it opens, then lives on the stage until the first painted frame', async () => {
    let seen: string | null = null;
    const io = documentIO(async () => {
      seen = getHubOpeningPhoto()?.url ?? null;
      useEditorStore.setState({ hubOpen: false });
    });
    await io.current.handleCanvasDrop([png()], []);
    expect(seen).toMatch(/^blob:/);
    expect(getHubOpeningPhoto()).toBeNull();
    expect(getHubOpenTransitionFrame()).toMatchObject({ src: seen, revokeOnClear: true });
    expect(live).toEqual(new Set([seen]));
    clearHubOpenTransitionFrame();
    expect(live.size).toBe(0);
  });

  it('leaves nothing alive when the open fails', async () => {
    const io = documentIO(async () => { throw new Error('decode failed'); });
    await io.current.handleCanvasDrop([png()], []);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(getHubOpeningPhoto()).toBeNull();
    expect(getHubOpenTransitionFrame()).toBeNull();
    expect(live.size).toBe(0);
  });

  it('leaves nothing alive when the open is refused and the Hub stays', async () => {
    const io = documentIO(async () => undefined);
    await io.current.handleCanvasDrop([png()], [Promise.resolve(null)]);
    expect(getHubOpeningPhoto()).toBeNull();
    expect(live.size).toBe(0);
  });

  it('does the same for a photo picked with the file input', async () => {
    const io = documentIO(async () => { throw new Error('decode failed'); });
    await io.current.openPickedFiles([png()], 'open');
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(live.size).toBe(0);
  });

  it('does the same for a photo chosen in the native file picker, and hands it to the stage on success', async () => {
    const picked = png();
    const handle = { kind: 'file', name: picked.name, getFile: () => Promise.resolve(picked) };
    Object.assign(window, { showOpenFilePicker: vi.fn().mockResolvedValue([handle]) });
    try {
      let seen: string | null = null;
      const opened = documentIO(async () => { seen = getHubOpeningPhoto()?.url ?? null; useEditorStore.setState({ hubOpen: false }); });
      await opened.current.openFilePicker();
      expect(seen).toMatch(/^blob:/);
      expect(getHubOpenTransitionFrame()).toMatchObject({ src: seen, revokeOnClear: true });
      clearHubOpenTransitionFrame();
      useEditorStore.setState({ hubOpen: true });
      const failed = documentIO(async () => { throw new Error('decode failed'); });
      await failed.current.openFilePicker();
      expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
      expect(live.size).toBe(0);
    } finally {
      Reflect.deleteProperty(window, 'showOpenFilePicker');
    }
  });

  it('is not used for several photos, a format an <img> cannot show, or a drop onto the open editor', async () => {
    const io = documentIO(async () => undefined);
    await io.current.handleCanvasDrop([png('a.png'), png('b.png')], []);
    await io.current.handleCanvasDrop([new File(['x'], 'shot.heic', { type: 'image/heic' })], []);
    useEditorStore.setState({ hubOpen: false });
    await io.current.handleCanvasDrop([png()], []);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
