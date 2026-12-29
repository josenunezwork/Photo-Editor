// Random mixes of every kind of project change, each taken back one step at a time against real storage.
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProjectStrict, loadTileMaintenanceRecords, mutateProject, removeProjectDocumentsWithTileIntegrity, saveProject } from '@/lib/library/libraryDb';
import { releaseTakenOutPhotos } from '@/lib/library/projectDocuments';
import { projectPhotoLockKey, syncOpenProjectPhotoLocks } from '@/lib/library/projectPhotoOpenLock';
import { saveProjectProductListMatches } from '@/lib/library/organization-lazy/productListMatch';
import { renameProjectPhotos } from '@/lib/library/projectPhotoNames';
import { undoneProject, type ProjectChange } from '@/lib/library/projectChangeUndo';
import { PHOTO_TRIAGE_COPY } from '@/lib/library/projectPhotoTriage';
import { captureTriageFlagChange } from '@/lib/library/projectTriageFlags';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectChanges, newestLibraryChange, newestProjectChange, newestTakenBackChange, recordedWrite, recordNewest } from '@/state/projectUndoStack';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { clearSelectedProductDetails } from './organization-lazy/ProjectProductListDialog';
import { captureProjectDocumentTargets } from './projectDocumentBatch';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import { takeBackInLibrary } from './ProjectLifecycleArea';
import { photosBackToOriginal } from './photosBackToOriginal';
import { projectUndoMessage, redoProjectGridChange, undoProjectGridChange } from './projectGridUndo';
import { flagProjectTriage } from './projectTriageActions';
import { photoPutBack } from './shop-ready-lazy/projectShopReadyRun';

// A version comes back only while its stored picture can be read; these photos name pictures nobody stored.
vi.mock('@/lib/library/projectDocuments', async original => ({ ...await original<typeof import('@/lib/library/projectDocuments')>(),
  loadProjectDocumentFittedComposite: async () => ({ pixels: { width: 2, height: 1, data: new Uint8Array(8) }, width: 2, height: 1 }) }));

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
      await recordedWrite(id, step => renameProjectPhotos(request, step), written => written.status === 'changed' ? { ...request, field: 'title' as const } : null);
    },
    ids => recordedWrite(id, step => saveProjectProductListMatches(id, seed, ids.map(photoId => ({ photoId, product: { sku: `S${random(4)}` } })), step), written => written.receipt),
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

