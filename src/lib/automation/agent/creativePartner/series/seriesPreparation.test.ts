import { describe, expect, it } from 'vitest';
import { seriesPreparationStateFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { SeriesPreparationStateV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createSeriesPreparationV1, reduceSeriesPreparationV1 } from './seriesPreparation';

const correlation = { seriesId: 'series-1', scopeRevision: 1 } as const;
const evidence = { draftId: 'draft-1', graphDigest: 'a'.repeat(64), outputDigest: 'b'.repeat(64), proofDigest: 'c'.repeat(64), sourceDigest: 'd'.repeat(64) };
function begin(state = seriesPreparationStateFixtureV1(), documentRefId = 'target-1', attemptId = 'attempt-1') {
  return reduceSeriesPreparationV1(state, { ...correlation, type: 'begin-target', documentRefId, attemptId, kind: 'initial' })!;
}
function ready(state: SeriesPreparationStateV1) {
  return reduceSeriesPreparationV1(state, { ...correlation, type: 'settle-target', documentRefId: 'target-1', attemptId: 'attempt-1', elapsedMilliseconds: 100,
    outcome: { phase: 'ready', evidence } })!;
}

describe('series preparation projection', () => {
  it('reserves one target and rejects stale, duplicate and concurrent settlement', () => {
    const original = seriesPreparationStateFixtureV1();
    expect(createSeriesPreparationV1(original.scope, original.budget)).toEqual(original);
    const active = begin(original);
    expect(active.status).toBe('preparing');
    expect(begin(active, 'target-2')).toBeNull();
    const settlement = { ...correlation, type: 'settle-target' as const, documentRefId: 'target-1', attemptId: 'attempt-1', elapsedMilliseconds: 100, outcome: { phase: 'ready' as const, evidence } };
    expect(reduceSeriesPreparationV1(active, { ...settlement, scopeRevision: 2 })).toBeNull();
    expect(reduceSeriesPreparationV1(active, { ...settlement, attemptId: 'stale' })).toBeNull();
    const complete = ready(active);
    expect(complete.status).toBe('idle');
    expect(complete.budget.activeMillisecondsSpent).toBe(100);
    expect(reduceSeriesPreparationV1(complete, settlement)).toBeNull();
    expect(original.budget.activeMillisecondsSpent).toBe(0);
  });

  it('Stop lets the active detached result settle and never restarts remaining work', () => {
    const stopping = reduceSeriesPreparationV1(begin(), { ...correlation, type: 'stop' })!;
    expect(stopping.status).toBe('stopping');
    expect(begin(stopping, 'target-2')).toBeNull();
    const stopped = ready(stopping);
    expect(stopped.status).toBe('stopped');
    expect(stopped.targets.map(target => target.phase)).toEqual(['ready', 'not-started']);
    expect(begin(stopped, 'target-2')).toBeNull();
    expect(reduceSeriesPreparationV1(stopped, { ...correlation, type: 'begin-target', documentRefId: 'target-1', attemptId: 'rebuild', kind: 'exact-rebuild' })).toBeNull();
    expect(reduceSeriesPreparationV1(stopped, { ...correlation, type: 'stop' })).toEqual(stopped);
  });

  it('records no-dispatch failure without refunding or granting same-allowance retry', () => {
    const failed = reduceSeriesPreparationV1(begin(), { ...correlation, type: 'settle-target', documentRefId: 'target-1', attemptId: 'attempt-1', elapsedMilliseconds: 21,
      outcome: { phase: 'failed', reason: 'proof-unavailable' } })!;
    expect(failed.targets[0]).toMatchObject({ phase: 'failed', noPublication: { ...correlation, documentRefId: 'target-1', attemptId: 'attempt-1', disposition: 'not-dispatched' } });
    expect(failed.budget.targets[0]).toMatchObject({ initialAttemptsSpent: 1, activeMillisecondsSpent: 21 });
    expect(begin(failed)).toBeNull();
    expect(begin(failed, 'target-2', 'attempt-2')).not.toBeNull();
  });

  it('retains exact evidence through rebuild and refuses changed native results', () => {
    const prepared = ready(begin());
    const rebuilding = reduceSeriesPreparationV1(prepared, { ...correlation, type: 'begin-target', documentRefId: 'target-1', attemptId: 'rebuild', kind: 'exact-rebuild' })!;
    expect(rebuilding.targets[0]).toMatchObject({ retainedEvidence: evidence });
    const settlement = { ...correlation, type: 'settle-target' as const, documentRefId: 'target-1', attemptId: 'rebuild', elapsedMilliseconds: 200 };
    const exact = reduceSeriesPreparationV1(rebuilding, { ...settlement, outcome: { phase: 'ready', evidence } })!;
    expect(exact.targets[0]).toEqual(prepared.targets[0]);
    expect(exact.budget.activeMillisecondsSpent).toBe(300);
    expect(reduceSeriesPreparationV1(exact, { ...correlation, type: 'begin-target', documentRefId: 'target-1', attemptId: 'third', kind: 'exact-rebuild' })).toBeNull();
    const changed = reduceSeriesPreparationV1(rebuilding, { ...settlement, outcome: { phase: 'ready', evidence: { ...evidence, outputDigest: 'e'.repeat(64) } } })!;
    expect(changed.targets[0]).toMatchObject({ phase: 'failed', reason: 'proof-unavailable' });
  });

  it('requires checked evidence for unchanged and retains every excluded or unavailable target', () => {
    const active = begin();
    const unchanged = reduceSeriesPreparationV1(active, { ...correlation, type: 'settle-target', documentRefId: 'target-1', attemptId: 'attempt-1', elapsedMilliseconds: 100,
      outcome: { phase: 'unchanged', evidence } })!;
    const settled = reduceSeriesPreparationV1(unchanged, { ...correlation, type: 'classify-target', documentRefId: 'target-2', outcome: { phase: 'excluded' } })!;
    expect(settled.status).toBe('settled');
    expect(settled.targets.map(target => target.phase)).toEqual(['unchanged', 'excluded']);
    expect(settled.budget.targets[1]?.initialAttemptsSpent).toBe(0);
    expect(reduceSeriesPreparationV1(active, { ...correlation, type: 'settle-target', documentRefId: 'target-1', attemptId: 'attempt-1', elapsedMilliseconds: 100,
      outcome: { phase: 'unchanged', evidence: { ...evidence, proofDigest: '' } } })).toBeNull();
    const unavailable = reduceSeriesPreparationV1(seriesPreparationStateFixtureV1(), { ...correlation, type: 'classify-target', documentRefId: 'target-1', outcome: { phase: 'unavailable', reason: 'needs-source' } })!;
    expect(unavailable.targets).toHaveLength(2);
  });
});
