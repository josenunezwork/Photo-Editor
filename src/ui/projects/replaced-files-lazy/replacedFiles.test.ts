import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { sha256Blob } from '@/lib/automation/core/digest';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { linkedFileFacts, readLinkedFile } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef, LibraryDocumentSource, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { keepLinkedFileFacts } from './keepLinkedFileFacts';
import { findReplacedPhotos } from './replacedFiles';
import { settleReplacedFiles, type FileNow } from './settleReplacedFiles';

const disk = vi.hoisted(() => new Map<string, { bytes: string; modified: number }>());
vi.mock('@/lib/platform/host/platformHost', async (original) => ({ ...(await original<object>()), getPlatformHost: () => ({ folders: {
  grants: async () => ({ ok: true, value: [{ id: 'a'.repeat(32) }] }),
  read: async ({ path }: { path: string }) => ({ ok: true, value: new TextEncoder().encode(disk.get(path)!.bytes) }),
  entries: async () => ({ ok: true, value: [...disk].map(([path, { bytes, modified }]) => ({ path, kind: 'file', size: bytes.length, modified })) }),
} }) }));
vi.mock('@/lib/library/bulkIngest', async (original) => ({ ...(await original<object>()),
  ingestFilesToProject: async (_files: unknown, _id: string, _store: unknown, { onWritten }: { onWritten: (written: unknown[]) => void }) => { onWritten([{ ref: { id: 'new' } }]); return { skipped: [] }; } }));

// A version comes back only while its stored picture can be read; these photos name pictures nobody stored.
vi.mock('@/lib/library/projectDocuments', async (original) => ({ ...(await original<object>()),
  loadProjectDocumentFittedComposite: async () => ({ pixels: { width: 1, height: 1, data: new Uint8Array(4) }, width: 1, height: 1 }) }));

const ADDED = 100;
const GRANT = 'a'.repeat(32);
const NONE = new AbortController().signal;
const FOLDER: LibraryDocumentSource = { kind: 'folder', grantId: GRANT, path: 'mug.jpg' };
const base = { width: 1, height: 1, layerCount: 1, thumbnail: 'data:image/png;base64,YQ==', addedAt: ADDED, revisionAtAdd: 1 };
const project = { id: 'project', createdAt: 1 };
const hashOf = (bytes: string) => sha256Blob(new Blob([bytes]));
const photo = async () => (await loadProjectStrict('project'))!.documents[0]!;
const library = useLibraryStore.getState();

beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); disk.clear(); });
afterEach(() => { useLibraryStore.setState(library, true); vi.unstubAllGlobals(); });

async function store(...documents: LibraryDocumentRef[]) {
  const stored: LibraryProject = { ...project, name: 'Photos', updatedAt: 1, documents };
  await saveProject(stored);
  useLibraryStore.setState({ projects: [(await loadProjectStrict('project'))!] });
}

/** What a window that shows the photo beside the file now on disk hands over. */
async function shownNow(): Promise<FileNow> {
  const { bytes, modified } = disk.get('mug.jpg')!;
  return { file: new File([bytes], 'mug.jpg', { lastModified: modified }), facts: { hash: await hashOf(bytes), size: bytes.length, modified }, shown: await photo(), width: 1, height: 1, layerCount: 1, thumbnail: null };
}
const say = (answer: 'same' | 'another', now: FileNow) => settleReplacedFiles({ project, answers: [{ refId: 'mug', answer, now }], actions: {} as never, signal: NONE, onDone: () => undefined });
const use = async () => { const ref = await photo(); return readLinkedFile(FOLDER, { mustBe: ref, prompt: false }); };

describe('photos edited before the app kept fingerprints', () => {
  it('are named only where the file is dated later, and from the first look on also for an older file', async () => {
    const old = Array.from({ length: 400 }, (_, n): LibraryDocumentRef => {
      disk.set(`${n}.jpg`, { bytes: 'own', modified: n < 35 ? ADDED + 1 : ADDED - 1 });
      return { ...base, id: `${n}`, title: `${n}`, source: { kind: 'snapshot', tileDocumentId: `edit-${n}` }, originalFolder: { grantId: GRANT, path: `${n}.jpg` } };
    });
    await store(...old);
    const seen = vi.fn();
    expect((await findReplacedPhotos(old, NONE, { onFirstLook: seen })).map(({ id }) => Number(id))).toEqual(Array.from({ length: 35 }, (_, n) => n));
    await keepLinkedFileFacts('project', seen.mock.calls[0]![0]);
    disk.set('50.jpg', { bytes: 'another product', modified: 5 });
    const { documents } = (await loadProjectStrict('project'))!;
    expect((await findReplacedPhotos(documents.slice(35), NONE)).map(({ id }) => id)).toEqual(['50']);
  });
});

it('lists a photo whose file was refused, also when that file is dated before the photo was added', async () => {
  const ref: LibraryDocumentRef = { ...base, id: 'mug', title: 'mug', source: FOLDER, sourceByteHash: await hashOf('a red mug') };
  await store(ref);
  disk.set('mug.jpg', { bytes: 'a blue mug', modified: 20 });
  expect(await use()).toMatchObject({ reason: 'replaced' });
  expect(await findReplacedPhotos([ref], NONE)).toHaveLength(1);
});

describe('two windows that asked about the same file', () => {
  it('leave the photo with the last answer, and one Undo brings back the one before', async () => {
    const hash = await hashOf('a red mug');
    await store({ ...base, id: 'mug', title: 'mug', source: FOLDER, sourceByteHash: hash, linkedFile: { hash, size: 9, modified: 50 } });
    disk.set('mug.jpg', { bytes: 'a blue mug', modified: 200 });
    const [first, second] = [await shownNow(), await shownNow()];
    expect((await say('same', first)).accepted).toEqual(['mug']);
    expect((await use()).ok).toBe(true);

    const last = await say('another', second);
    expect(last.added).toEqual(['new']);
    expect(await photo()).toMatchObject({ sourceByteHash: hash, thumbnail: expect.anything(), linkedFile: { hash, another: { size: 10, modified: 200 } } });
    expect(await use()).toMatchObject({ reason: 'replaced' });

    await last.change!.kept!.undo();
    expect(linkedFileFacts(await photo())?.hash).toBe(first.facts.hash);
  });

  it('put the earlier edit back in front when the first one gave it to the new file', async () => {
    const hash = await hashOf('a red mug');
    const edited: LibraryDocumentRef = { ...base, id: 'mug', title: 'mug', source: { kind: 'snapshot', tileDocumentId: 'edit' }, originalFolder: { grantId: GRANT, path: 'mug.jpg' }, linkedFile: { hash, size: 9, modified: 50 } };
    await store(edited);
    disk.set('mug.jpg', { bytes: 'a blue mug', modified: 200 });
    const now = await shownNow();
    await store({ ...edited, source: { kind: 'snapshot', tileDocumentId: 'given' }, revisionAtAdd: 2, linkedFile: now.facts,
      versions: [{ id: 'v', tileDocumentId: 'edit', savedAt: 1, estimatedBytes: 1, revisionAtSave: 1 }] });

    const last = await say('another', now);
    expect(last.refused).toEqual([]);
    expect(await photo()).toMatchObject({ source: { tileDocumentId: 'edit' }, linkedFile: { hash, another: { size: 10 } } });
    await last.change!.kept!.undo();
    expect(await photo()).toMatchObject({ source: { tileDocumentId: 'given' }, linkedFile: { hash: now.facts.hash } });
  });
});
