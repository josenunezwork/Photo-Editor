import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DESKTOP_MAX_TRANSFER_BYTES, type DesktopFolderEntry } from '@/lib/platform/host/desktopBridgeContract';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { mergePreSkippedSummary } from '@/ui/projects/projectImportResult';

// Decoding is mocked (as in bulkIngest.test.ts) so the folder strategy, read order and stored refs
// are exercised in node with no canvas or IndexedDB.
vi.mock('@/lib/image/open', () => ({ openImageFile: vi.fn() }));
vi.mock('./projectDocuments', () => ({
  saveProjectDocumentSnapshotAtIdV1: vi.fn(),
  discardFreshProjectDocumentSnapshotV1: vi.fn(),
  loadProjectDocumentSnapshot: vi.fn(),
}));

import { openImageFile } from '@/lib/image/open';
import { useLibraryStore } from '@/state/libraryStore';
import { clearPendingDropProjects, dropProjectFolderSource, getPendingDropProjectCount, takeDropProjectRequest } from '@/ui/hub/hubDropProject';
import { dropIngestSources, DROP_STAGING_PROJECT_ID } from '@/ui/hub/hubDropPreviews';
import { pickFolderAsProject } from '@/ui/hub/pickFolderAsProject';
import { saveProjectDocumentSnapshotAtIdV1 } from './projectDocuments';
import { FOLDER_IMPORT_MAX_TRANSFER_BYTES, INGEST_SKIP_REASONS, ingestFilesToProject, type IngestDeps } from './bulkIngest';
import type { LibraryDocumentRef, LibraryProject } from './types';

const openImageFileMock = vi.mocked(openImageFile);
const saveSnapshotMock = vi.mocked(saveProjectDocumentSnapshotAtIdV1);
const GRANT = '0123456789abcdef0123456789abcdef';
const initialLibrary = useLibraryStore.getState();

/** A small synthetic PNG-signature payload, different per file. */
function pngBytes(seed: number): Uint8Array {
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, seed, seed + 1, seed + 2]);
}

/** A fake shell folder: listed entries, bytes per path, and a log of every call in order. */
function fakeFolders(files: Record<string, Uint8Array>, extra: DesktopFolderEntry[] = []) {
  const log: string[] = [];
  const counts = { pick: 0, entries: 0, read: 0 };
  const fail = async () => ({ ok: false as const, code: 'failed' as const });
  const folders = {
    pick: async () => { counts.pick += 1; log.push('pick'); return { ok: true as const, value: { id: GRANT, name: 'Shelf shots' } }; },
    entries: async () => {
      counts.entries += 1;
      log.push('entries');
      const listed: DesktopFolderEntry[] = Object.keys(files).map((path) => ({ path, kind: 'file', size: files[path]!.byteLength, modified: 1_700_000_000_000 }));
      return { ok: true as const, value: [...listed, ...extra] };
    },
    read: async ({ grantId, path }: { grantId: string; path: string }) => {
      counts.read += 1;
      log.push(`read ${path}`);
      const bytes = grantId === GRANT ? files[path] : undefined;
      return bytes ? { ok: true as const, value: bytes } : { ok: false as const, code: 'not-found' as const };
    },
    grants: async () => ({ ok: true as const, value: [{ id: GRANT, name: 'Shelf shots' }] }),
    write: fail, reveal: fail, watch: fail, unwatch: fail, forget: fail,
    onChanged: () => () => {},
  } as unknown as PlatformFoldersSection;
  installPlatformHost({ ...webPlatformHost, folders });
  return { log, counts };
}

function ports() {
  return { showToast: vi.fn(), openFileList: vi.fn(async () => undefined), beforeRequest: vi.fn() };
}

