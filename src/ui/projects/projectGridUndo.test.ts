// Random mixes of every kind of project change, each taken back one step at a time against real storage.
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { saveProjectProductListMatches } from '@/lib/library/organization-lazy/productListMatch';
import { renameProjectPhotos } from '@/lib/library/projectPhotoNames';
import { undoneProject, type ProjectChange } from '@/lib/library/projectChangeUndo';
import { PHOTO_TRIAGE_COPY } from '@/lib/library/projectPhotoTriage';
import { captureTriageFlagChange } from '@/lib/library/projectTriageFlags';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { newestProjectChange, recordedWrite } from '@/state/projectUndoStack';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { clearSelectedProductDetails } from './organization-lazy/ProjectProductListDialog';
import { captureProjectDocumentTargets } from './projectDocumentBatch';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import { photosBackToOriginal } from './photosBackToOriginal';
import { projectUndoMessage, redoProjectGridChange, undoProjectGridChange } from './projectGridUndo';
import { flagProjectTriage } from './projectTriageActions';
import { photoPutBack } from './shop-ready-lazy/projectShopReadyRun';

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => { useProjectTriageStore.setState({ view: null }); vi.unstubAllGlobals(); });

const IDS = ['a', 'b', 'c', 'd'];
const photo = (id: string): LibraryDocumentRef => ({ id, title: id, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } });

it.each([1, 2, 3, 4, 5, 6])('returns to every earlier state in reverse order, seed %i', async seed => {
  let state = seed;
  const random = (limit: number) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 256) % limit; };
  const id = `mixed-${seed}`;
  const project = await saveProject({ id, name: 'Mixed', createdAt: seed, updatedAt: seed, documents: IDS.map(photo) });
  useLibraryStore.setState({ hydrated: true, projects: [project] });
  const store = useLibraryStore.getState();
  const load = async () => (await loadProjectStrict(id))!;
  const documents = async () => (await load()).documents;
  const operations: ((ids: string[]) => Promise<unknown>)[] = [
    ids => store.setDocumentsMark(id, ids, { field: 'rating', value: 1 + random(5) }),
    ids => store.setDocumentsMark(id, ids, { field: 'flag', value: ([null, 'pick', 'reject'] as const)[random(3)]! }),
    // Cull and the grid keys write one photo through these two.
    ids => store.setDocumentRating(id, ids[0]!, random(2) ? null : 1 + random(5)),
    ids => store.setDocumentFlag(id, ids[0]!, random(2) ? 'pick' : 'reject'),
    ids => store.setDocumentsProductFamily(id, ids.map(refId => ({ refId, productFamily: random(2) ? null : { kind: 'family', id: `f${random(3)}`, label: 'Door' } }))),
    async ids => {
      const current = await documents();
      const request = { projectId: id, createdAt: seed, changes: ids.map(ref => ({ id: ref, before: current.find(doc => doc.id === ref)!.title, after: `N${random(99)}` })) };
      await recordedWrite(id, () => renameProjectPhotos(request), written => written.status === 'changed' ? { ...request, field: 'title' as const } : null);
    },
    ids => recordedWrite(id, () => saveProjectProductListMatches(id, seed, ids.map(photoId => ({ photoId, product: { sku: `S${random(4)}` } }))), written => written.receipt),
    ids => clearSelectedProductDetails(id, captureProjectDocumentTargets(ids.map(photo))),
    async ids => {
      const current = await load();
      useProjectTriageStore.setState({ view: { projectId: id, createdAt: seed, token: {}, phase: 'ready', done: 1, total: 1,
        result: { photos: ids.map(ref => ({ id: ref })) } as never, offer: captureTriageFlagChange(current, ids, 'reject'), undo: null, message: null, busy: false } });
      await flagProjectTriage();
    },
  ];
  const earlier: LibraryDocumentRef[][] = [];
  const undo = async () => {
    const change = newestProjectChange(id, seed)!;
    await undoProjectGridChange(change);
    expect(await documents()).toEqual(earlier.pop());
  };
  const used = new Set<number>();
  for (let step = 0; step < 60; step += 1) {
    if (earlier.length > 0 && random(4) === 0) { await undo(); continue; }
    const chosen = IDS.filter(() => random(2)), before = await documents(), top = newestProjectChange(id, seed), kind = random(operations.length);
    await operations[kind]!(chosen.length ? chosen : ['a']);
    if (newestProjectChange(id, seed) === top) expect(await documents()).toEqual(before);
    else { earlier.push(before); used.add(kind); }
  }
  expect(used.size).toBeGreaterThan(6);
  while (earlier.length > 0) await undo();
  expect(newestProjectChange(id, seed)).toBeNull();
  expect(await documents()).toEqual(IDS.map(photo));
});

it('reports Ask’s flags as saved, and keeps them undoable, when refreshing the page throws', async () => {
  const project = await saveProject({ id: 'ask-refresh', name: 'Ask', createdAt: 7, updatedAt: 7, documents: [photo('a')] });
  useLibraryStore.setState({ hydrated: true, projects: [project] });
  useProjectTriageStore.setState({ view: { projectId: project.id, createdAt: 7, token: {}, phase: 'ready', done: 1, total: 1,
    result: { photos: [{ id: 'a' }] } as never, offer: captureTriageFlagChange(project, ['a'], 'reject'), undo: null, message: null, busy: false } });
  const unsubscribe = useLibraryStore.subscribe(() => { throw new Error('render failed'); });
  await flagProjectTriage();
  unsubscribe();
  const saved = newestProjectChange(project.id, 7);
  expect(saved).toMatchObject({ field: 'flag', changes: [{ id: 'a', before: null, after: 'reject' }] });
  expect(useProjectTriageStore.getState().view).toMatchObject({ busy: false, undo: saved, message: PHOTO_TRIAGE_COPY.flagsSaved });
});

