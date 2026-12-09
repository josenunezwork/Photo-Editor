/**
 * Selective acceptance instrument: "if we accept every result whose score is at least t, how many accepted results
 * are bad, and how sure are we". Pure TypeScript, no dependencies, no file system. Tooling only; it changes no engine
 * behaviour and is not on the flow path.
 *
 * Convention: a HIGHER score means "more likely good"; a row is accepted when score >= threshold. Callers whose score
 * grows with the defect negate it first.
 *
 * Guarantee (calibrateAcceptThreshold): conformal risk control. With n calibration rows and empirical
 * bad-among-accepted risk R(t), a threshold t is admitted when (n/(n+1))*R(t) + 1/(n+1) <= alpha. The scan runs from
 * the strictest threshold to the most lenient and stops at the first violation, so a lucky dip in the non-monotone
 * tail cannot be exploited. The guarantee holds for EXCHANGEABLE rows and is MARGINAL (averaged over the draw of
 * calibration and test rows), not per photo and not per family. Rows of one photo are not exchangeable with each
 * other, so split by photo (groupedSplit, leaveOneGroupOut) when measuring it.
 */

export interface AcceptRow {
  /** The source photo. Every row of one photo must stay on one side of a split. */
  readonly group: string;
  readonly score: number;
  readonly bad: boolean;
  readonly family?: string;
}

export interface CurvePoint {
  readonly threshold: number;
  readonly accepted: number;
  readonly acceptedBad: number;
  /** accepted / total rows. */
  readonly coverage: number;
  /** acceptedBad / accepted, 0 when nothing is accepted. */
  readonly risk: number;
}

/** One point per distinct score, strictest (highest threshold) first. */
export function riskCoverageCurve(rows: readonly AcceptRow[]): CurvePoint[] {
  const sorted = [...rows].sort((a, b) => b.score - a.score);
  const points: CurvePoint[] = [];
  let accepted = 0;
  let acceptedBad = 0;
  for (let i = 0; i < sorted.length; i++) {
    accepted++;
    if (sorted[i]!.bad) acceptedBad++;
    const next = sorted[i + 1];
    if (next && next.score === sorted[i]!.score) continue;
    points.push({
      threshold: sorted[i]!.score, accepted, acceptedBad,
      coverage: accepted / sorted.length, risk: acceptedBad / accepted,
    });
  }
  return points;
}

export interface Calibration {
  /** Accept when score >= threshold. Infinity means accept none; the lowest score means accept all. */
  readonly threshold: number;
  readonly acceptAll: boolean;
  readonly acceptNone: boolean;
  readonly n: number;
  readonly alpha: number;
  /** The conformal bound at the chosen threshold (1 when nothing is accepted by convention). */
  readonly bound: number;
}

export function calibrateAcceptThreshold(rows: readonly AcceptRow[], alpha: number): Calibration {
  const n = rows.length;
  if (n === 0) return { threshold: Infinity, acceptAll: false, acceptNone: true, n, alpha, bound: 1 };
  const curve = riskCoverageCurve(rows);
  let chosen = null as CurvePoint | null;
  let bound = 1;
  for (const point of curve) {
    const b = (n / (n + 1)) * point.risk + 1 / (n + 1);
    if (b > alpha) break;
    chosen = point;
    bound = b;
  }
  if (!chosen) return { threshold: Infinity, acceptAll: false, acceptNone: true, n, alpha, bound: 1 };
  return { threshold: chosen.threshold, acceptAll: chosen.accepted === n, acceptNone: false, n, alpha, bound };
}

export function assertNoGroupLeak(train: readonly AcceptRow[], test: readonly AcceptRow[]): void {
  const seen = new Set(train.map(row => row.group));
  const leaked = [...new Set(test.filter(row => seen.has(row.group)).map(row => row.group))];
  if (leaked.length > 0) throw new Error(`Split leaks ${leaked.length} photo(s) across sides: ${leaked.slice(0, 3).join(', ')}`);
}

/** Small seeded generator so splits are reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Shuffle the photos with the seed and put about testFraction of them (at least one) on the test side. */
export function groupedSplit(rows: readonly AcceptRow[], testFraction: number, seed: number): { train: AcceptRow[]; test: AcceptRow[] } {
  const groups = [...new Set(rows.map(row => row.group))];
  const random = mulberry32(seed);
  for (let i = groups.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [groups[i], groups[j]] = [groups[j]!, groups[i]!];
  }
  const testCount = groups.length < 2 ? 0 : Math.min(groups.length - 1, Math.max(1, Math.round(groups.length * testFraction)));
  const testGroups = new Set(groups.slice(0, testCount));
  const split = { train: rows.filter(row => !testGroups.has(row.group)), test: rows.filter(row => testGroups.has(row.group)) };
  assertNoGroupLeak(split.train, split.test);
  return split;
}

