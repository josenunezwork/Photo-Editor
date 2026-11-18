import { expect, it } from 'vitest';
import { keepProjectMethodResults, undoProjectMethodResult } from './projectMethodKeep';
import { readProjectKeptLooks, readProjectMethodCoverage, readProjectMethodKeptPhotoIds, readProjectPhotoLookStates } from './projectMethodCoverage';
import { methodJobTestSetup } from './projectMethodTestFixtures';

it('counts distinct current photos per saved look using the run and Keep ledgers', async () => {
  const { project, database, coordinator, version, publication, sources } = await methodJobTestSetup();
  const [kept, prepared, failed] = project.documents;
  // The last target reaches the runner and needs a check. It has already been tried.
  publication.readSource.mockImplementation(async (_project, id) => {
    if (id === failed!.id) throw new Error('Unavailable');
    return sources.find(source => source.identity === id)!;
  });
  const read = () => readProjectMethodCoverage(project, [version.methodId, 'another-look'], database);
  expect((await read()).get(version.methodId)).toMatchObject({ kept: 0, prepared: 0, newPhotoIds: [] });
  await coordinator.runNext();
  expect(await keepProjectMethodResults('method-job', [0], { database, ...publication })).toEqual(['kept']);
  project.documents.push({ ...kept!, id: 'new-import' }, { ...kept!, id: 'placeholder', source: { kind: 'placeholder', reason: 'remote-pending' } });
  expect((await read()).get(version.methodId)).toEqual({ kept: 1, prepared: 1, total: 4, newPhotoIds: ['new-import'] });
  expect(await readProjectMethodKeptPhotoIds(project, version.methodId, database)).toEqual([kept!.id]);
  expect(await readProjectMethodKeptPhotoIds(project, 'another-look', database)).toEqual([]);
  expect(await readProjectPhotoLookStates(project, database)).toEqual(new Map([
    [kept!.id, 'kept'],
    [prepared!.id, 'ready'],
    [failed!.id, 'needs-check'],
  ]));
  const readKept = () => readProjectKeptLooks(project, database, new AbortController().signal);
  expect(await readKept()).toEqual(new Map([[kept!.id, [JSON.stringify([version.methodId, String(version.version)])]]]));
  expect((await read()).get('another-look')?.newPhotoIds).toEqual([kept!.id, prepared!.id, failed!.id, 'new-import']);
  expect(await undoProjectMethodResult('method-job', 0, { database, ...publication })).toBe('undone');
  expect(await readProjectPhotoLookStates(project, database)).toEqual(new Map([
    [prepared!.id, 'ready'],
    [failed!.id, 'needs-check'],
  ]));
  expect(await readKept()).toEqual(new Map());
  expect((await read()).get(version.methodId)).toMatchObject({ kept: 0, prepared: 1, newPhotoIds: ['new-import'] });
  expect((await readProjectMethodCoverage({ ...project, createdAt: 2 }, [version.methodId], database)).get(version.methodId))
    .toMatchObject({ kept: 0, prepared: 0, newPhotoIds: [kept!.id, prepared!.id, failed!.id, 'new-import'] });
});
