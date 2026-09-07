import { describe, expect, it } from 'vitest';
import { seriesPreparationStateFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { chargeSeriesWorkV1, createSeriesWorkBudgetV1, remainingSeriesWorkMillisecondsV1, reserveSeriesWorkV1 } from './seriesBudget';

describe('series local work accounting', () => {
  it('has one set-wide provider correlation and finite per-target local attempts', () => {
    const fixture = seriesPreparationStateFixtureV1();
    const budget = createSeriesWorkBudgetV1(fixture.scope, { allowanceId: 'new-local', previousAllowanceId: 'prior-local', providerAllowanceId: 'same-provider' })!;
    expect(budget).toMatchObject({ previousAllowanceId: 'prior-local', providerAllowanceId: 'same-provider', activeMillisecondsSpent: 0 });
    const initial = reserveSeriesWorkV1(budget, 'target-1', 'initial')!;
    expect(reserveSeriesWorkV1(initial, 'target-1', 'initial')).toBeNull();
    expect(reserveSeriesWorkV1(budget, 'target-2', 'exact-rebuild')).toBeNull();
    const rebuilt = reserveSeriesWorkV1(initial, 'target-1', 'exact-rebuild')!;
    expect(reserveSeriesWorkV1(rebuilt, 'target-1', 'exact-rebuild')).toBeNull();
    expect(budget.targets[0]?.initialAttemptsSpent).toBe(0);
  });

  it('retains observed target overruns and rejects invalid or overflowing costs', () => {
    const initial = reserveSeriesWorkV1(seriesPreparationStateFixtureV1().budget, 'target-1', 'initial')!;
    const overrun = chargeSeriesWorkV1(initial, 'target-1', 60001)!;
    expect(overrun.activeMillisecondsSpent).toBe(60001);
    expect(overrun.targets[0]?.activeMillisecondsSpent).toBe(60001);
    expect(remainingSeriesWorkMillisecondsV1(overrun, 'target-1')).toBe(0);
    expect(reserveSeriesWorkV1(overrun, 'target-1', 'exact-rebuild')).toBeNull();
    expect(reserveSeriesWorkV1(overrun, 'target-2', 'initial')).not.toBeNull();
    for (const invalid of [-1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER]) expect(chargeSeriesWorkV1(overrun, 'target-1', invalid)).toBeNull();
    expect(chargeSeriesWorkV1(initial, 'target-2', 1)).toBeNull();
  });

  it('stops dispatch at the set limit even while remaining targets have unused allowance', () => {
    const scope = { ...seriesPreparationStateFixtureV1().scope, targetRefIds: Array.from({ length: 23 }, (_, index) => `target-${index}`) };
    let budget = createSeriesWorkBudgetV1(scope, { allowanceId: 'local-1', previousAllowanceId: null, providerAllowanceId: 'provider-1' })!;
    for (const documentRefId of scope.targetRefIds.slice(0, 20)) {
      budget = reserveSeriesWorkV1(budget, documentRefId, 'initial')!;
      budget = chargeSeriesWorkV1(budget, documentRefId, 60000)!;
    }
    expect(budget.activeMillisecondsSpent).toBe(1200000);
    expect(budget.targets[20]?.initialAttemptsSpent).toBe(0);
    expect(remainingSeriesWorkMillisecondsV1(budget, 'target-20')).toBe(0);
    expect(reserveSeriesWorkV1(budget, 'target-20', 'initial')).toBeNull();
    expect(budget.providerAllowanceId).toBe('provider-1');
  });
});
