import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { keepProjectMethodResults, undoProjectMethodResult } from './projectMethodKeep';
import { lookWithBackground, tenPhotoKeepProject } from './projectMethodKeepTestFixtures';

// What deleting a saved look version by hand does to photos made with it. These pin today's behaviour; the Looks
// dialog's delete sentence (LOOK_VERSION_FACTS in look-versions/lookVersionCopy.ts) must say what they show.

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

async function flow() {
  return import('@/ui/projects/project-methods-lazy/projectMethodFlow');
}

async function projectWithTwoVersions() {
  const { saveProvenProjectMethod } = await flow();
  const s = await tenPhotoKeepProject(saveProvenProjectMethod);
  const v1 = await sampleTestVersion();
  await s.save(v1);
  const v2 = await lookWithBackground(v1, '#808080');
  await s.save(v2);
  return { s, v1, v2 };
}

async function savedVersions(projectId: string) {
  const { readSavedProjectMethods } = await flow();
  return (await readSavedProjectMethods(projectId))?.methods[0]?.versions.map(entry => entry.version.version) ?? [];
}

it('(a) Undo still restores a photo kept with a version that was then deleted by hand', async () => {
  const { s, v2 } = await projectWithTwoVersions();
  const ordinals = await s.run('run', v2, [0, 1]);
  const before = structuredClone(s.project.documents[0]!);
  expect(await keepProjectMethodResults('run', [ordinals[0]!], s.ports)).toEqual(['kept']);
  expect(s.project.documents[0]!.versions).toHaveLength(1);
  const { deleteProjectMethodVersion } = await flow();
  expect(await deleteProjectMethodVersion(s.project.id, v2)).toBe(true);
  expect(await savedVersions(s.project.id)).toEqual([1]);

  expect(await undoProjectMethodResult('run', ordinals[0]!, s.ports)).toBe('undone');
  expect(s.project.documents[0]).toEqual(before);
  expect((await s.database.loadItemWithJob('run', ordinals[0]!)).item?.methodKeep?.state).toBe('undone');
});

it('(a) Undo still restores a photo kept with the only version of a look, after that version was deleted', async () => {
  const { saveProvenProjectMethod, deleteProjectMethodVersion } = await flow();
  const s = await tenPhotoKeepProject(saveProvenProjectMethod);
  const v1 = await sampleTestVersion();
  await s.save(v1);
  const ordinals = await s.run('run', v1, [0]);
  const before = structuredClone(s.project.documents[0]!);
  expect(await keepProjectMethodResults('run', ordinals, s.ports)).toEqual(['kept']);
  expect(await deleteProjectMethodVersion(s.project.id, v1)).toBe(true);
  expect(await savedVersions(s.project.id)).toEqual([]);
  expect(await undoProjectMethodResult('run', ordinals[0]!, s.ports)).toBe('undone');
  expect(s.project.documents[0]).toEqual(before);
});

it('(b) drafts made with a deleted version can still be kept while only an older version is saved', async () => {
  const { s, v2 } = await projectWithTwoVersions();
  const ordinals = await s.run('run', v2, [0, 1]);
  const { deleteProjectMethodVersion } = await flow();
  expect(await deleteProjectMethodVersion(s.project.id, v2)).toBe(true);
  expect(await savedVersions(s.project.id)).toEqual([1]);
  expect(await keepProjectMethodResults('run', ordinals, s.ports, undefined, 'ready-only')).toEqual(['kept', 'kept']);
  expect(s.commands()).toBe(2);
});

it('(b) drafts made with a deleted version are refused as before when a newer version with other content is saved', async () => {
  const { s, v2 } = await projectWithTwoVersions();
  const ordinals = await s.run('run', v2, [0, 1]);
  const v3 = await lookWithBackground(v2, '#404040');
  expect(v3.version).toBe(3);
  await s.save(v3);
  // Before the delete the newer version already refuses them.
  expect(await keepProjectMethodResults('run', [ordinals[0]!], s.ports, undefined, 'ready-only')).toEqual(['stale-look']);
  const { deleteProjectMethodVersion } = await flow();
  expect(await deleteProjectMethodVersion(s.project.id, v2)).toBe(true);
  expect(await savedVersions(s.project.id)).toEqual([1, 3]);
  expect(await keepProjectMethodResults('run', ordinals, s.ports, undefined, 'ready-only')).toEqual(['stale-look', 'stale-look']);
  expect(s.publication.publish).not.toHaveBeenCalled();
});

it('(c) Keep Again of a photo kept with a version, undone, and then that version deleted', async () => {
  const { s, v2 } = await projectWithTwoVersions();
  const ordinals = await s.run('run', v2, [0]);
  expect(await keepProjectMethodResults('run', ordinals, s.ports)).toEqual(['kept']);
  expect(await undoProjectMethodResult('run', ordinals[0]!, s.ports)).toBe('undone');
  const { deleteProjectMethodVersion } = await flow();
  expect(await deleteProjectMethodVersion(s.project.id, v2)).toBe(true);
  expect(await keepProjectMethodResults('run', ordinals, s.ports)).toEqual(['kept']);
  expect(s.project.documents[0]!.versions).toHaveLength(1);
});

