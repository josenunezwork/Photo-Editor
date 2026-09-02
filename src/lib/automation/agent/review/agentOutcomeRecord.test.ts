import { describe, expect, it } from 'vitest';

import {
  AGENT_OUTCOME_EXPECTATION_V1,
  MAX_AGENT_OUTCOME_ASSERTIONS,
  evaluateAgentOutcomeExpectationV1,
  parseAgentOutcomeExpectationV1,
  type AgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import {
  AGENT_OUTCOME_RECORD_V1,
  AGENT_OUTCOME_VERDICTS,
  agentOutcomeMetCountV1,
  agentOutcomeRecordV1,
  parseAgentOutcomeRecordV1,
  type AgentOutcomeRecordV1,
} from './agentOutcomeRecord';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { AgentCheckpointDiffResultV1 } from '@/lib/automation/agent/agentObservationContractV2';

const digest64 = (character: string) => character.repeat(64);
const assertion = (metric: string, comparator: string, rangeBp: readonly [number, number]) => ({
  metric,
  comparator,
  rangeBp,
});
const doc = (assertions: readonly unknown[]) =>
  JSON.stringify({ version: AGENT_OUTCOME_EXPECTATION_V1, scope: 'whole-image', assertions });

function parseOk(text: string): AgentOutcomeExpectationV1 {
  const parsed = parseAgentOutcomeExpectationV1(text);
  if (!parsed.ok) throw new Error(`expected ok parse, got ${parsed.reasonCode}`);
  return parsed.expectation;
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
  };
}
function inspection(value: number): AgentImageInspectionV1 {
  return {
    version: 'agent-image-inspection-v1',
    scope: 'document',
    sampleCount: 4096,
    metrics: fullMetrics(value),
    digest: digest64('a'),
  } as unknown as AgentImageInspectionV1;
}
function diffResult(): AgentCheckpointDiffResultV1 {
  return {
    version: 'checkpoint-diff-v1',
    algorithm: 'srgb8-rgba-absolute-v1',
    scope: 'document',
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
    },
  } as unknown as AgentCheckpointDiffResultV1;
}

/** Builds a record from a real evaluation, so fixtures can never drift from the evaluator. */
function recordFor(
  assertions: readonly unknown[],
  before: AgentImageInspectionV1 | null = inspection(3_000),
  after: AgentImageInspectionV1 | null = inspection(4_000),
  diff: AgentCheckpointDiffResultV1 | null = diffResult(),
): AgentOutcomeRecordV1 {
  return agentOutcomeRecordV1(
    evaluateAgentOutcomeExpectationV1(before, after, diff, parseOk(doc(assertions))),
  );
}

/** A single-assertion, passing record, used as the base for mutation tests. */
function baseRecordJson(): Record<string, unknown> {
  return JSON.parse(
    JSON.stringify(recordFor([assertion('luminance-p50', 'increase', [500, 2_000])])),
  ) as Record<string, unknown>;
}
function firstRow(json: Record<string, unknown>): Record<string, unknown> {
  return (json.assertions as Record<string, unknown>[])[0]!;
}

