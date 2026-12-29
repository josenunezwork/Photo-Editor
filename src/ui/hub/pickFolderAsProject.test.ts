// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadProjectStrict } from '@/lib/library/libraryDb';
import { createEmptyDocumentTab, MAX_DOCUMENT_TABS, type DocumentTabSession } from '@/lib/document/documentTabs';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { OPEN_BATCH_INFO_POLICY } from '@/ui/canvas/hooks/openImportCopy';
import { useDocumentIO } from '@/ui/canvas/hooks/useDocumentIO';
import { INGEST_SKIP_REASONS } from '@/lib/library/bulkIngestSummary';
import { folderScanLimitNotice } from '@/ui/projects/folderScanCopy';
import { clearPendingDropProjects, getPendingDropProjectCount, subscribeDropProjectRequest, takeDropProjectRequest } from './hubDropProject';
import { BRING_BACK_COMMAND, showSafetyCopies, takeInitialBringBackFolder } from '@/lib/shell/safetyCopiesOpen';
import { pickFolderAsProject, SAFETY_COPIES_FOLDER_NOTICE } from './pickFolderAsProject';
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
  installPlatformHost(webPlatformHost);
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
    expect(request?.folderScan).toMatchObject({ limitReached: true });
    if (count > 5_000) expect(entries[5_000].getFile).not.toHaveBeenCalled();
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
    // Each dropped pick says so.
    expect(concurrent.showToast).toHaveBeenCalledTimes(2);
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

  it('imports readable photos when one file and one subfolder fail to read', async () => {
    const first = fileEntry('first.jpg');
    const second = fileEntry('second.jpg');
    const lockedFile = {
      kind: 'file' as const,
      name: 'locked.jpg',
      getFile: vi.fn(async () => {
        throw Object.assign(new Error('Denied'), { name: 'NotAllowedError' });
      }),
    };
    const lockedSubfolder = {
      kind: 'directory' as const,
      name: 'private',
      values: vi.fn(() => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(Object.assign(new Error('Denied'), { name: 'NotAllowedError' })),
        }),
      })),
    };
    stubPicker(directoryEntry('Campaign', [first.handle, lockedFile, lockedSubfolder, second.handle]));
    const deps = ports();

    expect(await pickFolderAsProject(deps)).toBe('requested');
    const request = takeDropProjectRequest();
    expect(request?.files).toEqual([first.file, second.file]);
    expect(request?.preSkipped).toEqual([
      { name: 'locked.jpg', reason: INGEST_SKIP_REASONS.permissionDenied },
    ]);
  });

  it('reports skipped camera RAW files from a picked folder and ignores .DS_Store', async () => {
    const first = fileEntry('first.jpg');
    const second = fileEntry('second.jpg');
    const raw = fileEntry('shot.cr2');
    const dsStore = fileEntry('.DS_Store');
    stubPicker(directoryEntry('Campaign', [first.handle, raw.handle, dsStore.handle, second.handle]));
    const deps = ports();

    expect(await pickFolderAsProject(deps)).toBe('requested');
    const request = takeDropProjectRequest();
    expect(request?.files).toEqual([first.file, second.file]);
    expect(request?.preSkipped).toEqual([{ name: 'shot.cr2', reason: INGEST_SKIP_REASONS.rawConvert }]);
    expect(raw.handle.getFile).not.toHaveBeenCalled();
    expect(dsStore.handle.getFile).not.toHaveBeenCalled();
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
  it('notices a safety copies folder and offers Bring Back Projects instead of importing checksum photos', async () => {
    const mark = fileEntry('safety-copies.json');
    mark.handle.getFile.mockResolvedValue(new File([JSON.stringify({ format: 'gates-safety-copies', version: 1 })], 'safety-copies.json'));
    const photo = fileEntry('a'.repeat(64) + '.jpg');
    const dir = {
      ...directoryEntry('Project Copies', [mark.handle, photo.handle]),
      getFileHandle: vi.fn(async (name: string) => {
        if (name === 'safety-copies.json') return mark.handle;
        throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
      }),
    };
    stubPicker(dir as unknown as ReturnType<typeof directoryEntry>);
    const deps = ports();

    expect(await pickFolderAsProject(deps)).toBe('empty');
    expect(getPendingDropProjectCount()).toBe(0);
    expect(photo.handle.getFile).not.toHaveBeenCalled();
    expect(deps.showToast).toHaveBeenCalledWith(SAFETY_COPIES_FOLDER_NOTICE, 'info', expect.objectContaining({ label: BRING_BACK_COMMAND }));
    const action = deps.showToast.mock.calls[0]?.[2] as { run: () => void };
    action.run();
    expect(takeInitialBringBackFolder()).toBe(dir);
    showSafetyCopies(null);
  });
});

