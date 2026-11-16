// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import type { LibrarySnapshotCaptureRequest } from '@/ui/canvas/CanvasActionsContext';
import type { ProjectDocumentsModule } from '@/lib/library/projectDocumentAccess';
import { useEditorStore } from '@/state/editorStore';

import { useDocumentIO, type DocumentIOPorts } from './useDocumentIO';

const loadProjectDocuments = vi.hoisted(() => vi.fn<() => Promise<ProjectDocumentsModule>>());
vi.mock('@/lib/library/projectDocumentAccess', () => ({ loadProjectDocuments }));

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, reject, resolve };
}

function ports(compositor: unknown, matches: DocumentIOPorts['librarySnapshotIdentityMatches']): DocumentIOPorts {
  return {
    activeDocumentTabIdRef: { current: 'tab-1' },
    assertSnapshotResourcePixels: vi.fn(),
    compositorRef: { current: compositor } as DocumentIOPorts['compositorRef'],
    documentTabsRef: { current: [] },
    documentFileHandlesRef: { current: new Map() },
    fileInputRef: { current: null },
    filePickerModeRef: { current: 'open' },
    importProjectArchiveFile: vi.fn(),
    isOpenable: () => true,
    isOpenableName: () => true,
    isPhotoshop: () => false,
    isProjectArchive: () => false,
    librarySnapshotIdentityMatches: matches,
    openImage: vi.fn(),
    openOpenRaster: vi.fn(),
    openPhotoshop: vi.fn(),
    openProject: vi.fn(),
    pendingHandlesRef: { current: new Map() },
    latestRecentCaptureTokensRef: { current: new Map() },
    activeRecentCaptureTokensRef: { current: new Set() },
    recentCapturePredecessorsRef: { current: new WeakMap() },
    recentCaptureStatesRef: { current: new Map() },
    remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }),
    runAsNewDocumentTab: vi.fn().mockResolvedValue(true),
    setLoadedDocument: vi.fn(),
    showToast: vi.fn(),
    snapshotRgbaToMask: () => new Float32Array(),
    withTransientDocumentLease: vi.fn(),
  };
}

describe('useDocumentIO Library first-use boundary', () => {
  beforeEach(() => {
    loadProjectDocuments.mockReset();
    useEditorStore.getState().setDocument(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useEditorStore.getState().setDocument(null);
  });

  it('captures invocation fences before loading and performs no capacity or GPU work while held', async () => {
    const loading = deferred<ProjectDocumentsModule>();
    loadProjectDocuments.mockReturnValue(loading.promise);
    const document = createBlankDocument(4, 3, 'Held capture');
    useEditorStore.getState().setDocument(document);
    const readCompositePixelsSrgb = vi.fn(() => ({
      width: document.width,
      height: document.height,
      data: new Uint8Array(document.width * document.height * 4),
    }));
    const assessProjectSnapshotCapacity = vi.fn().mockResolvedValue({ decision: 'save-requested' });
    const saveProjectDocumentSnapshotDetailed = vi.fn().mockResolvedValue({
      tileDocumentId: 'library/saved', estimatedBytes: 48, fidelity: 'editable',
    });
    const seenRequests: LibrarySnapshotCaptureRequest[] = [];
    const matches: DocumentIOPorts['librarySnapshotIdentityMatches'] = (live, expected, request) => {
      seenRequests.push(request);
      return live === expected
        && request.documentId === document.id
        && request.expectedDocument === document
        && request.expectedRevision === document.revision;
    };
    const { result } = renderHook(() => useDocumentIO(ports({ readCompositePixelsSrgb }, matches)));
    const request: LibrarySnapshotCaptureRequest = {
      documentId: document.id,
      expectedDocument: document,
      expectedRevision: document.revision,
    };

    const capture = result.current.captureLibrarySnapshot('editable', request);
    request.documentId = 'mutated';
    request.expectedDocument = createBlankDocument(1, 1, 'Mutated');
    request.expectedRevision = 999;

    expect(loadProjectDocuments).toHaveBeenCalledTimes(1);
    expect(assessProjectSnapshotCapacity).not.toHaveBeenCalled();
    expect(readCompositePixelsSrgb).not.toHaveBeenCalled();
    expect(saveProjectDocumentSnapshotDetailed).not.toHaveBeenCalled();

    loading.resolve({
      assessProjectSnapshotCapacity,
      saveProjectDocumentSnapshotDetailed,
    } as unknown as ProjectDocumentsModule);

    await expect(capture).resolves.toEqual({
      tileDocumentId: 'library/saved', estimatedBytes: 48, fidelity: 'editable',
    });
    expect(assessProjectSnapshotCapacity).toHaveBeenCalledWith(document, 'editable');
    expect(readCompositePixelsSrgb).toHaveBeenCalledWith(document);
    expect(seenRequests).toHaveLength(6);
    expect(seenRequests.every((seen) => seen !== request
      && seen.documentId === document.id
      && seen.expectedDocument === document
      && seen.expectedRevision === document.revision)).toBe(true);
  });

  it('surfaces loader rejection before capacity or GPU work', async () => {
    loadProjectDocuments.mockRejectedValue(new Error('snapshot module unavailable'));
    const document = createBlankDocument(4, 3, 'Rejected capture');
    useEditorStore.getState().setDocument(document);
    const readCompositePixelsSrgb = vi.fn();
    const matches: DocumentIOPorts['librarySnapshotIdentityMatches'] = () => true;
    const { result } = renderHook(() => useDocumentIO(ports({ readCompositePixelsSrgb }, matches)));

    await expect(result.current.captureLibrarySnapshot('editable', {
      documentId: document.id,
      expectedDocument: document,
      expectedRevision: document.revision,
    })).rejects.toThrow('snapshot module unavailable');

    expect(readCompositePixelsSrgb).not.toHaveBeenCalled();
  });
  it('creates an owned fresh snapshot and discards it if the editor changes before capture settles', async () => {
    const document = createBlankDocument(4, 3, 'Owned capture');
    useEditorStore.getState().setDocument(document);
    const saved = { tileDocumentId: 'owned-snapshot', estimatedBytes: 48, fidelity: 'editable' };
    const saveProjectDocumentSnapshotAtIdV1 = vi.fn(async () => {
      useEditorStore.getState().setDocument(createBlankDocument(4, 3, 'Replaced'));
      return saved;
    });
    const discardFreshProjectDocumentSnapshotV1 = vi.fn(async () => ({ status: 'deleted' }));
    const saveProjectDocumentSnapshotDetailed = vi.fn();
    loadProjectDocuments.mockResolvedValue({
      assessProjectSnapshotCapacity: vi.fn(async () => ({ decision: 'save-requested' })),
      saveProjectDocumentSnapshotAtIdV1, discardFreshProjectDocumentSnapshotV1, saveProjectDocumentSnapshotDetailed,
    } as unknown as ProjectDocumentsModule);
    const compositor = { readCompositePixelsSrgb: () => ({ width: 4, height: 3, data: new Uint8Array(48) }) };
    const { result } = renderHook(() => useDocumentIO(ports(compositor, (live, expected) => live === expected)));
    await expect(result.current.captureLibrarySnapshot('editable', { documentId: document.id, expectedDocument: document,
      expectedRevision: document.revision, ownedFresh: true })).rejects.toThrow(/document changed/);
    expect(saveProjectDocumentSnapshotAtIdV1).toHaveBeenCalled();
    expect(saveProjectDocumentSnapshotDetailed).not.toHaveBeenCalled();
    expect(discardFreshProjectDocumentSnapshotV1).toHaveBeenCalledWith(saved);
  });

});
