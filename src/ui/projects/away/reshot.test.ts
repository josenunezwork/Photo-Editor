// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectImportUpgradeUndoReceipt } from '@/lib/library/organization-lazy/projectImportUpgradeActions';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import {
  answerReshot,
  pendingReshots,
  reshotKey,
  reshotLibrary,
  reshotOutcome,
  resetReshotsForTests,
  undoLastReplace,
  type ReshotAddResult,
  type ReshotFile,
  type ReshotLibrary,
} from './reshot';
import { reshotPort, replacePort } from './reshotPorts';

const PROJECT = 'proj-reshot';

function photo(id: string, title: string, tile: string, edge: number): LibraryDocumentRef {
  return { id, title, width: edge, height: edge, layerCount: 1, thumbnail: null, addedAt: 100, revisionAtAdd: 1,
    source: { kind: 'snapshot', tileDocumentId: tile, fidelity: 'editable' }, storageBytes: edge * edge * 4 };
}

function project(documents: LibraryDocumentRef[]): LibraryProject {
  return { id: PROJECT, name: 'Made project', createdAt: 50, updatedAt: 100, documents };
}

function publish(value: LibraryProject): void {
  useLibraryStore.setState({ projects: [value] });
}

const file = (change: Partial<ReshotFile> = {}): ReshotFile => ({ path: 'mug-014.jpg', size: 2048, modified: 1000, documentId: 'ex-1', ...change });
const newFile = () => new File([new Uint8Array([1, 2, 3, 4])], 'mug-014.jpg', { type: 'image/jpeg' });

/** An in-memory library: the replace installs the incoming tile on the earlier photo and drops the copy. */
function fakeLibrary(start: LibraryProject, refuse: string | null = null) {
  let current = start;
  const calls = { replace: 0, remove: [] as string[], undo: 0 };
  const library: ReshotLibrary = {
    loadProject: async () => current,
    async replace(request) {
      calls.replace += 1;
      const pair = request.pairs[0]!;
      if (refuse) return { replacedCount: 0, skipped: [{ existingId: pair.existingId, incomingId: pair.incomingId, title: pair.title, reason: refuse }], stopped: false, undoReceipt: null };
      const incoming = current.documents.find(ref => ref.id === pair.incomingId)!;
      const before = current;
      current = { ...current, documents: current.documents.filter(ref => ref.id !== pair.incomingId)
        .map(ref => (ref.id === pair.existingId ? { ...ref, source: incoming.source, width: incoming.width, height: incoming.height } : ref)) };
      const receipt = { projectId: request.projectId, projectCreatedAt: request.projectCreatedAt, initialDocumentOrder: [],
        entries: [{ existingId: pair.existingId, incomingId: pair.incomingId, title: pair.title, installedHead: pair.incomingHead, before }] } as unknown as ProjectImportUpgradeUndoReceipt;
      return { replacedCount: 1, skipped: [], stopped: false, undoReceipt: receipt };
    },
    async undo(receipt) {
      calls.undo += 1;
      current = (receipt.entries[0] as unknown as { before: LibraryProject }).before;
      return { status: 'undone', restoredCount: 1, skippedTitles: [], openTitles: [], remainingReceipt: null, project: current };
    },
    async removePhoto(_projectId, documentId) {
      calls.remove.push(documentId);
      current = { ...current, documents: current.documents.filter(ref => ref.id !== documentId) };
    },
    refusedWhileOpen: reason => reason === 'open',
  };
  const addPhoto = vi.fn(async (_file: File): Promise<ReshotAddResult> => {
    current = { ...current, documents: [...current.documents, photo('in-1', 'mug-014', 'tile-new', 640)] };
    return { kind: 'added', documentId: 'in-1', head: 'tile-new:1' };
  });
  return { library, addPhoto, calls, project: () => current };
}

/** The folder's side of the contract: a file is read and added only on `add`, replaced only on `replace`. */
async function folderPass(port: (file: ReshotFile) => string, replace: (id: string, f: File) => Promise<ReshotAddResult>,
  addPhoto: (f: File) => Promise<ReshotAddResult>, seen: ReshotFile) {
  const answer = port(seen);
  if (answer === 'add') return addPhoto(newFile());
  if (answer === 'replace') return replace(seen.documentId, newFile());
  return null;
}

