// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';

import type { ProjectSaveOutcome } from '@/lib/project/projectSaveOutcome';
import { DOCUMENT_IO_ERROR_COPY } from './documentIoErrorCopy';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';

vi.mock('@/lib/project/gimpshop', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/project/gimpshop')>(),
  createGimpshopArchive: vi.fn(),
}));

vi.mock('@/lib/export/exportFormats', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/exportFormats')>(),
  downloadBlob: vi.fn(),
}));

function sessionTab(id: string, session: EditorDocumentSession): DocumentTabSession {
  return {
    ...createEmptyDocumentTab(id),
    kind: 'document',
    title: session.document?.name ?? id,
    dirty: session.dirty,
    session,
  };
}

function lifecyclePorts(
  document: NonNullable<ReturnType<typeof useEditorStore.getState>['document']> | null,
  showToast = vi.fn(),
  sourceDocumentEditIsActive: () => boolean = () => false,
): DocumentLifecyclePorts {
  return {
    document,
    activeDocumentTabIdRef: { current: 'source' },
    activeSpatialContentAwareFillLeaseRef: { current: null },
    activeSpatialDocumentIsolationRef: { current: null },
    captureRecentAssetRef: { current: vi.fn() },
    latestRecentCaptureTokensRef: { current: new Map() },
    activeRecentCaptureTokensRef: { current: new Set() },
    recentCapturePredecessorsRef: { current: new WeakMap() },
    recentCaptureStatesRef: { current: new Map() },
    cloneRef: { current: null },
    closeLoadedProjectLayers: vi.fn(),
    compositorRef: { current: null },
    confirmDiscardIfNeeded: vi.fn().mockResolvedValue(true),
    deferHeavyWorkRef: { current: new Set() },
    dirtyRef: { current: false },
    documentTabsRef: {
      get current() { return useDocumentTabsStore.getState().tabs; },
      set current(tabs) { useDocumentTabsStore.getState().publish(tabs); },
    },
    documentFileHandlesRef: { current: new Map() },
    documentFileHandleDocumentsRef: { current: new Map() },
    saveInFlightRef: { current: new Set() },
    fileInputRef: { current: null },
    filePickerModeRef: { current: 'open' },
    inlineTextEditRef: { current: null },
    interactionRef: { current: null },
    isPhotoshop: () => false,
    liquifyRef: { current: null },
    moveRef: { current: null },
    normalizeProjectFileName: (name) => name,
    remapImportedProjectIds: (nextDocument) => ({ document: nextDocument, sourceLayerIdByRuntimeId: new Map() }),
    setCloseDocumentRequest: vi.fn(),
    showToast,
    sourceDocumentDraftIsActive: () => false,
    sourceDocumentEditIsActive,
    strokeRef: { current: null },
    tabOperationBusyRef: { current: false },
    tabTransitionRef: { current: false },
  };
}

function resetStores(): void {
  useDocumentTabsStore.setState({
    tabs: [], activeTabId: null, busy: false, transitioning: false,
    automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map(),
  });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState(), dirty: false, savedProjectName: null });
}

/**
 * A refusal is an answer, not an absence. Every unsuccessful save already knows
 * why it refused; before this it dropped that sentence on three paths and kept
 * it unreachable behind a modal on the rest, because the toast stack renders
 * below the dialog overlay.
 */
