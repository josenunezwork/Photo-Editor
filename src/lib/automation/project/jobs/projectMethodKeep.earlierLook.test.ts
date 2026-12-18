import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestSources, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { editMethodVersion } from '@/lib/automation/generalImage/methodVersionModel';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { saveProject } from '@/lib/library/libraryDb';
import { AutomationJobsDatabase } from './database';
import { AutomationJobCoordinator } from './coordinator';
import { createProjectMethodSubmission } from './projectMethodPlan';
import { keepProjectMethodResults, undoProjectMethodResult, type PreparedProjectMethodKeep, type ProjectMethodKeepPorts,
  type ProjectMethodPublicationRequest, type ProjectMethodStaleLookReason, type ProjectMethodUndoRequest } from './projectMethodKeep';

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

/** Ten photos in one project; each job is one run of one saved version over the photos it names. */
async function tenPhotoProject() {
  const sources = await sampleTestSources(10);
  const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1, documents: sources.map((source, index) => ({
    thumbnail: null, id: source.identity, title: `Photo ${index}`, addedAt: 1, width: source.width, height: source.height, layerCount: 1,
    revisionAtAdd: 1, source: { kind: 'snapshot' as const, tileDocumentId: `head-${index}`, fidelity: 'editable' as const }, versions: [],
  })) };
  const database = new AutomationJobsDatabase({ indexedDb: new IDBFactory(), databaseName: `earlier-look-${crypto.randomUUID()}`,
    readProject: async () => project });
  const readSource = vi.fn(async (_project: LibraryProject, id: string) => sources.find(source => source.identity === id)!);
  const coordinator = new AutomationJobCoordinator({ database, ownerId: 'tab', getRuntime: () => null, getProject: async () => project,
    projectMethod: { readSource } });
  let commands = 0;
  const before = new Map<string, LibraryProject['documents'][number]>();
  const publication = {
    readSource,
    getProject: async () => project,
    publish: vi.fn(async (request: ProjectMethodPublicationRequest, start: () => Promise<boolean>) => {
      const ref = project.documents.find(row => row.id === request.target.documentRefId)!;
      if (!await start()) throw new Error('Intent refused');
      before.set(request.operationId, structuredClone(ref));
      ref.versions = [...(ref.versions ?? []), { id: request.operationId, tileDocumentId: request.target.headTileDocumentId!,
        estimatedBytes: 0, revisionAtSave: ref.revisionAtAdd ?? 0, savedAt: 2 }];
      ref.source = { kind: 'snapshot', tileDocumentId: request.operationId, fidelity: 'editable' };
      commands++;
      return { operationId: request.operationId, commandId: `command-${commands}`, versionId: request.operationId,
        headTileDocumentId: request.operationId, priorHeadTileDocumentId: request.target.headTileDocumentId!,
        documentRevision: ref.revisionAtAdd ?? 0 };
    }),
    undo: vi.fn(async (request: ProjectMethodUndoRequest, start: () => Promise<boolean>) => {
      const ref = project.documents.find(row => row.id === request.documentRefId)!;
      const prior = before.get(request.receipt.operationId);
      if (!prior || !await start()) return false;
      Object.assign(ref, prior);
      return true;
    }),
  };
  const ports: ProjectMethodKeepPorts = { database, ...publication };
  const run = async (id: string, version: GeneralImageMethodVersion, photos: readonly number[]) => {
    const { proof } = await sampleTestProof(version, 3);
    const targets = await Promise.all(photos.map(async index =>
      ({ documentRefId: sources[index]!.identity, source: (await methodSampleWitness(sources[index]!.identity, sources[index]!))! })));
    await database.submit(await createProjectMethodSubmission({ id, dedupeKey: id, project, version, proof, targets }));
    expect(await coordinator.runNext()).toMatchObject({ status: 'ran', jobId: id });
    expect((await database.listItems(id)).items.map(item => item.status)).toEqual(photos.map(() => 'succeeded'));
    return photos.map((_, ordinal) => ordinal);
  };
  /** Saves a version into this device's library, so Keep reads it the way the product does. */
  const save = async (version: GeneralImageMethodVersion) => {
    const { saveProvenProjectMethod } = await import('@/ui/projects/project-methods-lazy/projectMethodFlow');
    const sample = await sampleTestProof(version);
    expect(await saveProvenProjectMethod(project.id, sample.context, sample.proof, { jobsDatabase: database })).toBe('saved');
  };
  await saveProject(project);
  return { project, database, ports, publication, run, save, commands: () => commands };
}

