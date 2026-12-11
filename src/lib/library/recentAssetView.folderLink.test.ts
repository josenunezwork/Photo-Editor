// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import type { RecentFileEntry } from '@/lib/recent/recent';
import { clearHubOpenTransitionFrame } from '@/lib/shell/hubOpenTransition';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useDocumentIO } from '@/ui/canvas/hooks/useDocumentIO';

import { recentLibraryHandle, recentLibraryLink } from './recentAssetView';
import type { LibraryDocumentRef, LibraryProject } from './types';

// Recent-file reopen of a desktop folder photo (live `folder` source or kept `originalFolder`).
// The production reopen branch in useDocumentIO is driven through the hook; readLinkedFile is counted.

const seam = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock('./linkedSource', async importOriginal => {
  const real = await importOriginal<typeof import('./linkedSource')>();
  return { ...real, readLinkedFile: (...args: Parameters<typeof real.readLinkedFile>) => { seam.calls.push(args); return real.readLinkedFile(...args); } };
});

const GRANT = 'a'.repeat(32);

function base(id: string, title: string): LibraryDocumentRef {
  return { id, title, width: 8, height: 6, layerCount: 2, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } };
}
/** As saveProjectEdit writes a kept folder photo on main: snapshot head, folder link in `originalFolder`. */
const keptFolder = (id: string, path: string, title = 'Front view'): LibraryDocumentRef => ({ ...base(id, title), originalFolder: { grantId: GRANT, path } });
/** As folder ingest writes a live folder photo on main. */
const liveFolder = (id: string, path: string, title = 'Back view'): LibraryDocumentRef => ({ ...base(id, title), source: { kind: 'folder', grantId: GRANT, path } });

function fakeHandle(name: string, file: File | Error | DOMException) {
  return {
    kind: 'file', name,
    queryPermission: () => Promise.resolve('granted'), requestPermission: () => Promise.resolve('granted'),
    getFile: () => file instanceof File ? Promise.resolve(file) : Promise.reject(file),
  } as unknown as FileSystemFileHandle;
}
const keptHandle = (id: string, handle: FileSystemFileHandle): LibraryDocumentRef => ({ ...base(id, 'Side view'), originalHandle: handle });
const liveHandle = (id: string, handle: FileSystemFileHandle): LibraryDocumentRef => ({ ...base(id, 'Top view'), source: { kind: 'handle', handle } });

const project = (documents: LibraryDocumentRef[]) => ({ id: 'p', name: 'P', documents }) as unknown as LibraryProject;
const image = (name: string): RecentFileEntry => ({ id: `image:${name}`, name, kind: 'image', timestamp: 1 });

function fakeFolders(code?: 'denied' | 'not-found') {
  const reads: unknown[] = [];
  const other = async () => ({ ok: false as const, code: 'failed' as const });
  const folders = {
    read: async (request: { grantId: string; path: string }) => {
      reads.push(request);
      return code ? { ok: false as const, code } : { ok: true as const, value: new Uint8Array([1, 2, 3]) };
    },
    grants: async () => ({ ok: true as const, value: [{ id: GRANT, name: 'Shop' }] }),
    pick: other, entries: other, write: other, reveal: other, watch: other, unwatch: other, forget: other,
    onChanged: () => () => {},
  } as unknown as PlatformFoldersSection;
  installPlatformHost({ ...webPlatformHost, folders });
  return reads;
}

function documentIO(opened: File[], showToast = vi.fn()) {
  const io = renderHook(() => useDocumentIO({
    activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
    documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
    isOpenable: (file) => file.type.startsWith('image/'), isOpenableName: (name) => /\.(png|jpe?g)$/i.test(name), isPhotoshop: () => false, isProjectArchive: () => false,
    librarySnapshotIdentityMatches: () => true, openImage: async (file: File) => { opened.push(file); useEditorStore.setState({ hubOpen: false }); },
    openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() },
    latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
    remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast,
    snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
  })).result;
  return { io, showToast };
}

beforeEach(() => {
  seam.calls.length = 0;
  useEditorStore.setState({ hubOpen: true, document: null });
  useLibraryStore.setState({ recentAssets: {} });
});
afterEach(() => {
  installPlatformHost(webPlatformHost);
  clearHubOpenTransitionFrame();
  useLibraryStore.setState({ projects: [] });
  useEditorStore.setState({ hubOpen: true, document: null });
});

