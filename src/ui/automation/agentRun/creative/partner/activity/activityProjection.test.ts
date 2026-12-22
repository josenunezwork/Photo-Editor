import { digestSeriesPutBackReviewV1, type SeriesPutBackJournalV1 } from '@/lib/automation/agent/creativePartner/series/seriesPutBack';
import type { SeriesDraftRecordV1 } from '@/lib/automation/agent/creativePartner/series/seriesPersistence';
import { describe, expect, it } from 'vitest';
import { creativeAssignmentViewFixtureV1, seriesPreparationStateFixtureV1, seriesPublicationJournalFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createInteractiveAgentRunJobPlan, type AutomationJobItem, type AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { ACTIVITY_COPY as COPY, activityOutcomeCopy, activityProgressCopy } from './activityCopy';
import { groupActivityCards, projectAssignmentActivity, projectJobActivity, projectPausedEngineActivity, projectSeriesActivity, projectSavedSeriesReviews } from './activityProjection';
import { GENERAL_IMAGE_COPY } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
const identity = { title: 'Portraits', project: 'Project', direction: null, updatedAt: 1 };
function job(): AutomationJobRecord {
  return { schemaVersion: 1, id: 'job', dedupeKey: 'key', createdAt: 0, updatedAt: 1, pinned: false,
    plan: createInteractiveAgentRunJobPlan(), attempts: [], steps: [], artifacts: [], control: { kind: 'none' }, nextEventSequence: 0,
    fencingEpoch: 0, status: 'succeeded', lease: null, outcome: { kind: 'succeeded', completedAt: 1 },
    batchSummary: { total: 1, completed: 1, processed: 1, skipped: 0, exported: 0, nextOrdinal: 1, activeOrdinal: null, activeTimeMs: 0, resumeSafety: 'safe' } };
}
function item(): AutomationJobItem {
  return { jobId: 'job', ordinal: 0, attachmentId: 'attachment', documentRefId: 'photo', status: 'succeeded', startedAt: 0, endedAt: 1, exportCount: 0, skipReason: null };
}
describe('Activity evidence projections', () => {
  it('puts a paused engine request under Needs You with the paused sentence and spend exactly as handed over', () => {
    const spend = '$0.13 image generation · 1 try used';
    const card = projectPausedEngineActivity({ goal: 'Replace the sign', status: GENERAL_IMAGE_COPY.held, spend }, 5);
    expect(card).toMatchObject({ section: 'attention', title: 'Replace the sign', status: 'Paused. The time limit keeps running.', spend,
      review: { kind: 'engine' }, origin: 'live', canStop: false, partial: false, snapshotsAvailable: true, progress: null, detail: null });
    expect(projectPausedEngineActivity({ goal: 'Replace the sign', status: GENERAL_IMAGE_COPY.held, spend: null }, 5).spend).toBeNull();
    expect(groupActivityCards([card]).attention).toEqual([card]);
  });
  it('keeps a partially served request in attention after native Keep', () => {
    const view = creativeAssignmentViewFixtureV1({ publication: 'committed', announcement: { id: 'partial', code: 'partial' } });
    expect(projectAssignmentActivity(view, identity)).toMatchObject({ section: 'attention', partial: true, status: COPY.kept });
    expect(projectAssignmentActivity({ ...view, publication: 'uncertain' }, identity)).toMatchObject({ section: 'attention', status: COPY.unknown });
  });
  it('does not infer saved versions from job success or a metadata verdict', () => {
    const target = { ...item(), reviewDecision: 'kept' as const };
    expect(projectJobActivity(job(), [target], identity)).toMatchObject({ status: COPY.noPublication, canStop: false, origin: 'metadata' });
    expect(projectJobActivity(job(), [{ ...target, libraryVersion: { version: 1, state: 'committed', versionId: 'v', priorTileId: 'before', currentTileId: 'after', alternateVersionId: null, projectUpdatedAt: 1, at: 1 } }], identity)).toMatchObject({ status: COPY.saved, section: 'completed' });
  });
  it('keeps missing ledgers, incomplete cardinality and uncertain restores in attention', () => {
    for (const items of [null, [], [{ ...item(), status: 'uncertain' as const }]]) {
      expect(projectJobActivity(job(), items, identity)).toMatchObject({ section: 'attention', status: COPY.unknown });
    }
    const unreviewed = projectJobActivity(job(), [item()], identity);
    expect(unreviewed).toMatchObject({ section: 'attention', status: COPY.unreviewed });
  });
  it('shows series drafts and missing outcomes without inventing saved versions or a live controller', async () => {
    const initial = seriesPreparationStateFixtureV1();
    const state = { ...initial, status: 'settled' as const, targets: [
      { documentRefId: 'target-1', phase: 'ready' as const, evidence: { draftId: 'd', graphDigest: 'g', outputDigest: 'o', proofDigest: 'p', sourceDigest: 's' } },
      { documentRefId: 'target-2', phase: 'needs-decision' as const, reason: 'needs-clarification' as const },
    ] };
    expect(projectSeriesActivity(state, identity, [])).toMatchObject({ section: 'attention', status: COPY.needsDecision,
      partial: true, origin: 'preparation', canStop: false, snapshotsAvailable: false });
    const ready = { ...state, targets: state.targets.slice(0, 1), scope: { ...state.scope, targetRefIds: ['target-1'] } };
    expect(projectSeriesActivity(ready, identity, [], undefined, { live: true, canStop: true, snapshotsAvailable: true })).toMatchObject({
      status: COPY.draft, section: 'attention', origin: 'live', canStop: true });
    const journal = await seriesPublicationJournalFixtureV1();
    const uncertain = { ...journal.targets[0]!, status: 'uncertain' as const, reason: 'recovery-required' as const };
    const result = projectSeriesActivity(state, identity, [], { journal: { ...journal, targets: [uncertain] }, live: false });
    expect(result.status).toBe(COPY.unknown);
    expect(result.progress).toBe(activityProgressCopy(1, 2));
  });
  it('projects complete saved manifests with uncertainty and no historical execution or preview capability', async () => {
    const journal = await seriesPublicationJournalFixtureV1();
    const interrupted = { ...journal, targets: journal.targets.map((target, index) => index === 0
      ? { ...target, status: 'dispatching' as const, expectedProjectUpdatedAt: journal.manifest.projectUpdatedAt, startedAt: journal.createdAt } : target) };
    const record = (payload: SeriesDraftRecordV1['payload'], id: string): SeriesDraftRecordV1 => ({ storageVersion: 1, id, projectId: 'project-1',
      projectIncarnation: journal.manifest.projectIncarnation, incarnation: id, revision: 1, updatedAt: 2, retiredAt: null, payload });
    const views = await projectSavedSeriesReviews([record(journal.manifest, 'manifest'), record(interrupted, 'journal')], identity, []);
    expect(views).toHaveLength(1);
    expect(views[0]!.targets).toHaveLength(journal.manifest.scope.targetRefIds.length);
    expect(views[0]!.targets[0]!.status).toBe('unknown');
    expect(views[0]!.targets.every(target => !target.canInspect && !target.canSelect && target.thumbnailUrl === null)).toBe(true);
    expect(views[0]!.card).toMatchObject({ section: 'attention', status: COPY.unknown, origin: 'metadata', canStop: false, snapshotsAvailable: false });
    expect(interrupted.targets[0]!.status).toBe('dispatching');
    const unselected = await projectSavedSeriesReviews([record(journal.manifest, 'manifest')], identity, []);
    expect(unselected[0]!.targets.map(target => target.status)).toEqual(journal.manifest.targets.map(target => target.disposition));
  });
  it('keeps recovered restore receipts separate and never hides an orphaned restore record', async () => {
    const seed = await seriesPublicationJournalFixtureV1();
    const journal = { ...seed, status: 'settled' as const, updatedAt: 103,
      targets: seed.targets.map((target, index) => ({ ...target, status: 'committed' as const, savedAt: 101 + index, projectUpdatedAtAfter: 101 + index })) };
    const target = journal.targets[0]!; const source = journal.manifest.targets[0]!.sourceHead!;
    const candidate: SeriesPutBackJournalV1 = { version: 'series-put-back-journal-v1', operationId: 'restore-1', jobId: journal.jobId,
      manifestDigest: journal.manifest.manifestDigest, documentRefId: target.documentRefId, projectId: journal.manifest.scope.projectId,
      projectIncarnation: journal.manifest.projectIncarnation, publicationId: target.publicationId, versionId: target.versionId,
      expectedProjectUpdatedAt: 103, expectedHeadTileDocumentId: target.nextHeadTileDocumentId, expectedHeadRevisionAtAdd: 1,
      expectedVersionTileDocumentId: source.headTileDocumentId, expectedVersionRevisionAtSave: source.headRevisionAtAdd ?? 0,
      expectedVersionSavedAt: target.savedAt, archiveVersionId: 'archive-1', savedAt: 104, reviewDigest: '0'.repeat(64), status: 'dispatching', projectUpdatedAtAfter: null, reason: null };
    const restore = { ...candidate, reviewDigest: (await digestSeriesPutBackReviewV1(candidate))! };
    const record = (payload: SeriesDraftRecordV1['payload'], id: string): SeriesDraftRecordV1 => ({ storageVersion: 1, id, projectId: 'project-1',
      projectIncarnation: journal.manifest.projectIncarnation, incarnation: id, revision: 1, updatedAt: 104, retiredAt: null, payload });
    const views = await projectSavedSeriesReviews([record(journal, 'journal'), record(restore, 'restore')], identity, []);
    expect(views).toHaveLength(1); expect(views[0]!.targets[0]!.status).toBe('unknown');
    expect(views[0]!.targets[1]!.status).toBe('saved');
    const orphan = await projectSavedSeriesReviews([record(restore, 'restore')], identity, []);
    expect(orphan).toHaveLength(1); expect(orphan[0]!.card).toMatchObject({ detail: COPY.restoreOnly, status: COPY.unknown, canStop: false });
    expect(orphan[0]!.targets[0]!.documentRefId).toBe(target.documentRefId);
  });
  it('partitions cards once in attention/current/parked/completed and sorts without changing inputs', () => {
    const views = [projectAssignmentActivity(creativeAssignmentViewFixtureV1({ execution: 'rendering' }), identity),
      projectAssignmentActivity(creativeAssignmentViewFixtureV1({ execution: 'paused' }), identity),
      projectAssignmentActivity(creativeAssignmentViewFixtureV1({ publication: 'committed' }), identity),
      projectAssignmentActivity(creativeAssignmentViewFixtureV1({ publication: 'uncertain' }), identity)];
    const original = [...views];
    const grouped = groupActivityCards(views);
    expect(Object.values(grouped).map(cards => cards.length)).toEqual([1, 1, 1, 1]);
    expect(views).toEqual(original);
  });
  it('words the default card view for the photo, never the machinery behind it', () => {
    // Internal step and storage names, model and token talk: none of these belong on a card a person reads.
    const internal = /metadata|receipt|journal|snapshot|settled|target|attempt|model|token|preparation|ledger|\bms\b/i;
    const jobItems: AutomationJobItem[] = [{ ...item(), libraryVersion: { version: 1, state: 'committed' as const, versionId: 'v', priorTileId: 'before', currentTileId: 'after', alternateVersionId: null, projectUpdatedAt: 1, at: 1 } },
      { ...item(), ordinal: 1, documentRefId: 'photo-2', status: 'pending' as const }];
    const jobCard = projectJobActivity({ ...job(), batchSummary: { ...job().batchSummary!, total: 2 } }, jobItems, identity);
    const initial = seriesPreparationStateFixtureV1();
    const seriesCard = projectSeriesActivity({ ...initial, status: 'settled' as const, targets: [
      { documentRefId: 'target-1', phase: 'ready' as const, evidence: { draftId: 'd', graphDigest: 'g', outputDigest: 'o', proofDigest: 'p', sourceDigest: 's' } }] }, identity, []);
    for (const card of [jobCard, seriesCard]) {
      for (const line of [card.status, card.progress, card.detail, card.origin === 'live' ? null : COPY[card.origin]]) expect(line ?? '').not.toMatch(internal);
    }
    for (const line of Object.values(COPY)) if (typeof line === 'string') expect(line).not.toMatch(internal);
    // Zero counts are left out; anything that may not have finished is still said.
    expect(jobCard.progress).toBe('1 of 2 photos done');
    expect(jobCard.detail).toBe('1 saved · 1 not started');
    expect(activityOutcomeCopy(0, 2, 0, 0)).toBe('2 may not have finished');
  });
});