async function lookWithBackground(base: GeneralImageMethodVersion, background: string) {
  if (base.definition.schema !== 'general-image-method-v6') throw new Error('Expected a v6 look');
  const definition = { ...base.definition, artifact: { ...base.definition.artifact,
    targetProfile: { ...base.definition.artifact.targetProfile, background } } };
  return (await editMethodVersion(base, [base], { definition }))!;
}

it('keeps 6 drafts made with the saved look and refuses the 4 made before its background changed, writing nothing for them', async () => {
  const s = await tenPhotoProject();
  const v1 = await sampleTestVersion();
  await s.save(v1);
  const earlier = await s.run('earlier-run', v1, [0, 1, 2, 3]);
  // The person changes the background from white to grey and saves. Neither version has added parts.
  const v2 = await lookWithBackground(v1, '#808080');
  expect(v2.version).toBe(2);
  expect(v2.contentDigest).not.toBe(v1.contentDigest);
  await s.save(v2);
  const current = await s.run('current-run', v2, [4, 5, 6, 7, 8, 9]);

  const refused = await keepProjectMethodResults('earlier-run', earlier, s.ports, undefined, 'ready-only');
  const kept = await keepProjectMethodResults('current-run', current, s.ports, undefined, 'ready-only');

  expect(refused).toEqual(['stale-look', 'stale-look', 'stale-look', 'stale-look']);
  expect(kept).toEqual(Array(6).fill('kept'));
  expect(s.commands()).toBe(6);
  expect(s.publication.publish).toHaveBeenCalledTimes(6);
  expect(s.publication.publish.mock.calls.map(([request]) => request.target.documentRefId))
    .toEqual(['photo-4', 'photo-5', 'photo-6', 'photo-7', 'photo-8', 'photo-9']);
  for (const ordinal of earlier) expect((await s.database.loadItemWithJob('earlier-run', ordinal)).item?.methodKeep).toBeUndefined();
  expect(s.project.documents.map(ref => ref.versions?.length)).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
  // The drafts stay: the refused run still holds every result.
  expect((await s.database.listItems('earlier-run')).items.every(item => item.status === 'succeeded' && item.methodResult)).toBe(true);
});

it('names the changed look as the reason when one photo is kept by hand, so its refusal can say so', async () => {
  const s = await tenPhotoProject();
  const v1 = await sampleTestVersion();
  await s.save(v1);
  const ordinals = await s.run('run', v1, [0, 1]);
  await s.save(await lookWithBackground(v1, '#808080'));
  const reasons: [number, ProjectMethodStaleLookReason][] = [];
  const onStaleLook = (ordinal: number, reason: ProjectMethodStaleLookReason) => reasons.push([ordinal, reason]);
  expect(await keepProjectMethodResults('run', [ordinals[1]!], { ...s.ports, onStaleLook })).toEqual(['stale-look']);
  expect(reasons).toEqual([[1, 'look-changed']]);
  expect(s.publication.publish).not.toHaveBeenCalled();
});

