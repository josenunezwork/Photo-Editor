import type { SeriesPreparationScopeV1, SeriesWorkBudgetV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseSeriesPreparationScopeV1, parseSeriesWorkBudgetV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';

/** Local work accounting only; a provider allowance ID is correlation, never a new grant. */
export function createSeriesWorkBudgetV1(scopeValue: SeriesPreparationScopeV1, allowance: Readonly<{
  allowanceId: string; previousAllowanceId: string | null; providerAllowanceId: string | null;
}>): SeriesWorkBudgetV1 | null {
  const scope = parseSeriesPreparationScopeV1(scopeValue);
  if (!scope) return null;
  return parseSeriesWorkBudgetV1({ version: 'series-work-budget-v1', seriesId: scope.seriesId, scopeRevision: scope.scopeRevision,
    ...allowance, initialAttemptsLimit: 1, rebuildAttemptsLimit: 1, targetActiveMillisecondsLimit: 60000,
    setActiveMillisecondsLimit: 1200000, activeMillisecondsSpent: 0,
    targets: scope.targetRefIds.map(documentRefId => ({ documentRefId, initialAttemptsSpent: 0, rebuildAttemptsSpent: 0, activeMillisecondsSpent: 0 })) });
}

/** Reserve before dispatch. Failed, cancelled and overrun work is never refunded. */
export function reserveSeriesWorkV1(value: SeriesWorkBudgetV1, documentRefId: string, kind: 'initial' | 'exact-rebuild'): SeriesWorkBudgetV1 | null {
  const budget = parseSeriesWorkBudgetV1(value);
  const target = budget?.targets.find(entry => entry.documentRefId === documentRefId);
  if (!budget || !target || budget.activeMillisecondsSpent >= budget.setActiveMillisecondsLimit
    || target.activeMillisecondsSpent >= budget.targetActiveMillisecondsLimit) return null;
  if (kind === 'initial' ? target.initialAttemptsSpent !== 0 : kind !== 'exact-rebuild'
    || target.initialAttemptsSpent !== 1 || target.rebuildAttemptsSpent !== 0) return null;
  return parseSeriesWorkBudgetV1({ ...budget, targets: budget.targets.map(entry => entry.documentRefId !== documentRefId ? entry : {
    ...entry, ...(kind === 'initial' ? { initialAttemptsSpent: 1 } : { rebuildAttemptsSpent: 1 }),
  }) });
}

/** Observed elapsed cost can exceed a limit. Retain that fact and refuse later dispatch. */
export function chargeSeriesWorkV1(value: SeriesWorkBudgetV1, documentRefId: string, elapsedMilliseconds: number): SeriesWorkBudgetV1 | null {
  const budget = parseSeriesWorkBudgetV1(value);
  const target = budget?.targets.find(entry => entry.documentRefId === documentRefId);
  if (!budget || !target || target.initialAttemptsSpent !== 1 || !Number.isSafeInteger(elapsedMilliseconds) || elapsedMilliseconds < 0) return null;
  return parseSeriesWorkBudgetV1({ ...budget, activeMillisecondsSpent: budget.activeMillisecondsSpent + elapsedMilliseconds,
    targets: budget.targets.map(entry => entry.documentRefId !== documentRefId ? entry : {
      ...entry, activeMillisecondsSpent: entry.activeMillisecondsSpent + elapsedMilliseconds,
    }) });
}

export function remainingSeriesWorkMillisecondsV1(value: SeriesWorkBudgetV1, documentRefId: string): number {
  const budget = parseSeriesWorkBudgetV1(value);
  const target = budget?.targets.find(entry => entry.documentRefId === documentRefId);
  return budget && target ? Math.max(0, Math.min(budget.setActiveMillisecondsLimit - budget.activeMillisecondsSpent,
    budget.targetActiveMillisecondsLimit - target.activeMillisecondsSpent)) : 0;
}
