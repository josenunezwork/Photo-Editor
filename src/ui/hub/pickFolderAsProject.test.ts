// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createEmptyDocumentTab, MAX_DOCUMENT_TABS, type DocumentTabSession } from '@/lib/document/documentTabs';
import { createBlankDocument } from '@/model/document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useDocumentIO } from '@/ui/canvas/hooks/useDocumentIO';
import { folderScanDepthNotice, folderScanLimitNotice } from '@/ui/projects/folderScanCopy';
import { clearPendingDropProjects, getPendingDropProjectCount, subscribeDropProjectRequest, takeDropProjectRequest } from './hubDropProject';
import { pickFolderAsProject } from './pickFolderAsProject';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';

const initialEditor = useEditorStore.getState();
const initialLibrary = useLibraryStore.getState();

function fileEntry(name: string) {
  const file = new File([name], name, { type: 'image/jpeg' });
  const handle = {
    kind: 'file',
    name,
    getFile: vi.fn(async () => file),
    createWritable: vi.fn(),
  } as const;
  return { file, handle };
}

function directoryEntry(name: string, entries: readonly { kind: 'file' | 'directory'; name: string }[]) {
  return {
    name,
    kind: 'directory',
    values: vi.fn(async function* () { yield* entries; }),
  } as const;
}

function stubPicker(directory = directoryEntry('Campaign', [])) {
  const picker = vi.fn(async () => directory);
  vi.stubGlobal('showDirectoryPicker', picker);
  return picker;
}

function ports() {
  return { showToast: vi.fn(), openFileList: vi.fn(), beforeRequest: vi.fn() };
}

function deferred<T>() {
  let release = null as ((value: T) => void) | null;
  const promise = new Promise<T>((resolve) => { release = resolve; });
  return { promise, resolve: (value: T) => release?.(value) };
}

afterEach(() => {
  cleanup();
  clearPendingDropProjects();
  vi.unstubAllGlobals();
  useEditorStore.setState(initialEditor);
  useLibraryStore.setState(initialLibrary);
});