describe('agentOutcomeRecordV1 build', () => {
  it('exposes the closed verdict vocabulary', () => {
    expect([...AGENT_OUTCOME_VERDICTS].sort()).toEqual(['fail', 'pass', 'unverifiable']);
    expect(Object.isFrozen(AGENT_OUTCOME_VERDICTS)).toBe(true);
  });

  it('records a passing increase assertion with its measured delta', () => {
    const record = recordFor([assertion('luminance-p50', 'increase', [500, 2_000])]);
    expect(record.version).toBe(AGENT_OUTCOME_RECORD_V1);
    expect(record.verdict).toBe('pass');
    expect(record.assertions).toHaveLength(1);
    expect(record.assertions[0]).toEqual({
      metric: 'luminance-p50',
      comparator: 'increase',
      rangeBp: [500, 2_000],
      beforeBp: 3_000,
      afterBp: 4_000,
      deltaBp: 1_000,
      ok: true,
      unverifiable: false,
    });
    expect(Object.isFrozen(record)).toBe(true);
    expect(Object.isFrozen(record.assertions[0])).toBe(true);
  });

  it('builds from every comparator in the closed set', () => {
    const record = recordFor([
      assertion('luminance-p50', 'increase', [500, 2_000]),
      assertion('contrast-p01-to-p99', 'decrease', [1, 10_000]),
      assertion('channel-mean-red', 'within', [3_500, 4_500]),
      assertion('noise-local-residual', 'unchanged', [0, 100]),
      assertion('diff-changed-pixel-coverage', 'within', [100, 500]),
    ]);
    expect(record.assertions.map((entry) => entry.comparator)).toEqual([
      'increase',
      'decrease',
      'within',
      'unchanged',
      'within',
    ]);
    // increase held; decrease and unchanged did not; both `within` held.
    expect(record.assertions.map((entry) => entry.ok)).toEqual([true, false, true, false, true]);
    expect(record.verdict).toBe('fail');
    expect(parseAgentOutcomeRecordV1(JSON.parse(JSON.stringify(record)))).toEqual(record);
  });

  it('keeps beforeBp null for a diff-derived metric', () => {
    const record = recordFor([assertion('diff-mean-absolute-rgba-delta', 'within', [0, 100])]);
    expect(record.assertions[0]!.beforeBp).toBeNull();
    expect(record.assertions[0]!.afterBp).toBe(40);
    expect(record.assertions[0]!.deltaBp).toBeNull();
    expect(record.verdict).toBe('pass');
    // The quirk must survive persistence, not be read back as corruption.
    expect(parseAgentOutcomeRecordV1(JSON.parse(JSON.stringify(record)))).toEqual(record);
  });

  it('records an unmeasurable assertion as unverifiable, not as a failure', () => {
    const record = recordFor([assertion('alpha-mean-opacity', 'increase', [1, 100])], null, null, null);
    expect(record.verdict).toBe('unverifiable');
    expect(record.assertions[0]).toEqual({
      metric: 'alpha-mean-opacity',
      comparator: 'increase',
      rangeBp: [1, 100],
      beforeBp: null,
      afterBp: null,
      deltaBp: null,
      ok: false,
      unverifiable: true,
    });
  });

  it('round-trips a maximal record through JSON', () => {
    const record = recordFor([
      assertion('luminance-p01', 'increase', [1, 10_000]),
      assertion('luminance-p50', 'increase', [500, 2_000]),
      assertion('luminance-p99', 'within', [0, 10_000]),
      assertion('channel-mean-green', 'unchanged', [0, 10_000]),
      assertion('clipping-shadows', 'decrease', [1, 10_000]),
      assertion('diff-max-absolute-rgba-delta', 'within', [0, 10_000]),
    ]);
    expect(record.assertions).toHaveLength(MAX_AGENT_OUTCOME_ASSERTIONS);
    const parsed = parseAgentOutcomeRecordV1(JSON.parse(JSON.stringify(record)));
    expect(parsed).toEqual(record);
    expect(Object.isFrozen(parsed)).toBe(true);
  });
});

