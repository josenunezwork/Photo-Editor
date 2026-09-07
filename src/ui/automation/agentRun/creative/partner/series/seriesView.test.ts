import { describe, expect, it } from 'vitest';
import type { SeriesPreparationStateV1, SeriesTargetPreparationStateV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { AutomationJobItem } from '@/lib/automation/project/jobs/types';
import { countSeriesTargets, exactSeriesSelection, filterSeriesTargets, projectSeriesTargets } from './seriesView';

const evidence = { draftId: 'draft', graphDigest: 'g', outputDigest: 'o', proofDigest: 'p', sourceDigest: 's' };
function state(targets: readonly SeriesTargetPreparationStateV1[]): SeriesPreparationStateV1 {
  return { version: 'series-preparation-state-v1', status: 'stopped',
    scope: { version: 'series-preparation-scope-v1', seriesId: 'series', assignmentId: 'ask', scopeRevision: 1, projectId: 'project', exampleRefId: 'example', targetRefIds: targets.map(target => target.documentRefId) },
    budget: { version: 'series-work-budget-v1', seriesId: 'series', scopeRevision: 1, allowanceId: 'local', previousAllowanceId: null, providerAllowanceId: 'model-original',
      initialAttemptsLimit: 1, rebuildAttemptsLimit: 1, targetActiveMillisecondsLimit: 60000, setActiveMillisecondsLimit: 1200000, activeMillisecondsSpent: 10,
      targets: targets.map(target => ({ documentRefId: target.documentRefId, initialAttemptsSpent: target.phase === 'not-started' ? 0 : 1, rebuildAttemptsSpent: 0, activeMillisecondsSpent: 0 })) }, targets };
}
function item(overrides: Partial<AutomationJobItem>): AutomationJobItem {
  return { jobId: 'job', ordinal: 0, attachmentId: 'attachment', documentRefId: 'photo', status: 'succeeded', startedAt: 0, endedAt: 1, exportCount: 0, skipReason: null, ...overrides };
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

  it('requires correlated saved evidence; a verdict or successful job item alone is not publication', () => {
    const input = state([{ documentRefId: 'photo', phase: 'ready', evidence }]);
    const verdict = item({ reviewDecision: 'kept' });
    const project = (items: readonly AutomationJobItem[], scopeRevision = 1) => projectSeriesTargets(input, [], ['photo'], { seriesId: 'series', scopeRevision, jobId: 'job', items });
    expect(project([verdict])[0]?.status).toBe('ready');
    const saved = item({ libraryVersion: { version: 1, state: 'committed', versionId: 'v', priorTileId: 'prior', currentTileId: 'current', alternateVersionId: null, projectUpdatedAt: 1, at: 1 } });
    expect(project([saved])[0]).toMatchObject({ status: 'saved', canSelect: false, selected: false });
    expect(project([saved], 2)[0]?.status).toBe('ready');
    expect(project([{ ...saved, jobId: 'other' }])[0]?.status).toBe('ready');
    expect(project([{ ...saved, status: 'uncertain' }])[0]?.status).toBe('unknown');
  });

  it('binds the complete ordered selected set and rejects stale, duplicate, excluded or reordered IDs', () => {
    const cards = projectSeriesTargets(state([{ documentRefId: 'a', phase: 'ready', evidence }, { documentRefId: 'b', phase: 'ready', evidence }, { documentRefId: 'c', phase: 'excluded' }]), [], ['b', 'a']);
    expect(exactSeriesSelection(cards, ['b', 'a'], ['b', 'a'])).toBe(true);
    for (const [selected, reviewed] of [[[], []], [['a'], ['b']], [['a', 'b'], ['b', 'a']], [['a', 'a'], ['a', 'a']], [['c'], ['c']], [['unknown'], ['unknown']]]) {
      expect(exactSeriesSelection(cards, selected!, reviewed!)).toBe(false);
    }
  });
});