describe('whatever is done after a rating, Undo takes it back or says why, and never takes the rating', () => {
  const store = () => useLibraryStore.getState();
  type Kind = [name: string, change: (id: string) => Promise<unknown>, cannot?: keyof typeof COPY.cannotUndo];
  const kinds: Kind[] = [
    ['name', id => store().renameProject(id, 'New name')],
    ['notes, saved twice while typing', async id => { await store().setProjectNotes(id, 'Warm'); await store().setProjectNotes(id, 'Warm light'); }],
    ['color', id => store().setProjectColor(id, 'green')],
    ['archive', id => store().archiveProject(id, true)],
    ['delete', id => store().deleteProject(id)],
    ['an import in two parts', async id => { await store().addDocumentsToProject(id, [added('x'), added('y')]); await store().addDocumentToProject(id, added('z')); }],
    ['brief', id => store().setProjectBrief(id, { objective: 'Plain ground', keep: [], avoid: [], successChecks: [] }), 'brief'],
    ['one more line in the brief', id => store().appendProjectBriefInstruction(id, 'keep', 'The shadow'), 'brief'],
    ['decision', id => store().appendProjectDecision(id, { verdict: 'kept', note: 'Good' }), 'decision'],
    ['a saved version', id => store().pushDocumentVersion(id, 'b', { tileDocumentId: 'edited-b', estimatedBytes: 1, revision: 2 }), 'version'],
    ['a removed photo', id => store().removeDocumentFromProject(id, 'b'), 'removal'],
  ];
  const added = (id: string): LibraryDocumentRef => ({ ...photo(id), addedAt: 77 });
  const start = async (id: string) => {
    const project = await saveProject({ id, name: 'Trial', createdAt: 5, updatedAt: 5, documents: IDS.map(photo) });
    useLibraryStore.setState({ hydrated: true, projects: [project] });
    clearProjectChanges();
    await store().setDocumentRating(id, 'a', 4);
    const { updatedAt: _at, ...rated } = (await loadProjectStrict(id))!;
    return rated;
  };
  const now = async (id: string) => { const { updatedAt: _at, ...rest } = (await loadProjectStrict(id))!; return rest; };

  it.each(kinds)('%s', async (name, change, cannot) => {
    const id = `kind-${name}`;
    const rated = await start(id);
    await change(id);
    const changed = await now(id);
    expect(changed).not.toEqual(rated);
    const said = await undoProjectGridChange(newestProjectChange(id, 5)!);
    if (cannot) {
      expect(said).toBe(COPY.cannotUndoThen(COPY.cannotUndo[cannot], 'Rating'));
      expect(await now(id)).toEqual(changed);
    } else expect(await now(id)).toEqual(rated);
    expect((await now(id)).documents[0]!.rating).toBe(4);
    expect(newestProjectChange(id, 5)?.field).toBe('rating');
  });

  it('leaves an added photo that was worked on since, and brings back one taken out', async () => {
    await start('adds');
    await store().addDocumentsToProject('adds', [added('x'), added('y')]);
    const step = newestProjectChange('adds', 5)!;
    await store().pushDocumentVersion('adds', 'x', { tileDocumentId: 'edited-x', estimatedBytes: 1, revision: 2 });
    const ids = async () => (await now('adds')).documents.map(ref => ref.id);
    await undoProjectGridChange(newestProjectChange('adds', 5)!);
    expect(await ids()).toEqual([...IDS, 'x', 'y']);
    await undoProjectGridChange(step);
    expect(await ids()).toEqual([...IDS, 'x']);

    clearProjectChanges();
    await store().addDocumentToProject('adds', added('w'));
    const before = await now('adds');
    await undoProjectGridChange(newestProjectChange('adds', 5)!);
    expect(await ids()).toEqual([...IDS, 'x']);
    await redoProjectGridChange(newestTakenBackChange('adds', 5)!);
    expect(await now('adds')).toEqual(before);
  });

  it('in the Library takes the project changed last, and a color set back by hand is no second step', async () => {
    await start('one');
    const two = await store().createProject('Two');
    await store().archiveProject(two.id, true);
    await store().renameProject('one', 'One B');
    await store().setProjectColor('one', 'red');
    await store().setProjectColor('one', null);
    expect(newestLibraryChange()).toMatchObject({ projectId: 'one', field: 'name' });
    await undoProjectGridChange(newestLibraryChange()!, true);
    expect((await now('one')).name).toBe('Trial');
    await undoProjectGridChange(newestLibraryChange()!, true);
    expect((await now(two.id)).archivedAt).toBeUndefined();
    expect(newestLibraryChange()?.cannot).toBe('created');
  });

  it('in the Library takes out photos dropped on a project, but counts those of a project just made as its making', async () => {
    await start('one');
    await store().addDocumentsToProject('one', [added('x')]);
    await undoProjectGridChange(newestLibraryChange()!, true);
    expect((await now('one')).documents).toHaveLength(IDS.length);
    const back = await store().createProject('Brought back');
    await store().setProjectNotes(back.id, 'From the backup');
    await store().addDocumentToProject(back.id, added('y'));
    await store().addDocumentToProject(back.id, { ...added('z'), addedAt: 99 });
    expect(await undoProjectGridChange(newestLibraryChange()!, true)).toBe(COPY.cannotUndo.created);
    expect((await now(back.id)).documents).toHaveLength(2);
  });
});

