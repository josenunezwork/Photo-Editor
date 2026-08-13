import { describe, expect, it } from 'vitest';

import {
  AGENT_OUTCOME_ASSERTION_COPY,
  AGENT_OUTCOME_COMPARATORS,
  AGENT_OUTCOME_EXPECTATION_REJECT_CODES,
  AGENT_OUTCOME_EXPECTATION_V1,
  AGENT_OUTCOME_METRIC_IDS,
  AGENT_OUTCOME_METRICS,
  MAX_AGENT_OUTCOME_EXPECTATION_BYTES,
  canonicalAgentOutcomeExpectationV1,
  evaluateAgentOutcomeExpectationV1,
  fingerprintAgentOutcomeExpectationV1,
  outcomeExpectationInspectionGroupsV1,
  parseAgentOutcomeExpectationV1,
  type AgentOutcomeExpectationV1,
} from './agentOutcomeAssertion';
import type { AgentImageInspectionV1 } from './agentImageInspection';
import type { AgentCheckpointDiffResultV1 } from './agentObservationContractV2';

const digest64 = (character: string) => character.repeat(64);
const assertion = (metric: string, comparator: string, rangeBp: unknown = [1, 100]) => ({ metric, comparator, rangeBp });
const doc = (assertions: unknown, overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ version: AGENT_OUTCOME_EXPECTATION_V1, scope: 'whole-image', assertions, ...overrides });

function parseOk(text: string): AgentOutcomeExpectationV1 {
  const parsed = parseAgentOutcomeExpectationV1(text);
  if (!parsed.ok) throw new Error(`expected ok parse, got ${parsed.reasonCode}`);
  return parsed.expectation;
}
function reason(input: unknown): string {
  const parsed = parseAgentOutcomeExpectationV1(input);
  return parsed.ok ? 'ok' : parsed.reasonCode;
}

/** Mirrors exactly what agentImageInspection emits per metric group. */
function fullMetrics(value: number): Record<string, Record<string, number>> {
  return {
    'luminance-percentiles': { p01: value, p50: value, p99: value },
    'channel-means': { red: value, green: value, blue: value },
    clipping: { shadows: value, highlights: value },
    contrast: { p01ToP99: value },
    noise: { localResidual: value },
    'edge-sharpness': { adjacentRgbDelta: value },
    'alpha-coverage': { meanOpacity: value, nonTransparent: value },
    // ADR 0031 emitter groups referenced by the widened outcome vocabulary.
    'zone-stats': {
      shadowsMean: value, shadowsClippedLo: value, shadowsClippedHi: value,
      midtonesMean: value, midtonesClippedLo: value, midtonesClippedHi: value,
      highlightsMean: value, highlightsClippedLo: value, highlightsClippedHi: value,
    },
    'white-balance': { redGreen: value, blueGreen: value },
  };
}
function inspection(metrics: Record<string, Record<string, number>>, scope = 'document'): AgentImageInspectionV1 {
  return {
    version: 'agent-image-inspection-v1',
    scope: scope as AgentImageInspectionV1['scope'],
    sampleCount: 4096,
    metrics,
    digest: digest64('a'),
  };
}
function diffResult(metrics: Partial<AgentCheckpointDiffResultV1['metrics']> = {}, scope = 'document'): AgentCheckpointDiffResultV1 {
  return {
    version: 'checkpoint-diff-v1',
    algorithm: 'srgb8-rgba-absolute-v1',
    scope: scope as AgentCheckpointDiffResultV1['scope'],
    samplerVersion: 'srgb8-rgba-absolute-v1',
    documentWidth: 64,
    documentHeight: 64,
    baselineRevision: 1,
    baselinePreviewDigest: digest64('b'),
    revision: 2,
    previewDigest: digest64('c'),
    metrics: {
      'changed-pixel-coverage': 250,
      'mean-absolute-rgba-delta': 40,
      'max-absolute-rgba-delta': 900,
      // ADR 0031: the CIEDE2000 pair the widened diff vocabulary reads.
      'mean-delta-e': 120,
      'p95-delta-e': 480,
      ...metrics,
    },
  };
}
/** One-assertion evaluation helper against known before/after/diff observations. */
function evaluateOne(metric: string, comparator: string, rangeBp: [number, number], before: AgentImageInspectionV1 | null, after: AgentImageInspectionV1 | null, diff: AgentCheckpointDiffResultV1 | null) {
  return evaluateAgentOutcomeExpectationV1(before, after, diff, parseOk(doc([assertion(metric, comparator, rangeBp)])));
}

