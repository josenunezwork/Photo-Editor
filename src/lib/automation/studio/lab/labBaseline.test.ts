import { describe, expect, it } from 'vitest';

import {
  baselineFromScorecardV1, compareToLabBaselineV1, DESIGN_LAB_BASELINE_V1,
  LAB_MINIMUM_REASON_LENGTH_V1, parseLabBaselineV1, serializeLabBaselineV1,
  type LabBaselineV1,
} from './labBaseline';
import { DESIGN_LAB_SCORECARD_V1, type LabMetricV1, type LabScorecardV1 } from './labScorecard';

const DIGEST = 'a'.repeat(64);
const OTHER_DIGEST = 'b'.repeat(64);

function metric(id: string, value: number, better: 'higher' | 'lower', tolerance = 0): LabMetricV1 {
  return Object.freeze({ id, label: id, value, better, tolerance });
}

/**
 * A scorecard stub carrying only what the comparison reads.
 *
 * Deliberately not a real run: the gate's failure path has to be exercisable
 * with numbers chosen to be worse, and a test that could only feed it the real
 * corpus could never watch it go red.
 */
function stub(metrics: readonly LabMetricV1[], corpusDigest = DIGEST): LabScorecardV1 {
  return { version: DESIGN_LAB_SCORECARD_V1, corpusDigest, metrics } as unknown as LabScorecardV1;
}

function baseline(metrics: Readonly<Record<string, number>>, accepted: LabBaselineV1['acceptedRegressions'] = []): LabBaselineV1 {
  return Object.freeze({
    version: DESIGN_LAB_BASELINE_V1,
    corpusDigest: DIGEST,
    metrics: Object.freeze({ ...metrics }),
    acceptedRegressions: Object.freeze([...accepted]),
  });
}

describe('design-eval baseline parsing', () => {
  it('round-trips through its own serializer with stable key order', () => {
    const value = baseline({ b: 2, a: 1 }, [{ metric: 'a', value: 1, reason: 'x'.repeat(LAB_MINIMUM_REASON_LENGTH_V1) }]);
    const parsed = parseLabBaselineV1(JSON.parse(serializeLabBaselineV1(value)));
    expect(parsed).not.toBeNull();
    expect(Object.keys(parsed!.metrics)).toEqual(['a', 'b']);
    expect(serializeLabBaselineV1(parsed!)).toBe(serializeLabBaselineV1(value));
  });

  it('refuses an acceptance whose reason is not a reason', () => {
    const short = { ...baseline({ a: 1 }), acceptedRegressions: [{ metric: 'a', value: 1, reason: 'because' }] };
    expect(parseLabBaselineV1(JSON.parse(JSON.stringify(short)))).toBeNull();
  });

  it('refuses a malformed baseline rather than comparing against a guess', () => {
    expect(parseLabBaselineV1(null)).toBeNull();
    expect(parseLabBaselineV1({ version: 'other', corpusDigest: DIGEST, metrics: {}, acceptedRegressions: [] })).toBeNull();
    expect(parseLabBaselineV1({ version: DESIGN_LAB_BASELINE_V1, corpusDigest: 'nope', metrics: {}, acceptedRegressions: [] })).toBeNull();
    expect(parseLabBaselineV1({ version: DESIGN_LAB_BASELINE_V1, corpusDigest: DIGEST, metrics: { a: 1.5 }, acceptedRegressions: [] })).toBeNull();
  });
});

