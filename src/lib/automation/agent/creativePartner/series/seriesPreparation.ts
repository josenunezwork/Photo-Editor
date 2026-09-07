import type { CreativeAssignmentRefusalV1, SeriesPreparationScopeV1, SeriesPreparationStateV1, SeriesPreparedEvidenceV1, SeriesTargetPreparationStateV1, SeriesWorkBudgetV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseSeriesPreparationStateV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { chargeSeriesWorkV1, reserveSeriesWorkV1 } from './seriesBudget';

type Correlation = Readonly<{ seriesId: string; scopeRevision: number }>;
export type SeriesPreparationEventV1 = Correlation & (
  | Readonly<{ type: 'begin-target'; documentRefId: string; attemptId: string; kind: 'initial' | 'exact-rebuild' }>
  | Readonly<{ type: 'settle-target'; documentRefId: string; attemptId: string; elapsedMilliseconds: number; outcome:
      | Readonly<{ phase: 'ready' | 'unchanged'; evidence: SeriesPreparedEvidenceV1 }>
      | Readonly<{ phase: 'failed'; reason: CreativeAssignmentRefusalV1 }>
      | Readonly<{ phase: 'unavailable' | 'needs-decision'; reason: CreativeAssignmentRefusalV1 }> }>
  | Readonly<{ type: 'classify-target'; documentRefId: string; outcome: Readonly<{ phase: 'excluded' }> | Readonly<{ phase: 'unavailable' | 'needs-decision'; reason: CreativeAssignmentRefusalV1 }> }>
  | Readonly<{ type: 'stop' }>
);

export function createSeriesPreparationV1(scope: SeriesPreparationScopeV1, budget: SeriesWorkBudgetV1): SeriesPreparationStateV1 | null {
  return parseSeriesPreparationStateV1({ version: 'series-preparation-state-v1', scope, budget, status: 'idle',
    targets: scope.targetRefIds.map(documentRefId => ({ documentRefId, phase: 'not-started' })) });
}

function replaceTarget(state: SeriesPreparationStateV1, target: SeriesTargetPreparationStateV1, budget: SeriesWorkBudgetV1): SeriesPreparationStateV1 | null {
  const targets = state.targets.map(entry => entry.documentRefId === target.documentRefId ? target : entry);
  const active = targets.some(entry => entry.phase === 'preparing');
  const status = state.status === 'stopping' ? active ? 'stopping' : 'stopped'
    : active ? 'preparing' : targets.some(entry => entry.phase === 'not-started') ? 'idle' : 'settled';
  return parseSeriesPreparationStateV1({ ...state, budget, targets, status });
}

function sameEvidence(left: SeriesPreparedEvidenceV1, right: SeriesPreparedEvidenceV1): boolean {
  return left.draftId === right.draftId && left.graphDigest === right.graphDigest && left.outputDigest === right.outputDigest
    && left.proofDigest === right.proofDigest && left.sourceDigest === right.sourceDigest;
}

/** Pure projection. Accepted events do not prove native evidence or authorize publication. */
export function reduceSeriesPreparationV1(value: SeriesPreparationStateV1, event: SeriesPreparationEventV1): SeriesPreparationStateV1 | null {
  const state = parseSeriesPreparationStateV1(value);
  if (!state || state.scope.seriesId !== event.seriesId || state.scope.scopeRevision !== event.scopeRevision) return null;
  if (event.type === 'stop') return parseSeriesPreparationStateV1({ ...state,
    status: state.targets.some(target => target.phase === 'preparing') ? 'stopping' : 'stopped' });
  const target = state.targets.find(entry => entry.documentRefId === event.documentRefId);
  if (!target) return null;
  switch (event.type) {
    case 'begin-target': {
      if (state.status === 'stopping' || state.status === 'stopped' || state.targets.some(entry => entry.phase === 'preparing')) return null;
      if (event.kind === 'initial' ? target.phase !== 'not-started' : event.kind !== 'exact-rebuild' || target.phase !== 'ready') return null;
      const budget = reserveSeriesWorkV1(state.budget, target.documentRefId, event.kind);
      if (!budget) return null;
      const next: SeriesTargetPreparationStateV1 = event.kind === 'initial'
        ? { documentRefId: target.documentRefId, phase: 'preparing', kind: 'initial', attemptId: event.attemptId, retainedEvidence: null }
        : { documentRefId: target.documentRefId, phase: 'preparing', kind: 'exact-rebuild', attemptId: event.attemptId,
          retainedEvidence: (target as Extract<SeriesTargetPreparationStateV1, { evidence: SeriesPreparedEvidenceV1 }>).evidence };
      return replaceTarget(state, next, budget);
    }
    case 'settle-target': {
      if (target.phase !== 'preparing' || target.attemptId !== event.attemptId) return null;
      const budget = chargeSeriesWorkV1(state.budget, target.documentRefId, event.elapsedMilliseconds);
      if (!budget) return null;
      let outcome = event.outcome;
      if (target.kind === 'exact-rebuild' && (outcome.phase === 'ready' || outcome.phase === 'unchanged')
        && (outcome.phase !== 'ready' || !sameEvidence(target.retainedEvidence, outcome.evidence))) outcome = { phase: 'failed', reason: 'proof-unavailable' };
      const next: SeriesTargetPreparationStateV1 = outcome.phase === 'failed'
        ? { documentRefId: target.documentRefId, phase: 'failed', reason: outcome.reason, noPublication: {
          version: 'series-no-publication-v1', seriesId: state.scope.seriesId, scopeRevision: state.scope.scopeRevision,
          documentRefId: target.documentRefId, attemptId: target.attemptId, disposition: 'not-dispatched',
        } } : { documentRefId: target.documentRefId, ...outcome };
      return replaceTarget(state, next, budget);
    }
    case 'classify-target':
      if (state.status === 'stopping' || state.status === 'stopped' || target.phase !== 'not-started') return null;
      return replaceTarget(state, { documentRefId: target.documentRefId, ...event.outcome }, state.budget);
  }
}