function stagingDeps(): { deps: IngestDeps; refs: LibraryDocumentRef[] } {
  const refs: LibraryDocumentRef[] = [];
  return {
    refs,
    deps: {
      addDocumentToProject: vi.fn(async (_id: string, ref: LibraryDocumentRef) => { refs.push(ref); }),
      addDocumentsToProject: vi.fn(async (_id: string, batch: readonly LibraryDocumentRef[]) => { refs.push(...batch); }),
      // Asked for four lanes: a granted folder must still be read one file at a time.
      readConcurrency: 4,
      createDecodeSession: () => ({ decode: vi.fn() as never, dispose: () => undefined }),
    },
  };
}

const FILES = {
  'a.png': pngBytes(1),
  'day 1/b.png': pngBytes(2),
  'day 1/c.png': pngBytes(3),
};

let decoding = 0;
let liveMax = 0;
let log: string[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  decoding = 0;
  liveMax = 0;
  openImageFileMock.mockImplementation((async (file: File) => {
    log.push(`decode ${file.name}`);
    decoding += 1;
    liveMax = Math.max(liveMax, decoding);
    await new Promise((resolve) => setTimeout(resolve, 1));
    decoding -= 1;
    return { width: 64, height: 48, originalWidth: 640, originalHeight: 480 };
  }) as never);
});

afterEach(() => {
  installPlatformHost(webPlatformHost);
  clearPendingDropProjects();
  useLibraryStore.setState(initialLibrary);
});

describe('desktop hub folder pick → folder-linked project', () => {
  it('lists without reading, then reads each file once, in turn, and stores folder refs with no pixels', async () => {
    const shell = fakeFolders(FILES, [
      { path: 'day 1', kind: 'folder', size: 0, modified: 1 },
      { path: 'notes.txt', kind: 'file', size: 3, modified: 1 },
    ]);
    log = shell.log;
    const deps = ports();

    expect(await pickFolderAsProject(deps)).toBe('requested');
    // The pick only lists: no bytes were read for the request.
    expect(shell.counts).toEqual({ pick: 1, entries: 1, read: 0 });
    const request = takeDropProjectRequest();
    expect(request).not.toBeNull();
    if (!request) return;
    expect(request.folderName).toBe('Shelf shots');
    expect(request.paths).toEqual(['a.png', 'day 1/b.png', 'day 1/c.png']);
    expect(request.files.map((file) => [file.name, file.size])).toEqual([['a.png', 0], ['b.png', 0], ['c.png', 0]]);
    expect(dropProjectFolderSource(request)).toEqual({ kind: 'grant', grantId: GRANT, name: 'Shelf shots' });

    const { deps: ingestDeps, refs } = stagingDeps();
    const summary = await ingestFilesToProject(dropIngestSources(request), DROP_STAGING_PROJECT_ID, ingestDeps);

    expect(summary).toMatchObject({ added: 3, skipped: [], total: 3, stopped: false });
    expect(refs.map((ref) => ref.source)).toEqual([
      { kind: 'folder', grantId: GRANT, path: 'a.png' },
      { kind: 'folder', grantId: GRANT, path: 'day 1/b.png' },
      { kind: 'folder', grantId: GRANT, path: 'day 1/c.png' },
    ]);
    expect(refs.map((ref) => [ref.title, ref.width, ref.height])).toEqual([['a', 640, 480], ['b', 640, 480], ['c', 640, 480]]);
    expect(refs.every((ref) => typeof ref.sourceByteHash === 'string')).toBe(true);
    // No pixels copied into the tile store.
    expect(saveSnapshotMock).toHaveBeenCalledTimes(0);
    // One read per file, each decoded before the next is read: one entry alive at a time.
    expect(shell.counts.read).toBe(3);
    expect(shell.log.slice(2)).toEqual([
      'read a.png', 'decode a.png',
      'read day 1/b.png', 'decode b.png',
      'read day 1/c.png', 'decode c.png',
    ]);
    expect(liveMax).toBe(1);
  });

  it('opens the existing project when the same folder is picked again', async () => {
    fakeFolders(FILES);
    const linked: LibraryProject = {
      id: 'linked', name: 'Shelf shots', createdAt: 1, updatedAt: 1,
      folderSource: { kind: 'grant', grantId: GRANT, name: 'Shelf shots' },
      documents: Object.keys(FILES).map((path, index) => ({
        id: `doc-${index.toString()}`, title: path, width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1,
        source: { kind: 'folder', grantId: GRANT, path },
      })),
    };
    useLibraryStore.setState({ projects: [linked] });
    const deps = ports();

    expect(await pickFolderAsProject(deps)).toBe('requested');
    await vi.waitFor(() => expect(deps.showToast).toHaveBeenCalledOnce());
    expect(deps.showToast.mock.calls[0]![0]).toContain('Shelf shots');
    expect(getPendingDropProjectCount()).toBe(0);
  });

  it('a new photo in the folder is not the same folder: a new project is requested', async () => {
    fakeFolders({ ...FILES, 'd.png': pngBytes(4) });
    useLibraryStore.setState({
      projects: [{
        id: 'linked', name: 'Shelf shots', createdAt: 1, updatedAt: 1,
        documents: Object.keys(FILES).map((path, index) => ({
          id: `doc-${index.toString()}`, title: path, width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1,
          source: { kind: 'folder', grantId: GRANT, path },
        })),
      }],
    });
    const deps = ports();
    expect(await pickFolderAsProject(deps)).toBe('requested');
    await vi.waitFor(() => expect(getPendingDropProjectCount()).toBe(1));
    expect(deps.showToast).not.toHaveBeenCalled();
  });
});

