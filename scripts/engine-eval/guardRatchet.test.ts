import { expect, it } from 'vitest';
import { guardCounts, ratchetIssues, type GuardCeilings, type GuardCounts } from './guardRatchet';

const counts: GuardCounts = {
  neighbourCells: 444, neighbourFailing: 2, workerCells: 450, workerFailing: 3,
  neverEvaluated: 390, neverFired: 540, predicates: 740, replayCases: 52, physicsCases: 28,
  executed: { overlayStrokeFootprint: 7, evaluatePersonSafety: 2, knockoutShadow: 3, removalCompetition: 6, workerRetry: 3 },
  failures: { neighbours: ['existing'], worker: [] },
};
const baseline: GuardCeilings = { ...counts, revision: '40bf5141ddef50b77fa95d66a93f2a1f07f2cf23' };

it('fails a rise in each count independently and accepts reductions', () => {
  expect(ratchetIssues(counts, baseline)).toEqual([]);
  for (const key of ['neighbourFailing', 'workerFailing', 'neverEvaluated', 'neverFired'] as const) {
    expect(ratchetIssues({ ...counts, [key]: counts[key] + 1 }, baseline)).toHaveLength(1);
    expect(ratchetIssues({ ...counts, [key]: counts[key] - 1 }, baseline)).toEqual([]);
  }
});

it('rejects a different failing cell even when the count is unchanged', () => {
  expect(ratchetIssues({ ...counts, failures: { neighbours: ['new'], worker: [] } }, baseline))
    .toEqual(['neighbours added 1 failing cells.']);
});

it('rejects a smaller bank and an unevaluated targeted guard even when failures fall', () => {
  expect(ratchetIssues({ ...counts, replayCases: 51, neighbourFailing: 0,
    executed: { ...counts.executed, knockoutShadow: 0 },
  }, baseline)).toEqual(['replayCases fell from 52 to 51.', 'knockoutShadow did not execute.']);
});

it('counts failed cells once across multiple observations and separates never fired from never evaluated', () => {
  const cell = { id: 'attack', grid: 'preview', counts: { protected: 1, exterior: 1, excluded: 0, alpha: 0, edited: 0 } };
  const observed = guardCounts([
    { ...cell, route: 'initial' }, { ...cell, route: 'terminal' },
  ], [{ ...cell, route: 'worker',
    counts: { protected: 0, exterior: 0, excluded: 0, alpha: 0, edited: 1, hardwareReconstruction: 81 },
  }], {
    revision: baseline.revision, cases: [{ bank: 'replay' }], executedCells: {},
    predicates: [{ neverFired: true, unexercised: false }, { neverFired: true, unexercised: true }],
  });
  expect(observed).toMatchObject({ neighbourCells: 1, neighbourFailing: 1, workerCells: 1, workerFailing: 1,
    neverEvaluated: 1, neverFired: 2 });
});
