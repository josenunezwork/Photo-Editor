import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createProjectLookExecutableRecipeV1 } from '@/lib/automation/recipe/libraryVersionOutput';
import { AUTOMATION_MINTED_RECIPE_TAG } from '@/lib/automation/recipe/recipeValidation';
import type { LibraryProject } from '@/lib/library/types';
import { AutomationJobsDatabase } from './database';
import { buildProjectLookRolloutSubmissionV1 } from './projectLookRolloutPlan';
import { decideProjectSeriesReviewV1, reconcileProjectSeriesRestoreV1, type ProjectSeriesRestorePortsV1 } from './projectSeriesRestore';
import { decodeAutomationJobItem, type AutomationJobLibraryVersionReceiptV1 } from './types';

async function fixture(series = false, finalStatus: 'succeeded' | 'interrupted' | 'paused' = 'succeeded') {
  const indexedDb = new IDBFactory();
  const reopen = () => new AutomationJobsDatabase({ databaseName: 'restore-test', indexedDb, now: () => 100 });
  const database = reopen();
  let project: LibraryProject = { id: 'project', name: 'Series', createdAt: 1, updatedAt: 10, documents: [{
    id: 'photo', title: 'Photo', width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'after' }, revisionAtAdd: 4,
    versions: [{ id: 'before-version', tileDocumentId: 'before', revisionAtSave: 3, savedAt: 8, estimatedBytes: 100 }],
  }] };
  const recipe = await createProjectLookExecutableRecipeV1({ id: 'agent-run-minted', name: 'Look', description: 'Reviewed look.', loop: 'product-cleanup', tags: ['agent-run', AUTOMATION_MINTED_RECIPE_TAG], steps: [{ type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 0.2 } }] });
  if (recipe.status !== 'accepted') throw new Error('fixture recipe');
  const submission = buildProjectLookRolloutSubmissionV1({ dedupeKey: 'job', assignmentId: 'assignment', assignmentRecordDigest: 'digest', project, canaryDocumentRefId: 'canary', executable: recipe.executable, targets: [{ documentRefId: 'photo', ordinal: 0, headTileDocumentId: 'before', versionCount: 0 }], excluded: [] });
  if (series) { submission.plan.kind = 'creative-series-adaptation-v1'; submission.plan.creativeSeries = { intentJson: '{}', manifestJson: '{}', acceptanceJson: '{}', manifestDigest: 'a'.repeat(64) }; }
  await database.submit({ ...submission, id: 'job' });
  const claimed = await database.claim('job', 'test', 100_000);
  if (claimed.status !== 'claimed') throw new Error('claim');
  expect((await database.beginItem('job', claimed.fence, 0)).status).toBe('updated');
  const receipt: AutomationJobLibraryVersionReceiptV1 = { version: 1, state: 'committed', versionId: 'before-version', priorTileId: 'before', currentTileId: 'after', alternateVersionId: null, projectUpdatedAt: 10, at: 9 };
  await database.recordItemLibraryVersion('job', claimed.fence, 0, { ...receipt, state: 'intent', currentTileId: null });
  await database.recordItemLibraryVersion('job', claimed.fence, 0, { ...receipt, state: 'prepared', currentTileId: null });
  expect((await database.finishItem('job', claimed.fence, 0, 0, undefined, receipt)).status).toBe('updated');
  for (const step of ['preflight', 'run-batch', 'record-report']) {
    await database.updateStep('job', claimed.fence, step, { status: 'running' });
    await database.updateStep('job', claimed.fence, step, { status: 'succeeded' });
  }
  if (finalStatus === 'paused') await database.requestControl('job', 'pause', 'test');
  expect((await database.transition('job', claimed.fence, finalStatus === 'succeeded' ? { status: 'succeeded' } : finalStatus === 'paused' ? { status: 'paused' } : { status: 'interrupted', error: 'Stopped.' })).status).toBe('updated');
  const request = { jobId: 'job', ordinal: 0, decision: 'put-back' as const, expectedReceipt: receipt,
    expectedLibrary: { expectedProjectUpdatedAt: 10, expectedHeadTileDocumentId: 'after', expectedHeadRevisionAtAdd: 4,
      expectedVersionTileDocumentId: 'before', expectedVersionRevisionAtSave: 3, expectedVersionSavedAt: 8 } };
  const restore = vi.fn<ProjectSeriesRestorePortsV1['restore']>(async (_project, _ref, _version, archiveId, savedAt, _expected, assertMayRestore) => {
    if (!assertMayRestore()) return { status: 'conflict', reason: 'open-in-editor' };
    project = { ...project, updatedAt: 11, documents: [{ ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'before' }, revisionAtAdd: 3, versions: [{ id: archiveId, tileDocumentId: 'after', revisionAtSave: 4, savedAt, estimatedBytes: 100 }] }] };
    return { status: 'changed', project };
  });
  const ports: ProjectSeriesRestorePortsV1 = { database, readProject: async () => project, isOpen: () => false, restore, createOperationId: () => 'restore-operation', now: () => 20 };
  return { database, reopen, ports, request, restore, project: () => project, setProject: (next: LibraryProject) => { project = next; }, item: async () => (await database.listItems('job')).items[0]! };
}

