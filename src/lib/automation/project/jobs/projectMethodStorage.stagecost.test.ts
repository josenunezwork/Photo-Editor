import { afterEach, expect, it, vi } from 'vitest';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { projectMethodTargetHead } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { projectMethodSource } from './projectMethodTypes';
import { sameCanonicalValue } from './projectMethodStorage';

afterEach(() => { vi.restoreAllMocks(); });

/** JSON.stringify calls made while staging photo 0 of a Saved-Look run whose plan holds `extra + 3` photos. */
async function stringifyCallsForStage(extra: number) {
  const base = await methodJobTestSetup();
  const clones = Array.from({ length: extra }, (_, index) => ({ ...base.sources[0]!, identity: `clone-${index}` }));
  const s = extra ? await methodJobTestSetup(undefined, false, clones) : base;
  const claim = await s.database.claim('method-job', 'tab', 100_000);
  if (claim.status !== 'claimed') throw new Error('Missing method job');
  const target = claim.job.plan.projectMethod!.targets[0]!;
  const prepared = await prepareProjectMethodItem({ source: s.sources[0]!, expected: projectMethodSource(target),
    definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined });
  if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
  const record = await createMethodCandidateRecord(claim.job.id, 0, prepared.result, undefined, projectMethodTargetHead(target));
  const spy = vi.spyOn(JSON, 'stringify');
  const result = await s.database.stageNextMethodItem(claim.job.id, claim.fence, record, claim.job.plan);
  const calls = spy.mock.calls.length;
  spy.mockRestore();
  expect(result).toMatchObject({ status: 'updated' });
  return { calls, targets: claim.job.plan.projectMethod!.targets.length };
}

it('staging a photo does not serialise the whole plan: cost is flat as the catalogue grows', async () => {
  const small = await stringifyCallsForStage(0);
  const large = await stringifyCallsForStage(120);
  expect(large.targets).toBeGreaterThan(small.targets + 100);
  expect(large.calls).toBe(small.calls);
}, 120_000);

it('sameCanonicalValue agrees with canonical-JSON equality, including its null-like leaves and key order', () => {
  const cases: Array<[unknown, unknown]> = [
    [{ a: 1, b: [1, { c: 'x' }] }, { b: [1, { c: 'x' }], a: 1 }],
    [{ a: 1 }, { a: 2 }], [{ a: 1 }, { a: 1, b: 1 }], [{ a: undefined }, { a: null }], [{ a: undefined }, {}],
    [[1, 2], [1, 2, 3]], [[], {}], [null, undefined], [Number.NaN, null], ['1', 1], [{ a: 'null' }, { a: null }], [0, -0],
  ];
  const expected = [true, false, false, true, false, false, false, true, true, false, false, true];
  expect(cases.map(([a, b]) => sameCanonicalValue(a, b))).toEqual(expected);
});
