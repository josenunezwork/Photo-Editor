import { afterEach, expect, it, vi } from 'vitest';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { projectMethodTargetHead } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { projectMethodSource } from './projectMethodTypes';
import { sameCanonicalValue } from './projectMethodStorage';

afterEach(() => { vi.restoreAllMocks(); });

/**
 * JSON.stringify calls on the plan's own leaf strings (each target's document id) made while staging photo 0 of a
 * Saved-Look run whose plan holds `extra + 3` photos. Unrelated stringify calls (warm-up, other code in the worker)
 * never carry a plan id, so they cannot move this count. `probe` is the same count for one serialisation by the old
 * canonicalJson, proving the spy sees plan serialisation at all.
 */
async function planStringifyCalls(extra: number) {
  const base = await methodJobTestSetup();
  const clones = Array.from({ length: extra }, (_, index) => ({ ...base.sources[0]!, identity: `clone-${index}` }));
  const s = extra ? await methodJobTestSetup(undefined, false, clones) : base;
  const claim = await s.database.claim('method-job', 'tab', 100_000);
  if (claim.status !== 'claimed') throw new Error('Missing method job');
  const targets = claim.job.plan.projectMethod!.targets;
  const ids = new Set(targets.map(target => target.documentRefId));
  const countPlanCalls = (run: () => unknown) => {
    const spy = vi.spyOn(JSON, 'stringify');
    try { run(); } finally { /* restored below */ }
    const calls = spy.mock.calls.filter(([value]) => typeof value === 'string' && ids.has(value)).length;
    spy.mockRestore();
    return calls;
  };
  const probe = countPlanCalls(() => oldCanonicalJson(claim.job.plan));
  const target = targets[0]!;
  const prepared = await prepareProjectMethodItem({ source: s.sources[0]!, expected: projectMethodSource(target),
    definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined });
  if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
  const record = await createMethodCandidateRecord(claim.job.id, 0, prepared.result, undefined, projectMethodTargetHead(target));
  const spy = vi.spyOn(JSON, 'stringify');
  const result = await s.database.stageNextMethodItem(claim.job.id, claim.fence, record, claim.job.plan);
  const calls = spy.mock.calls.filter(([value]) => typeof value === 'string' && ids.has(value)).length;
  spy.mockRestore();
  expect(result).toMatchObject({ status: 'updated' });
  return { calls, probe, targets: targets.length };
}

it('staging a photo does not serialise the whole plan: plan leaves stringified per photo stay flat as the catalogue grows', async () => {
  const small = await planStringifyCalls(0);
  const large = await planStringifyCalls(120);
  expect(large.targets).toBeGreaterThan(small.targets + 100);
  // The probe is non-vacuous: one old serialisation touches every target id.
  expect(small.probe).toBeGreaterThanOrEqual(small.targets);
  expect(large.probe).toBeGreaterThanOrEqual(large.targets);
  // A few ids are stringified by per-photo code that does not walk the plan; that count must not grow with it.
  expect(large.calls).toBe(small.calls);
  expect(large.calls).toBeLessThan(large.probe / 10);
}, 120_000);