describe('ingestFilesToProject with folder sources', () => {
  it('skips a photo already linked by the same grant and path without reading it', async () => {
    const shell = fakeFolders(FILES);
    log = shell.log;
    const existing: LibraryDocumentRef = {
      id: 'doc-a', title: 'a', width: 640, height: 480, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'folder', grantId: GRANT, path: 'a.png' },
    };
    const otherGrant: LibraryDocumentRef = { ...existing, id: 'doc-b', source: { kind: 'folder', grantId: 'f'.repeat(32), path: 'day 1/b.png' } };
    const { deps, refs } = stagingDeps();
    deps.readProjectDocuments = async () => [existing, otherGrant];

    const summary = await ingestFilesToProject([
      { file: new File([], 'a.png'), folder: { grantId: GRANT, path: 'a.png' } },
      { file: new File([], 'b.png'), folder: { grantId: GRANT, path: 'day 1/b.png' } },
    ], 'p1', deps, { existingDocuments: [existing, otherGrant] });

    expect(summary).toMatchObject({ added: 1, alreadyInProject: 1, total: 2 });
    expect(refs.map((ref) => ref.source)).toEqual([{ kind: 'folder', grantId: GRANT, path: 'day 1/b.png' }]);
    expect(shell.log).toEqual(['read day 1/b.png', 'decode b.png']);
  });

  it('skips a file gone from the folder and keeps the rest', async () => {
    fakeFolders(FILES);
    const { deps, refs } = stagingDeps();
    const summary = await ingestFilesToProject([
      { file: new File([], 'gone.png'), folder: { grantId: GRANT, path: 'gone.png' } },
      { file: new File([], 'shot.cr2'), folder: { grantId: GRANT, path: 'shot.cr2' } },
      { file: new File([], 'a.png'), folder: { grantId: GRANT, path: 'a.png' } },
    ], 'p1', deps);
    expect(summary.skipped).toEqual([
      { name: 'gone.png', reason: 'no longer in the folder' },
      { name: 'shot.cr2', reason: INGEST_SKIP_REASONS.rawConvert },
    ]);
    expect(refs).toHaveLength(1);
    expect(saveSnapshotMock).not.toHaveBeenCalled();
  });

  it('reports skipped RAW files from a granted folder and ignores .DS_Store', async () => {
    fakeFolders(
      { 'one.jpg': pngBytes(1), 'two.jpg': pngBytes(2) },
      [
        { path: 'raw.cr2', kind: 'file', size: 12_000, modified: 1 },
        { path: '.DS_Store', kind: 'file', size: 512, modified: 1 },
      ],
    );
    const deps = ports();
    expect(await pickFolderAsProject(deps)).toBe('requested');
    const request = takeDropProjectRequest();
    expect(request).not.toBeNull();
    if (!request) return;
    expect(request.files.map((file) => file.name)).toEqual(['one.jpg', 'two.jpg']);
    expect(request.preSkipped).toEqual([{ name: 'raw.cr2', reason: INGEST_SKIP_REASONS.rawConvert }]);

    const { deps: ingestDeps } = stagingDeps();
    const summary = mergePreSkippedSummary(
      await ingestFilesToProject(dropIngestSources(request), DROP_STAGING_PROJECT_ID, ingestDeps),
      request.preSkipped ?? [],
    );
    expect(summary).toMatchObject({
      added: 2,
      total: 3,
      stopped: false,
      skipped: [{ name: 'raw.cr2', reason: INGEST_SKIP_REASONS.rawConvert }],
    });
  });

  it('skips a desktop folder file above 512 MB without calling folders.read, and classifies too-large errors plainly', async () => {
    expect(FOLDER_IMPORT_MAX_TRANSFER_BYTES).toBe(DESKTOP_MAX_TRANSFER_BYTES);
    const shell = fakeFolders(
      {},
      [{ path: 'huge.tif', kind: 'file', size: DESKTOP_MAX_TRANSFER_BYTES + 1, modified: 1 }],
    );
    const deps = ports();
    expect(await pickFolderAsProject(deps)).toBe('requested');
    const request = takeDropProjectRequest();
    expect(request?.sizes).toEqual([DESKTOP_MAX_TRANSFER_BYTES + 1]);

    const { deps: ingestDeps } = stagingDeps();
    const prechecked = await ingestFilesToProject(dropIngestSources(request!), DROP_STAGING_PROJECT_ID, ingestDeps);
    expect(shell.counts.read).toBe(0);
    expect(prechecked.skipped).toEqual([{ name: 'huge.tif', reason: INGEST_SKIP_REASONS.exceedsImportLimit }]);

    // Even without known entry size, a shell `too-large` refusal classifies as above the 512 MB limit.
    const folders = {
      read: vi.fn(async () => ({ ok: false as const, code: 'too-large' as const })),
      grants: vi.fn(async () => ({ ok: true as const, value: [{ id: GRANT, name: 'Shelf shots' }] })),
    } as unknown as PlatformFoldersSection;
    installPlatformHost({ ...webPlatformHost, folders });
    const refused = await ingestFilesToProject(
      [{ file: new File([], 'huge.tif'), folder: { grantId: GRANT, path: 'huge.tif' } }],
      'p1',
      ingestDeps,
    );
    expect(folders.read).toHaveBeenCalledTimes(1);
    expect(refused.skipped).toEqual([{ name: 'huge.tif', reason: INGEST_SKIP_REASONS.exceedsImportLimit }]);
  });

  it('on the web (no folders section) a handle drop maps to handle sources as before', () => {
    const handle = { kind: 'file', name: 'a.png' } as unknown as FileSystemFileHandle;
    const file = new File(['x'], 'a.png');
    const plain = new File(['y'], 'b.png');
    const sources = dropIngestSources({ files: [file, plain], handles: [handle, null] });
    expect(sources).toEqual([{ file, handle }, { file: plain }]);
    expect(dropProjectFolderSource({})).toBeNull();
  });

  it('diagnoses a text-named .png inside a granted desktop folder using the bytes read from the folder', async () => {
    fakeFolders({ 'notes.png': new TextEncoder().encode('This is plain text, not a PNG.\n') });
    openImageFileMock.mockRejectedValueOnce(new Error('decode failed'));
    const { deps: ingestDeps } = stagingDeps();
    const summary = await ingestFilesToProject(
      [{ file: new File([], 'notes.png'), folder: { grantId: GRANT, path: 'notes.png', size: 31 } }],
      'p1',
      ingestDeps,
    );
    expect(summary.skipped).toEqual([{ name: 'notes.png', reason: INGEST_SKIP_REASONS.notAnImage }]);
  });
});
