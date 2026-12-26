import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { isGrantId, isSafeRelativePath } from '@/lib/platform/host/desktopBridgeContract';
import { loadProjectStrict, saveProject } from './libraryDb';
import {
  assertProjectStorable,
  isFolderGrantId,
  isLibraryProject,
  isSafeFolderRelativePath,
  isStoredLibraryProject,
  projectMetadataBytes,
} from './libraryRecordGuards';
import { isBoundedLocalLibraryThumbnail, isLocalLibraryImageDataUrl } from './thumbnailBudget';
import type { LibraryDocumentRef, LibraryProject } from './types';

const GRANT = '0123456789abcdef0123456789abcdef';

function ref(overrides: Partial<LibraryDocumentRef> & Record<string, unknown> = {}): LibraryDocumentRef {
  return {
    id: 'doc-1',
    title: 'shelf.jpg',
    width: 1200,
    height: 800,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'folder', grantId: GRANT, path: 'shoots/shelf.jpg' },
    addedAt: 1_500,
    ...overrides,
  } as LibraryDocumentRef;
}

function project(documents: LibraryDocumentRef[], overrides: Partial<LibraryProject> = {}): LibraryProject {
  return { id: 'project-folder', name: 'Shelf', createdAt: 1_000, updatedAt: 2_000, documents, ...overrides };
}

function readRaw(store: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library');
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(store, 'readonly');
      const getAll = tx.objectStore(store).getAll();
      getAll.onsuccess = () => resolve(getAll.result);
      getAll.onerror = () => reject(getAll.error ?? new Error('raw read failed'));
      tx.oncomplete = () => db.close();
    };
    request.onerror = () => reject(request.error ?? new Error('raw open failed'));
  });
}

describe('folder ref guards', () => {
  it('accepts a well-formed folder ref, originalFolder and project folderSource', () => {
    const good = project([ref({ originalFolder: { grantId: GRANT, path: 'a/b.png' } })], { folderSource: { kind: 'grant', grantId: GRANT, name: 'Shelf photos' } });
    expect(isLibraryProject(good)).toBe(true);
    expect(isStoredLibraryProject(good)).toBe(true);
    expect(() => assertProjectStorable(good)).not.toThrow();
  });

  it.each([
    ['a short grant id', { kind: 'folder', grantId: 'abc', path: 'a.jpg' }],
    ['an upper-case grant id', { kind: 'folder', grantId: GRANT.toUpperCase(), path: 'a.jpg' }],
    ['a parent path', { kind: 'folder', grantId: GRANT, path: '../x.jpg' }],
    ['a nested parent path', { kind: 'folder', grantId: GRANT, path: 'a/../x.jpg' }],
    ['an absolute path', { kind: 'folder', grantId: GRANT, path: '/tmp/x.jpg' }],
    ['a colon path', { kind: 'folder', grantId: GRANT, path: 'C:x.jpg' }],
    ['a backslash path', { kind: 'folder', grantId: GRANT, path: 'a\\x.jpg' }],
    ['an empty path', { kind: 'folder', grantId: GRANT, path: '' }],
    ['a device name', { kind: 'folder', grantId: GRANT, path: 'con.jpg' }],
    ['an extra key', { kind: 'folder', grantId: GRANT, path: 'a.jpg', handle: {} }],
    ['a missing path', { kind: 'folder', grantId: GRANT }],
  ])('refuses a folder source with %s', (_label, source) => {
    const bad = project([ref({ source: source as never })]);
    expect(isLibraryProject(bad)).toBe(false);
    expect(isStoredLibraryProject(bad)).toBe(false);
    expect(() => assertProjectStorable(bad)).toThrow('Cannot store a malformed library project.');
  });

  it.each([
    ['a parent path', { grantId: GRANT, path: '../x.jpg' }],
    ['a bad grant id', { grantId: 'nope', path: 'x.jpg' }],
    ['an extra key', { grantId: GRANT, path: 'x.jpg', kind: 'folder' }],
  ])('refuses an originalFolder with %s', (_label, originalFolder) => {
    expect(isLibraryProject(project([ref({ originalFolder: originalFolder as never })]))).toBe(false);
  });

  it.each([
    ['a bad grant id', { kind: 'grant', grantId: 'x', name: 'Shelf' }],
    ['a wrong kind', { kind: 'folder', grantId: GRANT, name: 'Shelf' }],
    ['an empty name', { kind: 'grant', grantId: GRANT, name: '' }],
    ['a slash in the name', { kind: 'grant', grantId: GRANT, name: 'a/b' }],
    ['an extra key', { kind: 'grant', grantId: GRANT, name: 'Shelf', path: 'a' }],
  ])('refuses a project folderSource with %s', (_label, folderSource) => {
    expect(isLibraryProject(project([], { folderSource: folderSource as never }))).toBe(false);
  });

  // The guard module is eager and the contract runtime is lazy, so the two checks are copies.
  it('matches the bridge contract on path and grant id', () => {
    const paths = ['a.jpg', 'a/b/c.png', '../x', 'a/./b', '/abs', 'C:x', 'a\\b', 'a:b', '', 'a//b', 'a.', 'a ', 'nul', 'COM1.txt',
      'lpt¹', 'x\u0000y', 'x\u001fy', 'x\u007fy', 'é/ü.jpg', 'a'.repeat(1024), 'a'.repeat(1025), '.hidden', 'a/..'];
    for (const path of paths) expect(isSafeFolderRelativePath(path), path).toBe(isSafeRelativePath(path));
    const ids = [GRANT, GRANT.toUpperCase(), GRANT.slice(1), `${GRANT}0`, 'g'.repeat(32), 42, null];
    for (const id of ids) expect(isFolderGrantId(id), String(id)).toBe(isGrantId(id));
  });
});

