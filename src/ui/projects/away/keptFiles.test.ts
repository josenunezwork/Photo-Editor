import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { forgetProjectRowsForTests } from '@/lib/library/projectRows';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOT_FOLDER_WRITTEN_FLUSH_MS } from '@/lib/automation/project/hotFolder/hotFolderRun';
import {
  diffProjectDeliveryState,
  loadProjectDeliveryHeads,
} from '@/lib/library/projectDeliveryLedger';
import type { LibraryDocumentRef } from '@/lib/library/types';
import {
  KEPT_FILES_KEY_PREFIX,
  KEPT_FILES_WAIT_MS,
  keepAndSave,
  keptFilesState,
  savedFor,
  subscribeKeptFiles,
  type KeptFilesFolder,
} from './keptFiles';
import { KEPT_FILES_LIMIT, keptFilePort, recordKeptFiles } from './keptFileRecords';

function photo(index: number, tile = `tile-${index}`): LibraryDocumentRef {
  return {
    id: `photo-${index}`, title: `mug-${index}.jpg`, width: 1000, height: 1000, layerCount: 1, thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: tile, fidelity: 'editable' },
    addedAt: 1_700_000_000_000 + index, revisionAtAdd: 3,
  };
}
const ids = (n: number) => Array.from({ length: n }, (_, index) => `photo-${index}`);
const written = (index: number) => ({ path: `mug-${index}.jpg`, documentId: `photo-${index}`, output: `GIMPshop output/mug-${index}.png` });
const folder = (overrides: Partial<KeptFilesFolder> = {}): KeptFilesFolder => ({
  output: 'GIMPshop output', state: 'watching', willSave: new Set(ids(13)), ...overrides,
});

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  forgetProjectRowsForTests();
});
afterEach(() => vi.unstubAllGlobals());

describe('kept files', () => {
  it('puts 20 written files on the delivery record by witness only, and names all 20 after their Undo', async () => {
    const kept = Array.from({ length: 20 }, (_, index) => photo(index, `tile-kept-${index}`));
    const project = { id: 'project-1', createdAt: 1_700_000_000_000, documents: kept };
    const port = keptFilePort(project);
    for (let index = 0; index < 20; index += 1) port(written(index));

    const heads = await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt });
    expect(Object.keys(heads?.heads ?? {})).toHaveLength(20);
    expect(diffProjectDeliveryState(kept, heads!).changedOrNew).toEqual([]);
    expect(savedFor(project.id, ids(20))).toHaveLength(20);
    const ledger = JSON.stringify(heads);
    expect(ledger).not.toMatch(/mug-|GIMPshop output|\.png|\.jpg|\//u);

    // Undo puts each photo's earlier head back; the files stay where they are.
    const state = keptFilesState({ keptIds: ids(20), undoneIds: ids(20), saved: savedFor(project.id, ids(20)), saving: true, waited: false });
    expect(state).toEqual({ kind: 'still-there', count: 20 });
    expect(savedFor(project.id, ids(20)).map(file => file.output)).toEqual(ids(20).map((_, index) => `GIMPshop output/mug-${index}.png`));
  });

  it('remembers a file whose photo left the project without touching the record', async () => {
    keptFilePort({ id: 'project-1', createdAt: 1, documents: [] })(written(1));
    expect(savedFor('project-1', ['photo-1'])).toEqual([{ documentId: 'photo-1', output: 'GIMPshop output/mug-1.png' }]);
    expect(await loadProjectDeliveryHeads({ projectId: 'project-1', projectCreatedAt: 1 })).toBeNull();
  });

  it('refuses an absolute path or an id that is not a library id', () => {
    const port = keptFilePort({ id: 'project-1', createdAt: 1, documents: [photo(1)] });
    port({ path: 'a.jpg', documentId: 'photo-1', output: '/Users/person/a.png' });
    port({ path: 'a.jpg', documentId: 'a/b', output: 'GIMPshop output/a.png' });
    expect(localStorage.getItem(`${KEPT_FILES_KEY_PREFIX}project-1`)).toBeNull();
  });

  it(`keeps at most ${KEPT_FILES_LIMIT} files per project, dropping only files of photos that left it`, () => {
    const port = keptFilePort({ id: 'project-1', createdAt: 1, documents: [photo(0)] });
    const files = Array.from({ length: KEPT_FILES_LIMIT }, (_, index) => [`photo-${index}`, `out/${index}.png`]);
    localStorage.setItem(`${KEPT_FILES_KEY_PREFIX}project-1`, JSON.stringify({ version: 1, files }));
    port({ path: 'new.jpg', documentId: 'photo-new', output: 'out/new.png' });
    expect(savedFor('project-1', ['photo-1'])).toEqual([]);
    expect(savedFor('project-1', ['photo-0', 'photo-2'])).toHaveLength(2);
  });

  it('reads a damaged saved list as empty', () => {
    const key = `${KEPT_FILES_KEY_PREFIX}project-1`;
    for (const raw of ['{not json', JSON.stringify({ version: 2, files: [] }), JSON.stringify({ version: 1, files: [['photo-1', 7]] }),
      JSON.stringify({ version: 1, files: [['photo-1', 'out/a.png'], ['photo-2']] }), JSON.stringify([1])]) {
      localStorage.setItem(key, raw);
      expect(savedFor('project-1', ['photo-1', 'photo-2'])).toEqual([]);
    }
  });

  it('notifies same-tab subscribers when a file is reported', () => {
    const listener = vi.fn();
    const off = subscribeKeptFiles(listener);
    keptFilePort({ id: 'project-1', createdAt: 1, documents: [] })(written(1));
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    keptFilePort({ id: 'project-1', createdAt: 1, documents: [] })(written(2));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('batches a kept-file delivery into one keptFiles write, one delivery ledger write and one notification', async () => {
    const kept = Array.from({ length: 20 }, (_, index) => photo(index, `tile-kept-${index}`));
    const project = { id: 'project-1', createdAt: 1_700_000_000_000, documents: kept };
    const listener = vi.fn();
    const off = subscribeKeptFiles(listener);
    const setItem = vi.spyOn(localStorage, 'setItem');
    const put = vi.spyOn(IDBObjectStore.prototype, 'put');
    try {
      recordKeptFiles(project, [
        ...Array.from({ length: 20 }, (_, index) => written(index)),
        { path: 'bad.jpg', documentId: 'photo-99', output: '/abs/bad.png' },
      ]);
      const keptWrites = setItem.mock.calls.filter(([key]) => key === `${KEPT_FILES_KEY_PREFIX}${project.id}`);
      await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt });
      expect(keptWrites).toHaveLength(1);
      expect(put).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledTimes(1);

      // Empty or all-invalid batch writes nothing at all.
      setItem.mockClear();
      recordKeptFiles(project, []);
      recordKeptFiles(project, [{ path: 'bad.jpg', documentId: 'a/b', output: 'out/a.png' }]);
      expect(setItem).not.toHaveBeenCalled();
    } finally {
      put.mockRestore();
      setItem.mockRestore();
      off();
    }
    expect(savedFor(project.id, ids(20))).toHaveLength(20);
    const heads = await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt });
    expect(Object.keys(heads?.heads ?? {})).toHaveLength(20);
    expect(diffProjectDeliveryState(kept, heads!).changedOrNew).toEqual([]);
  });
});

