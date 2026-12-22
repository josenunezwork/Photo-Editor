import { describe, expect, it } from 'vitest';
import { readProjectPhotoLookStates } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { projectMethodFixHead, resolveFixedLookStates, validFixedPhotoIds } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { keepProjectMethodResults } from '@/lib/automation/project/jobs/projectMethodKeep';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { catalogueStatusCounts } from '@/ui/projects/catalogue-flow/catalogueStage';
import { loadFixes } from '@/ui/projects/projectMethodFixes';
import { recordFix } from '@/ui/projects/projectMethodFixRecords';
import { undoAskSetHeldFix, readAskSetHeldRun, recordAskSetHeldFix } from './askSetHeldFix';

function memoryStorage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}

/** What a set-review Keep leaves on the photo: a new head with the run's head on the version shelf. */
function keepNewVersion(ref: LibraryDocumentRef, head: string): void {
  const previous = ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : 'none';
  ref.versions = [...(ref.versions ?? []), { id: `${head}-version`, tileDocumentId: previous, savedAt: 50, estimatedBytes: 8, revisionAtSave: 1 }];
  ref.source = { kind: 'snapshot', tileDocumentId: head, fidelity: 'editable' };
}

describe('a held photo kept from Ask\'s set review', () => {
  it('is recorded as fixed with Ask, counts as kept on the status line, and its Undo clears the record', async () => {
    const { project, database, coordinator, publication, sources } = await methodJobTestSetup();
    const [kept, prepared, held] = project.documents as [LibraryDocumentRef, LibraryDocumentRef, LibraryDocumentRef];
    publication.readSource.mockImplementation(async (_project, id) => {
      if (id === held.id) throw new Error('Unavailable');
      return sources.find(source => source.identity === id)!;
    });
    await coordinator.runNext();
    expect(await keepProjectMethodResults('method-job', [0], { database, ...publication })).toEqual(['kept']);

    // Only the photo the run holds for the person has a held run; ready and kept photos have none.
    const run = await readAskSetHeldRun(project, held.id, database);
    expect(run).toEqual({ jobId: 'method-job', ordinal: 2, recordedHead: projectMethodFixHead(held) });
    expect(await readAskSetHeldRun(project, prepared.id, database)).toBeNull();
    expect(await readAskSetHeldRun(project, kept.id, database)).toBeNull();

    const storage = memoryStorage();
    const counts = () => {
      const loaded = loadFixes(project, storage);
      const fixes = loaded.ok ? loaded.fixes : [];
      return readProjectPhotoLookStates(project, database).then(states => catalogueStatusCounts({
        photoIds: project.documents.map(ref => ref.id),
        resolvedStates: resolveFixedLookStates(states, validFixedPhotoIds(project.documents, fixes)),
        fixKinds: new Map(fixes.map(fix => [fix.documentRefId, fix.kind])),
      }));
    };
    keepNewVersion(held, 'kept-from-set');
    // Before the record the kept version alone counts for nothing: "nothing in the project has changed yet".
    expect((await counts()).kept).toBe(1);
    const fix = recordAskSetHeldFix(project, run!, held, storage, 100);
    expect(fix).toEqual({ projectId: project.id, projectCreatedAt: project.createdAt, jobId: 'method-job', ordinal: 2, decidedAt: 100, replaced: null });
    expect(loadFixes(project, storage)).toMatchObject({ ok: true, fixes: [{ documentRefId: held.id, kind: 'ask' }] });
    expect((await counts()).kept).toBe(2);

    expect(undoAskSetHeldFix(fix!, storage)).toBe(true);
    expect(loadFixes(project, storage)).toEqual({ ok: true, fixes: [] });
    expect((await counts()).kept).toBe(1);
  });

  it('Undo of a Keep that replaced Leave Out leaves the photo left out again when its head returns exactly', async () => {
    const { project, database, coordinator, publication, sources } = await methodJobTestSetup();
    const held = project.documents[2] as LibraryDocumentRef;
    publication.readSource.mockImplementation(async (_project, id) => {
      if (id === held.id) throw new Error('Unavailable');
      return sources.find(source => source.identity === id)!;
    });
    await coordinator.runNext();
    const run = (await readAskSetHeldRun(project, held.id, database))!;
    const storage = memoryStorage();
    const leftOutIds = () => {
      const loaded = loadFixes(project, storage);
      return [...validFixedPhotoIds(project.documents, loaded.ok ? loaded.fixes : [], ['left-out'])];
    };
    expect(recordFix(project, { jobId: run.jobId, ordinal: run.ordinal, kind: 'left-out', recordedHead: run.recordedHead }, held, storage, 60)).toBe(true);
    const decided = loadFixes(project, storage);
    expect(leftOutIds()).toEqual([held.id]);
    // The fix menu's decision does not move the head, so the run still holds the photo and Ask may keep a result for it.
    expect(await readAskSetHeldRun(project, held.id, database)).toEqual(run);

    const before = { source: held.source, versions: held.versions };
    keepNewVersion(held, 'kept-from-set');
    const fix = recordAskSetHeldFix(project, run, held, storage, 100)!;
    expect(fix.replaced).toEqual(decided.ok && decided.fixes[0]);
    expect(leftOutIds()).toEqual([]);

    // At the version limit Undo returns the photo to the very head it had (no version is added).
    held.source = before.source;
    held.versions = before.versions;
    expect(undoAskSetHeldFix(fix, storage)).toBe(true);
    expect(loadFixes(project, storage)).toEqual(decided);
    expect(leftOutIds()).toEqual([held.id]);
  });
});