describe('pickFolderAsProject', () => {
  it('requests all 300 files with aligned handles and defers the tab escape', async () => {
    const entries = Array.from({ length: 300 }, (_, index) => fileEntry(`photo-${index}.jpg`));
    const leaf = directoryEntry('level-6', entries.slice(298).map(entry => entry.handle));
    const branch = [5, 4, 3, 2].reduce((child, depth) => directoryEntry(`level-${depth}`, [child]), leaf);
    const picker = stubPicker(directoryEntry('Campaign', [...entries.slice(0, 298).map(entry => entry.handle), branch]));
    useLibraryStore.setState({ hubSection: 'start', hubProjectId: 'previous' });
    const deps = ports();
    deps.beforeRequest.mockImplementation(() => useLibraryStore.setState({ hubSection: 'projects', hubProjectId: null }));
    const queued = vi.fn(() => {
      const { hubSection, hubProjectId } = useLibraryStore.getState();
      return { hubSection, hubProjectId, count: getPendingDropProjectCount() };
    });
    const unsubscribe = subscribeDropProjectRequest(queued);
    try {
      const pick = pickFolderAsProject(deps);
      expect(picker).toHaveBeenCalledExactlyOnceWith({ mode: 'read' });
      expect(await pick).toBe('requested');
      expect(deps.beforeRequest).toHaveBeenCalledOnce();
      expect(queued).toHaveBeenCalledOnce();
      expect(queued).toHaveReturnedWith({ hubSection: 'projects', hubProjectId: null, count: 1 });
    } finally {
      unsubscribe();
    }
    const request = takeDropProjectRequest();
    expect(request).toMatchObject({ folderName: 'Campaign', folderScan: { limitReached: false } });
    expect(request?.files).toHaveLength(300);
    expect(request?.handles).toHaveLength(300);
    entries.forEach(({ file, handle }, index) => {
      expect(request?.files[index]).toBe(file);
      expect(request?.handles[index]).toBe(handle);
    });
    expect(deps.openFileList).not.toHaveBeenCalled();
    request?.openInTabs();
    expect(deps.openFileList).toHaveBeenCalledExactlyOnceWith(request?.files, {}, request?.handles);
    expect(deps.showToast).not.toHaveBeenCalled();
  });

  it.each([5_000, 5_001])('admits 5,000 from %i files and reports the reached limit', async (count) => {
    const entries = Array.from({ length: count }, (_, index) => fileEntry(`photo-${index}.jpg`).handle);
    stubPicker(directoryEntry('Campaign', entries));
    const deps = ports();

    expect(await pickFolderAsProject(deps)).toBe('requested');
    const request = takeDropProjectRequest();
    expect(request?.files).toHaveLength(5_000);
    expect(request?.handles).toEqual(entries.slice(0, 5_000));
    expect(request?.folderScan).toEqual({ limitReached: true });
    if (count > 5_000) expect(entries[5_000].getFile).not.toHaveBeenCalled();
    expect(deps.showToast).toHaveBeenCalledExactlyOnceWith(folderScanLimitNotice('ingest', 5_000), 'info');
  });

  it('cancels without a request or navigation and lets the next click proceed', async () => {
    const entry = fileEntry('photo.jpg');
    const picker = stubPicker(directoryEntry('Campaign', [entry.handle]));
    picker.mockRejectedValueOnce(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
    const deps = ports();

    expect(await pickFolderAsProject(deps)).toBe('cancelled');
    expect(getPendingDropProjectCount()).toBe(0);
    expect(entry.handle.getFile).not.toHaveBeenCalled();
    expect(deps.beforeRequest).not.toHaveBeenCalled();
    expect(deps.openFileList).not.toHaveBeenCalled();
    expect(deps.showToast).not.toHaveBeenCalled();
    expect(await pickFolderAsProject(deps)).toBe('requested');
  });

  it.each([false, true])('reports an empty supported set with unsupported entries present=%s', async (unsupported) => {
    const entry = fileEntry('notes.txt');
    stubPicker(directoryEntry('Campaign', unsupported ? [entry.handle] : []));
    const deps = ports();

    expect(await pickFolderAsProject(deps)).toBe('empty');
    expect(getPendingDropProjectCount()).toBe(0);
    expect(entry.handle.getFile).not.toHaveBeenCalled();
    expect(deps.beforeRequest).not.toHaveBeenCalled();
    expect(deps.openFileList).not.toHaveBeenCalled();
    expect(deps.showToast).toHaveBeenCalledExactlyOnceWith(PROJECTS_SECTION_COPY.importFolderEmpty, 'info');
  });

  it('returns busy throughout pending picker and scan without opening a second picker', async () => {
    const entry = fileEntry('photo.jpg');
    const directory = directoryEntry('Campaign', [entry.handle]);
    const picked = deferred<typeof directory>();
    const read = deferred<File>();
    entry.handle.getFile.mockReturnValueOnce(read.promise);
    const picker = stubPicker(directory);
    picker.mockReturnValueOnce(picked.promise);
    const first = pickFolderAsProject(ports());
    const concurrent = ports();

    expect(await pickFolderAsProject(concurrent)).toBe('busy');
    picked.resolve(directory);
    await vi.waitFor(() => expect(entry.handle.getFile).toHaveBeenCalledOnce());
    expect(await pickFolderAsProject(concurrent)).toBe('busy');
    expect(picker).toHaveBeenCalledOnce();
    expect(getPendingDropProjectCount()).toBe(0);
    expect(concurrent.beforeRequest).not.toHaveBeenCalled();
    expect(concurrent.showToast).not.toHaveBeenCalled();
    expect(concurrent.openFileList).not.toHaveBeenCalled();
    read.resolve(entry.file);
    expect(await first).toBe('requested');
    expect(await pickFolderAsProject(ports())).toBe('requested');
  });

  it('keeps the depth-six entry and reports the unread depth-seven directory', async () => {
    const admitted = fileEntry('inside.jpg');
    const skipped = fileEntry('outside.jpg');
    const tooDeep = directoryEntry('level-7', [skipped.handle]);
    const leaf = directoryEntry('level-6', [admitted.handle, tooDeep]);
    const root = [5, 4, 3, 2, 1].reduce((child, depth) => directoryEntry(`level-${depth}`, [child]), leaf);
    stubPicker(root);
    const deps = ports();

    expect(await pickFolderAsProject(deps)).toBe('requested');
    expect(takeDropProjectRequest()?.files).toEqual([admitted.file]);
    expect(tooDeep.values).not.toHaveBeenCalled();
    expect(skipped.handle.getFile).not.toHaveBeenCalled();
    expect(deps.showToast).toHaveBeenCalledExactlyOnceWith(folderScanDepthNotice(1, 6), 'info');
  });

  it.each(['picker', 'file'])('returns failed and releases ownership after a %s error even if toast throws', async (source) => {
    const entry = fileEntry('photo.jpg');
    const picker = stubPicker(directoryEntry('Campaign', [entry.handle]));
    (source === 'picker' ? picker : entry.handle.getFile).mockRejectedValueOnce(new Error('Read failed'));
    const deps = ports();
    deps.showToast.mockImplementation(() => { throw new Error('Toast unavailable'); });

    expect(await pickFolderAsProject(deps)).toBe('failed');
    expect(getPendingDropProjectCount()).toBe(0);
    expect(deps.beforeRequest).not.toHaveBeenCalled();
    expect(deps.openFileList).not.toHaveBeenCalled();
    expect(deps.showToast).toHaveBeenCalledExactlyOnceWith(PROJECTS_SECTION_COPY.importFolderFailed, 'error');
    expect(await pickFolderAsProject(deps)).toBe('requested');
  });

  it('does not open tabs or modify existing projects, documents, or originals when requesting a project', async () => {
    const entry = fileEntry('photo.jpg');
    stubPicker(directoryEntry('Campaign', [entry.handle]));
    const deps = ports();
    useLibraryStore.setState({ projects: [{ id: 'existing', name: 'Existing', createdAt: 1, updatedAt: 1, documents: [] }] });
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Existing'), { dirty: false });
    const { document, history } = useEditorStore.getState();
    const { projects } = useLibraryStore.getState();

    expect(await pickFolderAsProject(deps)).toBe('requested');
    expect(getPendingDropProjectCount()).toBe(1);
    expect(deps.openFileList).not.toHaveBeenCalled();
    expect(entry.handle.createWritable).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(history);
    expect(useLibraryStore.getState().projects).toBe(projects);
  });
});

it('openFolderPicker still opens tabs with hubOpen true', async () => {
  useEditorStore.getState().setHubOpen(true);
  useLibraryStore.setState({ hubSection: 'start', hubProjectId: 'previous' });
  const documentTabsRef = { current: [] as DocumentTabSession[] };
  const openImage = vi.fn(async (file: File) => {
    documentTabsRef.current.push(createEmptyDocumentTab(file.name));
    return true;
  });
  const showToast = vi.fn();
  const { result } = renderHook(() => useDocumentIO({
    activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef,
    documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
    isOpenable: (file) => file.name.endsWith('.jpg'), isOpenableName: (name) => name.endsWith('.jpg'), isPhotoshop: () => false, isProjectArchive: () => false,
    librarySnapshotIdentityMatches: () => true, openImage, openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() },
    latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
    remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast,
    snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
  }));
  const entries = Array.from({ length: 1_200 }, (_, index) => fileEntry(`photo-${index}.jpg`).handle);
  stubPicker(directoryEntry('Campaign', entries));

  await result.current.openFolderPicker();
  expect(entries.filter(entry => entry.getFile.mock.calls.length > 0)).toHaveLength(200);
  expect(openImage).toHaveBeenCalledTimes(MAX_DOCUMENT_TABS);
  expect(showToast).toHaveBeenCalledWith(folderScanLimitNotice('tabs'), 'info');
  expect(getPendingDropProjectCount()).toBe(0);
  expect(useLibraryStore.getState()).toMatchObject({ hubSection: 'start', hubProjectId: 'previous' });
});