export interface HeldOutResult {
  readonly accepted: number;
  readonly acceptedBad: number;
  readonly total: number;
  /** Bad among accepted on the held-out rows; 0 when nothing was accepted. */
  readonly risk: number;
  readonly coverage: number;
}

export function evaluateThreshold(test: readonly AcceptRow[], threshold: number): HeldOutResult {
  const accepted = test.filter(row => row.score >= threshold);
  const acceptedBad = accepted.filter(row => row.bad).length;
  return {
    accepted: accepted.length, acceptedBad, total: test.length,
    risk: accepted.length === 0 ? 0 : acceptedBad / accepted.length,
    coverage: test.length === 0 ? 0 : accepted.length / test.length,
  };
}

export interface LeaveOneGroupOut {
  readonly folds: ReadonlyArray<{ group: string; threshold: number } & HeldOutResult>;
  /** Pooled over every held-out group. */
  readonly pooled: HeldOutResult;
}

export function leaveOneGroupOut(rows: readonly AcceptRow[], alpha: number): LeaveOneGroupOut {
  const groups = [...new Set(rows.map(row => row.group))];
  const folds: Array<{ group: string; threshold: number } & HeldOutResult> = [];
  for (const group of groups) {
    const train = rows.filter(row => row.group !== group);
    const test = rows.filter(row => row.group === group);
    assertNoGroupLeak(train, test);
    const { threshold } = calibrateAcceptThreshold(train, alpha);
    folds.push({ group, threshold, ...evaluateThreshold(test, threshold) });
  }
  const accepted = folds.reduce((s, f) => s + f.accepted, 0);
  const acceptedBad = folds.reduce((s, f) => s + f.acceptedBad, 0);
  const total = folds.reduce((s, f) => s + f.total, 0);
  return { folds, pooled: { accepted, acceptedBad, total, risk: accepted === 0 ? 0 : acceptedBad / accepted, coverage: total === 0 ? 0 : accepted / total } };
}

export interface FamilyThreshold {
  readonly family: string;
  readonly threshold: number;
  readonly used: 'family' | 'pooled';
  readonly rows: number;
  readonly badRows: number;
}

/** A family gets its own threshold only with at least minBad bad rows; otherwise the pooled threshold, and it says so. */
export function calibratePerFamily(rows: readonly AcceptRow[], alpha: number, minBad: number): { pooled: Calibration; families: FamilyThreshold[] } {
  const pooled = calibrateAcceptThreshold(rows, alpha);
  const names = [...new Set(rows.map(row => row.family ?? 'unknown'))].sort();
  const families = names.map((family): FamilyThreshold => {
    const own = rows.filter(row => (row.family ?? 'unknown') === family);
    const badRows = own.filter(row => row.bad).length;
    if (badRows >= minBad) return { family, threshold: calibrateAcceptThreshold(own, alpha).threshold, used: 'family', rows: own.length, badRows };
    return { family, threshold: pooled.threshold, used: 'pooled', rows: own.length, badRows };
  });
  return { pooled, families };
}

export interface Agreement {
  readonly table: { bothTrue: number; aOnly: number; bOnly: number; bothFalse: number };
  readonly n: number;
  readonly raw: number | null;
  readonly kappa: number | null;
  readonly ac1: number | null;
}

/** Raw agreement, Cohen's kappa and Gwet's AC1 of two boolean verdict columns. Undefined chance terms give null. */
export function agreement(a: readonly boolean[], b: readonly boolean[]): Agreement {
  if (a.length !== b.length) throw new Error('Verdict columns differ in length.');
  const table = { bothTrue: 0, aOnly: 0, bOnly: 0, bothFalse: 0 };
  a.forEach((x, i) => {
    const y = b[i]!;
    if (x && y) table.bothTrue++; else if (x) table.aOnly++; else if (y) table.bOnly++; else table.bothFalse++;
  });
  const n = a.length;
  if (n === 0) return { table, n, raw: null, kappa: null, ac1: null };
  const po = (table.bothTrue + table.bothFalse) / n;
  const pa = (table.bothTrue + table.aOnly) / n;
  const pb = (table.bothTrue + table.bOnly) / n;
  const peKappa = pa * pb + (1 - pa) * (1 - pb);
  const pi = (pa + pb) / 2;
  const peAc1 = 2 * pi * (1 - pi);
  return {
    table, n, raw: po,
    kappa: peKappa === 1 ? null : (po - peKappa) / (1 - peKappa),
    ac1: peAc1 === 1 ? null : (po - peAc1) / (1 - peAc1),
  };
}
