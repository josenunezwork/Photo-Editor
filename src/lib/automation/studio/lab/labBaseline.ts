/**
 * The design-eval regression gate (DT8).
 *
 * Modelled on `scripts/check-bundle-budget.ts`, which is the shape in this repo
 * that has actually held: a committed number, a comparison that exits non-zero,
 * and a written argument as the price of moving it. A gate whose number can be
 * raised silently is a gate that gets raised silently.
 *
 * ## The five rules
 *
 * 1. **A regression is a move in the metric's own worse direction**, past its own
 *    stated tolerance. Direction is declared per metric in `labScorecard.ts`; a
 *    metric with no direction could only be compared for inequality, which would
 *    make every change red and teach everyone to reach for `--update`.
 * 2. **The baseline is bound to the corpus.** It records the corpus digest, and a
 *    corpus that changed makes the comparison invalid — so the gate says that
 *    instead of comparing anyway. Deleting the awkward cases must never read as
 *    an improvement.
 * 3. **A metric that disappears fails.** A gate silently stops gating the moment
 *    a metric is dropped, and nothing else would notice.
 * 4. **A regression is excused only by a written reason in the same file**, naming
 *    the metric and its exact new value. That entry lives in the baseline, so it
 *    lands in the same commit as the number it explains.
 * 5. **`--update` cannot quietly re-baseline a drop.** It refuses to write while
 *    an unexplained regression exists, and prints the exact entry the author has
 *    to add.
 *
 * Pure: parsing, comparison and serialization only. Reading and writing the file
 * belongs to `scripts/design-eval.ts`.
 */
import type { LabMetricV1, LabScorecardV1 } from './labScorecard';

export const DESIGN_LAB_BASELINE_V1 = 'design-lab-baseline-v1' as const;

/** A written reason must actually be a reason. */
export const LAB_MINIMUM_REASON_LENGTH_V1 = 24;

export interface LabAcceptedRegressionV1 {
  readonly metric: string;
  /** The exact recorded value. A near-miss is not an acceptance. */
  readonly value: number;
  readonly reason: string;
}

