// Random mixes of every kind of project change, each taken back one step at a time against real storage.
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { saveProjectProductListMatches } from '@/lib/library/organization-lazy/productListMatch';
import { renameProjectPhotos } from '@/lib/library/projectPhotoNames';
import { undoneProject, type ProjectChange } from '@/lib/library/projectChangeUndo';
import { captureTriageFlagChange } from '@/lib/library/projectTriageFlags';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { newestProjectChange, recordProjectChange } from '@/state/projectChangeOrder';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { clearSelectedProductDetails } from './organization-lazy/ProjectProductListDialog';
import { captureProjectDocumentTargets } from './projectDocumentBatch';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import { projectUndoMessage, undoProjectGridChange } from './projectGridUndo';
import { flagProjectTriage } from './projectTriageReview';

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
      if ((await renameProjectPhotos(request)).status === 'changed') recordProjectChange({ ...request, field: 'title' });
    },
    async ids => recordProjectChange((await saveProjectProductListMatches(id, seed, ids.map(photoId => ({ photoId, product: { sku: `S${random(4)}` } })))).receipt),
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