describe('photos added to a project', () => {
  const store = () => useLibraryStore.getState();
  const added = (id: string, addedAt: number): LibraryDocumentRef => ({ ...photo(id), addedAt });
  const start = async (id: string, documents = [photo('a')]) => {
    const project = await saveProject({ id, name: id, createdAt: 5, updatedAt: 5, documents });
    useLibraryStore.setState({ hydrated: true, projects: [...store().projects.filter(entry => entry.id !== id), project] });
    clearProjectChanges();
  };
  const ids = async (id: string) => (await loadProjectStrict(id))!.documents.map(ref => ref.id).join();
  const undo = (id: string) => undoProjectGridChange(newestProjectChange(id, 5)!);
  const redo = (id: string) => redoProjectGridChange(newestTakenBackChange(id, 5)!);

  it('come back in their order after several Undos, hours later, and also when there are very many', async () => {
    await start('redo');
    await store().addDocumentsToProject('redo', Array.from({ length: 501 }, (_, index) => added(`m${index}`, 10)));
    await store().addDocumentsToProject('redo', [added('late', 20)]);
    const whole = await ids('redo');
    await undo('redo');
    await undo('redo');
    expect(await ids('redo')).toBe('a');
    const tiles = (await loadTileMaintenanceRecords()).map(record => record.notBefore);
    expect(tiles).toHaveLength(502);
    expect(Math.min(...tiles)).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 3_600_000);
    await redo('redo');
    await redo('redo');
    now.mockRestore();
    expect(await ids('redo')).toBe(whole);
    await undo('redo');
    expect(await ids('redo')).not.toContain('late');
  });

  it('are one step where the import began, and Redo brings back the part Undo took out', async () => {
    await start('parts');
    await store().addDocumentsToProject('parts', [added('x', 10), added('y', 10)]);
    await store().setDocumentRating('parts', 'x', 4);
    await store().addDocumentsToProject('parts', [added('z', 10)]);
    expect(newestProjectChange('parts', 5)?.field).toBe('rating');
    clearProjectChanges();
    await store().addDocumentsToProject('parts', [added('w', 20), added('shot', 20)]);
    await mutateProject('parts', project => ({ ...project, documents: project.documents.map(ref => ref.id === 'shot' ? { ...ref, shot: 'front' } : ref) }), 'not-the-person');
    await undo('parts');
    expect(await ids('parts')).toBe('a,x,y,z,shot');
    await redo('parts');
    expect(await ids('parts')).toBe('a,x,y,z,shot,w');
  });

  const waiting = async () => (await loadTileMaintenanceRecords()).length;

  it('keep their pixels while Redo can bring them back, and give the room back when it no longer can', async () => {
    await start('room');
    await store().addDocumentsToProject('room', [added('x', 10), added('y', 10)]);
    await undo('room');
    expect(await waiting()).toBe(2);
    await redo('room');
    await undo('room');
    expect(await waiting()).toBe(2);
    await store().setDocumentRating('room', 'a', 5);
    await vi.waitFor(async () => expect(await waiting()).toBe(0));
  });

  it('come back all or not at all once another window has freed some, and it is said', async () => {
    await start('late');
    await store().addDocumentsToProject('late', [added('x', 10), added('y', 10)]);
    await undo('late');
    expect(await releaseTakenOutPhotos(new Set(['tile-x']))).toBe(1);
    expect(await redo('late')).toContain('Too late');
    expect(await ids('late')).toBe('a');
  });

  it('take their pixels along when the project is deleted for good, whichever window took them out', async () => {
    await start('trash', [photo('a'), photo('x')]);
    await removeProjectDocumentsWithTileIntegrity('trash', ['x'], 6, Date.now(), undefined, 86_400_000);
    expect(await waiting()).toBe(1);
    await store().deleteProject('trash');
    await store().permanentlyDeleteProject('trash');
    expect(await waiting()).toBe(0);
  });

  it('stay while one of them is open in the editor, whose work may not be saved', async () => {
    await start('open');
    await store().addDocumentsToProject('open', [added('x', 10), added('y', 10)]);
    syncOpenProjectPhotoLocks(new Set([projectPhotoLockKey('open', 'x')]));
    expect(await undo('open')).toContain('open in the editor');
    expect(await ids('open')).toBe('a,x,y');
    syncOpenProjectPhotoLocks(new Set());
    await undo('open');
    expect(await ids('open')).toBe('a');
  });

  it('are nobody’s step when they came by themselves', async () => {
    await start('watched');
    await store().setDocumentRating('watched', 'a', 5);
    await store().addDocumentToProject('watched', added('new', 10), 'not-the-person');
    await undo('watched');
    expect(await ids('watched')).toBe('a,new');
    expect((await loadProjectStrict('watched'))!.documents[0]!.rating).toBeUndefined();
  });

  it('a set archived together still goes back when one of its projects was brought back by hand', async () => {
    const at: Record<string, number> = {};
    for (const id of ['q1', 'q2']) { await start(id); at[id] = (await store().archiveProject(id, true) as { project: { archivedAt: number } }).project.archivedAt; }
    clearProjectChanges();
    const step = (id: string): ProjectChange => ({ projectId: id, createdAt: 5, field: 'archivedAt', changes: [{ id, before: null, after: at[id]! }] });
    const set = recordNewest({ ...step('q1'), kept: { redo: () => null, undo: async () => {
      const back = (await Promise.all(['q1', 'q2'].map(id => store().undoProjectChange(step(id))))).reduce((sum, { restored }) => sum + restored, 0);
      return { status: 'done', restored: back, changedSince: 2 - back, missing: 0 };
    } } });
    await store().archiveProject('q1', false);
    expect(await takeBackInLibrary(set)).not.toBeNull();
    expect((await loadProjectStrict('q2'))!.archivedAt).toBeUndefined();
  });
});