describe('recentLibraryLink', () => {
  it('resolves a kept and a live folder photo to its folder link (main: no reopen link)', () => {
    const projects = [project([keptFolder('k', 'shop/front/SKU-1.jpg'), liveFolder('l', 'shop/back/SKU-2.jpg')])];
    expect(recentLibraryHandle(image('SKU-1.jpg'), projects)).toBeUndefined();
    expect(recentLibraryLink(image('SKU-1.jpg'), projects)).toEqual({ kind: 'folder', grantId: GRANT, path: 'shop/front/SKU-1.jpg' });
    expect(recentLibraryLink(image('SKU-2.jpg'), projects)).toEqual({ kind: 'folder', grantId: GRANT, path: 'shop/back/SKU-2.jpg' });
    // By title too, as the handle lookup matches.
    expect(recentLibraryLink(image('Back view'), projects)).toEqual({ kind: 'folder', grantId: GRANT, path: 'shop/back/SKU-2.jpg' });
  });

  it('refuses ambiguous names, non-image entries and handle photos; handle photos resolve exactly as main', () => {
    const a = fakeHandle('h.jpg', new File(['h'], 'h.jpg', { type: 'image/jpeg' }));
    const projects = [project([keptFolder('k1', 'x/dup.jpg'), liveFolder('k2', 'y/dup.jpg'), keptHandle('h', a), keptFolder('k3', 'z/h.jpg')])];
    expect(recentLibraryLink(image('dup.jpg'), projects)).toBeUndefined();
    expect(recentLibraryLink({ ...image('x/dup.jpg'), kind: 'project' } as RecentFileEntry, projects)).toBeUndefined();
    // A handle photo and a folder photo share a name: ambiguous for the link, as main refuses for handles.
    expect(recentLibraryLink(image('h.jpg'), projects)).toBeUndefined();
    const handleOnly = [project([keptHandle('h', a), liveHandle('l', fakeHandle('l.jpg', new Error('x')))])];
    expect(recentLibraryHandle(image('h.jpg'), handleOnly)).toBe(a);
    expect(recentLibraryLink(image('h.jpg'), handleOnly)).toBeUndefined();
    // A handle original wins over a folder link on one record.
    expect(recentLibraryLink(image('h.jpg'), [project([{ ...keptHandle('hb', a), originalFolder: { grantId: GRANT, path: 'h.jpg' } }])])).toBeUndefined();
  });
});

describe('openRecentEntry for a folder photo', () => {
  it('reads each folder entry once through readLinkedFile and opens the file it returns', async () => {
    const reads = fakeFolders();
    useLibraryStore.setState({ projects: [project([keptFolder('k', 'shop/front/SKU-1.jpg'), liveFolder('l', 'shop/back/SKU-2.jpg')])] });
    const opened: File[] = [];
    const { io, showToast } = documentIO(opened);
    await io.current.openRecentEntry(image('SKU-1.jpg'));
    await io.current.openRecentEntry(image('SKU-2.jpg'));
    expect(seam.calls).toHaveLength(2);
    expect(seam.calls.map(call => call[1])).toEqual([{ prompt: false }, { prompt: false }]);
    expect(reads).toEqual([{ grantId: GRANT, path: 'shop/front/SKU-1.jpg' }, { grantId: GRANT, path: 'shop/back/SKU-2.jpg' }]);
    expect(opened.map(file => [file.name, file.type, file.size])).toEqual([['SKU-1.jpg', 'image/jpeg', 3], ['SKU-2.jpg', 'image/jpeg', 3]]);
    expect(showToast).not.toHaveBeenCalled();
  });

  it('never reaches readLinkedFile for a handle entry, which opens exactly as main', async () => {
    fakeFolders();
    const file = new File(['h'], 'h.jpg', { type: 'image/jpeg' });
    useLibraryStore.setState({ projects: [project([keptHandle('h', fakeHandle('h.jpg', file))])] });
    const opened: File[] = [];
    const { io } = documentIO(opened);
    await io.current.openRecentEntry(image('h.jpg'));
    expect(seam.calls).toHaveLength(0);
    expect(opened).toEqual([file]);
  });

  it.each([['denied', 'denied' as const], ['missing', 'not-found' as const], ['web (no folders)', undefined]])('a %s read shows main\'s missing-handle notice and opens nothing', async (_label, code) => {
    if (code) fakeFolders(code);
    useLibraryStore.setState({ projects: [project([keptFolder('k', 'shop/SKU-1.jpg')])] });
    const opened: File[] = [];
    const { io, showToast } = documentIO(opened);
    await io.current.openRecentEntry(image('SKU-1.jpg'));
    expect(seam.calls).toHaveLength(1);
    expect(opened).toEqual([]);

    // Main's state for a missing handle: the same notice, then the picker.
    useLibraryStore.setState({ projects: [project([keptHandle('h', fakeHandle('SKU-1.jpg', new DOMException('gone', 'NotFoundError')))])] });
    const main = documentIO([]);
    await main.io.current.openRecentEntry(image('SKU-1.jpg'));
    expect(showToast.mock.calls).toEqual(main.showToast.mock.calls);
    expect(showToast).toHaveBeenCalledTimes(1);
  });
});