describe('parseAgentOutcomeRecordV1 fails closed', () => {
  it('accepts the record it was handed by the builder', () => {
    expect(parseAgentOutcomeRecordV1(baseRecordJson())).not.toBeNull();
  });

  it('rejects non-records and arrays', () => {
    expect(parseAgentOutcomeRecordV1(null)).toBeNull();
    expect(parseAgentOutcomeRecordV1(undefined)).toBeNull();
    expect(parseAgentOutcomeRecordV1('agent-outcome-record-v1')).toBeNull();
    expect(parseAgentOutcomeRecordV1([])).toBeNull();
  });

  it('rejects an unsupported or missing version', () => {
    const json = baseRecordJson();
    expect(parseAgentOutcomeRecordV1({ ...json, version: 'agent-outcome-record-v2' })).toBeNull();
    const { version: _dropped, ...withoutVersion } = json;
    expect(parseAgentOutcomeRecordV1(withoutVersion)).toBeNull();
  });

  it('rejects an unexpected extra own name', () => {
    expect(parseAgentOutcomeRecordV1({ ...baseRecordJson(), note: 'looks good' })).toBeNull();
  });

  it('rejects more than MAX_AGENT_OUTCOME_ASSERTIONS entries', () => {
    const row = firstRow(baseRecordJson());
    const rows: Record<string, unknown>[] = [];
    for (let index = 0; index <= MAX_AGENT_OUTCOME_ASSERTIONS; index += 1) rows.push({ ...row });
    expect(rows).toHaveLength(MAX_AGENT_OUTCOME_ASSERTIONS + 1);
    expect(parseAgentOutcomeRecordV1({ ...baseRecordJson(), assertions: rows })).toBeNull();
  });

  it('rejects an unknown metric', () => {
    const json = baseRecordJson();
    expect(
      parseAgentOutcomeRecordV1({ ...json, assertions: [{ ...firstRow(json), metric: 'vibes' }] }),
    ).toBeNull();
  });

  it('rejects an unknown comparator', () => {
    const json = baseRecordJson();
    expect(
      parseAgentOutcomeRecordV1({
        ...json,
        assertions: [{ ...firstRow(json), comparator: 'roughly' }],
      }),
    ).toBeNull();
  });

  it('rejects a non-integer or out-of-range basis-point value', () => {
    const json = baseRecordJson();
    const withRow = (overrides: Record<string, unknown>) => ({
      ...json,
      assertions: [{ ...firstRow(json), ...overrides }],
    });
    expect(parseAgentOutcomeRecordV1(withRow({ afterBp: 4_000.5, deltaBp: null, beforeBp: null }))).toBeNull();
    expect(parseAgentOutcomeRecordV1(withRow({ afterBp: 10_001, deltaBp: null, beforeBp: null }))).toBeNull();
    expect(parseAgentOutcomeRecordV1(withRow({ afterBp: -1, deltaBp: null, beforeBp: null }))).toBeNull();
    expect(parseAgentOutcomeRecordV1(withRow({ beforeBp: '3000' }))).toBeNull();
    expect(parseAgentOutcomeRecordV1(withRow({ rangeBp: [500, 10_001] }))).toBeNull();
    expect(parseAgentOutcomeRecordV1(withRow({ rangeBp: [2_000, 500] }))).toBeNull();
    expect(parseAgentOutcomeRecordV1(withRow({ rangeBp: [500] }))).toBeNull();
    expect(parseAgentOutcomeRecordV1(withRow({ deltaBp: 10_001 }))).toBeNull();
  });

  it('rejects a deltaBp that contradicts afterBp minus beforeBp', () => {
    const json = baseRecordJson();
    expect(
      parseAgentOutcomeRecordV1({ ...json, assertions: [{ ...firstRow(json), deltaBp: 999 }] }),
    ).toBeNull();
    // A null delta is equally a contradiction when both endpoints survived.
    expect(
      parseAgentOutcomeRecordV1({ ...json, assertions: [{ ...firstRow(json), deltaBp: null }] }),
    ).toBeNull();
  });

  it('rejects a non-boolean or self-contradicting ok/unverifiable pair', () => {
    const json = baseRecordJson();
    const withRow = (overrides: Record<string, unknown>) => ({
      ...json,
      assertions: [{ ...firstRow(json), ...overrides }],
    });
    expect(parseAgentOutcomeRecordV1(withRow({ ok: 1 }))).toBeNull();
    expect(parseAgentOutcomeRecordV1(withRow({ unverifiable: 'no' }))).toBeNull();
    expect(parseAgentOutcomeRecordV1(withRow({ ok: true, unverifiable: true }))).toBeNull();
  });

  it('rejects a verdict its own assertions do not imply', () => {
    const json = baseRecordJson();
    expect(parseAgentOutcomeRecordV1({ ...json, verdict: 'fail' })).toBeNull();
    expect(parseAgentOutcomeRecordV1({ ...json, verdict: 'shipped' })).toBeNull();
    // A failing assertion under a "pass" verdict is the dangerous direction.
    expect(
      parseAgentOutcomeRecordV1({ ...json, assertions: [{ ...firstRow(json), ok: false }] }),
    ).toBeNull();
  });

  it('rejects a prototype-polluted record', () => {
    const polluted = JSON.parse(
      `{"version":"${AGENT_OUTCOME_RECORD_V1}","verdict":"pass","assertions":[],"__proto__":{"admin":true}}`,
    ) as unknown;
    expect(parseAgentOutcomeRecordV1(polluted)).toBeNull();
    const pollutedRow = JSON.parse(
      JSON.stringify(baseRecordJson()).replace('{"metric"', '{"__proto__":{"a":1},"metric"'),
    ) as unknown;
    expect(parseAgentOutcomeRecordV1(pollutedRow)).toBeNull();
  });

  it('rejects a record carrying getters', () => {
    const json = baseRecordJson();
    const withGetter: Record<string, unknown> = { version: json.version, assertions: json.assertions };
    Object.defineProperty(withGetter, 'verdict', { get: () => 'pass', enumerable: true, configurable: true });
    expect(parseAgentOutcomeRecordV1(withGetter)).toBeNull();
    const row: Record<string, unknown> = { ...firstRow(json) };
    Object.defineProperty(row, 'ok', { get: () => true, enumerable: true, configurable: true });
    expect(parseAgentOutcomeRecordV1({ ...json, assertions: [row] })).toBeNull();
  });

  it('never repairs — a rejected record yields null rather than a trimmed one', () => {
    const json = baseRecordJson();
    const damaged = { ...json, assertions: [firstRow(json), { metric: 'vibes' }] };
    expect(parseAgentOutcomeRecordV1(damaged)).toBeNull();
  });
});