describe('parseAgentOutcomeExpectationV1', () => {
  it('parses a maximal valid six-assertion document into a frozen closed expectation', () => {
    const expectation = parseOk(doc([
      assertion('luminance-p50', 'increase', [100, 300]),
      assertion('clipping-highlights', 'decrease', [1, 10_000]),
      assertion('contrast-p01-to-p99', 'within', [0, 9000]),
      assertion('noise-local-residual', 'unchanged', [0, 50]),
      assertion('diff-changed-pixel-coverage', 'within', [1, 5000]),
      assertion('alpha-mean-opacity', 'unchanged', [0, 0]),
    ]));
    expect(expectation.version).toBe(AGENT_OUTCOME_EXPECTATION_V1);
    expect(expectation.scope).toBe('whole-image');
    expect(expectation.assertions).toHaveLength(6);
    expect(expectation.assertions[0]).toEqual({ metric: 'luminance-p50', comparator: 'increase', rangeBp: [100, 300] });
    expect(Object.isFrozen(expectation)).toBe(true);
    expect(Object.isFrozen(expectation.assertions)).toBe(true);
    expect(Object.isFrozen(expectation.assertions[0])).toBe(true);
    expect(Object.isFrozen(expectation.assertions[0]!.rangeBp)).toBe(true);
  });

  it('fails closed on non-string input', () => {
    expect(reason(42)).toBe('not-a-string');
    expect(reason(null)).toBe('not-a-string');
    expect(reason(undefined)).toBe('not-a-string');
    expect(reason({ version: AGENT_OUTCOME_EXPECTATION_V1 })).toBe('not-a-string');
  });

  it('enforces the 1,024-byte budget inclusively on UTF-8 bytes', () => {
    const base = doc([assertion('luminance-p50', 'within', [0, 10_000])]);
    const exact = base + ' '.repeat(MAX_AGENT_OUTCOME_EXPECTATION_BYTES - base.length);
    expect(new TextEncoder().encode(exact).byteLength).toBe(MAX_AGENT_OUTCOME_EXPECTATION_BYTES);
    expect(reason(exact)).toBe('ok');
    expect(reason(`${exact} `)).toBe('document-too-large');
    // Multi-byte characters count as bytes, not code units: 1,024 code units
    // of 2-byte padding must be rejected before JSON parsing.
    expect(reason(base + 'é'.repeat(MAX_AGENT_OUTCOME_EXPECTATION_BYTES - base.length))).toBe('document-too-large');
  });

  it('rejects malformed JSON and non-object documents', () => {
    expect(reason('{not json')).toBe('invalid-json');
    expect(reason('')).toBe('invalid-json');
    expect(reason('[]')).toBe('invalid-document');
    expect(reason('"whole-image"')).toBe('invalid-document');
    expect(reason('null')).toBe('invalid-document');
  });

  it('rejects missing, extra, and prototype-shaped document keys', () => {
    expect(reason(JSON.stringify({ version: AGENT_OUTCOME_EXPECTATION_V1, assertions: [] }))).toBe('invalid-document');
    expect(reason(doc([assertion('luminance-p50', 'within')], { extra: true }))).toBe('invalid-document');
    // A literal "__proto__" JSON key becomes an own property under JSON.parse
    // and must be rejected as an unexpected key, never silently absorbed.
    const smuggled = `${doc([assertion('luminance-p50', 'within')]).slice(0, -1)},"__proto__":{}}`;
    expect(reason(smuggled)).toBe('invalid-document');
  });

  it('rejects unsupported versions and any non-whole-image scope', () => {
    expect(reason(doc([assertion('luminance-p50', 'within')], { version: 'agent-outcome-expectation-v2' }))).toBe('unsupported-version');
    expect(reason(doc([assertion('luminance-p50', 'within')], { scope: 'selection' }))).toBe('unsupported-scope');
    expect(reason(doc([assertion('luminance-p50', 'within')], { scope: 'rect' }))).toBe('unsupported-scope');
  });

  it('bounds the assertion list to 1..6 dense entries', () => {
    expect(reason(doc({}))).toBe('invalid-assertion-list');
    expect(reason(doc('luminance-p50'))).toBe('invalid-assertion-list');
    expect(reason(doc([]))).toBe('invalid-assertion-list');
    const seven = AGENT_OUTCOME_METRIC_IDS.slice(0, 7).map((metric) => assertion(metric, 'within'));
    expect(seven).toHaveLength(7);
    expect(reason(doc(seven))).toBe('invalid-assertion-list');
  });

  it('rejects assertions with missing, extra, or non-record shapes', () => {
    expect(reason(doc([{ metric: 'luminance-p50', comparator: 'within' }]))).toBe('invalid-assertion');
    expect(reason(doc([{ ...assertion('luminance-p50', 'within'), note: 'x' }]))).toBe('invalid-assertion');
    expect(reason(doc(['luminance-p50']))).toBe('invalid-assertion');
    expect(reason(doc([null]))).toBe('invalid-assertion');
  });

  it('admits only the closed metric and comparator vocabulary', () => {
    expect(reason(doc([assertion('luminance-percentiles', 'within')]))).toBe('unknown-metric');
    expect(reason(doc([assertion('cost-estimate', 'within')]))).toBe('unknown-metric');
    expect(reason(doc([assertion('__proto__', 'within')]))).toBe('unknown-metric');
    expect(reason(doc([assertion('luminance-p50', 'equals')]))).toBe('unknown-comparator');
    expect(reason(doc([assertion('luminance-p50', 'WITHIN')]))).toBe('unknown-comparator');
  });

  it('restricts checkpoint-diff metrics to the within comparator', () => {
    for (const comparator of ['increase', 'decrease', 'unchanged']) {
      expect(reason(doc([assertion('diff-max-absolute-rgba-delta', comparator, comparator === 'unchanged' ? [0, 5] : [1, 5])]))).toBe('comparator-not-applicable');
    }
    expect(reason(doc([assertion('diff-max-absolute-rgba-delta', 'within', [0, 5])]))).toBe('ok');
  });

  it('rejects every malformed basis-point range', () => {
    expect(reason(doc([assertion('luminance-p50', 'within', [100, 50])]))).toBe('invalid-range');
    expect(reason(doc([assertion('luminance-p50', 'within', [-1, 50])]))).toBe('invalid-range');
    expect(reason(doc([assertion('luminance-p50', 'within', [0, 10_001])]))).toBe('invalid-range');
    expect(reason(doc([assertion('luminance-p50', 'within', [1.5, 2])]))).toBe('invalid-range');
    expect(reason(doc([assertion('luminance-p50', 'within', [1])]))).toBe('invalid-range');
    expect(reason(doc([assertion('luminance-p50', 'within', [1, 2, 3])]))).toBe('invalid-range');
    expect(reason(doc([assertion('luminance-p50', 'within', { lo: 1, hi: 2 })]))).toBe('invalid-range');
    expect(reason(doc([assertion('luminance-p50', 'within', [null, 2])]))).toBe('invalid-range');
  });

  it('requires a positive change band for increase/decrease and a zero low bound for unchanged', () => {
    expect(reason(doc([assertion('luminance-p50', 'increase', [0, 100])]))).toBe('invalid-range');
    expect(reason(doc([assertion('luminance-p50', 'decrease', [0, 100])]))).toBe('invalid-range');
    expect(reason(doc([assertion('luminance-p50', 'unchanged', [1, 100])]))).toBe('invalid-range');
    expect(reason(doc([assertion('luminance-p50', 'increase', [1, 1])]))).toBe('ok');
    expect(reason(doc([assertion('luminance-p50', 'unchanged', [0, 0])]))).toBe('ok');
    expect(reason(doc([assertion('luminance-p50', 'within', [0, 0])]))).toBe('ok');
  });

  it('rejects a metric asserted twice', () => {
    expect(reason(doc([assertion('luminance-p50', 'within'), assertion('luminance-p50', 'unchanged', [0, 5])]))).toBe('duplicate-metric');
  });

  it('keeps the metric vocabulary exactly the closed union of the two emitting modules', () => {
    expect([...AGENT_OUTCOME_METRIC_IDS].sort()).toEqual([
      'alpha-mean-opacity', 'alpha-nontransparent-coverage',
      'channel-mean-blue', 'channel-mean-green', 'channel-mean-red',
      'clipping-highlights', 'clipping-shadows',
      'contrast-p01-to-p99',
      'diff-changed-pixel-coverage', 'diff-max-absolute-rgba-delta', 'diff-mean-absolute-rgba-delta',
      // ADR 0031 deliberate widening: perceptual delta joins the diff family.
      'diff-mean-delta-e',
      'edge-sharpness-adjacent-rgb-delta',
      'luminance-p01', 'luminance-p50', 'luminance-p99',
      'noise-local-residual',
      // ADR 0031 deliberate widening: gray-world ratios and zone means.
      'white-balance-blue-green', 'white-balance-red-green',
      'zone-mean-highlights', 'zone-mean-midtones', 'zone-mean-shadows',
    ]);
    // Every inspection-sourced id must resolve inside the emitter's actual output shape.
    const emitted = fullMetrics(1234);
    for (const id of AGENT_OUTCOME_METRIC_IDS) {
      const spec = AGENT_OUTCOME_METRICS[id];
      if (spec.source === 'inspection') expect(emitted[spec.group]?.[spec.field]).toBe(1234);
      else expect(diffResult().metrics[spec.field]).toBeTypeOf('number');
    }
  });
});