it('keeps all 10 when the saved look is the version the drafts were made with', async () => {
  const s = await tenPhotoProject();
  const v1 = await sampleTestVersion();
  await s.save(v1);
  const ordinals = await s.run('run', v1, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(await keepProjectMethodResults('run', ordinals, s.ports, undefined, 'ready-only')).toEqual(Array(10).fill('kept'));
  expect(s.commands()).toBe(10);
});

it('keeps all 10 after the saved look was only renamed, including the recipe name a hand-built look copies', async () => {
  const s = await tenPhotoProject();
  const v1 = await sampleTestVersion();
  await s.save(v1);
  const ordinals = await s.run('run', v1, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  if (v1.definition.schema !== 'general-image-method-v6') throw new Error('Expected a v6 look');
  const definition = { ...v1.definition, name: 'Studio grey', artifact: { ...v1.definition.artifact,
    recipe: { ...v1.definition.artifact.recipe, name: 'Studio grey' } } };
  const renamed = (await editMethodVersion(v1, [v1], { definition }))!;
  // The saved version's digest covers its name, so a rename alone is a new version with a new digest.
  expect(renamed.version).toBe(2);
  expect(renamed.contentDigest).not.toBe(v1.contentDigest);
  await s.save(renamed);
  expect(await keepProjectMethodResults('run', ordinals, s.ports, undefined, 'ready-only')).toEqual(Array(10).fill('kept'));
});

it('refuses only a newer saved version with other content: same content at a higher number, or an older saved version, still keeps', async () => {
  const s = await tenPhotoProject();
  const v1 = await sampleTestVersion();
  const v2 = await lookWithBackground(v1, '#808080');
  const ordinals = await s.run('run', v2, [0, 1]);
  const sameContentLater = { ...v2, version: 3 };
  expect(await keepProjectMethodResults('run', [ordinals[0]!], { ...s.ports, currentLookVersion: async () => sameContentLater })).toEqual(['kept']);
  // The drafts' own version is no longer saved and an older one is: this rule does not refuse.
  expect(await keepProjectMethodResults('run', [ordinals[1]!], { ...s.ports, currentLookVersion: async () => v1 })).toEqual(['kept']);
});

it('refuses a prepared Keep that waited behind another while the saved look changed, and publishes nothing for it', async () => {
  const s = await tenPhotoProject();
  const v1 = await sampleTestVersion();
  const v2 = await lookWithBackground(v1, '#808080');
  const ordinals = await s.run('run', v1, [0, 1]);
  let latest: GeneralImageMethodVersion = v1;
  const publish: ProjectMethodKeepPorts['publish'] = async (request, start) => {
    const receipt = await s.publication.publish(request, start);
    // The look is changed and saved while photo 0's Keep is still publishing; photo 1 waits for its turn.
    latest = v2;
    return receipt;
  };
  const admitted: number[] = [];
  // A prepared result that does not match the job's draft: Keep takes the live route, but only after its turn.
  const prepareKeep: NonNullable<ProjectMethodKeepPorts['prepareKeep']> = () => ({
    lookahead: 2,
    async takeNext(remaining) {
      const index = remaining.values().next().value!;
      admitted.push(index);
      return { index, result: { jobId: 'another-run' } as unknown as PreparedProjectMethodKeep };
    },
    dispose() {},
  });
  const reasons: [number, ProjectMethodStaleLookReason][] = [];
  const outcomes = await keepProjectMethodResults('run', ordinals, { ...s.ports, publish, prepareKeep,
    publishPrepared: async () => null, currentLookVersion: async () => latest,
    onStaleLook: (ordinal, reason) => reasons.push([ordinal, reason]) }, undefined, 'ready-only');
  expect(admitted).toEqual([0, 1]);
  expect(outcomes).toEqual(['kept', 'stale-look']);
  expect(reasons).toEqual([[1, 'look-changed']]);
  expect(s.publication.publish).toHaveBeenCalledTimes(1);
  expect((await s.database.loadItemWithJob('run', 1)).item?.methodKeep).toBeUndefined();
  expect(s.project.documents.map(ref => ref.versions?.length).slice(0, 2)).toEqual([1, 0]);
});

it('leaves a photo kept before the look changed kept, and its Undo still works', async () => {
  const s = await tenPhotoProject();
  const v1 = await sampleTestVersion();
  await s.save(v1);
  const ordinals = await s.run('run', v1, [0, 1]);
  expect(await keepProjectMethodResults('run', [ordinals[0]!], s.ports)).toEqual(['kept']);
  await s.save(await lookWithBackground(v1, '#808080'));
  expect(await keepProjectMethodResults('run', ordinals, s.ports)).toEqual(['already-kept', 'stale-look']);
  expect(s.project.documents[0]!.versions).toHaveLength(1);
  expect(await undoProjectMethodResult('run', ordinals[0]!, s.ports)).toBe('undone');
  expect(s.project.documents[0]!.versions).toEqual([]);
  expect(s.project.documents[0]!.source).toEqual({ kind: 'snapshot', tileDocumentId: 'head-0', fidelity: 'editable' });
});