describe('design-eval regression gate', () => {
  it('passes when nothing moved', () => {
    const comparison = compareToLabBaselineV1(
      stub([metric('adherence', 7_800, 'higher')]),
      baseline({ adherence: 7_800 }),
    );
    expect(comparison.ok).toBe(true);
    expect(comparison.regressions).toEqual([]);
  });

  // THE test for this lane. A gate that cannot fail is worse than no gate.
  it('FAILS on an unexplained drop in a higher-is-better metric', () => {
    const comparison = compareToLabBaselineV1(
      stub([metric('adherence', 5_000, 'higher')]),
      baseline({ adherence: 7_800 }),
    );
    expect(comparison.ok).toBe(false);
    expect(comparison.regressions).toHaveLength(1);
    expect(comparison.regressions[0]!.excused).toBe(false);
    expect(comparison.lines.join('\n')).toContain('UNEXPLAINED');
    // The gate has to tell the reader how to accept it, or the only route out is
    // deleting the metric.
    expect(comparison.lines.join('\n')).toContain('acceptedRegressions');
  });

  it('FAILS on an unexplained rise in a lower-is-better metric', () => {
    const comparison = compareToLabBaselineV1(
      stub([metric('blockers', 40, 'lower')]),
      baseline({ blockers: 16 }),
    );
    expect(comparison.ok).toBe(false);
    expect(comparison.regressions[0]!.observed).toBe(40);
  });

  it('does not fire inside a metric\'s own tolerance', () => {
    const comparison = compareToLabBaselineV1(
      stub([metric('adherence', 7_760, 'higher', 50)]),
      baseline({ adherence: 7_800 }),
    );
    expect(comparison.ok).toBe(true);
  });

  it('reads an improvement as an improvement, not as a change to explain', () => {
    const comparison = compareToLabBaselineV1(
      stub([metric('adherence', 9_000, 'higher')]),
      baseline({ adherence: 7_800 }),
    );
    expect(comparison.ok).toBe(true);
    expect(comparison.improvements).toHaveLength(1);
    expect(comparison.lines.join('\n')).toContain('IMPROVED');
  });

  it('excuses a regression only when the written reason names its exact value', () => {
    const reason = 'DT6b ships real gradients, so the mean-fill fallback stops flattering contrast.';
    const excused = compareToLabBaselineV1(
      stub([metric('adherence', 5_000, 'higher')]),
      baseline({ adherence: 7_800 }, [{ metric: 'adherence', value: 5_000, reason }]),
    );
    expect(excused.ok).toBe(true);
    expect(excused.regressions[0]!.excused).toBe(true);

    // A reason written about a different number explains nothing about this one.
    const mismatched = compareToLabBaselineV1(
      stub([metric('adherence', 4_000, 'higher')]),
      baseline({ adherence: 7_800 }, [{ metric: 'adherence', value: 5_000, reason }]),
    );
    expect(mismatched.ok).toBe(false);
    expect(mismatched.regressions[0]!.excused).toBe(false);
  });

  it('refuses to compare across a changed corpus instead of reporting an improvement', () => {
    const comparison = compareToLabBaselineV1(
      stub([metric('corpus.cases', 4, 'higher')], OTHER_DIGEST),
      baseline({ 'corpus.cases': 32 }),
    );
    expect(comparison.ok).toBe(false);
    expect(comparison.corpusChanged).toBe(true);
    // Deleting the awkward cases must not read as an across-the-board win.
    expect(comparison.regressions).toEqual([]);
    expect(comparison.lines.join('\n')).toContain('CORPUS CHANGED');
  });

  it('FAILS when a metric the baseline gates disappears from the run', () => {
    const comparison = compareToLabBaselineV1(
      stub([metric('adherence', 7_800, 'higher')]),
      baseline({ adherence: 7_800, blockers: 16 }),
    );
    expect(comparison.ok).toBe(false);
    expect(comparison.vanishedMetrics).toEqual(['blockers']);
  });

  it('FAILS on a metric with no recorded value, because it is gating nothing', () => {
    const comparison = compareToLabBaselineV1(
      stub([metric('adherence', 7_800, 'higher'), metric('newMetric', 1, 'higher')]),
      baseline({ adherence: 7_800 }),
    );
    expect(comparison.ok).toBe(false);
    expect(comparison.unbaselinedMetrics).toEqual(['newMetric']);
  });

  it('FAILS on a stale acceptance rather than pre-authorising the next drop', () => {
    const reason = 'Accepted while DT6a was mid-flight; the number has since recovered.';
    const comparison = compareToLabBaselineV1(
      stub([metric('adherence', 7_800, 'higher')]),
      baseline({ adherence: 7_800 }, [{ metric: 'adherence', value: 5_000, reason }]),
    );
    expect(comparison.ok).toBe(false);
    expect(comparison.staleAcceptances).toHaveLength(1);
    expect(comparison.lines.join('\n')).toContain('STALE ACCEPTED REGRESSIONS');
  });

  it('builds a baseline that carries every metric the scorecard emits', () => {
    const card = stub([metric('a', 1, 'higher'), metric('b', 2, 'lower')]);
    const built = baselineFromScorecardV1(card, []);
    expect(built.corpusDigest).toBe(DIGEST);
    expect(built.metrics).toEqual({ a: 1, b: 2 });
    expect(compareToLabBaselineV1(card, built).ok).toBe(true);
  });
});
