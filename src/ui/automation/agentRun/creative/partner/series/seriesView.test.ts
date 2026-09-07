import type { SeriesPutBackJournalV1 } from '@/lib/automation/agent/creativePartner/series/seriesPutBack';
import { describe, expect, it } from 'vitest';
import type { SeriesPreparationStateV1, SeriesTargetPreparationStateV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { seriesPreparationStateFixtureV1, seriesPublicationJournalFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { countSeriesTargets, exactSeriesSelection, filterSeriesTargets, projectSeriesTargets } from './seriesView';

const evidence = { draftId: 'draft', graphDigest: 'g', outputDigest: 'o', proofDigest: 'p', sourceDigest: 's' };
function state(targets: readonly SeriesTargetPreparationStateV1[]): SeriesPreparationStateV1 {
  return { version: 'series-preparation-state-v1', status: 'stopped',
    scope: { version: 'series-preparation-scope-v1', seriesId: 'series', assignmentId: 'ask', scopeRevision: 1, projectId: 'project', exampleRefId: 'example', targetRefIds: targets.map(target => target.documentRefId) },
    budget: { version: 'series-work-budget-v1', seriesId: 'series', scopeRevision: 1, allowanceId: 'local', previousAllowanceId: null, providerAllowanceId: 'model-original',
      initialAttemptsLimit: 1, rebuildAttemptsLimit: 1, targetActiveMillisecondsLimit: 60000, setActiveMillisecondsLimit: 1200000, activeMillisecondsSpent: 10,
      targets: targets.map(target => ({ documentRefId: target.documentRefId, initialAttemptsSpent: target.phase === 'not-started' ? 0 : 1, rebuildAttemptsSpent: 0, activeMillisecondsSpent: 0 })) }, targets };
}
describe('Series all-target accounting', () => {
  it('preserves the stopped 9-ready / 1-failed / 13-not-started trace without implying any saved versions', () => {
    const prepared: SeriesTargetPreparationStateV1[] = Array.from({ length: 23 }, (_, index) => {
      const documentRefId = `photo-${index}`;
      if (index < 9) return { documentRefId, phase: 'ready', evidence };
      if (index === 9) return { documentRefId, phase: 'failed', reason: 'proof-unavailable', noPublication: {
        version: 'series-no-publication-v1', seriesId: 'series', scopeRevision: 1, documentRefId, attemptId: 'failed', disposition: 'not-dispatched' } };
      return { documentRefId, phase: 'not-started' };
    });
    const input = state(prepared);
    const before = JSON.stringify(input);
    const cards = projectSeriesTargets(input, [], ['photo-2']);
    const counts = countSeriesTargets(cards);
    expect(counts).toEqual({ total: 23, selected: 1, ready: 9, attention: 1, pending: 13, saved: 0, unchanged: 0, excluded: 0, unavailable: 0 });
    expect(counts.ready + counts.attention + counts.pending + counts.saved + counts.unchanged + counts.excluded + counts.unavailable).toBe(counts.total);
    expect(cards.map(card => card.documentRefId)).toEqual(input.scope.targetRefIds);
    expect(filterSeriesTargets(cards, 'all')).toHaveLength(23);
    expect(filterSeriesTargets(cards, 'attention').map(card => card.documentRefId)).toEqual(['photo-9']);
    expect(JSON.stringify(input)).toBe(before);
  });

  it('shows excluded, unavailable, unchanged, overflow and absent target state without dropping identity', () => {
    const input = state([{ documentRefId: 'a', phase: 'unchanged', evidence }, { documentRefId: 'b', phase: 'excluded' }, { documentRefId: 'c', phase: 'unavailable', reason: 'needs-source' }]);
    const expanded = { ...input, scope: { ...input.scope, targetRefIds: [...input.scope.targetRefIds, 'missing'] } };
    const cards = projectSeriesTargets(expanded, [{ documentRefId: 'overflow', name: 'Extra', sourceLabel: 'Source', thumbnailUrl: null, groupId: null, exampleName: null, changeSummary: null, preserveColorMood: false,
      outsideScope: { status: 'excluded', reason: 'Choose a smaller set' } }], []);
    expect(cards.map(card => card.documentRefId)).toEqual(['a', 'b', 'c', 'missing', 'overflow']);
    expect(countSeriesTargets(cards)).toMatchObject({ total: 5, unchanged: 1, excluded: 2, unavailable: 2 });
    expect(cards.every(card => !card.canSelect)).toBe(true);
  });

  it('projects only the canonical publication journal and treats hydrated dispatch as uncertain', async () => {
    const journal = await seriesPublicationJournalFixtureV1();
    const input = seriesPreparationStateFixtureV1();
    const target = journal.targets[0]!;
    const committed = { ...target, status: 'committed' as const, projectUpdatedAtAfter: 102, savedAt: 103 };
    const project = (targets: typeof journal.targets, live = false) => projectSeriesTargets(input, [], [], { journal: { ...journal, targets }, live });
    expect(project([committed])[0]).toMatchObject({ status: 'saved', canSelect: false, selected: false });
    expect(project([{ ...target, status: 'dispatching', expectedProjectUpdatedAt: 100, startedAt: 101 }])[0]?.status).toBe('unknown');
    expect(project([{ ...target, status: 'dispatching', expectedProjectUpdatedAt: 100, startedAt: 101 }], true)[0]?.status).toBe('saving');
    expect(project([{ ...target, status: 'refused', reason: 'stale-source', publicationDisposition: 'not-committed' }])[0]?.status).toBe('save-refused');
    expect(project(journal.targets)[0]?.status).toBe('save-not-started');
    expect(projectSeriesTargets(input, [], [], { journal: { ...journal, targets: [committed], manifest: {
      ...journal.manifest, scope: { ...journal.manifest.scope, scopeRevision: 2 } } }, live: false })[0]?.status).toBe('not-started');
    expect(projectSeriesTargets(input, [], [], { journal: { ...journal, targets: [committed], manifest: {
      ...journal.manifest, scope: { ...journal.manifest.scope, targetRefIds: [...journal.manifest.scope.targetRefIds].reverse() } } }, live: false })[0]?.status).toBe('not-started');
  });

  it('requires a separately correlated actual Put Back receipt and counts refused/uncertain outcomes once', async () => {
    const seed = await seriesPublicationJournalFixtureV1(); const source = seed.manifest.targets[0]!.sourceHead!;
    const target = { ...seed.targets[0]!, status: 'committed' as const, savedAt: 103, projectUpdatedAtAfter: 102 };
    const journal = { ...seed, targets: [target] };
    const restore: SeriesPutBackJournalV1 = { version: 'series-put-back-journal-v1', operationId: 'restore-1', jobId: journal.jobId,
      manifestDigest: journal.manifest.manifestDigest, documentRefId: target.documentRefId, projectId: journal.manifest.scope.projectId,
      projectIncarnation: journal.manifest.projectIncarnation, publicationId: target.publicationId, versionId: target.versionId,
      expectedProjectUpdatedAt: 104, expectedHeadTileDocumentId: target.nextHeadTileDocumentId, expectedHeadRevisionAtAdd: 1,
      expectedVersionTileDocumentId: source.headTileDocumentId, expectedVersionRevisionAtSave: source.headRevisionAtAdd ?? 0,
      expectedVersionSavedAt: target.savedAt, archiveVersionId: 'archive-1', savedAt: 105, reviewDigest: 'digest', status: 'restored', projectUpdatedAtAfter: 106, reason: null };
    const project = (receipt: SeriesPutBackJournalV1) => projectSeriesTargets(seriesPreparationStateFixtureV1(), [], [], { journal, live: true, putBackJournals: [receipt] });
    expect(project(restore)[0]!.status).toBe('put-back');
    expect(project({ ...restore, publicationId: 'foreign' })[0]!.status).toBe('saved');
    expect(project({ ...restore, expectedVersionTileDocumentId: 'foreign' })[0]!.status).toBe('saved');
    for (const receipt of [{ ...restore, status: 'refused' as const, projectUpdatedAtAfter: null, reason: 'publication-refused' as const },
      { ...restore, status: 'uncertain' as const, projectUpdatedAtAfter: null, reason: 'recovery-required' as const }]) {
      const counts = countSeriesTargets(project(receipt));
      expect(counts.attention).toBe(1);
      expect(counts.ready + counts.attention + counts.pending + counts.saved + counts.unchanged + counts.excluded + counts.unavailable).toBe(counts.total);
    }
  });
  it('binds the complete ordered selected set and rejects stale, duplicate, excluded or reordered IDs', () => {
    const cards = projectSeriesTargets(state([{ documentRefId: 'a', phase: 'ready', evidence }, { documentRefId: 'b', phase: 'ready', evidence }, { documentRefId: 'c', phase: 'excluded' }]), [], ['b', 'a']);
    expect(exactSeriesSelection(cards, ['b', 'a'], ['b', 'a'])).toBe(true);
    for (const [selected, reviewed] of [[[], []], [['a'], ['b']], [['a', 'b'], ['b', 'a']], [['a', 'a'], ['a', 'a']], [['c'], ['c']], [['unknown'], ['unknown']]]) {
      expect(exactSeriesSelection(cards, selected!, reviewed!)).toBe(false);
    }
  });
});