describe('folder refs in the library database', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  it('round-trips folder refs through saveProject and loadProjectStrict', async () => {
    const input = project([ref({ originalFolder: { grantId: GRANT, path: 'shoots/raw/shelf.jpg' } })], {
      folderSource: { kind: 'grant', grantId: GRANT, name: 'Shelf photos' },
    });
    await saveProject(input);
    const loaded = await loadProjectStrict(input.id);
    expect(loaded?.folderSource).toEqual({ kind: 'grant', grantId: GRANT, name: 'Shelf photos' });
    expect(loaded?.documents[0]?.source).toEqual({ kind: 'folder', grantId: GRANT, path: 'shoots/shelf.jpg' });
    expect(loaded?.documents[0]?.originalFolder).toEqual({ grantId: GRANT, path: 'shoots/raw/shelf.jpg' });
  });

  it('keeps the handle bundle store empty for a 200-folder-ref project', async () => {
    const documents = Array.from({ length: 200 }, (_, index) => ref({ id: `doc-${index}`, source: { kind: 'folder', grantId: GRANT, path: `p/${index}.jpg` } }));
    await saveProject(project(documents));
    expect(await readRaw('projectFileHandles')).toEqual([]);
    // Control: the same count of handle refs does fill the bundle store.
    await saveProject(project(documents.map(doc => ({ ...doc, source: { kind: 'handle', handle: { name: doc.id, kind: 'file' } as unknown as FileSystemFileHandle } })), { id: 'project-handles' }));
    expect(await readRaw('projectFileHandles')).toHaveLength(1);
    const loaded = await loadProjectStrict('project-folder');
    expect(loaded?.documents.map(doc => doc.source)).toEqual(documents.map(doc => doc.source));
  });

  it('writes a handle-only project exactly as before folder refs existed', async () => {
    const handle = { name: 'hero.jpg', kind: 'file' } as unknown as FileSystemFileHandle;
    const original = { name: 'hero-original.jpg', kind: 'file' } as unknown as FileSystemFileHandle;
    const linked = project([
      ref({ id: 'linked', source: { kind: 'handle', handle } }),
      ref({ id: 'kept', source: { kind: 'snapshot', tileDocumentId: 'library/kept' }, originalHandle: original }),
      ref({ id: 'remote', source: { kind: 'placeholder', reason: 'remote-handle' } }),
    ], { id: 'project-handles' });
    // projectMetadataBytes is the byte budget figure: unchanged for handle-only rows.
    expect(projectMetadataBytes(linked)).toBe(557);
    await saveProject(linked);
    const [row] = await readRaw('projects') as Array<Record<string, unknown>>;
    const { storageRevision, ...stable } = row as Record<string, unknown>;
    expect(typeof storageRevision).toBe('string');
    // A small project keeps its handles inline (structured clone); no bundle row.
    expect(JSON.stringify(stable)).toBe(JSON.stringify({
      id: 'project-handles', name: 'Shelf', createdAt: 1_000, updatedAt: 2_000,
      documents: [
        { id: 'linked', title: 'shelf.jpg', width: 1200, height: 800, layerCount: 1, thumbnail: null, source: { kind: 'handle', handle: { name: 'hero.jpg', kind: 'file' } }, addedAt: 1_500 },
        { id: 'kept', title: 'shelf.jpg', width: 1200, height: 800, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 'library/kept' }, addedAt: 1_500, originalHandle: { name: 'hero-original.jpg', kind: 'file' } },
        { id: 'remote', title: 'shelf.jpg', width: 1200, height: 800, layerCount: 1, thumbnail: null, source: { kind: 'placeholder', reason: 'remote-handle' }, addedAt: 1_500 },
      ],
    }));
    expect(await readRaw('projectFileHandles')).toEqual([]);
  });

  it('reads a project row written in the shape main writes today', async () => {
    await saveProject(project([ref({ id: 'snap', source: { kind: 'snapshot', tileDocumentId: 'library/snap', fidelity: 'editable' } })], { id: 'old-shape', notes: 'n' }));
    const loaded = await loadProjectStrict('old-shape');
    expect(loaded).toMatchObject({ id: 'old-shape', notes: 'n', documents: [{ id: 'snap', source: { kind: 'snapshot', tileDocumentId: 'library/snap', fidelity: 'editable' } }] });
    expect(loaded && 'folderSource' in loaded).toBe(false);
    expect(loaded?.documents[0] && 'originalFolder' in loaded.documents[0]).toBe(false);
  });

  it('accepts uppercase RFC 2397 image data URLs in thumbnail budget guards', () => {
    const upper = 'DATA:IMAGE/PNG;base64,iVBORw0KGgo=';
    expect(isLocalLibraryImageDataUrl(upper)).toBe(true);
    expect(isBoundedLocalLibraryThumbnail(upper)).toBe(true);
    expect(isBoundedLocalLibraryThumbnail('libthumb:abc')).toBe(false);
  });
});
