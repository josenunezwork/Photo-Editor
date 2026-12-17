// Tooling test (not on the flow path): synthetic scores only, no photo data.
import { describe, expect, it } from 'vitest';
import {
  agreement, assertNoGroupLeak, calibrateAcceptThreshold, calibratePerFamily, evaluateThreshold, groupedSplit,
  leaveOneGroupOut, mulberry32, riskCoverageCurve, type AcceptRow,
} from './selectiveAccept';

/** Bad probability falls with score: P(bad | s) = 0.9 * (1 - s)^2. Three rows per photo. */
function synthetic(count: number, random: () => number, prefix = 'p'): AcceptRow[] {
  const rows: AcceptRow[] = [];
  for (let i = 0; i < count; i++) {
    const score = random();
    rows.push({ group: `${prefix}${Math.floor(i / 3)}`, score, bad: random() < 0.9 * (1 - score) ** 2, family: i % 2 ? 'a' : 'b' });
  }
  return rows;
}

describe('riskCoverageCurve', () => {
  it('reports share accepted and bad share per threshold, merging ties', () => {
    const rows: AcceptRow[] = [
      { group: 'a', score: 0.9, bad: false }, { group: 'b', score: 0.8, bad: true },
      { group: 'c', score: 0.8, bad: false }, { group: 'd', score: 0.1, bad: true },
    ];
    const curve = riskCoverageCurve(rows);
    expect(curve.map(p => p.threshold)).toEqual([0.9, 0.8, 0.1]);
    expect(curve[1]).toMatchObject({ accepted: 3, acceptedBad: 1, coverage: 0.75 });
    expect(curve[1]!.risk).toBeCloseTo(1 / 3);
    expect(curve[2]).toMatchObject({ accepted: 4, risk: 0.5, coverage: 1 });
  });
});

describe('calibrateAcceptThreshold', () => {
  it('stops at the first violation so a clean tail below it cannot be used', () => {
    // 100 rows: two clean at the top, two bad next, then clean: the full-set risk dips back to 2% (bound under alpha).
    const rows: AcceptRow[] = [];
    for (let i = 0; i < 100; i++) rows.push({ group: `g${i}`, score: 1 - i / 100, bad: i === 2 || i === 3 });
    const c = calibrateAcceptThreshold(rows, 0.05);
    expect(c.threshold).toBeCloseTo(0.99, 6);
    expect(riskCoverageCurve(rows).at(-1)!.risk).toBe(0.02);
    expect(c.acceptNone).toBe(false);
    expect(c.bound).toBeLessThanOrEqual(0.05);
  });

  it('does not divide by zero: all good accepts all, all bad accepts none', () => {
    const good = Array.from({ length: 100 }, (_, i): AcceptRow => ({ group: `g${i}`, score: i / 100, bad: false }));
    const allGood = calibrateAcceptThreshold(good, 0.1);
    expect(allGood.acceptAll).toBe(true);
    expect(allGood.threshold).toBe(0);
    const bad = good.map(row => ({ ...row, bad: true }));
    const allBad = calibrateAcceptThreshold(bad, 0.1);
    expect(allBad).toMatchObject({ acceptNone: true, threshold: Infinity });
    expect(evaluateThreshold(bad, allBad.threshold)).toMatchObject({ accepted: 0, risk: 0, coverage: 0 });
    expect(calibrateAcceptThreshold([], 0.1).acceptNone).toBe(true);
    expect(riskCoverageCurve([])).toEqual([]);
  });

  it('holds held-out risk at most alpha plus slack in at least 90% of 1,000 seeded resamples', () => {
    const alpha = 0.1;
    const slack = 0.05;
    let ok = 0;
    const resamples = 1000;
    let coverageSum = 0;
    for (let seed = 1; seed <= resamples; seed++) {
      const random = mulberry32(seed);
      const rows = synthetic(900, random);
      const { train, test } = groupedSplit(rows, 0.4, seed);
      const { threshold } = calibrateAcceptThreshold(train, alpha);
      const held = evaluateThreshold(test, threshold);
      coverageSum += held.coverage;
      if (held.risk <= alpha + slack) ok++;
    }
    expect(ok / resamples).toBeGreaterThanOrEqual(0.9);
    // Not vacuous: the rule must accept a meaningful share, not just refuse everything.
    expect(coverageSum / resamples).toBeGreaterThan(0.1);
  });
});

describe('grouped split', () => {
  it('keeps every row of a photo on one side', () => {
    const rows = synthetic(300, mulberry32(7));
    const { train, test } = groupedSplit(rows, 0.3, 3);
    expect(train.length + test.length).toBe(rows.length);
    expect(test.length).toBeGreaterThan(0);
    expect(() => assertNoGroupLeak(train, test)).not.toThrow();
  });

  it('refuses a split that leaks a photo across sides', () => {
    const rows = synthetic(30, mulberry32(7));
    const train = rows.slice(0, 20);
    const test = rows.slice(10);
    expect(() => assertNoGroupLeak(train, test)).toThrow(/leaks/);
  });
});

describe('leaveOneGroupOut', () => {
  it('reports achieved risk and coverage on held-out photos only', () => {
    const rows = synthetic(600, mulberry32(11));
    const result = leaveOneGroupOut(rows, 0.15);
    expect(result.folds.length).toBe(200);
    expect(result.pooled.total).toBe(600);
    expect(result.pooled.coverage).toBeGreaterThan(0.05);
    expect(result.pooled.risk).toBeLessThanOrEqual(0.15 + 0.05);
    expect(result.pooled.accepted).toBe(result.folds.reduce((s, f) => s + f.accepted, 0));
  });
});

describe('calibratePerFamily', () => {
  it('uses the family threshold only with enough bad rows, else the pooled one, and says which', () => {
    const random = mulberry32(5);
    const rows: AcceptRow[] = [];
    for (let i = 0; i < 400; i++) {
      const score = random();
      rows.push({ group: `g${i}`, score, bad: random() < 0.8 * (1 - score) ** 2, family: 'common' });
    }
    for (let i = 0; i < 50; i++) rows.push({ group: `r${i}`, score: random(), bad: i === 0, family: 'rare' });
    const out = calibratePerFamily(rows, 0.1, 10);
    const common = out.families.find(f => f.family === 'common')!;
    const rare = out.families.find(f => f.family === 'rare')!;
    expect(common.used).toBe('family');
    expect(rare.used).toBe('pooled');
    expect(rare.threshold).toBe(out.pooled.threshold);
    expect(rare.badRows).toBe(1);
  });
});

describe('agreement', () => {
  it('matches hand-computed values on the 82/6/6/6 table', () => {
    const a: boolean[] = [];
    const b: boolean[] = [];
    const add = (count: number, x: boolean, y: boolean) => { for (let i = 0; i < count; i++) { a.push(x); b.push(y); } };
    add(82, true, true); add(6, true, false); add(6, false, true); add(6, false, false);
    const r = agreement(a, b);
    expect(r.table).toEqual({ bothTrue: 82, aOnly: 6, bOnly: 6, bothFalse: 6 });
    expect(r.raw).toBeCloseTo(0.88, 6);
    expect(r.kappa).toBeCloseTo(0.432, 3);
    expect(r.ac1).toBeCloseTo(0.848, 3);
  });

  it('returns null rather than NaN when chance agreement is total, and refuses unequal columns', () => {
    const same = agreement([true, true], [true, true]);
    expect(same).toMatchObject({ raw: 1, kappa: null });
    expect(agreement([], [])).toMatchObject({ raw: null, kappa: null, ac1: null });
    expect(() => agreement([true], [])).toThrow();
  });
});
