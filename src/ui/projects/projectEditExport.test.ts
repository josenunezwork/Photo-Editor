import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { embedPngExportMetadata } from '@/lib/export/metadata';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { makeSingleLayerDocument } from '@/test/factories';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { rememberProjectDocumentLink, clearProjectDocumentLinks } from './projectDocumentLinkage';
import { projectDocumentHasEdits, projectEditExportFile, readProjectExportOriginal } from './projectEditExport';
import { PROJECT_LINKED_COPY } from './projectLinkedCopy';
const editor = useEditorStore.getState(), tabs = useDocumentTabsStore.getState();
afterEach(() => { useEditorStore.setState(editor, true); useDocumentTabsStore.setState(tabs, true); clearProjectDocumentLinks(); });
describe('project edited export', () => {
  it('reports denied read permission as the reason the linked original is unavailable', async () => {
    const getFile = vi.fn();
    const handle = { queryPermission: async () => 'denied', requestPermission: async () => 'denied', getFile } as unknown as FileSystemFileHandle;
    await expect(readProjectExportOriginal(handle, { source: { kind: 'handle', handle } } as LibraryDocumentRef)).rejects.toThrow(PROJECT_LINKED_COPY.exportReadDenied);
    expect(getFile).not.toHaveBeenCalled();
  });

  it('exports full-size current pixels and restores the prior tab instead of silently using the file handle', async () => {
    const document = makeSingleLayerDocument({}, { width: 4000, height: 3000 });
    rememberProjectDocumentLink(document.id, { projectId: 'p', refId: 'r' });
    useEditorStore.setState({ document });
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab('edited'), session }, createEmptyDocumentTab('prior')], activeTabId: 'prior' });
    useEditorStore.setState({ document: null });
    const switchDocumentTab = vi.fn(async (id: string) => { if (id === 'edited') useEditorStore.setState({ document }); });
    const snapshotComposite = vi.fn(async () => ({ width: 4000, height: 3000, blob: new Blob(['edited']) }));
    const original = vi.fn();
    const file = await projectEditExportFile('p', { id: 'r', title: 'photo.jpg' } as LibraryDocumentRef, 'edited', { switchDocumentTab, snapshotComposite } as unknown as CanvasActions, original);
    expect(await file?.text()).toBe('edited'); expect(file?.name).toBe('photo-edited.png');
    expect(snapshotComposite).toHaveBeenCalledWith(expect.objectContaining({ expectedDocument: document, maxEdge: 4000, includeDataUrl: false }));
    expect(switchDocumentTab.mock.calls.map(call => call[0])).toEqual(['edited', 'prior']); expect(original).not.toHaveBeenCalled();
  });
  it('refuses reduced or unavailable edited pixels instead of falling back to untouched originals', async () => {
    const document = makeSingleLayerDocument({}, { width: 4000, height: 3000 });
    rememberProjectDocumentLink(document.id, { projectId: 'p', refId: 'r' });
    useEditorStore.setState({ document }); useDocumentTabsStore.setState({ tabs: [createEmptyDocumentTab('t')], activeTabId: 't' });
    const original = vi.fn();
    await expect(projectEditExportFile('p', { id: 'r', title: 'photo.jpg' } as LibraryDocumentRef, 'edited', { switchDocumentTab: vi.fn(), snapshotComposite: vi.fn(async () => ({ width: 768, height: 576 })) } as unknown as CanvasActions, original)).rejects.toThrow();
    expect(original).not.toHaveBeenCalled();
  });

  it('never exports an earlier snapshot version as the original: no stored marker proves it is the import', async () => {
    const base: LibraryDocumentRef = {
      id: 'r1', title: 'shoe.png', width: 2048, height: 1365, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0,
      source: { kind: 'snapshot', tileDocumentId: 'tile-head' },
    };
    // The import was evicted at the version cap; the earliest kept version is itself an edit.
    const evictedHistory: LibraryDocumentRef = {
      ...base,
      revisionAtAdd: 70,
      source: { kind: 'snapshot', tileDocumentId: 'tile-head', fidelity: 'editable' },
      versions: [
        { id: 'v2', tileDocumentId: 'tile-edit-2', savedAt: 200, estimatedBytes: 64, revisionAtSave: 50 },
        { id: 'v3', tileDocumentId: 'tile-edit-3', savedAt: 300, estimatedBytes: 64, revisionAtSave: 60 },
      ],
    };
    expect(projectDocumentHasEdits(base, null)).toBe(false);
    expect(projectDocumentHasEdits(evictedHistory, null)).toBe(false);
    expect(projectDocumentHasEdits({ ...evictedHistory, originalHandle: {} as FileSystemFileHandle }, null)).toBe(true);

    const resolveSnapshot = vi.fn(async (candidate: LibraryDocumentRef) =>
      new File([candidate.source.kind === 'snapshot' ? candidate.source.tileDocumentId : 'other'], 'out.png', { type: 'image/png' }),
    );
    const actions = { switchDocumentTab: vi.fn(), snapshotComposite: vi.fn() } as unknown as CanvasActions;
    const exported = await projectEditExportFile('p', evictedHistory, 'originals', actions, resolveSnapshot);
    expect(await exported?.text()).toBe('tile-head');
    expect(resolveSnapshot).toHaveBeenCalledExactlyOnceWith(evictedHistory);
  });

  it('exports the current head source rather than the pre-replace originalHandle when a linked photo was replaced', async () => {
    const getOldSmallFile = vi.fn(async () => new File(['old-small-320'], 'small.jpg', { type: 'image/jpeg' }));
    const oldSmallHandle = {
      kind: 'file',
      name: 'small.jpg',
      queryPermission: vi.fn(async () => 'granted'),
      getFile: getOldSmallFile,
    } as unknown as FileSystemFileHandle;

    const replacedLinkedRef: LibraryDocumentRef = {
      id: 'r-replaced',
      title: 'SKU-61362GY',
      width: 1200,
      height: 1200,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      revisionAtAdd: 1,
      source: { kind: 'snapshot', tileDocumentId: 'tile-upgraded-1200', fidelity: 'editable' },
      originalHandle: oldSmallHandle,
      versions: [{ id: 'ver-rep', tileDocumentId: 'tile-archived-320', savedAt: 10, estimatedBytes: 400, revisionAtSave: 1 }],
      replacedSource: {
        tileDocumentId: 'tile-upgraded-1200',
        archivedVersionId: 'ver-rep',
        priorVersionIds: ['ver-rep'],
      },
    };

    expect(projectDocumentHasEdits(replacedLinkedRef, null)).toBe(false);

    const resolveCurrentHeadSource = vi.fn(async (candidate: LibraryDocumentRef) =>
      new File([candidate.source.kind === 'snapshot' ? candidate.source.tileDocumentId : 'other'], 'SKU-61362GY.png', { type: 'image/png' }),
    );
    const actions = { switchDocumentTab: vi.fn(), snapshotComposite: vi.fn() } as unknown as CanvasActions;
    const exported = await projectEditExportFile('p', replacedLinkedRef, 'originals', actions, resolveCurrentHeadSource);

    expect(await exported?.text()).toBe('tile-upgraded-1200');
    expect(resolveCurrentHeadSource).toHaveBeenCalledExactlyOnceWith(replacedLinkedRef);
    expect(getOldSmallFile).not.toHaveBeenCalled();
  });

  it('strips embedded owner, camera, and location text from a linked photo unless untouched original is explicitly requested', async () => {
    const pixels = new Uint8Array([
      12, 34, 56, 255, 78, 90, 123, 255,
      200, 150, 100, 255, 45, 67, 89, 255,
    ]);
    const withMetadata = embedPngExportMetadata(encodeRgba8Png({ width: 2, height: 2, data: pixels }), {
      author: 'Jane Owner',
      copyright: 'TestMaker TestModel',
      description: '47.5034N 19.0400E 2026:05:04',
    });
    const rawText = new TextDecoder('latin1').decode(withMetadata);
    expect(rawText).toContain('Jane Owner');
    expect(rawText).toContain('47.5034N');

    const handle = {
      kind: 'file',
      name: 'vase.png',
      queryPermission: vi.fn(async () => 'granted'),
      getFile: vi.fn(async () => new File([withMetadata as BlobPart], 'vase.png', { type: 'image/png' })),
    } as unknown as FileSystemFileHandle;
    const linkedRef: LibraryDocumentRef = {
      id: 'r-linked-meta',
      title: 'vase.png',
      width: 2,
      height: 2,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      revisionAtAdd: 0,
      source: { kind: 'handle', handle },
    };
    const actions = { switchDocumentTab: vi.fn(), snapshotComposite: vi.fn() } as unknown as CanvasActions;
    const readHead = vi.fn(async () => new File([withMetadata as BlobPart], 'vase.png', { type: 'image/png' }));

    // Default single-photo export ("originals" for an unedited linked photo) strips metadata while preserving pixels.
    const clean = await projectEditExportFile('p', linkedRef, 'originals', actions, readHead);
    expect(clean?.name).toBe('vase.png');
    expect(clean?.type).toBe('image/png');
    const cleanBytes = new Uint8Array(await clean!.arrayBuffer());
    const cleanText = new TextDecoder('latin1').decode(cleanBytes);
    expect(cleanText).not.toContain('Jane Owner');
    expect(cleanText).not.toContain('TestMaker');
    expect(cleanText).not.toContain('47.5034N');
    const decoded = await decodePngPixels(cleanBytes);
    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(2);
    expect(decoded.data).toEqual(pixels);

    // "edited" with no open editor tab on a linked photo also strips metadata instead of handing back the raw file.
    const cleanViaEdited = await projectEditExportFile('p', linkedRef, 'edited', actions, readHead);
    const editedBytes = new Uint8Array(await cleanViaEdited!.arrayBuffer());
    const editedText = new TextDecoder('latin1').decode(editedBytes);
    expect(editedText).not.toContain('Jane Owner');
    expect(editedText).not.toContain('47.5034N');
    expect((await decodePngPixels(editedBytes)).data).toEqual(pixels);

    // Explicit untouched-original opt-in preserves the linked file bytes verbatim.
    const untouched = await projectEditExportFile('p', linkedRef, 'originals', actions, readHead, { untouched: true });
    expect(new Uint8Array(await untouched!.arrayBuffer())).toEqual(withMetadata);
  });

  it('makes a linked JPEG anew from its pixels instead of handing out its EXIF location and camera data', async () => {
    const exportFormats = await import('@/lib/export/exportFormats');
    const fakeJpegWithExif = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe1, 0x00, 0x16,
      0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
      ...new TextEncoder().encode('TestMaker GPS!'),
      0xff, 0xd9,
    ]);
    const decodeSpy = vi.spyOn(exportFormats, 'decodeBlobToImageData').mockResolvedValueOnce({
      width: 2,
      height: 1,
      data: new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255]),
      colorSpace: 'srgb',
    } as ImageData);
    const cleanJpegPayload = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);
    const encodeSpy = vi.spyOn(exportFormats, 'encodePixelsToBlob').mockResolvedValueOnce(
      new Blob([cleanJpegPayload], { type: 'image/jpeg' }),
    );
    try {
      const handle = {
        kind: 'file',
        name: 'vase.jpg',
        queryPermission: vi.fn(async () => 'granted'),
        getFile: vi.fn(async () => new File([fakeJpegWithExif], 'vase.jpg', { type: 'image/jpeg' })),
      } as unknown as FileSystemFileHandle;
      const linkedJpeg: LibraryDocumentRef = {
        id: 'r-linked-jpg',
        title: 'vase.jpg',
        width: 2,
        height: 1,
        layerCount: 1,
        thumbnail: null,
        addedAt: 1,
        revisionAtAdd: 0,
        source: { kind: 'handle', handle },
      };
      const actions = { switchDocumentTab: vi.fn(), snapshotComposite: vi.fn() } as unknown as CanvasActions;
      const exported = await projectEditExportFile('p', linkedJpeg, 'originals', actions, vi.fn());

      expect(exported?.name).toBe('vase.jpg');
      expect(exported?.type).toBe('image/jpeg');
      expect(decodeSpy).toHaveBeenCalledTimes(1);
      expect(encodeSpy).toHaveBeenCalledWith(
        expect.objectContaining({ width: 2, height: 1 }),
        expect.objectContaining({ format: 'jpeg', quality: 0.92 }),
        true, expect.any(AbortSignal),
      );
      const outBytes = new Uint8Array(await exported!.arrayBuffer());
      expect(new TextDecoder('latin1').decode(outBytes)).not.toContain('TestMaker');
      expect(outBytes).toEqual(cleanJpegPayload);
    } finally {
      decodeSpy.mockRestore();
      encodeSpy.mockRestore();
    }
  });
});