describe('canonical form and fingerprint', () => {
  it('is stable across key order, whitespace, and assertion order', async () => {
    const first = parseOk(doc([assertion('luminance-p50', 'increase', [100, 300]), assertion('diff-changed-pixel-coverage', 'within', [0, 500])]));
    const second = parseOk('{ "assertions": [ { "rangeBp": [0, 500], "comparator": "within", "metric": "diff-changed-pixel-coverage" }, { "comparator": "increase", "metric": "luminance-p50", "rangeBp": [100, 300] } ], "scope": "whole-image", "version": "agent-outcome-expectation-v1" }');
    expect(canonicalAgentOutcomeExpectationV1(second)).toBe(canonicalAgentOutcomeExpectationV1(first));
    const [firstPrint, secondPrint] = await Promise.all([fingerprintAgentOutcomeExpectationV1(first), fingerprintAgentOutcomeExpectationV1(second)]);
    expect(firstPrint).toBe(secondPrint);
    expect(firstPrint).toMatch(/^[a-f0-9]{64}$/);
  });

  it('pins the exact canonical spelling and its SHA-256 fingerprint', async () => {
    const expectation = parseOk(doc([assertion('luminance-p50', 'increase', [100, 300])]));
    expect(canonicalAgentOutcomeExpectationV1(expectation)).toBe(
      '{"assertions":[{"comparator":"increase","metric":"luminance-p50","rangeBp":[100,300]}],"scope":"whole-image","version":"agent-outcome-expectation-v1"}',
    );
    // Domain-prefixed SHA-256 over the exact canonical bytes above. Persisted
    // fingerprints depend on this value: it must never drift.
    await expect(fingerprintAgentOutcomeExpectationV1(expectation)).resolves.toBe(
      'bcb7e5594a3fbe2c1dc197f60a6f89cbfb31947cfa9afeca4b0a7e842d969f9a',
    );
  });

  it('reports the deduplicated inspection groups an expectation requires', () => {
    const expectation = parseOk(doc([
      assertion('luminance-p50', 'increase', [100, 300]),
      assertion('luminance-p99', 'within', [0, 9000]),
      assertion('clipping-highlights', 'decrease', [1, 500]),
      assertion('diff-changed-pixel-coverage', 'within', [0, 500]),
    ]));
    // Two luminance assertions share one group; the diff metric needs none.
    expect(outcomeExpectationInspectionGroupsV1(expectation)).toEqual(['luminance-percentiles', 'clipping']);
    expect(outcomeExpectationInspectionGroupsV1(parseOk(doc([assertion('diff-max-absolute-rgba-delta', 'within', [0, 100])])))).toEqual([]);
  });

  it('changes when any bound, comparator, or metric changes', async () => {
    const base = parseOk(doc([assertion('luminance-p50', 'increase', [100, 300])]));
    const differentHi = parseOk(doc([assertion('luminance-p50', 'increase', [100, 301])]));
    const differentComparator = parseOk(doc([assertion('luminance-p50', 'decrease', [100, 300])]));
    const differentMetric = parseOk(doc([assertion('luminance-p99', 'increase', [100, 300])]));
    const prints = await Promise.all([base, differentHi, differentComparator, differentMetric].map(fingerprintAgentOutcomeExpectationV1));
    expect(new Set(prints).size).toBe(4);
  });
});