it('(d) deleting a whole look leaves kept photos, their Undo and the drafts of every version', async () => {
  const { s, v1, v2 } = await projectWithTwoVersions();
  const older = await s.run('older', v1, [0]);
  const newer = await s.run('newer', v2, [1, 2]);
  const before = structuredClone(s.project.documents[1]!);
  expect(await keepProjectMethodResults('newer', [newer[0]!], s.ports)).toEqual(['kept']);
  const kept = structuredClone(s.project.documents[1]!);
  const runs = await s.database.list();
  const { deleteSavedLook } = await import('@/ui/projects/look-versions/deleteSavedLook');
  expect(await deleteSavedLook(s.project.id, [v2, v1])).toBe(true);
  expect(await savedVersions(s.project.id)).toEqual([]);
  // Nothing but the look's own rows went: the kept photo and both runs are as they were.
  expect(s.project.documents[1]).toEqual(kept);
  expect(await s.database.list()).toEqual(runs);
  expect(await keepProjectMethodResults('newer', [newer[1]!], s.ports, undefined, 'ready-only')).toEqual(['kept']);
  expect(await keepProjectMethodResults('older', older, s.ports, undefined, 'ready-only')).toEqual(['kept']);
  expect(await undoProjectMethodResult('newer', newer[0]!, s.ports)).toBe('undone');
  expect(s.project.documents[1]).toEqual(before);
});

it('(d) deletes only the look asked about, and keeps a version saved after the question', async () => {
  const { s, v1, v2 } = await projectWithTwoVersions();
  const { deleteSavedLook } = await import('@/ui/projects/look-versions/deleteSavedLook');
  expect(await deleteSavedLook(s.project.id, [v1])).toBe(true);
  expect(await savedVersions(s.project.id)).toEqual([2]);
  // Already gone is not a failure.
  expect(await deleteSavedLook(s.project.id, [v1])).toBe(true);
  expect(await deleteSavedLook('another-project', [v2])).toBe(false);
  expect(await savedVersions(s.project.id)).toEqual([2]);
});

it('(d) two tabs deleting one look at once both finish, and a save made for it is refused afterwards', async () => {
  const { s, v1, v2 } = await projectWithTwoVersions();
  const { deleteSavedLook } = await import('@/ui/projects/look-versions/deleteSavedLook');
  expect(await Promise.all([deleteSavedLook(s.project.id, [v1, v2]), deleteSavedLook(s.project.id, [v1, v2])])).toEqual([true, true]);
  expect(await savedVersions(s.project.id)).toEqual([]);
  // A tab that still has the look open saves its next version: it must not bring the look back.
  await expect(s.save(await lookWithBackground(v2, '#404040'))).rejects.toThrow();
  expect(await savedVersions(s.project.id)).toEqual([]);
  const { savedLookDeleted } = await import('@/ui/projects/project-methods-lazy/projectMethodSavedLooks');
  expect(await savedLookDeleted(s.project.id, v1.methodId)).toBe(true);
});

it('(e) the delete question counts photos of versions deleted earlier, and only photos and drafts as they are now', async () => {
  const { s, v1, v2 } = await projectWithTwoVersions();
  const { readWholeLookUse } = await import('@/ui/projects/look-versions/wholeLookUse');
  const read = (project = s.project, database: Parameters<typeof readWholeLookUse>[2] = s.database) => readWholeLookUse(project, v1.methodId, database);
  expect(await read()).toEqual({ kept: 0, drafts: 0, running: false });
  const older = await s.run('older', v1, [0, 1, 2]);
  expect(await keepProjectMethodResults('older', [older[0]!, older[1]!], s.ports, undefined, 'ready-only')).toEqual(['stale-look', 'stale-look']);
  const { deleteProjectMethodVersion } = await flow();
  expect(await deleteProjectMethodVersion(s.project.id, v2)).toBe(true);
  expect(await keepProjectMethodResults('older', [older[0]!, older[1]!], s.ports)).toEqual(['kept', 'kept']);
  await s.save(await lookWithBackground(v1, '#404040'));
  expect(await deleteProjectMethodVersion(s.project.id, v1)).toBe(true);
  // Only the new version is saved; the two kept photos and the draft were still made with this look.
  expect(await read()).toEqual({ kept: 2, drafts: 1, running: false });
  // A kept photo since removed from the project is not one of its photos.
  expect(await read({ ...s.project, documents: s.project.documents.slice(1) })).toEqual({ kept: 1, drafts: 1, running: false });
  // The draft's photo was edited since: Keep refuses the draft, so the question does not promise it.
  const edited = s.project.documents.map((ref, index) => index === 2 ? { ...ref, source: { kind: 'snapshot' as const, tileDocumentId: 'edited', fidelity: 'editable' as const } } : ref);
  expect(await read({ ...s.project, documents: edited })).toEqual({ kept: 2, drafts: 0, running: false });
  const { jobs } = await s.database.list();
  const listItems = (id: string) => s.database.listItems(id);
  const unfinished = jobs.map(job => ({ ...job, status: 'running' })) as unknown as typeof jobs;
  expect(await read(s.project, { list: async () => ({ jobs: unfinished, corruptCount: 0 }), listItems }))
    .toEqual({ kept: 0, drafts: 0, running: true });
  // Unreadable is never "a run is using it": nobody could wait for that to finish.
  expect(await read(s.project, { list: async () => ({ jobs, corruptCount: 1 }), listItems })).toBeNull();
  expect(await read(s.project, { list: async () => ({ jobs, corruptCount: 0 }), listItems: async () => ({ items: [], corruptCount: 1 }) })).toBeNull();
});