it('keeps a change that met the value of a write too slow for its turn, and says why nothing was undone', async () => {
  const project = await saveProject({ id: 'slow', name: 'Slow', createdAt: 8, updatedAt: 8, documents: [photo('a')] });
  useLibraryStore.setState({ hydrated: true, projects: [project] });
  const store = useLibraryStore.getState();
  await store.setDocumentRating(project.id, 'a', 3);
  const own = newestProjectChange(project.id, 8)!;
  await store.setDocumentRating(project.id, 'a', 5);
  expect(await undoProjectGridChange(own)).toBe(COPY.undoNewerFirst);
  await undoProjectGridChange(newestProjectChange(project.id, 8)!);
  expect(newestProjectChange(project.id, 8)).toBe(own);
  expect(await undoProjectGridChange(own)).toBe(COPY.marksUndone);
});

it('writes nothing to a project that replaced the changed one under the same id', () => {
  const change: ProjectChange = { projectId: 'p', createdAt: 1, field: 'title', changes: [{ id: 'a', before: 'Old', after: 'a' }] };
  const project = { id: 'p', name: 'P', createdAt: 2, updatedAt: 2, documents: [photo('a')] };
  expect(undoneProject(project, change)).toEqual({ project: null, outcome: { status: 'gone', restored: 0, changedSince: 0, missing: 0 } });
  expect(undoneProject({ ...project, createdAt: 1 }, change).project!.documents[0]!.title).toBe('Old');
});

it('says what an undo restored, what it left alone and why', () => {
  const done = (restored: number, changedSince: number, missing: number) => projectUndoMessage('title', { status: 'done', restored, changedSince, missing });
  expect(done(2, 0, 0)).toBe(COPY.namesUndone);
  expect(done(1, 2, 1)).toBe('Earlier names restored. Skipped 2 photos changed again since and 1 photo no longer in this project.');
  expect(done(0, 2, 0)).toBe(COPY.namesNothingToUndo);
  expect(done(0, 0, 2)).toBe(COPY.undoPhotosGone);
  expect(done(0, 1, 2)).toBe('Nothing to undo: 1 photo changed again since and 2 photos no longer in this project.');
  expect(projectUndoMessage('flag', { status: 'gone', restored: 0, changedSince: 0, missing: 0 })).toBe(COPY.undoProjectGone);
  expect(projectUndoMessage('flag', { status: 'deleted', restored: 0, changedSince: 0, missing: 0 })).toBe(COPY.undoProjectDeleted);
});

it('Back to Original keeps every edit as a version, and Undo and Redo move the same pictures', async () => {
  const hash = 'a'.repeat(64);
  const original = { id: 'v1', tileDocumentId: 'import-a', savedAt: 2, estimatedBytes: 1, revisionAtSave: 0, fidelity: 'editable' as const, title: 'Old name', sourceByteHash: hash };
  const project = await saveProject({ id: 'back', name: 'Back', createdAt: 7, updatedAt: 7, documents: [
    { ...photo('a'), title: 'New name', revisionAtAdd: 4, versions: [original] }, { ...photo('b'), sourceByteHash: hash }, photo('c'),
  ] });
  useLibraryStore.setState({ hydrated: true, projects: [project] });
  const say = vi.fn();
  const state = async () => (await loadProjectStrict('back'))!.documents.map(({ title, source, versions }) =>
    [title, source.kind === 'snapshot' && source.tileDocumentId, versions?.map(version => version.tileDocumentId)]);
  const before = await state();
  const after = [['New name', 'import-a', ['tile-a']], ...before.slice(1)];
  await photosBackToOriginal(project, project.documents, () => true, say);
  expect(await state()).toEqual(after);
  // The photo without a kept original is named, not guessed at.
  expect(say.mock.calls[0]![3]).toEqual([{ layerName: 'c', message: expect.any(String) }]);
  const change = newestProjectChange('back', 7)!;
  await undoProjectGridChange(change);
  expect(await state()).toEqual(before);
  await redoProjectGridChange(change);
  expect(await state()).toEqual(after);
});

it('puts a photo back as it was before Make Shop-Ready, keeping what was marked since, and never one saved again', () => {
  const before = { ...photo('a'), sourceByteHash: 'first', thumbnail: 'old' };
  const made: LibraryDocumentRef = { ...photo('a'), width: 9, height: 9, layerCount: 3, thumbnail: 'new', rating: 4, source: { kind: 'snapshot', tileDocumentId: 'made' },
    versions: [{ id: 'v', tileDocumentId: 'tile-a', savedAt: 2, estimatedBytes: 1, revisionAtSave: 1 }] };
  const kept = { before, tileDocumentId: 'made' };
  expect(photoPutBack(made, kept)).toEqual({ ...before, rating: 4 });
  expect(photoPutBack({ ...made, source: { kind: 'snapshot', tileDocumentId: 'later' } }, kept)).toBeNull();
  expect(photoPutBack({ ...made, versions: [] }, kept)).toBeNull();
});
