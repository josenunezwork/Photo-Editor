import { describe, expect, it } from 'vitest';
import { creativeAssignmentViewFixtureV1, seriesPreparationStateFixtureV1, seriesPublicationJournalFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createInteractiveAgentRunJobPlan, type AutomationJobItem, type AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { ACTIVITY_COPY as COPY, activityProgressCopy } from './activityCopy';
import { groupActivityCards, projectAssignmentActivity, projectJobActivity, projectSeriesActivity } from './activityProjection';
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
});