export interface LabBaselineV1 {
  readonly version: typeof DESIGN_LAB_BASELINE_V1;
  /** Identity of the corpus these numbers were measured over. */
  readonly corpusDigest: string;
  readonly metrics: Readonly<Record<string, number>>;
  readonly acceptedRegressions: readonly LabAcceptedRegressionV1[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseLabBaselineV1(value: unknown): LabBaselineV1 | null {
  if (!isRecord(value)) return null;
  if (value.version !== DESIGN_LAB_BASELINE_V1) return null;
  if (typeof value.corpusDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(value.corpusDigest)) return null;
  if (!isRecord(value.metrics)) return null;
  const metrics: Record<string, number> = {};
  for (const [id, entry] of Object.entries(value.metrics)) {
    if (typeof entry !== 'number' || !Number.isSafeInteger(entry)) return null;
    metrics[id] = entry;
  }
  if (!Array.isArray(value.acceptedRegressions)) return null;
  const accepted: LabAcceptedRegressionV1[] = [];
  for (const entry of value.acceptedRegressions) {
    if (!isRecord(entry)) return null;
    if (typeof entry.metric !== 'string' || entry.metric.length === 0) return null;
    if (typeof entry.value !== 'number' || !Number.isSafeInteger(entry.value)) return null;
    if (typeof entry.reason !== 'string' || entry.reason.trim().length < LAB_MINIMUM_REASON_LENGTH_V1) return null;
    accepted.push(Object.freeze({ metric: entry.metric, value: entry.value, reason: entry.reason }));
  }
  return Object.freeze({
    version: DESIGN_LAB_BASELINE_V1,
    corpusDigest: value.corpusDigest,
    metrics: Object.freeze(metrics),
    acceptedRegressions: Object.freeze(accepted),
  });
}

/** Stable key order and a trailing newline, so a rewrite is a minimal diff. */
export function serializeLabBaselineV1(baseline: LabBaselineV1): string {
  const metrics: Record<string, number> = {};
  for (const id of Object.keys(baseline.metrics).sort()) metrics[id] = baseline.metrics[id]!;
  const accepted = [...baseline.acceptedRegressions]
    .sort((left, right) => left.metric.localeCompare(right.metric))
    .map((entry) => ({ metric: entry.metric, value: entry.value, reason: entry.reason }));
  return `${JSON.stringify({
    version: baseline.version,
    corpusDigest: baseline.corpusDigest,
    metrics,
    acceptedRegressions: accepted,
  }, null, 2)}\n`;
}

export function baselineFromScorecardV1(
  scorecard: LabScorecardV1,
  acceptedRegressions: readonly LabAcceptedRegressionV1[],
): LabBaselineV1 {
  const metrics: Record<string, number> = {};
  for (const metric of scorecard.metrics) metrics[metric.id] = metric.value;
  return Object.freeze({
    version: DESIGN_LAB_BASELINE_V1,
    corpusDigest: scorecard.corpusDigest,
    metrics: Object.freeze(metrics),
    acceptedRegressions: Object.freeze([...acceptedRegressions]),
  });
}

export interface LabRegressionV1 {
  readonly metric: string;
  readonly baseline: number;
  readonly observed: number;
  readonly better: LabMetricV1['better'];
  readonly tolerance: number;
  readonly excused: boolean;
}

export interface LabBaselineComparisonV1 {
  readonly ok: boolean;
  readonly corpusChanged: boolean;
  readonly regressions: readonly LabRegressionV1[];
  readonly unbaselinedMetrics: readonly string[];
  readonly vanishedMetrics: readonly string[];
  readonly staleAcceptances: readonly LabAcceptedRegressionV1[];
  readonly improvements: readonly LabRegressionV1[];
  readonly lines: readonly string[];
}

function worse(metric: LabMetricV1, baseline: number): boolean {
  return metric.better === 'higher'
    ? metric.value < baseline - metric.tolerance
    : metric.value > baseline + metric.tolerance;
}

function better(metric: LabMetricV1, baseline: number): boolean {
  return metric.better === 'higher'
    ? metric.value > baseline + metric.tolerance
    : metric.value < baseline - metric.tolerance;
}

/**
 * Compare a scorecard against a committed baseline.
 *
 * Returns the whole picture rather than a boolean: the caller prints it, and a
 * gate that could only say "red" would send its reader to read the diff of a
 * JSON file to find out which number moved.
 */
export function compareToLabBaselineV1(
  scorecard: LabScorecardV1,
  baseline: LabBaselineV1,
): LabBaselineComparisonV1 {
  const lines: string[] = [];
  const corpusChanged = baseline.corpusDigest !== scorecard.corpusDigest;
  if (corpusChanged) {
    // Refusal, not repair. Comparing across a changed corpus is how deleting
    // the five awkward cases would show up as an across-the-board improvement.
    lines.push('CORPUS CHANGED — the baseline was measured over a different corpus, so nothing here is comparable.');
    lines.push(`  baseline corpus  ${baseline.corpusDigest}`);
    lines.push(`  observed corpus  ${scorecard.corpusDigest}`);
    lines.push('  Re-baseline with `npm run design:eval -- --update` and say in the commit what changed and why.');
    return Object.freeze({
      ok: false, corpusChanged: true,
      regressions: Object.freeze([]), unbaselinedMetrics: Object.freeze([]),
      vanishedMetrics: Object.freeze([]), staleAcceptances: Object.freeze([]),
      improvements: Object.freeze([]), lines: Object.freeze(lines),
    });
  }

  const byId = new Map(scorecard.metrics.map((metric) => [metric.id, metric] as const));
  const acceptedByMetric = new Map(baseline.acceptedRegressions.map((entry) => [entry.metric, entry] as const));
  const regressions: LabRegressionV1[] = [];
  const improvements: LabRegressionV1[] = [];
  const unbaselined: string[] = [];

  for (const metric of scorecard.metrics) {
    const recorded = baseline.metrics[metric.id];
    if (recorded === undefined) { unbaselined.push(metric.id); continue; }
    const accepted = acceptedByMetric.get(metric.id);
    // An acceptance excuses a regression only when it names this metric's EXACT
    // observed value. "It got worse, and here is a reason for some other number"
    // is not an explanation.
    const excused = accepted !== undefined && accepted.value === metric.value;
    if (worse(metric, recorded)) {
      regressions.push(Object.freeze({
        metric: metric.id, baseline: recorded, observed: metric.value,
        better: metric.better, tolerance: metric.tolerance, excused,
      }));
    } else if (better(metric, recorded)) {
      improvements.push(Object.freeze({
        metric: metric.id, baseline: recorded, observed: metric.value,
        better: metric.better, tolerance: metric.tolerance, excused: false,
      }));
    }
  }

  const vanished = Object.keys(baseline.metrics).filter((id) => !byId.has(id)).sort();
  // An acceptance whose metric no longer holds the accepted value is a stale
  // excuse. Left in place it would silently pre-authorise the NEXT regression of
  // that metric back to the same number.
  const stale = baseline.acceptedRegressions.filter((entry) => {
    const metric = byId.get(entry.metric);
    return metric === undefined || metric.value !== entry.value;
  });

  const unexcused = regressions.filter((entry) => !entry.excused);
  const ok = unexcused.length === 0 && unbaselined.length === 0 && vanished.length === 0 && stale.length === 0;

  if (improvements.length > 0) {
    lines.push('IMPROVED');
    for (const entry of improvements) {
      lines.push(`  ${entry.metric}: ${entry.baseline} -> ${entry.observed} (${entry.better} is better)`);
    }
  }
  if (regressions.length > 0) {
    lines.push('REGRESSED');
    for (const entry of regressions) {
      lines.push(
        `  ${entry.metric}: ${entry.baseline} -> ${entry.observed}`
        + ` (${entry.better} is better, tolerance ${entry.tolerance})`
        + (entry.excused ? '  [accepted, with a written reason]' : '  [UNEXPLAINED]'),
      );
    }
  }
  if (unbaselined.length > 0) {
    lines.push('NOT IN THE BASELINE');
    for (const id of unbaselined) lines.push(`  ${id}`);
    lines.push('  A metric with no recorded value gates nothing. Re-baseline with --update.');
  }
  if (vanished.length > 0) {
    lines.push('MISSING FROM THIS RUN');
    for (const id of vanished) lines.push(`  ${id}`);
    lines.push('  A metric the baseline holds and the scorecard no longer emits has stopped gating.');
  }
  if (stale.length > 0) {
    lines.push('STALE ACCEPTED REGRESSIONS');
    for (const entry of stale) {
      const metric = byId.get(entry.metric);
      lines.push(`  ${entry.metric}: accepted ${entry.value}, now ${metric ? metric.value : 'absent'} — remove this entry.`);
    }
  }
  if (unexcused.length > 0) {
    lines.push('');
    lines.push('To accept a regression, add this to `acceptedRegressions` in the baseline, in the SAME commit:');
    for (const entry of unexcused) {
      lines.push(`  { "metric": ${JSON.stringify(entry.metric)}, "value": ${entry.observed}, "reason": "<at least ${LAB_MINIMUM_REASON_LENGTH_V1} characters saying why this is the right trade>" }`);
    }
  }
  if (ok && lines.length === 0) lines.push('No metric moved outside its tolerance.');

  return Object.freeze({
    ok, corpusChanged: false,
    regressions: Object.freeze(regressions),
    unbaselinedMetrics: Object.freeze(unbaselined),
    vanishedMetrics: Object.freeze(vanished),
    staleAcceptances: Object.freeze(stale),
    improvements: Object.freeze(improvements),
    lines: Object.freeze(lines),
  });
}