describe('keepAndSave', () => {
  it('saves only while watching and when every ready photo is one the folder would save', () => {
    expect(keepAndSave(ids(13), folder())).toEqual({ label: 'keep-and-save', count: 13 });
    expect(keepAndSave(ids(13), folder({ state: 'paused' }))).toEqual({ label: 'keep', count: 13 });
    expect(keepAndSave(ids(13), folder({ willSave: new Set(ids(12)) }))).toEqual({ label: 'keep', count: 13 });
    expect(keepAndSave(ids(13), null)).toEqual({ label: 'keep', count: 13 });
    expect(keepAndSave([], folder())).toEqual({ label: 'keep', count: 0 });
  });
});

describe('keptFilesState', () => {
  const saved = (n: number) => ids(n).map(documentId => ({ documentId, output: `out/${documentId}.png` }));

  it('says saved only once every kept photo is reported written', () => {
    expect(keptFilesState({ keptIds: ids(13), undoneIds: [], saved: saved(13), saving: true, waited: false }))
      .toEqual({ kind: 'saved', done: 13, count: 13 });
    expect(keptFilesState({ keptIds: ids(13), undoneIds: [], saved: saved(11), saving: true, waited: false })).toBeNull();
  });

  it('says 11 of 13 only after the wait', () => {
    expect(keptFilesState({ keptIds: ids(13), undoneIds: [], saved: saved(11), saving: true, waited: true }))
      .toEqual({ kind: 'partly-saved', done: 11, count: 13 });
  });

  it('says nothing after a plain Keep, or after an Undo of photos with no file', () => {
    expect(keptFilesState({ keptIds: ids(13), undoneIds: [], saved: [], saving: false, waited: true })).toBeNull();
    expect(keptFilesState({ keptIds: ids(13), undoneIds: ids(13), saved: [], saving: false, waited: true })).toBeNull();
  });
});

describe('the watched folder reports files sooner than the line gives up waiting', () => {
  it('flushes written files well inside the quiet wait', () => {
    expect(HOT_FOLDER_WRITTEN_FLUSH_MS * 2).toBeLessThanOrEqual(KEPT_FILES_WAIT_MS);
  });
});