describe('saveProject refusals', () => {
  beforeEach(resetStores);

  function armedDocument() {
    const document = createBlankDocument(8, 8, 'Poster');
    useEditorStore.getState().setDocument(document, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    return document;
  }

  it('says why a save is refused while a document operation is pending', async () => {
    const document = armedDocument();
    const ports = lifecyclePorts(document);
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.tabOperationBusyRef.current = true;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const reported: string[] = [];

    await expect(result.current.saveProject('poster.gimpshop', undefined, (reason) => reported.push(reason))).resolves.toBe(false);

    expect(ports.showToast).toHaveBeenCalledWith('Wait for the current document action to finish before saving.', 'info');
    expect(reported).toEqual(['Wait for the current document action to finish before saving.']);
  });

  it('says why a save is refused with no document open', async () => {
    const ports = lifecyclePorts(null);
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const reported: string[] = [];

    await expect(result.current.saveProject('poster.gimpshop', undefined, (reason) => reported.push(reason))).resolves.toBe(false);

    expect(ports.showToast).toHaveBeenCalledWith('Open or create a document before saving.', 'info');
    expect(reported).toEqual(['Open or create a document before saving.']);
  });

  it('says why Save and Close refused after the identities moved', async () => {
    const document = armedDocument();
    const replaced = createBlankDocument(8, 8, 'Replaced');
    const handle = { kind: 'file' as const, name: 'poster.gimpshop' } as unknown as FileSystemFileHandle;
    const ports = lifecyclePorts(document);
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const reported: string[] = [];

    await expect(result.current.saveProject(
      undefined,
      { tabId: 'source', document: replaced, handle },
      (reason) => reported.push(reason),
    )).resolves.toBe(false);

    expect(ports.showToast).toHaveBeenCalledWith(
      'The document changed after you chose Save, so nothing was written. Review it and save again.',
      'info',
    );
    expect(reported).toHaveLength(1);
  });

  it('reports the reason a raster edit blocks the save to the caller as well as the canvas', async () => {
    const document = armedDocument();
    const ports = lifecyclePorts(document, vi.fn(), () => true);
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const reported: string[] = [];

    await expect(result.current.saveProject('poster.gimpshop', undefined, (reason) => reported.push(reason))).resolves.toBe(false);

    expect(ports.showToast).toHaveBeenCalledWith('Finish the edit on the canvas before saving.', 'info');
    expect(reported).toEqual(['Finish the edit on the canvas before saving.']);
  });

  it('leaves a successful save silent on the refusal channel', async () => {
    armedDocument();
    const { createGimpshopArchive } = await import('@/lib/project/gimpshop');
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    const ports = lifecyclePorts(useEditorStore.getState().document);
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const reported: string[] = [];
    const receipt = vi.fn((outcome: Readonly<ProjectSaveOutcome>) => {
      expect(ports.saveInFlightRef.current.size).toBe(0);
      expect(ports.tabOperationBusyRef.current).toBe(false);
      expect(Object.isFrozen(outcome)).toBe(true);
    });
    await expect(result.current.saveProject('poster.gimpshop', undefined, (reason) => reported.push(reason), receipt)).resolves.toBe(true);
    expect(reported).toEqual([]);
    expect(receipt).toHaveBeenCalledExactlyOnceWith({
      fileName: 'poster.gimpshop', delivery: 'download-requested', editorCompletion: 'complete', byteSize: 3, savedAt: expect.any(Number),
    });
  });

  it('publishes no delivery receipt for a refusal before archive preparation', async () => {
    const document = armedDocument();
    const { createGimpshopArchive } = await import('@/lib/project/gimpshop');
    const { downloadBlob } = await import('@/lib/export/exportFormats');
    vi.mocked(createGimpshopArchive).mockClear();
    vi.mocked(downloadBlob).mockClear();
    const ports = lifecyclePorts(document);
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.tabOperationBusyRef.current = true;
    const receipt = vi.fn();
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    await expect(result.current.saveProject('poster.gimpshop', undefined, vi.fn(), receipt)).resolves.toBe(false);
    expect(createGimpshopArchive).not.toHaveBeenCalled();
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(receipt).not.toHaveBeenCalled();
  });

  it('keeps download delivery unconfirmed when its browser boundary throws', async () => {
    const document = armedDocument();
    const { createGimpshopArchive } = await import('@/lib/project/gimpshop');
    const { downloadBlob } = await import('@/lib/export/exportFormats');
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    vi.mocked(downloadBlob).mockImplementationOnce(() => { throw new Error('Browser delivery failed.'); });
    const ports = lifecyclePorts(document);
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const receipt = vi.fn((outcome: Readonly<ProjectSaveOutcome>) => {
      expect(ports.saveInFlightRef.current.size).toBe(0);
      expect(ports.tabOperationBusyRef.current).toBe(false);
      expect(Object.isFrozen(outcome)).toBe(true);
    });
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    await expect(result.current.saveProject('poster.gimpshop', undefined, vi.fn(), receipt)).resolves.toBe(false);
    expect(receipt).toHaveBeenCalledExactlyOnceWith({
      fileName: 'poster.gimpshop', delivery: 'download-unconfirmed', editorCompletion: 'needs-review', byteSize: 3, savedAt: expect.any(Number), reason: DOCUMENT_IO_ERROR_COPY.downloadUnconfirmed,
    });
    expect(useEditorStore.getState().dirty).toBe(true);
  });

  it('says what is too large and touches neither the opened file nor the downloads', async () => {
    const document = armedDocument();
    const { createGimpshopArchive } = await import('@/lib/project/gimpshop');
    const { downloadBlob } = await import('@/lib/export/exportFormats');
    const { DocumentFileRefusal } = await import('@/lib/project/documentFileRefusal');
    const tooLarge = 'This document is too large to save as a project file that opens again.';
    vi.mocked(downloadBlob).mockClear();
    const createWritable = vi.fn();
    const handle = {
      kind: 'file' as const, name: 'poster.gimpshop', createWritable,
      queryPermission: async () => 'granted', requestPermission: async () => 'granted',
    } as unknown as FileSystemFileHandle;

    for (const saveAs of [undefined, 'copy.gimpshop']) {
      vi.mocked(createGimpshopArchive).mockRejectedValueOnce(new DocumentFileRefusal('size', tooLarge));
      const ports = lifecyclePorts(document);
      ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
      ports.documentFileHandlesRef.current.set('source', handle);
      ports.documentFileHandleDocumentsRef.current.set('source', document);
      const { result } = renderHook(() => useDocumentLifecycle(ports));
      const reported: string[] = [];

      await expect(result.current.saveProject(saveAs, undefined, (reason) => reported.push(reason))).resolves.toBe(false);

      expect(ports.showToast).toHaveBeenCalledWith(tooLarge, 'error', undefined, undefined, expect.objectContaining({ operation: expect.any(String) }));
      expect(reported).toEqual([tooLarge]);
      expect(ports.documentFileHandlesRef.current.get('source')).toBe(handle);
    }
    expect(createWritable).not.toHaveBeenCalled();
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(useEditorStore.getState().dirty).toBe(true);
  });
});
