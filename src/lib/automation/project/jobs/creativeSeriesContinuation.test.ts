import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createProjectLookExecutableRecipeV1 } from '@/lib/automation/recipe/libraryVersionOutput';
import { AUTOMATION_MINTED_RECIPE_TAG } from '@/lib/automation/recipe/recipeValidation';
import { digestCreativeSeriesIntentV1, digestCreativeSeriesManifestV1 } from '@/lib/automation/agent/creative/creativeSeriesManifest';
import type { CreativeSeriesIntentV1, CreativeSeriesManifestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { LibraryProject } from '@/lib/library/types';
import { AutomationJobsDatabase } from './database';
import { buildProjectLookRolloutSubmissionV1 } from './projectLookRolloutPlan';
import { classifyCreativeSeriesRemainingV1, createCreativeSeriesContinuationLoaderV1, settleCreativeSeriesStoppedTargetV1, type CreativeSeriesContinuationSnapshotV1 } from './creativeSeriesContinuation';

async function fixture(): Promise<CreativeSeriesContinuationSnapshotV1> {
  const ids = ['canary', 'done', 'pending', 'not-selected', 'excluded'];
  const project: LibraryProject = { id: 'project', name: 'Series', createdAt: 1, updatedAt: 2, documents: ids.map(id => ({ id, title: id, width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 3, source: { kind: 'snapshot', tileDocumentId: `${id}-head` } })) };
  const intent: CreativeSeriesIntentV1 = { version: 'creative-series-intent-v1', id: 'original-intent', projectId: 'project', revision: 1, canaryRefId: 'canary', groups: [{ id: 'group', anchorRefId: 'canary', targetRefIds: ids }], excludedRefIds: ['excluded'], preserveMoodRefIds: ['pending'], neutralPatches: [] };
  const manifest: CreativeSeriesManifestV1 = { version: 'creative-series-manifest-v1', id: 'original-manifest', assignmentId: 'assignment', assignmentDigest: 'assignment-digest', projectId: 'project', projectUpdatedAt: 2, canaryRefId: 'canary', intentDigest: (await digestCreativeSeriesIntentV1(intent))!, targets: ids.map(id => {
    const head = { documentRefId: id, headTileId: `${id}-head`, snapshotRevision: 3, groupId: 'group', anchorRefId: 'canary' };
    return id === 'canary' ? { ...head, disposition: 'no-op' } : id === 'excluded' ? { ...head, disposition: 'excluded' } : { ...head, disposition: 'candidate', exposureMilliEv: 50, temperatureOffsetPermille: 0, candidateDigest: 'c'.repeat(64), proofDigest: 'd'.repeat(64), previewDigest: 'e'.repeat(64) };
  }) };
  const digest = (await digestCreativeSeriesManifestV1(manifest, intent))!;
  const recipe = await createProjectLookExecutableRecipeV1({ id: 'series', name: 'Series', description: 'Reviewed.', loop: 'product-cleanup', tags: [AUTOMATION_MINTED_RECIPE_TAG], steps: [{ type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: .05 } }] });
  if (recipe.status !== 'accepted') throw new Error('fixture');
  const submission = buildProjectLookRolloutSubmissionV1({ dedupeKey: 'original-job', assignmentId: 'assignment', assignmentRecordDigest: 'assignment-digest', rehearsalDigest: digest, project, canaryDocumentRefId: 'canary', executable: recipe.executable,
    targets: ['done', 'pending'].map((documentRefId, ordinal) => ({ documentRefId, ordinal, headTileDocumentId: `${documentRefId}-head`, versionCount: 0 })), excluded: [] });
  submission.plan.kind = 'creative-series-adaptation-v1'; submission.plan.creativeSeries = { intentJson: JSON.stringify(intent), manifestJson: JSON.stringify(manifest), acceptanceJson: JSON.stringify({ manifestDigest: digest, selectedTargetIds: ['done', 'pending'], selectedCount: 2 }), manifestDigest: digest };
  const database = new AutomationJobsDatabase({ indexedDb: new IDBFactory(), databaseName: 'continuation', now: () => 10 });
  await database.submit({ ...submission, id: 'job' }); const claimed = await database.claim('job', 'owner', 10000); if (claimed.status !== 'claimed') throw new Error('claim');
  await database.beginItem('job', claimed.fence, 0);
  const receipt = { version: 1 as const, state: 'committed' as const, versionId: 'prior', priorTileId: 'done-head', currentTileId: 'done-after', alternateVersionId: null, projectUpdatedAt: 4, at: 4 };
  await database.recordItemLibraryVersion('job', claimed.fence, 0, { ...receipt, state: 'intent', currentTileId: null, projectUpdatedAt: 2 });
  await database.recordItemLibraryVersion('job', claimed.fence, 0, { ...receipt, state: 'prepared', currentTileId: null, projectUpdatedAt: 3 });
  await database.finishItem('job', claimed.fence, 0, 0, undefined, receipt);
  await database.transition('job', claimed.fence, { status: 'interrupted', error: 'Stopped.' });
  project.updatedAt = 4; project.documents[1]!.source = { kind: 'snapshot', tileDocumentId: 'done-after' }; project.documents[1]!.revisionAtAdd = 4;
  return { job: (await database.load('job')).job!, items: (await database.listItems('job')).items, corruptCount: 0, project, assignment: { id: 'assignment', recordDigest: 'assignment-digest', scope: { kind: 'project', projectId: 'project' }, lifecycle: 'active' } };
}

