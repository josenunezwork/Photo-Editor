import { IDBFactory } from 'fake-indexeddb';
import { vi } from 'vitest';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { LibraryProject } from '@/lib/library/types';
import { AutomationJobsDatabase } from './database';
import { AutomationJobCoordinator } from './coordinator';
import { createProjectMethodSubmission } from './projectMethodPlan';
export async function methodJobTestSetup(now?: () => number, handleSource: boolean | 'folder' = false, extraSources: readonly LocalMethodSource[] = [],
  dimensions?: { readonly targetEdge: number; readonly sourceScale: number }) {
  const version = await sampleTestVersion(dimensions?.targetEdge);
  const { proof, sources: samples } = await sampleTestProof(version, 3, undefined, dimensions?.sourceScale);
  const sources = [...samples, ...extraSources];
  // A linked photo's witness records its file as `file:<lastModified>:<size>`; the test file bytes are the sample's RGBA.
  if (handleSource) sources[0] = { ...sources[0]!, revision: `file:1234:${sources[0]!.rgba.byteLength}` };
  const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1, documents: sources.map((source, index) => ({
    thumbnail: null, id: source.identity, title: `Photo ${index}`, addedAt: 1, width: source.width, height: source.height, layerCount: 1,
    revisionAtAdd: 1, source: { kind: 'snapshot' as const, tileDocumentId: `head-${index}`, fidelity: 'editable' as const }, versions: [],
  })) };
  if (handleSource === 'folder') project.documents[0]!.source = { kind: 'folder', grantId: 'a'.repeat(32), path: 'shoots/day 1/photo.png' };
  else if (handleSource) project.documents[0]!.source = { kind: 'handle', handle: { kind: 'file', name: 'photo.png' } as FileSystemFileHandle };
  const witnesses = await Promise.all(sources.map(source => methodSampleWitness(source.identity, source)));
  const submission = await createProjectMethodSubmission({ id: 'method-job', dedupeKey: 'run-1', project, version, proof,
    ...(dimensions ? { reviewDrafts: true } : {}),
    targets: witnesses.map((source, index) => ({ documentRefId: sources[index]!.identity, source: source! })) });
  const indexedDb = new IDBFactory(), databaseName = `method-${crypto.randomUUID()}`;
  const database = new AutomationJobsDatabase({ indexedDb, databaseName, now, readProject: async () => project });
  await database.submit(submission);
  const readSource = vi.fn(async (_project: LibraryProject, id: string) => sources.find(source => source.identity === id)!);
  const coordinator = new AutomationJobCoordinator({ database, ownerId: 'tab', getRuntime: () => null, getProject: async () => project,
    projectMethod: { readSource } });
  let commands = 0;
  const beforeRefs = new Map<string, LibraryProject['documents'][number]>();
  const publication = {
    readSource,
    getProject: async () => project,
    publish: vi.fn(async (request: import('./projectMethodKeep').ProjectMethodPublicationRequest, start: () => Promise<boolean>) => {
      const ref = project.documents.find(row => row.id === request.target.documentRefId)!;
      if (!await start()) throw new Error('Intent refused');
      if (!request.assertCurrent(project)) throw new Error('stale');
      const before = structuredClone(ref); beforeRefs.set(request.operationId, before);
      ref.versions = [...(ref.versions ?? []), { id: request.operationId, tileDocumentId: request.target.headTileDocumentId!,
        estimatedBytes: 0, revisionAtSave: ref.revisionAtAdd ?? 0, savedAt: 2 }];
      ref.source = { kind: 'snapshot', tileDocumentId: request.operationId, fidelity: 'editable' };
      commands++;
      return { operationId: request.operationId, commandId: `command-${commands}`, versionId: request.operationId,
        headTileDocumentId: request.operationId, priorHeadTileDocumentId: request.target.headTileDocumentId!,
        documentRevision: ref.revisionAtAdd ?? 0 };
    }),
    undo: vi.fn(async (request: import('./projectMethodKeep').ProjectMethodUndoRequest, start: () => Promise<boolean>) => {
      const ref = project.documents.find(row => row.id === request.documentRefId)!;
      if (ref.source.kind !== 'snapshot' || ref.source.tileDocumentId !== request.receipt.headTileDocumentId) return false;
      const before = beforeRefs.get(request.receipt.operationId);
      if (!before) return false;
      if (!await start()) return false;
      Object.assign(ref, before); return true;
    }),
  };
  return { indexedDb, databaseName, database, coordinator, sources, project, version, proof, submission, publication, commands: () => commands };
}

