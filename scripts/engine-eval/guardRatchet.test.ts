import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import {
  collectCoreFlowGuardCounters,
  CORE_FLOW_GUARD_IDS,
  type CoreFlowGuardId,
  type GuardCounterTriple,
} from './guardCensusCoreFlow';
import {
  CENSUS_EXECUTION_TARGETS,
  guardCounts,
  ratchetCounterIssues,
  ratchetIssues,
  REQUIRED_GUARD_TARGETS,
  type GuardCeilings,
  type GuardCounts,
  type GuardRatchetFloorSpec,
} from './guardRatchet';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

const executedAll: Readonly<Record<string, number>> = {
  ...Object.fromEntries(CENSUS_EXECUTION_TARGETS.map(target => [target, 2])),
  overlayStrokeFootprint: 7,
  knockoutShadow: 3,
  removalCompetition: 6,
  workerRetry: 3,
};

const syntheticCounters = Object.fromEntries(
  CORE_FLOW_GUARD_IDS.map(id => [id, { reached: 3, triggered: 2, adversarialRejected: 2 }]),
) as Readonly<Record<CoreFlowGuardId, GuardCounterTriple>>;

const syntheticFloors: GuardRatchetFloorSpec = {
  schema: 1,
  revision: '40bf5141ddef50b77fa95d66a93f2a1f07f2cf23',
  executionFloors: Object.fromEntries(REQUIRED_GUARD_TARGETS.map(target => [target, 1])) as GuardRatchetFloorSpec['executionFloors'],
  guardCounterFloors: syntheticCounters,
};

const counts: GuardCounts = {
  neighbourCells: 456, neighbourFailing: 2, workerCells: 450, workerFailing: 3, censusUnexpected: 2,
  neverEvaluated: 390, neverFired: 540, predicates: 980, replayCases: 52, physicsCases: 28,
  executed: executedAll,
  guardCounters: syntheticCounters,
  failures: { neighbours: ['existing'], worker: [], census: ['known-open-1', 'known-open-2'] },
};
const baseline: GuardCeilings = {
  neighbourCells: counts.neighbourCells,
  neighbourFailing: counts.neighbourFailing,
  workerCells: counts.workerCells,
  workerFailing: counts.workerFailing,
  censusUnexpected: counts.censusUnexpected,
  neverEvaluated: counts.neverEvaluated,
  neverFired: counts.neverFired,
  predicates: counts.predicates,
  replayCases: counts.replayCases,
  physicsCases: counts.physicsCases,
  failures: counts.failures,
  revision: '40bf5141ddef50b77fa95d66a93f2a1f07f2cf23',
};

it('fails a rise in each count independently and accepts reductions', () => {
  expect(ratchetIssues(counts, baseline, syntheticFloors)).toEqual([]);
  for (const key of ['neighbourFailing', 'workerFailing', 'censusUnexpected', 'neverEvaluated', 'neverFired'] as const) {
    expect(ratchetIssues({ ...counts, [key]: counts[key] + 1 }, baseline, syntheticFloors)).toHaveLength(1);
    expect(ratchetIssues({ ...counts, [key]: counts[key] - 1 }, baseline, syntheticFloors)).toEqual([]);
  }
});

it('rejects a different failing cell even when the count is unchanged', () => {
  expect(ratchetIssues({ ...counts, failures: { ...counts.failures, neighbours: ['new'] } }, baseline))
    .toEqual(['neighbours added 1 failing cells.']);
  expect(ratchetIssues({ ...counts, failures: { ...counts.failures, census: ['known-open-1', 'new-census-failure'] } }, baseline))
    .toEqual(['census added 1 failing cells.']);
});

it('rejects a smaller bank and an unevaluated targeted guard even when failures fall', () => {
  expect(ratchetIssues({ ...counts, replayCases: 51, neighbourFailing: 0,
    executed: { ...counts.executed, knockoutShadow: 0, reviewFinalists: 0, prepareSubjectRecolor: 0, computePeakRiskWindows: 0 },
  }, baseline)).toEqual([
    'replayCases fell from 52 to 51.',
    'reviewFinalists did not execute.',
    'prepareSubjectRecolor did not execute.',
    'computePeakRiskWindows did not execute.',
    'knockoutShadow did not execute.',
  ]);
});

it('counts failed cells once across multiple observations and separates never fired from never evaluated', () => {
  const cell = { id: 'attack', grid: 'preview', counts: { protected: 1, exterior: 1, excluded: 0, alpha: 0, edited: 0 } };
  const observed = guardCounts([
    { ...cell, route: 'initial' }, { ...cell, route: 'terminal' },
  ], [{ ...cell, route: 'worker',
    counts: { protected: 0, exterior: 0, excluded: 0, alpha: 0, edited: 1, hardwareReconstruction: 81 },
  }], {
    revision: baseline.revision,
    cases: [{ id: 'replay/1', bank: 'replay', allowed: true, expected: true }, { id: 'control/bad', bank: 'adversarial', allowed: true, expected: false }],
    executedCells: {},
    predicates: [{ neverFired: true, unexercised: false }, { neverFired: true, unexercised: true }],
  });
  expect(observed).toMatchObject({ neighbourCells: 1, neighbourFailing: 1, workerCells: 1, workerFailing: 1,
    censusUnexpected: 1, neverEvaluated: 1, neverFired: 2, failures: { census: ['control/bad'] } });
});

it('verifies every census execution target exists in the instrumented modules', async () => {
  const viteConfig = await readFile(join(here, 'guardCensus.vite.ts'), 'utf8');
  const paths = [...viteConfig.matchAll(/\['([^']+\.ts)'/g)].map(match => match[1]!);
  const sources = await Promise.all(paths.map(rel => readFile(join(repoRoot, rel), 'utf8')));
  const missing = CENSUS_EXECUTION_TARGETS.filter(
    target => !sources.some(src => new RegExp(`\\b${target}\\b`).test(src)),
  );
  expect(missing).toEqual([]);
});

it('locks non-vacuous { reached, triggered, adversarialRejected } floors in guardRatchet.json', async () => {
  const committed = JSON.parse(await readFile(join(here, 'guardRatchet.json'), 'utf8')) as GuardRatchetFloorSpec;
  const observed = await collectCoreFlowGuardCounters();
  expect(ratchetCounterIssues(observed, committed)).toEqual([]);

  for (const field of ['reached', 'triggered', 'adversarialRejected'] as const) {
    const zeroed = {
      ...observed,
      surgicalRepairWitness: { ...observed.surgicalRepairWitness, [field]: 0 },
    };
    expect(ratchetCounterIssues(zeroed, committed)).toContain('surgicalRepairWitness is vacuous or missing in guardCounters.');
  }

  const belowFloor = {
    ...observed,
    overlayStrokeFootprint: {
      ...observed.overlayStrokeFootprint,
      adversarialRejected: committed.guardCounterFloors.overlayStrokeFootprint.adversarialRejected - 1,
    },
  };
  expect(ratchetCounterIssues(belowFloor, committed)).toEqual([
    `overlayStrokeFootprint.adversarialRejected fell from ${committed.guardCounterFloors.overlayStrokeFootprint.adversarialRejected} to ${committed.guardCounterFloors.overlayStrokeFootprint.adversarialRejected - 1}.`,
  ]);
});
