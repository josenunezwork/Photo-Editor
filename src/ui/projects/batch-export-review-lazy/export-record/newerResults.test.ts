import { expect, it } from 'vitest';

import { sampleTestProof } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { readProjectPhotoLooks } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { keepProjectMethodResults, undoProjectMethodResult } from '@/lib/automation/project/jobs/projectMethodKeep';
import { createProjectMethodSubmission } from '@/lib/automation/project/jobs/projectMethodPlan';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';

import { exportGap } from './exportGap';
import { readPhotosWithNewerResult } from './newerResults';

it('names a kept photo that goes out with its earlier look until the newer result is kept', async () => {
  const { project, database, coordinator, version, publication, sources } = await methodJobTestSetup();
  await coordinator.runNext();
  await keepProjectMethodResults('method-job', [0, 1], { database, ...publication });
  // Photo 2 has a waiting result and was never kept: it is not finished, which the window says already.
  expect(await readPhotosWithNewerResult(project, database)).toEqual(new Set());

  const [again, alsoAgain] = project.documents;
  const changed = { ...version, methodId: 'light-gray' };
  await database.submit(await createProjectMethodSubmission({ id: 'again', dedupeKey: 'again', project, version: changed,
    proof: (await sampleTestProof(changed)).proof,
    targets: await Promise.all([again!, alsoAgain!].map(async (photo, index) =>
      ({ documentRefId: photo.id, source: (await methodSampleWitness(photo.id, sources[index]!))! }))) }));
  await coordinator.runNext();
  const newerResultIds = await readPhotosWithNewerResult(project, database);
  const { states } = await readProjectPhotoLooks(project, database);
  const included = project.documents.slice(0, 2);
  expect(exportGap({ universe: project.documents, included, lookStates: states, newerResultIds, lookStatusReady: true }))
    .toMatchObject({ unfinishedInExport: [], earlierLookInExport: [again, alsoAgain].map(photo => ({ id: photo!.id, title: photo!.title })) });

  await keepProjectMethodResults('again', [0], { database, ...publication });
  expect(await readPhotosWithNewerResult(project, database)).toEqual(new Set([alsoAgain!.id]));
  // Going back to the earlier look as a whole is an answer: the rest of that run no longer waits.
  expect(await undoProjectMethodResult('again', 0, { database, ...publication })).toBe('undone');
  expect(await readPhotosWithNewerResult(project, database)).toEqual(new Set());
});