beforeEach(() => {
  localStorage.clear();
  resetReshotsForTests();
  publish(project([photo('ex-1', 'mug-014', 'tile-old', 320)]));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('reshotPort', () => {
  it('asks on first sight and again while pending, keeping one question', () => {
    const port = reshotPort(PROJECT);
    expect(port(file())).toBe('ask');
    expect(pendingReshots(PROJECT)).toHaveLength(1);
    expect(port(file())).toBe('ask');
    expect(pendingReshots(PROJECT)).toHaveLength(1);
  });

  it('gives a stored answer once, then the question is gone', () => {
    const port = reshotPort(PROJECT);
    port(file());
    answerReshot(PROJECT, reshotKey(file()), 'replace', () => {});
    expect(port(file())).toBe('replace');
    expect(pendingReshots(PROJECT)).toHaveLength(0);
    // Asked again, the same file is a new question: the old answer is not replayed.
    expect(port(file())).toBe('ask');
  });

  it('answers add with no question when the earlier photo is no longer in the project', () => {
    expect(reshotPort(PROJECT)(file({ documentId: 'gone' }))).toBe('add');
    expect(pendingReshots(PROJECT)).toHaveLength(0);
  });

  it('keeps one question per file when the same file is saved again', () => {
    const port = reshotPort(PROJECT);
    port(file());
    port(file({ size: 4096, modified: 2000 }));
    expect(pendingReshots(PROJECT).map(entry => entry.size)).toEqual([4096]);
  });
});

it('bar F: while a question is pending, nothing is added and the photo list is unchanged', async () => {
  const fake = fakeLibrary(project([photo('ex-1', 'mug-014', 'tile-old', 320)]));
  const port = reshotPort(PROJECT);
  const replace = replacePort({ id: PROJECT }, fake.addPhoto, async () => fake.library);
  const before = fake.project().documents.map(ref => ref.id);
  expect(await folderPass(port, replace, fake.addPhoto, file())).toBeNull();
  expect(await folderPass(port, replace, fake.addPhoto, file())).toBeNull();
  expect(fake.addPhoto).not.toHaveBeenCalled();
  expect(fake.project().documents.map(ref => ref.id)).toEqual(before);
});

it('answerReshot stores the answer and calls recheck exactly once', () => {
  reshotPort(PROJECT)(file());
  const recheck = vi.fn();
  answerReshot(PROJECT, reshotKey(file()), 'add', recheck);
  expect(recheck).toHaveBeenCalledTimes(1);
  // A second click on an answered question does nothing.
  answerReshot(PROJECT, reshotKey(file()), 'add', recheck);
  expect(recheck).toHaveBeenCalledTimes(1);
});

describe('replacePort', () => {
  it('adds, replaces the earlier photo, leaves one photo and returns the earlier id', async () => {
    const fake = fakeLibrary(project([photo('ex-1', 'mug-014', 'tile-old', 320)]));
    const port = reshotPort(PROJECT);
    port(file());
    answerReshot(PROJECT, reshotKey(file()), 'replace', () => {});
    const result = await folderPass(port, replacePort({ id: PROJECT }, fake.addPhoto, async () => fake.library), fake.addPhoto, file());
    expect(fake.addPhoto).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ kind: 'added', documentId: 'ex-1', head: 'tile-new:1' });
    expect(fake.project().documents.map(ref => ref.id)).toEqual(['ex-1']);
    expect(reshotOutcome(PROJECT)).toEqual({ kind: 'replaced', documentId: 'ex-1', title: 'mug-014' });
  });

  it('a refused pair leaves the earlier photo and the question, and removes the just-added copy', async () => {
    const fake = fakeLibrary(project([photo('ex-1', 'mug-014', 'tile-old', 320)]), 'open');
    const port = reshotPort(PROJECT);
    port(file());
    answerReshot(PROJECT, reshotKey(file()), 'replace', () => {});
    const result = await folderPass(port, replacePort({ id: PROJECT }, fake.addPhoto, async () => fake.library), fake.addPhoto, file());
    expect(result).toEqual({ kind: 'failed' });
    expect(fake.calls.remove).toEqual(['in-1']);
    expect(fake.project().documents).toEqual([photo('ex-1', 'mug-014', 'tile-old', 320)]);
    expect(pendingReshots(PROJECT).map(reshotKey)).toEqual([reshotKey(file())]);
    expect(reshotOutcome(PROJECT)).toMatchObject({ kind: 'refused', title: 'mug-014', whileOpen: true });
  });

  it('identical bytes already in the project: nothing replaced, nothing removed', async () => {
    const fake = fakeLibrary(project([photo('ex-1', 'mug-014', 'tile-old', 320)]));
    fake.addPhoto.mockResolvedValueOnce({ kind: 'already-in-project', documentId: 'ex-1', head: 'tile-old:1' });
    const result = await replacePort({ id: PROJECT }, fake.addPhoto, async () => fake.library)('ex-1', newFile());
    expect(result).toEqual({ kind: 'already-in-project', documentId: 'ex-1', head: 'tile-old:1' });
    expect(fake.calls.replace).toBe(0);
    expect(fake.calls.remove).toEqual([]);
  });

  it('undoLastReplace restores the earlier head', async () => {
    const fake = fakeLibrary(project([photo('ex-1', 'mug-014', 'tile-old', 320)]));
    await replacePort({ id: PROJECT }, fake.addPhoto, async () => fake.library)('ex-1', newFile());
    expect(fake.project().documents[0]!.source).toMatchObject({ tileDocumentId: 'tile-new' });
    expect(await undoLastReplace({ id: PROJECT }, async () => fake.library)).toBe('undone');
    expect(fake.project().documents[0]!.source).toMatchObject({ tileDocumentId: 'tile-old' });
    expect(reshotOutcome(PROJECT)).toBeNull();
    expect(await undoLastReplace({ id: PROJECT }, async () => fake.library)).toBe('none');
  });

  it('undoLastReplace runs the undo with the watched folder\'s writes held for the replaced photo', async () => {
    const fake = fakeLibrary(project([photo('ex-1', 'mug-014', 'tile-old', 320)]));
    await replacePort({ id: PROJECT }, fake.addPhoto, async () => fake.library)('ex-1', newFile());
    const held: { projectId: string; ids: readonly string[]; during: unknown }[] = [];
    const hold = async <T,>(projectId: string, ids: readonly string[], run: () => Promise<T>): Promise<T> => {
      const result = await run();
      held.push({ projectId, ids, during: fake.project().documents[0]!.source });
      return result;
    };
    expect(await undoLastReplace({ id: PROJECT }, async () => fake.library, hold)).toBe('undone');
    expect(held).toEqual([{ projectId: PROJECT, ids: ['ex-1'], during: expect.objectContaining({ tileDocumentId: 'tile-old' }) }]);
  });
});