describe('evaluateAgentOutcomeExpectationV1', () => {
  const before = inspection(fullMetrics(1000));

  it('passes a mixed expectation and reports per-assertion observations and deltas', () => {
    const after = inspection({
      ...fullMetrics(1000),
      'luminance-percentiles': { p01: 1000, p50: 1200, p99: 1000 },
      clipping: { shadows: 1000, highlights: 800 },
      noise: { localResidual: 1020 },
    });
    const evaluation = evaluateAgentOutcomeExpectationV1(before, after, diffResult({ 'changed-pixel-coverage': 250 }), parseOk(doc([
      assertion('luminance-p50', 'increase', [100, 300]),
      assertion('clipping-highlights', 'decrease', [200, 200]),
      assertion('contrast-p01-to-p99', 'within', [0, 2000]),
      assertion('noise-local-residual', 'unchanged', [0, 50]),
      assertion('diff-changed-pixel-coverage', 'within', [1, 5000]),
    ])));
    expect(evaluation.verdict).toBe('pass');
    expect(evaluation.copyCode).toBe('outcome-pass');
    expect(evaluation.perAssertion).toHaveLength(5);
    expect(evaluation.perAssertion.every((entry) => entry.ok && !entry.unverifiable)).toBe(true);
    expect(evaluation.perAssertion[0]).toMatchObject({ observed: { beforeBp: 1000, afterBp: 1200 }, deltaBp: 200 });
    expect(evaluation.perAssertion[1]).toMatchObject({ observed: { beforeBp: 1000, afterBp: 800 }, deltaBp: -200 });
    expect(evaluation.perAssertion[4]).toMatchObject({ observed: { beforeBp: null, afterBp: 250 }, deltaBp: null });
  });

  const afterDelta = (delta: number) => inspection({ ...fullMetrics(1000), 'luminance-percentiles': { p01: 1000, p50: 1000 + delta, p99: 1000 } });

  it('holds inclusive boundaries for increase', () => {
    expect(evaluateOne('luminance-p50', 'increase', [100, 300], before, afterDelta(100), null).verdict).toBe('pass');
    expect(evaluateOne('luminance-p50', 'increase', [100, 300], before, afterDelta(300), null).verdict).toBe('pass');
    expect(evaluateOne('luminance-p50', 'increase', [100, 300], before, afterDelta(99), null).verdict).toBe('fail');
    expect(evaluateOne('luminance-p50', 'increase', [100, 300], before, afterDelta(301), null).verdict).toBe('fail');
    expect(evaluateOne('luminance-p50', 'increase', [100, 300], before, afterDelta(-200), null).verdict).toBe('fail');
  });

  it('holds inclusive boundaries for decrease', () => {
    expect(evaluateOne('luminance-p50', 'decrease', [100, 300], before, afterDelta(-100), null).verdict).toBe('pass');
    expect(evaluateOne('luminance-p50', 'decrease', [100, 300], before, afterDelta(-300), null).verdict).toBe('pass');
    expect(evaluateOne('luminance-p50', 'decrease', [100, 300], before, afterDelta(-99), null).verdict).toBe('fail');
    expect(evaluateOne('luminance-p50', 'decrease', [100, 300], before, afterDelta(-301), null).verdict).toBe('fail');
    expect(evaluateOne('luminance-p50', 'decrease', [100, 300], before, afterDelta(200), null).verdict).toBe('fail');
  });

  it('holds inclusive boundaries for within, and needs only the after inspection', () => {
    expect(evaluateOne('luminance-p50', 'within', [900, 1100], null, afterDelta(0), null).verdict).toBe('pass');
    expect(evaluateOne('luminance-p50', 'within', [1000, 1000], null, afterDelta(0), null).verdict).toBe('pass');
    expect(evaluateOne('luminance-p50', 'within', [1001, 2000], null, afterDelta(0), null).verdict).toBe('fail');
    expect(evaluateOne('luminance-p50', 'within', [0, 999], null, afterDelta(0), null).verdict).toBe('fail');
    const noBefore = evaluateOne('luminance-p50', 'within', [900, 1100], null, afterDelta(0), null);
    expect(noBefore.perAssertion[0]).toMatchObject({ observed: { beforeBp: null, afterBp: 1000 }, deltaBp: null, ok: true });
  });

  it('holds the symmetric tolerance for unchanged', () => {
    expect(evaluateOne('luminance-p50', 'unchanged', [0, 50], before, afterDelta(50), null).verdict).toBe('pass');
    expect(evaluateOne('luminance-p50', 'unchanged', [0, 50], before, afterDelta(-50), null).verdict).toBe('pass');
    expect(evaluateOne('luminance-p50', 'unchanged', [0, 0], before, afterDelta(0), null).verdict).toBe('pass');
    expect(evaluateOne('luminance-p50', 'unchanged', [0, 50], before, afterDelta(51), null).verdict).toBe('fail');
    expect(evaluateOne('luminance-p50', 'unchanged', [0, 50], before, afterDelta(-51), null).verdict).toBe('fail');
  });

  it('holds inclusive boundaries for diff within', () => {
    const diff = diffResult({ 'max-absolute-rgba-delta': 900 });
    expect(evaluateOne('diff-max-absolute-rgba-delta', 'within', [900, 900], null, null, diff).verdict).toBe('pass');
    expect(evaluateOne('diff-max-absolute-rgba-delta', 'within', [0, 899], null, null, diff).verdict).toBe('fail');
    expect(evaluateOne('diff-max-absolute-rgba-delta', 'within', [901, 10_000], null, null, diff).verdict).toBe('fail');
  });

  it('is unverifiable whenever a referenced metric is absent from the observations', () => {
    const sparse = inspection({ clipping: { shadows: 0, highlights: 0 } });
    for (const [metric, comparator, beforeObservation, afterObservation, diff] of [
      ['luminance-p50', 'increase', sparse, afterDelta(200), null],
      ['luminance-p50', 'increase', null, afterDelta(200), null],
      ['luminance-p50', 'increase', before, sparse, null],
      ['luminance-p50', 'unchanged', null, afterDelta(0), null],
      ['diff-changed-pixel-coverage', 'within', before, afterDelta(0), null],
    ] as const) {
      const evaluation = evaluateOne(metric, comparator, comparator === 'unchanged' ? [0, 50] : comparator === 'within' ? [0, 10_000] : [1, 10_000], beforeObservation, afterObservation, diff);
      expect(evaluation.verdict).toBe('unverifiable');
      expect(evaluation.copyCode).toBe('outcome-unverifiable');
      expect(evaluation.perAssertion[0]).toMatchObject({ ok: false, unverifiable: true });
    }
  });

  it('treats non-whole-image observation scopes and out-of-domain values as absent', () => {
    expect(evaluateOne('luminance-p50', 'within', [0, 10_000], null, inspection(fullMetrics(1000), 'selection'), null).verdict).toBe('unverifiable');
    expect(evaluateOne('luminance-p50', 'within', [0, 10_000], null, inspection(fullMetrics(1000), 'active-layer'), null).verdict).toBe('unverifiable');
    expect(evaluateOne('diff-changed-pixel-coverage', 'within', [0, 10_000], null, null, diffResult({}, 'selection')).verdict).toBe('unverifiable');
    expect(evaluateOne('luminance-p50', 'within', [0, 10_000], null, inspection({ ...fullMetrics(1000), 'luminance-percentiles': { p01: 0, p50: 10_001, p99: 0 } }), null).verdict).toBe('unverifiable');
    expect(evaluateOne('luminance-p50', 'within', [0, 10_000], null, inspection({ ...fullMetrics(1000), 'luminance-percentiles': { p01: 0, p50: 0.5, p99: 0 } }), null).verdict).toBe('unverifiable');
  });

  it('ranks unverifiable above fail, and fail above pass', () => {
    const after = afterDelta(0);
    const failAndPass = evaluateAgentOutcomeExpectationV1(before, after, null, parseOk(doc([
      assertion('luminance-p50', 'within', [0, 999]),
      assertion('luminance-p99', 'within', [0, 10_000]),
    ])));
    expect(failAndPass.verdict).toBe('fail');
    expect(failAndPass.copyCode).toBe('outcome-fail');
    const failAndUnverifiable = evaluateAgentOutcomeExpectationV1(before, after, null, parseOk(doc([
      assertion('luminance-p50', 'within', [0, 999]),
      assertion('diff-changed-pixel-coverage', 'within', [0, 10_000]),
    ])));
    expect(failAndUnverifiable.verdict).toBe('unverifiable');
    expect(failAndUnverifiable.perAssertion[0]).toMatchObject({ ok: false, unverifiable: false });
  });

  it('evaluates every metric in the closed vocabulary against its emitter shape', () => {
    const full = inspection(fullMetrics(1000));
    const diff = diffResult();
    for (const metric of AGENT_OUTCOME_METRIC_IDS) {
      const evaluation = evaluateOne(metric, 'within', [0, 10_000], full, full, diff);
      expect(evaluation.verdict, metric).toBe('pass');
    }
  });

  it('returns a frozen, function-free, enum-coded record with exactly the documented keys', () => {
    const evaluation = evaluateOne('luminance-p50', 'increase', [100, 300], before, afterDelta(200), null);
    expect(Object.isFrozen(evaluation)).toBe(true);
    expect(Object.isFrozen(evaluation.perAssertion)).toBe(true);
    expect(Object.isFrozen(evaluation.perAssertion[0])).toBe(true);
    expect(Object.keys(evaluation).sort()).toEqual(['copyCode', 'perAssertion', 'verdict', 'version']);
    expect(Object.keys(evaluation.perAssertion[0]!).sort()).toEqual(['deltaBp', 'expected', 'metric', 'observed', 'ok', 'unverifiable']);
    // Zero authority: a verdict is plain data — round-trippable JSON with no
    // callables, tokens, or budget hooks a consumer could mistake for authority.
    expect(JSON.parse(JSON.stringify(evaluation))).toEqual(evaluation);
    const text = JSON.stringify(evaluation);
    for (const forbidden of ['approve', 'keep', 'undo', 'revert', 'budget', 'consent', 'token', 'authority']) expect(text).not.toContain(forbidden);
  });

  it('never mutates the supplied observations or expectation', () => {
    const after = afterDelta(150);
    const diff = diffResult();
    const expectation = parseOk(doc([assertion('luminance-p50', 'increase', [100, 300]), assertion('diff-changed-pixel-coverage', 'within', [0, 500])]));
    const beforeSnapshot = JSON.stringify(before);
    const afterSnapshot = JSON.stringify(after);
    const diffSnapshot = JSON.stringify(diff);
    const expectationSnapshot = JSON.stringify(expectation);
    evaluateAgentOutcomeExpectationV1(before, after, diff, expectation);
    expect(JSON.stringify(before)).toBe(beforeSnapshot);
    expect(JSON.stringify(after)).toBe(afterSnapshot);
    expect(JSON.stringify(diff)).toBe(diffSnapshot);
    expect(JSON.stringify(expectation)).toBe(expectationSnapshot);
  });

  it('fails closed to unverifiable on a caller-cast empty or corrupted expectation', () => {
    const empty = { version: AGENT_OUTCOME_EXPECTATION_V1, scope: 'whole-image', assertions: [] } as unknown as AgentOutcomeExpectationV1;
    expect(evaluateAgentOutcomeExpectationV1(before, afterDelta(0), null, empty).verdict).toBe('unverifiable');
    const corrupted = {
      version: AGENT_OUTCOME_EXPECTATION_V1,
      scope: 'whole-image',
      assertions: [{ metric: 'invented-metric', comparator: 'within', rangeBp: [0, 10_000] }],
    } as unknown as AgentOutcomeExpectationV1;
    const evaluation = evaluateAgentOutcomeExpectationV1(before, afterDelta(0), null, corrupted);
    expect(evaluation.verdict).toBe('unverifiable');
    expect(evaluation.perAssertion[0]).toMatchObject({ ok: false, unverifiable: true });
  });
});

describe('closed copy table', () => {
  it('covers every reject code and verdict with a fixed non-empty local string', () => {
    const codes = [...AGENT_OUTCOME_EXPECTATION_REJECT_CODES, 'outcome-pass', 'outcome-fail', 'outcome-unverifiable'] as const;
    for (const code of codes) {
      const copy = AGENT_OUTCOME_ASSERTION_COPY[code];
      expect(copy, code).toBeTypeOf('string');
      expect(copy.length, code).toBeGreaterThan(0);
    }
    expect(Object.keys(AGENT_OUTCOME_ASSERTION_COPY).sort()).toEqual([...codes].sort());
    expect(Object.isFrozen(AGENT_OUTCOME_ASSERTION_COPY)).toBe(true);
    expect(AGENT_OUTCOME_COMPARATORS).toEqual(['increase', 'decrease', 'within', 'unchanged']);
  });
});