describe('project series cross-store restore journal', () => {
  it.each([false, true])('journals before the swap and atomically settles receipt plus verdict (series=%s)', async (series) => {
    const f = await fixture(series);
    const restore = f.ports.restore;
    f.ports = { ...f.ports, restore: async (...args) => { expect((await f.item()).libraryReviewJournal?.state).toBe('intent'); return restore(...args); } };
    expect(await decideProjectSeriesReviewV1(f.request, f.ports)).toEqual({ status: 'updated' });
    expect(await f.item()).toMatchObject({ reviewDecision: 'put-back', libraryReviewJournal: { state: 'settled' }, libraryVersion: { currentTileId: 'before', alternateVersionId: 'restore-operation' } });
    expect(f.project().documents[0]?.versions?.[0]?.tileDocumentId).toBe('after');
  });

  it('reviews only completed receipts of an interrupted creative series without resuming the job', async () => {
    const f = await fixture(true, 'interrupted');
    expect(await decideProjectSeriesReviewV1(f.request, f.ports)).toEqual({ status: 'updated' });
    expect((await f.database.load('job')).job?.status).toBe('interrupted');
    expect(await f.item()).toMatchObject({ status: 'succeeded', reviewDecision: 'put-back', libraryReviewJournal: { state: 'settled' } });
    const kept = await fixture(true, 'interrupted');
    expect(await decideProjectSeriesReviewV1({ ...kept.request, decision: 'kept' }, kept.ports)).toEqual({ status: 'updated' });
    expect(kept.restore).not.toHaveBeenCalled();
    for (const [series, status] of [[false, 'interrupted'], [true, 'paused']] as const) {
      const blocked = await fixture(series, status);
      expect(await decideProjectSeriesReviewV1(blocked.request, blocked.ports)).toEqual({ status: 'unavailable' });
      expect(blocked.restore).not.toHaveBeenCalled();
    }
  });

  it('does not dispatch a swap when intent persistence fails', async () => {
    const f = await fixture(); vi.spyOn(f.database, 'beginItemLibraryReviewV1').mockRejectedValueOnce(new Error('disk'));
    expect(await decideProjectSeriesReviewV1(f.request, f.ports)).toEqual({ status: 'unavailable' });
    expect(f.restore).not.toHaveBeenCalled(); expect((await f.item()).reviewDecision).toBeUndefined();
  });

  it('reconciles a committed swap after a thrown Library result without rerunning it', async () => {
    const f = await fixture(); const restore = f.ports.restore;
    const ports = { ...f.ports, restore: async (...args: Parameters<typeof restore>) => { await restore(...args); throw new Error('lost response'); } };
    expect(await decideProjectSeriesReviewV1(f.request, ports)).toEqual({ status: 'uncertain' });
    expect((await f.item()).reviewDecision).toBeUndefined();
    expect(await reconcileProjectSeriesRestoreV1('job', 0, { ...ports, database: f.reopen() })).toEqual({ status: 'updated' });
    expect(f.restore).toHaveBeenCalledTimes(1);
  });

  it('recovers a failed Jobs settlement using the archived rollout witness', async () => {
    const f = await fixture(); vi.spyOn(f.database, 'settleItemLibraryReviewV1').mockRejectedValueOnce(new Error('disk'));
    expect(await decideProjectSeriesReviewV1(f.request, f.ports)).toEqual({ status: 'uncertain' });
    expect((await f.item()).libraryReviewJournal?.state).toBe('intent');
    expect(await reconcileProjectSeriesRestoreV1('job', 0, f.ports)).toEqual({ status: 'updated' });
    expect(f.restore).toHaveBeenCalledTimes(1);
  });

  it('refuses later manual work and an editor opened while intent is persisting', async () => {
    const f = await fixture(); const originalBegin = f.database.beginItemLibraryReviewV1.bind(f.database); let open = false;
    vi.spyOn(f.database, 'beginItemLibraryReviewV1').mockImplementation(async (...args) => { const result = await originalBegin(...args); open = true; return result; });
    expect(await decideProjectSeriesReviewV1(f.request, { ...f.ports, isOpen: () => open })).toEqual({ status: 'conflict' });
    expect(f.project().documents[0]?.source).toEqual({ kind: 'snapshot', tileDocumentId: 'after' });
    const g = await fixture(); g.setProject({ ...g.project(), updatedAt: 50 });
    expect(await decideProjectSeriesReviewV1(g.request, g.ports)).toEqual({ status: 'conflict' });
    expect(g.restore).not.toHaveBeenCalled();
  });

  it('never fabricates a verdict from a matching head when the archive evidence is missing', async () => {
    const f = await fixture(); const restore = f.ports.restore;
    const ports = { ...f.ports, restore: async (...args: Parameters<typeof restore>) => { const result = await restore(...args); f.setProject({ ...f.project(), documents: [{ ...f.project().documents[0]!, versions: [] }] }); return result; } };
    expect(await decideProjectSeriesReviewV1(f.request, ports)).toEqual({ status: 'uncertain' });
    expect((await f.item()).reviewDecision).toBeUndefined(); expect((await f.item()).libraryReviewJournal?.state).toBe('uncertain');
  });

  it('blocks Keep from covering a pending uncertain restore and permits metadata-only Keep otherwise', async () => {
    const f = await fixture(); f.restore.mockRejectedValueOnce(new Error('unknown'));
    await decideProjectSeriesReviewV1(f.request, f.ports);
    expect(await decideProjectSeriesReviewV1({ ...f.request, decision: 'kept' }, f.ports)).toEqual({ status: 'unavailable' });
    expect((await f.item()).reviewDecision).toBeUndefined();
    const g = await fixture(); expect(await decideProjectSeriesReviewV1({ ...g.request, decision: 'kept' }, g.ports)).toEqual({ status: 'updated' });
    expect(g.restore).not.toHaveBeenCalled(); expect((await g.item()).reviewDecision).toBe('kept');
  });

  it('allows only one concurrent restore intent to dispatch a swap', async () => {
    const f = await fixture(); const outcomes = await Promise.all([decideProjectSeriesReviewV1(f.request, f.ports), decideProjectSeriesReviewV1(f.request, f.ports)]);
    expect(outcomes.some((r) => r.status === 'updated')).toBe(true); expect(f.restore).toHaveBeenCalledTimes(1);
  });
});


it('rejects foreign journal settlement and corrupt journal-to-receipt bindings', async () => {
  const f = await fixture(); f.restore.mockRejectedValueOnce(new Error('interrupted'));
  await decideProjectSeriesReviewV1(f.request, f.ports);
  expect((await f.database.settleItemLibraryReviewV1('job', 0, 'foreign-operation', 'settled', 11)).status).toBe('invalid-transition');
  const item = await f.item();
  expect(decodeAutomationJobItem({ ...item, libraryReviewJournal: { ...item.libraryReviewJournal!, expectedReceipt: { ...f.request.expectedReceipt, priorTileId: 'foreign-tile' } } })).toBeNull();
  expect(decodeAutomationJobItem({ ...item, libraryReviewJournal: { ...item.libraryReviewJournal!, state: 'settled' } })).toBeNull();
  expect((await f.item()).reviewDecision).toBeUndefined();
});