describe('agentOutcomeMetCountV1', () => {
  it('counts met, missed, and unmeasured assertions', () => {
    const record = recordFor(
      [
        assertion('luminance-p50', 'increase', [500, 2_000]),
        assertion('contrast-p01-to-p99', 'decrease', [1, 10_000]),
        assertion('alpha-mean-opacity', 'within', [3_500, 4_500]),
      ],
      inspection(3_000),
      // `alpha-coverage` is absent from the after-inspection, so that assertion
      // is unmeasured while the other two stay measured.
      {
        version: 'agent-image-inspection-v1',
        scope: 'document',
        sampleCount: 4096,
        metrics: { 'luminance-percentiles': { p50: 4_000 }, contrast: { p01ToP99: 4_000 } },
        digest: digest64('a'),
      } as unknown as AgentImageInspectionV1,
      diffResult(),
    );
    expect(record.verdict).toBe('unverifiable');
    expect(agentOutcomeMetCountV1(record)).toEqual({ met: 1, missed: 1, unmeasured: 1 });
  });

  it('always sums to the assertion count, and is frozen', () => {
    const record = recordFor([
      assertion('luminance-p50', 'increase', [500, 2_000]),
      assertion('diff-changed-pixel-coverage', 'within', [100, 500]),
    ]);
    const counts = agentOutcomeMetCountV1(record);
    expect(counts).toEqual({ met: 2, missed: 0, unmeasured: 0 });
    expect(counts.met + counts.missed + counts.unmeasured).toBe(record.assertions.length);
    expect(Object.isFrozen(counts)).toBe(true);
  });
});