/** The comparison `stageMethodCandidate` used before: database.ts canonicalJson, copied verbatim. */
function oldCanonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(oldCanonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${oldCanonicalJson(entry)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Old verdict: true/false, or 'throws'. New: a throw or a refusal both count as 'throws' only when old threw. */
function oldVerdict(a: unknown, b: unknown): boolean | 'throws' {
  try { return oldCanonicalJson(a) === oldCanonicalJson(b); } catch { return 'throws'; }
}
function expectSame(a: unknown, b: unknown) {
  const old = oldVerdict(a, b);
  let now: boolean | 'throws';
  try { now = sameCanonicalValue(a, b); } catch { now = 'throws'; }
  if (old === 'throws') expect(now).not.toBe(true);
  else expect(now).toBe(old);
}

const hole = (...items: unknown[]) => { const array: unknown[] = []; items.forEach((item, index) => { if (item !== HOLE) array[index] = item; }); array.length = items.length; return array; };
const HOLE = Symbol('hole');

it('agrees with canonical-JSON equality on the reviewed edge cases', () => {
  const cyclic: Record<string, unknown> = { a: 1 }; cyclic.self = cyclic;
  const hidden = { a: 1 }; Object.defineProperty(hidden, 'b', { value: 2, enumerable: false });
  const cases: Array<[unknown, unknown]> = [
    [{ a: 1, b: [1, { c: 'x' }] }, { b: [1, { c: 'x' }], a: 1 }],
    [{ a: 1 }, { a: 2 }], [{ a: 1 }, { a: 1, b: 1 }], [{ a: undefined }, { a: null }], [{ a: undefined }, {}],
    [[1, 2], [1, 2, 3]], [[], {}], [null, undefined], [Number.NaN, null], ['1', 1], [{ a: 'null' }, { a: null }], [0, -0],
    // 1. sparse arrays
    [hole(HOLE, 1), [undefined, 1]], [hole(HOLE), [null]], [hole(HOLE), []], [hole(HOLE, HOLE), [undefined, undefined]],
    [hole(HOLE, 1), hole(HOLE, 1)], [hole(HOLE, HOLE), hole(HOLE, HOLE)], [hole(1, HOLE), [1]], [hole(HOLE), hole(HOLE, HOLE)],
    // 2. keys localeCompare treats as equal (precomposed vs decomposed e-acute)
    [{ '\u00e9': 1, 'e\u0301': 2 }, { 'e\u0301': 2, '\u00e9': 1 }], [{ '\u00e9': 1, 'e\u0301': 2 }, { 'e\u0301': 1, '\u00e9': 2 }],
    [{ '\u00e9': 1, 'e\u0301': 2 }, { '\u00e9': 1, 'e\u0301': 2 }],
    // 3. non-enumerable own keys
    [hidden, { a: 1 }], [hidden, { a: 1, b: 2 }],
    // 4. BigInt and cycles
    [1n, 1n], [{ a: 1n }, { a: 1n }], [{ a: 1n }, { a: 2 }], [cyclic, cyclic], [cyclic, { a: 1, self: {} }],
  ];
  for (const [a, b] of cases) { expectSame(a, b); expectSame(b, a); }
  // The hole rules and the tie rule really are what the old text did, so the pairs above are meaningful.
  expect(oldVerdict(hole(HOLE, 1), [undefined, 1])).toBe(false);
  expect(oldVerdict(hole(HOLE), [])).toBe(true);
  expect(oldVerdict({ '\u00e9': 1, 'e\u0301': 2 }, { 'e\u0301': 2, '\u00e9': 1 })).toBe(false);
  expect(oldVerdict(1n, 1n)).toBe('throws');
  expect(sameCanonicalValue(hole(HOLE, 1), [undefined, 1])).toBe(false);
  expect(sameCanonicalValue(hole(HOLE), [])).toBe(true);
  expect(sameCanonicalValue({ '\u00e9': 1, 'e\u0301': 2 }, { 'e\u0301': 2, '\u00e9': 1 })).toBe(false);
  expect(() => sameCanonicalValue(1n, 1n)).toThrow();
  expect(() => sameCanonicalValue(cyclic, cyclic)).toThrow();
});

it('agrees with canonical-JSON equality on a few hundred generated values and their mutations', () => {
  let seed = 12345;
  const random = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)]!;
  const keys = ['a', 'b', 'c', '\u00e9', 'e\u0301', 'A', 'a b', '1'];
  const leaves: unknown[] = [0, -0, 1, 2.5, Number.NaN, Infinity, null, undefined, true, false, '', 'x', 'null', '1', () => 1];
  const make = (depth: number): unknown => {
    const roll = random();
    if (depth <= 0 || roll < 0.35) return pick(leaves);
    if (roll < 0.65) {
      const array = Array.from({ length: Math.floor(random() * 4) }, () => make(depth - 1));
      if (random() < 0.3) for (let index = 0; index < array.length; index += 1) if (random() < 0.4) delete array[index];
      return array;
    }
    const object: Record<string, unknown> = {};
    for (const key of keys) if (random() < 0.4) object[key] = make(depth - 1);
    return object;
  };
  const shuffled = (value: unknown): unknown => {
    if (Array.isArray(value)) { const copy = value.map(shuffled); for (let i = 0; i < value.length; i += 1) if (!(i in value)) delete copy[i]; return copy; }
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shuffled(v)]).sort(() => random() - 0.5));
    return value;
  };
  let equal = 0, different = 0;
  for (let index = 0; index < 600; index += 1) {
    const a = make(3);
    for (const b of [shuffled(a), make(3), shuffled(a)]) {
      expectSame(a, b);
      if (oldVerdict(a, b) === true) equal += 1; else different += 1;
    }
  }
  expect(equal).toBeGreaterThan(300);
  expect(different).toBeGreaterThan(300);
});
