import { IDBFactory } from 'fake-indexeddb';
import { expect, vi } from 'vitest';
import { sampleTestProof, sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodSampleWitness, type MethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import { editMethodVersion } from '@/lib/automation/generalImage/methodVersionModel';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { saveProject } from '@/lib/library/libraryDb';
import { AutomationJobsDatabase } from './database';
import { AutomationJobCoordinator } from './coordinator';
import { createProjectMethodSubmission } from './projectMethodPlan';
import type { ProjectMethodKeepPorts, ProjectMethodPublicationRequest, ProjectMethodUndoRequest } from './projectMethodKeep';

/** The project screen's save of a proven look. Lower layers may not import the UI, so each test passes it in. */
export type SaveProvenTestLook = (projectId: string, context: Awaited<ReturnType<typeof sampleTestProof>>['context'],
  proof: MethodSampleProof, options: { readonly jobsDatabase: AutomationJobsDatabase }) => Promise<string>;

/** Ten photos in one project; each job is one run of one saved version over the photos it names. */
export async function tenPhotoKeepProject(saveProvenLook: SaveProvenTestLook) {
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
    const sample = await sampleTestProof(version);
    expect(await saveProvenLook(project.id, sample.context, sample.proof, { jobsDatabase: database })).toBe('saved');
  };
  await saveProject(project);
  return { project, database, ports, publication, run, save, commands: () => commands };
}

export async function lookWithBackground(base: GeneralImageMethodVersion, background: string) {
  if (base.definition.schema !== 'general-image-method-v6') throw new Error('Expected a v6 look');
  const definition = { ...base.definition, artifact: { ...base.definition.artifact,
    targetProfile: { ...base.definition.artifact.targetProfile, background } } };
  return (await editMethodVersion(base, [base], { definition }))!;
}