/** The receipt a Stop leaves on `pending`: the reservation this run made, with no installed head. */
function preparedReceipt(value: CreativeSeriesContinuationSnapshotV1) {
  return { ...value.items[0]!.libraryVersion!, state: 'prepared' as const, versionId: 'pending-prior', priorTileId: 'pending-head', currentTileId: null };
}

describe('fresh remaining series classification', () => {
  it('keeps only original selected unfinished targets and the unchanged saved anchor', async () => {
    const value = await fixture(); const result = await classifyCreativeSeriesRemainingV1(value, 'fresh-review', false);
    expect(result.status).toBe('ready'); if (result.status !== 'ready') return;
    expect(result.remainingTargetIds).toEqual(['pending']); expect(result.preparation.intent.id).toBe('fresh-review');
    expect(result.preparation.heads.map(head => head.documentRefId)).toEqual(['canary', 'pending']);
    expect(result.preparation.intent.preserveMoodRefIds).toEqual(['pending']); expect(result.preparation.projectUpdatedAt).toBe(4);
    expect(value.job?.status).toBe('interrupted');
  });
  it('never re-adds a completed target after Put Back and allows a proven clean skip', async () => {
    const value = await fixture(); const first = value.items[0]!; const next = value.items[1]!;
    Object.assign(first, { reviewDecision: 'put-back', libraryVersion: { ...first.libraryVersion!, state: 'put-back', currentTileId: 'done-head', alternateVersionId: 'outgoing' } });
    Object.assign(next, { status: 'skipped', endedAt: 5, skipReason: 'Not run.' });
    expect(await classifyCreativeSeriesRemainingV1(value, 'fresh-review', false)).toMatchObject({ status: 'ready', remainingTargetIds: ['pending'] });
  });
  it('refuses unresolved publication, corrupt/missing/reordered items and changed selected scope', async () => {
    for (const change of ['uncertain', 'running', 'moved-head', 'missing', 'reordered', 'corrupt', 'selected'] as const) {
      const value = await fixture();
      // No receipt at all and no truthful ending: nothing proves what this attempt did.
      if (change === 'uncertain') Object.assign(value.items[1]!, { status: 'uncertain', startedAt: 4, endedAt: 5, skipReason: 'Unknown.' });
      // Still running under a dead lease: an attempt that never ended cannot be settled from outside it.
      if (change === 'running') Object.assign(value.items[1]!, { status: 'running', startedAt: 4, libraryVersion: preparedReceipt(value) });
      // The recipe ran AND the head moved, so the missing finish write may simply be missing.
      if (change === 'moved-head') {
        Object.assign(value.items[1]!, { status: 'uncertain', startedAt: 4, endedAt: 5, skipReason: 'Unknown.', libraryVersion: preparedReceipt(value) });
        value.project!.documents[2]!.source = { kind: 'snapshot', tileDocumentId: 'pending-after' };
      }
      if (change === 'missing') Object.assign(value, { items: value.items.slice(1) });
      if (change === 'reordered') Object.assign(value, { items: [...value.items].reverse() });
      if (change === 'corrupt') Object.assign(value, { corruptCount: 1 });
      if (change === 'selected') value.job!.plan.creativeSeries = { ...value.job!.plan.creativeSeries!, acceptanceJson: JSON.stringify({ manifestDigest: value.job!.plan.creativeSeries!.manifestDigest, selectedTargetIds: ['done', 'not-selected'], selectedCount: 2 }) };
      expect((await classifyCreativeSeriesRemainingV1(value, 'fresh-review', false)).status, change).toBe('refused');
    }
  });

  // R54 — Stop landed while `pending` was mid-publication, so the stopped target carries an
  // unconfirmed receipt. Refusing every receipt made "Use Saved Example and Review Remaining"
  // honestly unavailable for a target that provably published nothing, about one Stop in four.
  it('admits a stopped target whose receipt proves no publication and keeps an attempted one blocked', async () => {
    const table = [
      // `intent` is written before the restore point is minted and the recipe runs only
      // after a durable `prepared` receipt: no head can have been installed.
      { state: 'intent', status: 'skipped', head: 'pending-head', settlement: 'cancelled' },
      { state: 'intent', status: 'uncertain', head: 'pending-head', settlement: 'cancelled' },
      // `prepared` means the recipe ran, so only the live head settles it.
      { state: 'prepared', status: 'skipped', head: 'pending-head', settlement: 'cancelled' },
      { state: 'prepared', status: 'uncertain', head: 'pending-head', settlement: 'cancelled' },
      { state: 'prepared', status: 'uncertain', head: 'pending-after', settlement: 'uncertain' },
    ] as const;
    for (const row of table) {
      const value = await fixture(); const stopped = value.items[1]!;
      Object.assign(stopped, row.status === 'skipped' ? { status: 'skipped', endedAt: 5, skipReason: 'Stopped.' }
        : { status: 'uncertain', startedAt: 4, endedAt: 5, skipReason: 'Stopped.' });
      Object.assign(stopped, { libraryVersion: { ...preparedReceipt(value), state: row.state } });
      value.project!.documents[2]!.source = { kind: 'snapshot', tileDocumentId: row.head };
      const ref = value.project!.documents[2]!;
      expect(settleCreativeSeriesStoppedTargetV1(value.items[1]!, ref), `${row.state}/${row.status}/${row.head}`).toBe(row.settlement);
      const result = await classifyCreativeSeriesRemainingV1(value, 'fresh-review', false);
      if (row.settlement === 'uncertain') {
        expect(result, `${row.state}/${row.status}/${row.head}`).toEqual({ status: 'refused', reason: 'unresolved-publication' });
        continue;
      }
      // The original job and its counters stay exactly as the Stop left them.
      expect(result, `${row.state}/${row.status}/${row.head}`).toMatchObject({ status: 'ready', remainingTargetIds: ['pending'] });
      expect(value.job?.status).toBe('interrupted');
      expect(value.items[1]).toMatchObject({ status: row.status, libraryVersion: { state: row.state } });
    }
  });

  it('never treats a confirmed or reconciling receipt as retryable work', async () => {
    const value = await fixture(); const done = value.items[0]!; const ref = value.project!.documents[1]!;
    expect(settleCreativeSeriesStoppedTargetV1(done, ref)).toBe('committed');
    Object.assign(done, { reviewDecision: 'put-back', libraryVersion: { ...done.libraryVersion!, state: 'put-back', currentTileId: 'done-head', alternateVersionId: 'outgoing' } });
    expect(settleCreativeSeriesStoppedTargetV1(done, ref)).toBe('committed');
    const journalling = await fixture();
    Object.assign(journalling.items[0]!, { libraryReviewJournal: { version: 1, operationId: 'operation', state: 'intent',
      expectedReceipt: journalling.items[0]!.libraryVersion!, expectedProjectUpdatedAt: 4, expectedHeadRevisionAtAdd: 4,
      expectedVersionRevisionAtSave: 3, expectedVersionSavedAt: 4, savedAt: 5 } });
    expect(settleCreativeSeriesStoppedTargetV1(journalling.items[0]!, journalling.project!.documents[1])).toBe('uncertain');
  });
  it('refuses changed saved anchors, assignments, active jobs and stale read-only loader bindings', async () => {
    for (const change of ['anchor', 'assignment', 'status'] as const) {
      const value = await fixture();
      if (change === 'anchor') value.project!.documents[0]!.source = { kind: 'snapshot', tileDocumentId: 'later-canary' };
      if (change === 'assignment') Object.assign(value.assignment!, { recordDigest: 'changed' });
      if (change === 'status') Object.assign(value.job!, { status: 'queued' });
      expect((await classifyCreativeSeriesRemainingV1(value, 'fresh-review', false)).status).toBe('refused');
    }
    const value = await fixture(); const loader = createCreativeSeriesContinuationLoaderV1('job', { read: async () => value, createId: () => 'fresh-review', isAccountBoundBackup: () => false });
    const loaded = await loader(); expect(loaded?.sourceJobId).toBe('job'); expect(await loaded?.isCurrent()).toBe(true);
    value.project!.documents[2]!.source = { kind: 'snapshot', tileDocumentId: 'manual-later-target' }; value.project!.updatedAt++;
    expect(await loaded?.isCurrent()).toBe(false); expect(loaded?.preparation.heads[1]?.headTileId).toBe('pending-head');
    expect((await loader())?.preparation.heads[1]?.headTileId).toBe('manual-later-target');
  });
});
