import { describe, expect, it, vi } from 'vitest';
import { seriesPublicationJournalFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { verifySeriesPublicationJournalV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import type { LibraryProject } from '@/lib/library/types';
import { seriesDraftPayloadMayReplaceV1, verifySeriesDraftRecordV1, type SeriesDraftRecordV1 } from './seriesPersistence';
import { createSeriesPutBackOwnerV1, parseSeriesPutBackJournalV1, projectRecoveredSeriesPutBackV1, verifySeriesPutBackJournalV1, type SeriesPutBackPortsV1 } from './seriesPutBack';

async function fixture() {
  const seed = await seriesPublicationJournalFixtureV1();
  const publication = (await verifySeriesPublicationJournalV1({ ...seed, status: 'settled', updatedAt: 102,
    targets: seed.targets.map((target, index) => ({ ...target, status: 'committed', projectUpdatedAtAfter: 101 + index, savedAt: 101 + index })) }))!;
  const project: LibraryProject = { id: publication.manifest.scope.projectId, name: 'Series', createdAt: 1, updatedAt: 102,
    documents: publication.targets.map((target, index) => ({ id: target.documentRefId, title: target.documentRefId, width: 64, height: 32, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: target.nextHeadTileDocumentId }, revisionAtAdd: 4,
      versions: [{ id: target.versionId, tileDocumentId: publication.manifest.targets[index]!.sourceHead!.headTileDocumentId,
        savedAt: 101 + index, estimatedBytes: 1, revisionAtSave: 0 }] })) };
  const rows = new Map<string, SeriesDraftRecordV1>(); let id = 0;
  rows.set(publication.jobId, (await verifySeriesDraftRecordV1({ storageVersion: 1, id: publication.jobId, projectId: project.id,
    projectIncarnation: publication.manifest.projectIncarnation, incarnation: 'journal-row', revision: 0, updatedAt: 102, retiredAt: null, payload: publication }))!);
  const database: SeriesPutBackPortsV1['database'] = {
    readSeriesDraftRecordV1: vi.fn(async id => rows.get(id) ?? null),
    putSeriesDraftRecordV1: vi.fn(async request => {
      const previous = rows.get(request.id);
      if (request.expected === null ? !!previous : !previous || previous.incarnation !== request.expected.incarnation || previous.revision !== request.expected.revision
        || !seriesDraftPayloadMayReplaceV1(previous.payload, request.payload)) return { status: 'refused' as const };
      const record = await verifySeriesDraftRecordV1({ storageVersion: 1, id: request.id, projectId: request.projectId, projectIncarnation: request.projectIncarnation,
        incarnation: previous?.incarnation ?? `row-${++id}`, revision: (previous?.revision ?? -1) + 1, updatedAt: 110, retiredAt: null, payload: request.payload });
      if (!record) return { status: 'refused' as const };
      rows.set(request.id, record); return { status: 'stored' as const, record };
    }),
  };
  const restore = vi.fn<SeriesPutBackPortsV1['restore']>();
  restore.mockImplementation(async (_projectId, refId, versionId, archiveId, savedAt, expected, assertMayRestore) => {
    const stored = [...rows.values()].find(row => row.payload.version === 'series-put-back-journal-v1');
    expect(stored?.payload).toMatchObject({ status: 'dispatching' });
    if (!expected || expected.expectedProjectIncarnation !== publication.manifest.projectIncarnation || !assertMayRestore?.()) return { status: 'conflict', reason: 'open-in-editor' };
    const ref = project.documents.find(ref => ref.id === refId)!; const version = ref.versions!.find(version => version.id === versionId)!;
    if (ref.source.kind !== 'snapshot') throw new Error('Invalid fixture.');
    const oldHead = ref.source.tileDocumentId; const oldRevision = ref.revisionAtAdd;
    ref.source = { kind: 'snapshot', tileDocumentId: version.tileDocumentId }; ref.revisionAtAdd = version.revisionAtSave;
    ref.versions = [{ id: archiveId, tileDocumentId: oldHead, savedAt, estimatedBytes: 1, revisionAtSave: oldRevision ?? 0 }];
    project.updatedAt = Math.max(project.updatedAt + 1, savedAt);
    return { status: 'changed', project: structuredClone(project) };
  });
  const ports: SeriesPutBackPortsV1 = { database, readProject: vi.fn(async () => structuredClone(project)), readIncarnation: vi.fn(async () => publication.manifest.projectIncarnation),
    restore, isOpen: vi.fn(() => false), id: () => `restore-${++id}`, now: () => 110 };
  return { owner: createSeriesPutBackOwnerV1(ports), ports, project, publication, rows };
}

describe('exact CP Put Back journal and private review', () => {
  it('requires private exact review and durable dispatch before one observed atomic restore', async () => {
    const f = await fixture(); const review = (await f.owner.prepare(f.publication.jobId, 'target-1'))!;
    expect(review).not.toBeNull(); expect(f.ports.restore).not.toHaveBeenCalled();
    expect(await f.owner.execute({ ...review.token })).toBeNull();
    const result = await f.owner.execute(review.token);
    expect(result?.journal.status).toBe('restored'); expect(result?.durable).toBe(true);
    expect(f.rows.get(f.publication.jobId)?.payload).toEqual(f.publication);
    expect(f.project.documents[0]?.source).toEqual({ kind: 'snapshot', tileDocumentId: 'library/target-1' });
    expect(await f.owner.execute(review.token)).toBeNull(); expect(f.ports.restore).toHaveBeenCalledTimes(1);
    expect(await f.owner.prepare(f.publication.jobId, 'target-1')).toBeNull(); f.owner.dispose();
  });
  it('refuses changed head, same-ID reincarnation, open editor and missing committed bookkeeping', async () => {
    const f = await fixture(); const review = (await f.owner.prepare(f.publication.jobId, 'target-1'))!;
    vi.mocked(f.ports.readIncarnation).mockResolvedValue('new-incarnation');
    expect(await f.owner.execute(review.token)).toBeNull(); expect(f.ports.restore).not.toHaveBeenCalled();
    const other = await fixture(); vi.mocked(other.ports.isOpen).mockReturnValue(true);
    expect(await other.owner.prepare(other.publication.jobId, 'target-1')).toBeNull();
    const third = await fixture(); const selected = (await third.owner.prepare(third.publication.jobId, 'target-1'))!;
    third.project.documents[0]!.source = { kind: 'snapshot', tileDocumentId: 'library/external-edit' };
    expect(await third.owner.execute(selected.token)).toBeNull(); expect(third.ports.restore).not.toHaveBeenCalled();
  });
  it('retains uncertainty without retry and treats recovered dispatch as metadata only', async () => {
    const f = await fixture(); const review = (await f.owner.prepare(f.publication.jobId, 'target-1'))!;
    vi.mocked(f.ports.restore).mockRejectedValueOnce(new Error('Unknown transaction outcome.'));
    const result = await f.owner.execute(review.token);
    expect(result?.journal.status).toBe('uncertain'); expect(await f.owner.execute(review.token)).toBeNull();
    expect(await f.owner.prepare(f.publication.jobId, 'target-1')).toBeNull();
    const reopened = createSeriesPutBackOwnerV1(f.ports);
    expect(await reopened.prepare(f.publication.jobId, 'target-1')).toBeNull();
    const recovered = await projectRecoveredSeriesPutBackV1({ ...review.review, status: 'dispatching' });
    expect(recovered?.status).toBe('uncertain'); expect(f.ports.restore).toHaveBeenCalledTimes(1);
    expect(await verifySeriesPutBackJournalV1({ ...review.review, archiveVersionId: 'changed' })).toBeNull();
    expect(parseSeriesPutBackJournalV1({ ...review.review, extra: true })).toBeNull();
    expect(parseSeriesPutBackJournalV1({ ...review.review, status: 'restored', projectUpdatedAtAfter: null })).toBeNull();
  });
  it('preserves actual restored receipt when final journal persistence fails', async () => {
    const f = await fixture(); const review = (await f.owner.prepare(f.publication.jobId, 'target-1'))!;
    const put = vi.mocked(f.ports.database.putSeriesDraftRecordV1).getMockImplementation()!;
    vi.mocked(f.ports.database.putSeriesDraftRecordV1).mockImplementation(async request => request.payload.version === 'series-put-back-journal-v1' && request.payload.status === 'restored'
      ? { status: 'refused' } : put(request));
    const result = await f.owner.execute(review.token);
    expect(result?.journal.status).toBe('restored'); expect(result?.durable).toBe(false);
    expect(f.rows.get(review.review.operationId)?.payload).toMatchObject({ status: 'dispatching' });
    expect(f.ports.restore).toHaveBeenCalledTimes(1);
  });
});