describe('storage', () => {
  it('reads a damaged saved list as empty and does not trust it', () => {
    localStorage.setItem(`gimpshop.reshot.v1:${PROJECT}`, JSON.stringify([{ key: 'x', path: 'mug-014.jpg', size: 1, modified: 1, documentId: 'ex-1', answer: 'replace' }]));
    resetReshotsForTests();
    expect(pendingReshots(PROJECT)).toEqual([]);
    // The forged answer is not given: the file is asked about.
    expect(reshotPort(PROJECT)(file({ size: 1, modified: 1 }))).toBe('ask');
    localStorage.setItem(`gimpshop.reshot.v1:${PROJECT}`, '{not json');
    resetReshotsForTests();
    expect(pendingReshots(PROJECT)).toEqual([]);
  });

  it('a pending question survives a reload of the page', () => {
    reshotPort(PROJECT)(file());
    resetReshotsForTests();
    expect(pendingReshots(PROJECT).map(reshotKey)).toEqual([reshotKey(file())]);
  });
});

describe('with the library’s own replace and undo', () => {
  it('the pair this module builds is accepted, leaves one photo, and undoes', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const { saveProject, loadProjectStrict } = await import('@/lib/library/libraryDb');
    await saveProject(project([photo('ex-1', 'mug-014', 'tile-old', 320)]));
    const addPhoto = vi.fn(async (): Promise<ReshotAddResult> => {
      const withCopy = project([photo('ex-1', 'mug-014', 'tile-old', 320), photo('in-1', 'mug-014', 'tile-new', 640)]);
      await saveProject(withCopy);
      publish(withCopy);
      return { kind: 'added', documentId: 'in-1', head: 'tile-new:1' };
    });
    const library = () => reshotLibrary({ verifySnapshotExists: async () => true, isPhotoOpenInCurrentTab: () => false, isCloudBacked: () => false, now: () => 500 });
    const result = await replacePort({ id: PROJECT }, addPhoto, library)('ex-1', newFile());
    expect(result).toEqual({ kind: 'added', documentId: 'ex-1', head: 'tile-new:1' });
    const after = (await loadProjectStrict(PROJECT))!;
    expect(after.documents.map(ref => ref.id)).toEqual(['ex-1']);
    expect(after.documents[0]!.source).toMatchObject({ tileDocumentId: 'tile-new' });
    expect(after.documents[0]!.versions?.[0]).toMatchObject({ tileDocumentId: 'tile-old' });

    expect(await undoLastReplace({ id: PROJECT }, library)).toBe('undone');
    const undone = (await loadProjectStrict(PROJECT))!;
    expect(undone.documents.find(ref => ref.id === 'ex-1')!.source).toMatchObject({ tileDocumentId: 'tile-old' });
  });
});