describe('pickFolderAsProject on the desktop host', () => {
  function shellFolders(pick: () => Promise<unknown>, entries: () => Promise<unknown>) {
    const folders = { pick: vi.fn(pick), entries: vi.fn(entries), read: vi.fn() } as unknown as PlatformFoldersSection;
    installPlatformHost({ ...webPlatformHost, folders });
    return folders;
  }

  it('uses the shell picker, never the browser one, and a cancel requests nothing', async () => {
    const browserPicker = stubPicker();
    const folders = shellFolders(async () => ({ ok: false, code: 'cancelled' }), async () => ({ ok: true, value: [] }));
    const deps = ports();
    expect(await pickFolderAsProject(deps)).toBe('cancelled');
    expect(folders.pick).toHaveBeenCalledOnce();
    expect(folders.entries).not.toHaveBeenCalled();
    expect(browserPicker).not.toHaveBeenCalled();
    expect(getPendingDropProjectCount()).toBe(0);
    expect(deps.showToast).not.toHaveBeenCalled();
  });

  it('reports an empty folder and a failed listing as the browser pick does', async () => {
    const id = 'a'.repeat(32);
    shellFolders(async () => ({ ok: true, value: { id, name: 'Shelf' } }), async () => ({ ok: true, value: [{ path: 'notes.txt', kind: 'file', size: 1, modified: 1 }] }));
    const empty = ports();
    expect(await pickFolderAsProject(empty)).toBe('empty');
    expect(empty.showToast).toHaveBeenCalledExactlyOnceWith(PROJECTS_SECTION_COPY.importFolderEmpty, 'info');

    shellFolders(async () => ({ ok: true, value: { id, name: 'Shelf' } }), async () => ({ ok: false, code: 'gone' }));
    const failed = ports();
    expect(await pickFolderAsProject(failed)).toBe('failed');
    expect(failed.showToast).toHaveBeenCalledExactlyOnceWith(PROJECTS_SECTION_COPY.importFolderFailed, 'error');
    expect(getPendingDropProjectCount()).toBe(0);
  });

  it('caps at 5,000 photos, reports the limit and the unread deeper folders', async () => {
    const id = 'b'.repeat(32);
    const listed = [
      // 5,000 names in all: the most one reply may carry.
      ...Array.from({ length: 4_999 }, (_, index) => ({ path: `p/${index.toString()}.jpg`, kind: 'file', size: 1, modified: 1 })),
      { path: 'a/b/c/d/e/f', kind: 'folder', size: 0, modified: 1 },
    ];
    const folders = shellFolders(async () => ({ ok: true, value: { id, name: 'Big' } }), async () => ({ ok: true, value: listed }));
    const deps = ports();
    expect(await pickFolderAsProject(deps)).toBe('requested');
    expect(folders.entries).toHaveBeenCalledExactlyOnceWith({ grantId: id, maxDepth: 5, maxFiles: 5_000, report: true });
    expect(folders.read).not.toHaveBeenCalled();
    const request = takeDropProjectRequest();
    expect(request?.paths).toHaveLength(4_999);
    expect(request?.folderScan).toMatchObject({ limitReached: true });
    expect(request?.folderSource).toEqual({ kind: 'grant', grantId: id, name: 'Big' });
  });

  // The shell's reply holds at most 5,000 names (folders and non-photos included; the contract
  // refuses longer ones), so a full reply means the listing was cut, whatever it holds.
  it('a full 5,000-name reply of photos reports the limit', async () => {
    const listed = Array.from({ length: 5_000 }, (_, index) => ({ path: `${index.toString()}.jpg`, kind: 'file', size: 1, modified: 1 }));
    shellFolders(async () => ({ ok: true, value: { id: 'e'.repeat(32), name: 'Huge' } }), async () => ({ ok: true, value: listed }));
    const deps = ports();
    expect(await pickFolderAsProject(deps)).toBe('requested');
    const request = takeDropProjectRequest();
    expect(request?.paths).toHaveLength(5_000);
    expect(request?.folderScan).toMatchObject({ limitReached: true });
  });

  it('a full reply of mixed names reports the limit for the photos it kept', async () => {
    const listed = Array.from({ length: 5_000 }, (_, index) => ({ path: `${index.toString()}.${index % 2 === 0 ? 'jpg' : 'xmp'}`, kind: 'file', size: 1, modified: 1 }));
    shellFolders(async () => ({ ok: true, value: { id: 'e'.repeat(32), name: 'Mixed' } }), async () => ({ ok: true, value: listed }));
    const deps = ports();
    expect(await pickFolderAsProject(deps)).toBe('requested');
    const request = takeDropProjectRequest();
    expect(request?.paths).toHaveLength(2_500);
    expect(request?.folderScan).toMatchObject({ limitReached: true });
  });

  it('a full reply with no photos in it is not called empty', async () => {
    const listed = Array.from({ length: 5_000 }, (_, index) => ({ path: `${index.toString()}.txt`, kind: 'file', size: 1, modified: 1 }));
    shellFolders(async () => ({ ok: true, value: { id: 'e'.repeat(32), name: 'Sidecars' } }), async () => ({ ok: true, value: listed }));
    const deps = ports();
    expect(await pickFolderAsProject(deps)).toBe('empty');
    expect(getPendingDropProjectCount()).toBe(0);
    expect(deps.showToast).not.toHaveBeenCalledWith(PROJECTS_SECTION_COPY.importFolderEmpty, 'info');
    expect(deps.showToast).toHaveBeenCalledExactlyOnceWith(folderScanLimitNotice('ingest', 5_000), 'info');
  });

  it('a reply one short of the cap is complete: no limit notice', async () => {
    const listed = Array.from({ length: 4_999 }, (_, index) => ({ path: `${index.toString()}.jpg`, kind: 'file', size: 1, modified: 1 }));
    shellFolders(async () => ({ ok: true, value: { id: 'e'.repeat(32), name: 'Nearly' } }), async () => ({ ok: true, value: listed }));
    const deps = ports();
    expect(await pickFolderAsProject(deps)).toBe('requested');
    expect(takeDropProjectRequest()?.folderScan).toMatchObject({ limitReached: false });
    expect(deps.showToast).not.toHaveBeenCalled();
  });

  it('shows permission-refused, damaged-grants, unreadable-subfolder and exact-5000 report answers plainly', async () => {
    const id = 'd'.repeat(32);
    shellFolders(async () => ({ ok: true, value: { id, name: 'Locked' } }), async () => ({ ok: false, code: 'denied' }));
    const denied = ports();
    expect(await pickFolderAsProject(denied)).toBe('failed');
    expect(denied.showToast).toHaveBeenCalledExactlyOnceWith(PROJECTS_SECTION_COPY.importFolderDenied, 'error');

    shellFolders(async () => ({ ok: true, value: { id, name: 'Broken' } }), async () => ({ ok: false, code: 'damaged' }));
    const damaged = ports();
    expect(await pickFolderAsProject(damaged)).toBe('failed');
    expect(damaged.showToast).toHaveBeenCalledExactlyOnceWith(PROJECTS_SECTION_COPY.importFolderGrantsDamaged, 'error');

    // Report with 2 unreadable subfolders and exact 5,000 files (not truncated).
    const exactFiveThousand = Array.from({ length: 5_000 }, (_, index) => ({ path: `${index.toString()}.jpg`, kind: 'file', size: 1, modified: 1 }));
    shellFolders(
      async () => ({ ok: true, value: { id, name: 'Partial' } }),
      async () => ({ ok: true, value: { entries: exactFiveThousand, unreadableFolders: 2, truncated: false } }),
    );
    const partial = ports();
    expect(await pickFolderAsProject(partial)).toBe('requested');
    expect(takeDropProjectRequest()?.folderScan).toEqual({
      limitReached: false,
      notes: ['Skipped 2 unreadable subfolders.'],
    });
  });

  it('"Open in tabs" reads one photo at a time and no more than the tabs can hold', async () => {
    const listed = Array.from({ length: 300 }, (_, index) => ({ path: `${index.toString()}.jpg`, kind: 'file', size: 1, modified: 1 }));
    const folders = shellFolders(async () => ({ ok: true, value: { id: 'f'.repeat(32), name: 'Shelf' } }), async () => ({ ok: true, value: listed }));
    let inFlight = 0;
    let mostInFlight = 0;
    // The second photo is unreadable: it is left out and the next one takes its place.
    vi.mocked(folders.read).mockImplementation(async ({ path }) => {
      inFlight += 1;
      mostInFlight = Math.max(mostInFlight, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return path === '1.jpg' ? { ok: false, code: 'denied' } : { ok: true, value: new Uint8Array([1]) };
    });
    const deps = ports();
    expect(await pickFolderAsProject(deps)).toBe('requested');
    takeDropProjectRequest()?.openInTabs();
    await vi.waitFor(() => expect(deps.openFileList).toHaveBeenCalledOnce());
    expect(folders.read).toHaveBeenCalledTimes(MAX_DOCUMENT_TABS + 1);
    expect(mostInFlight).toBe(1);
    const opened = deps.openFileList.mock.calls[0]?.[0] as File[];
    expect(opened.map((file) => file.name)).toEqual(
      ['0.jpg', ...Array.from({ length: MAX_DOCUMENT_TABS - 1 }, (_, index) => `${(index + 2).toString()}.jpg`)],
    );
    const left = 300 - MAX_DOCUMENT_TABS - 1;
    expect(deps.showToast).toHaveBeenCalledWith(`${left.toString()} files skipped — document tab limit; 1 couldn’t be read`, 'info');
  });
});

describe('createProject and the folder source (stored data)', () => {
  it('saves folderSource in the same write, and a project without it is stored exactly as before', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    useLibraryStore.setState({ projects: [] });
    const grantId = 'c'.repeat(32);
    const doc = { id: 'd1', title: 'a', width: 2, height: 2, layerCount: 1, thumbnail: null, addedAt: 1 } as const;
    const plain = await useLibraryStore.getState().createProject('Plain', [{ ...doc, source: { kind: 'snapshot', tileDocumentId: 'head' } }]);
    const linked = await useLibraryStore.getState().createProject('Linked', [{ ...doc, id: 'd2', source: { kind: 'folder', grantId, path: 'a.png' } }], undefined, {
      folderSource: { kind: 'grant', grantId, name: 'Shelf' },
    });
    const storedPlain = await loadProjectStrict(plain.id);
    expect(storedPlain).not.toBeNull();
    expect(Object.keys(storedPlain!)).not.toContain('folderSource');
    const storedLinked = await loadProjectStrict(linked.id);
    expect(storedLinked?.folderSource).toEqual({ kind: 'grant', grantId, name: 'Shelf' });
    expect(storedLinked?.documents[0]?.source).toEqual({ kind: 'folder', grantId, path: 'a.png' });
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
  expect(showToast).toHaveBeenCalledWith(folderScanLimitNotice('tabs'), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
  expect(getPendingDropProjectCount()).toBe(0);
  expect(useLibraryStore.getState()).toMatchObject({ hubSection: 'start', hubProjectId: 'previous' });
});
