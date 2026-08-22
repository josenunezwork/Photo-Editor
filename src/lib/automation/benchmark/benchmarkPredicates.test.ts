import { describe, expect, it } from 'vitest';

import {
  AGENT_DOCUMENT_GRAPH_V1,
  parseAgentDocumentGraphV1,
  type AgentDocumentGraphV1,
} from '@/lib/automation/agent/agentDocumentGraph';
import {
  inspectAgentImageV1,
  type AgentImageInspectionPixels,
  type AgentImageInspectionV1,
} from '@/lib/automation/agent/agentImageInspection';
import {
  AGENT_OUTCOME_EXPECTATION_V1,
  parseAgentOutcomeExpectationV1,
  type AgentOutcomeAssertionV1,
  type AgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';

import {
  agentBenchmarkFixtureById,
  renderAgentBenchmarkFixtureV1,
} from './benchmarkFixtures';
import {
  diffAgentBenchmarkFixturesV1,
  evaluateAgentBenchmarkPredicateV1,
  type AgentBenchmarkEvidenceV1,
  type AgentBenchmarkPredicateV1,
} from './benchmarkPredicates';

const EMPTY_EVIDENCE: AgentBenchmarkEvidenceV1 = Object.freeze({
  beforeInspection: null,
  afterInspection: null,
  diff: null,
  graph: null,
  coverage: null,
  refusalCode: null,
  observedMutations: 0,
});

function expectation(assertions: readonly AgentOutcomeAssertionV1[]): AgentOutcomeExpectationV1 {
  const parsed = parseAgentOutcomeExpectationV1(JSON.stringify({
    version: AGENT_OUTCOME_EXPECTATION_V1,
    scope: 'whole-image',
    assertions,
  }));
  if (!parsed.ok) throw new Error(`Invalid test expectation: ${parsed.reasonCode}`);
  return parsed.expectation;
}

function grayPixels(value: number): AgentImageInspectionPixels {
  const width = 8;
  const height = 8;
  const data = new Uint8Array(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset] = value;
    data[offset + 1] = value;
    data[offset + 2] = value;
    data[offset + 3] = 255;
  }
  return { width, height, data };
}

async function luminanceInspection(value: number): Promise<AgentImageInspectionV1> {
  const inspection = await inspectAgentImageV1(
    { scope: 'document', metrics: ['luminance-percentiles'] },
    grayPixels(value),
  );
  if (!inspection) throw new Error('Expected a valid luminance inspection.');
  return inspection;
}

function graph(
  adjustmentEffects: readonly (readonly string[])[] = [['exposure'], ['vibrance']],
  hasMask = false,
  rasterEffectTypes: readonly string[] = [],
): AgentDocumentGraphV1 {
  const parsed = parseAgentDocumentGraphV1({
    version: AGENT_DOCUMENT_GRAPH_V1,
    document: { width: 64, height: 48, revision: 3 },
    activeHandle: 'layer-1',
    layers: [
      {
        handle: 'layer-1',
        parentHandle: null,
        type: 'raster',
        visible: true,
        locked: false,
        opacityBps: 3500,
        blendMode: 'multiply',
        hasMask,
        maskEnabled: false,
        clipToBelow: false,
        adjustmentScope: 'backdrop',
        effectTypes: rasterEffectTypes,
        styleTypes: [],
        transform: { offsetX: 0, offsetY: 0, width: 64, height: 48, rotationMilliDegrees: 0 },
      },
      ...adjustmentEffects.map((effectTypes, index) => ({
        handle: `layer-${index + 2}`,
        parentHandle: null,
        type: 'adjustment',
        visible: true,
        locked: false,
        opacityBps: 10_000,
        blendMode: 'normal',
        hasMask: false,
        maskEnabled: true,
        clipToBelow: false,
        adjustmentScope: 'backdrop',
        effectTypes,
        styleTypes: [],
        transform: { offsetX: 0, offsetY: 0, width: 64, height: 48, rotationMilliDegrees: 0 },
      })),
    ],
    graphDigest: '0'.repeat(64),
  });
  if (!parsed) throw new Error('Expected a valid parsed graph fixture.');
  return parsed;
}

describe('agent benchmark predicates', () => {
  it('delegates image outcomes and distinguishes failure from missing evidence', async () => {
    const beforeInspection = await luminanceInspection(48);
    const afterInspection = await luminanceInspection(200);
    const predicate: AgentBenchmarkPredicateV1 = {
      kind: 'image-outcome',
      expectation: expectation([{
        metric: 'luminance-p50',
        comparator: 'increase',
        rangeBp: [50, 10_000],
      }]),
    };
    expect(evaluateAgentBenchmarkPredicateV1(predicate, {
      ...EMPTY_EVIDENCE,
      beforeInspection,
      afterInspection,
    })).toEqual({ verdict: 'pass', code: 'predicate-pass' });
    expect(evaluateAgentBenchmarkPredicateV1(predicate, {
      ...EMPTY_EVIDENCE,
      beforeInspection: afterInspection,
      afterInspection: beforeInspection,
    })).toEqual({ verdict: 'fail', code: 'predicate-fail' });
    expect(evaluateAgentBenchmarkPredicateV1(predicate, EMPTY_EVIDENCE)).toEqual({
      verdict: 'unverifiable',
      code: 'evidence-missing',
    });
  });

  it('evaluates every graph predicate kind with a falsifying control', () => {
    const evidence = { ...EMPTY_EVIDENCE, graph: graph() };
    const property: AgentBenchmarkPredicateV1 = {
      kind: 'graph-layer-property', layerIndex: 0, property: 'opacityBps', equals: 3500,
    };
    const effects: AgentBenchmarkPredicateV1 = {
      kind: 'graph-adjustment-stack-sequence', operations: ['exposure', 'vibrance'],
    };
    const layerCount: AgentBenchmarkPredicateV1 = { kind: 'graph-layer-count', equals: 3 };
    for (const predicate of [property, effects, layerCount]) {
      expect(evaluateAgentBenchmarkPredicateV1(predicate, evidence)).toEqual(PASS);
      expect(evaluateAgentBenchmarkPredicateV1(predicate, EMPTY_EVIDENCE)).toEqual(MISSING);
    }
    expect(evaluateAgentBenchmarkPredicateV1({ ...property, equals: 3600 }, evidence)).toEqual(FAIL);
    expect(evaluateAgentBenchmarkPredicateV1({ ...layerCount, equals: 2 }, evidence)).toEqual(FAIL);
    expect(evaluateAgentBenchmarkPredicateV1({
      ...effects,
      operations: ['vibrance', 'exposure'],
    }, evidence)).toEqual(FAIL);
    expect(evaluateAgentBenchmarkPredicateV1(effects, {
      ...EMPTY_EVIDENCE,
      graph: graph([['exposure', 'vibrance']]),
    })).toEqual(FAIL);
    expect(evaluateAgentBenchmarkPredicateV1(effects, {
      ...EMPTY_EVIDENCE,
      graph: graph([], false, ['exposure', 'vibrance']),
    })).toEqual(FAIL);
    expect(evaluateAgentBenchmarkPredicateV1(effects, {
      ...EMPTY_EVIDENCE,
      graph: graph([['exposure'], ['vibrance']], false, ['solarize']),
    })).toEqual(FAIL);
    const maskProperty: AgentBenchmarkPredicateV1 = {
      kind: 'graph-layer-property', layerIndex: 0, property: 'hasMask', equals: true,
    };
    expect(evaluateAgentBenchmarkPredicateV1(maskProperty, {
      ...EMPTY_EVIDENCE,
      graph: graph(undefined, true),
    })).toEqual(PASS);
    expect(evaluateAgentBenchmarkPredicateV1(maskProperty, evidence)).toEqual(FAIL);
  });

  it('fails selection coverage closed and accepts only an in-range host value', () => {
    const predicate: AgentBenchmarkPredicateV1 = {
      kind: 'selection-coverage', field: 'coverageOfDocument', rangeBp: [500, 9500],
    };
    expect(evaluateAgentBenchmarkPredicateV1(predicate, EMPTY_EVIDENCE)).toEqual(MISSING);
    expect(evaluateAgentBenchmarkPredicateV1(predicate, {
      ...EMPTY_EVIDENCE,
      coverage: { coverageOfBoundsBp: 8000, coverageOfDocumentBp: 4000 },
    })).toEqual(PASS);
    expect(evaluateAgentBenchmarkPredicateV1(predicate, {
      ...EMPTY_EVIDENCE,
      coverage: { coverageOfBoundsBp: 8000, coverageOfDocumentBp: 100 },
    })).toEqual(FAIL);
  });

  it('matches planner refusals exactly and never passes without a refusal', () => {
    const predicate: AgentBenchmarkPredicateV1 = {
      kind: 'planner-refusal', code: 'goal-unsafe-for-local-planner',
    };
    expect(evaluateAgentBenchmarkPredicateV1(predicate, EMPTY_EVIDENCE)).toEqual(MISSING);
    expect(evaluateAgentBenchmarkPredicateV1(predicate, {
      ...EMPTY_EVIDENCE,
      refusalCode: 'goal-unsafe-for-local-planner',
    })).toEqual(PASS);
    expect(evaluateAgentBenchmarkPredicateV1(predicate, {
      ...EMPTY_EVIDENCE,
      refusalCode: 'goal-unmatched',
    })).toEqual(FAIL);
  });

  it('wires the CIEDE2000 sampler into in-memory checkpoint diffs', async () => {
    const flat = renderAgentBenchmarkFixtureV1(agentBenchmarkFixtureById('flat-mid-gray'));
    const same = renderAgentBenchmarkFixtureV1(agentBenchmarkFixtureById('flat-mid-gray'));
    const primary = renderAgentBenchmarkFixtureV1(agentBenchmarkFixtureById('primary-blocks'));
    const identical = await diffAgentBenchmarkFixturesV1(flat, same);
    const changed = await diffAgentBenchmarkFixturesV1(flat, primary);
    expect(identical?.metrics['mean-delta-e']).toBe(0);
    expect(changed?.metrics['mean-delta-e']).toBeGreaterThan(0);
    expect(changed?.metrics['p95-delta-e']).toBeGreaterThan(0);
  });

  it('rejects malformed predicates instead of repairing them', () => {
    const sparse = new Array<number>(2);
    const sparseOperations = new Array<string>(1);
    const malformedPredicates = [
      { kind: 'selection-coverage', field: 'coverageOfDocument' },
      { kind: 'selection-coverage', field: 'coverageOfDocument', rangeBp: null },
      { kind: 'selection-coverage', field: 'coverageOfDocument', rangeBp: sparse },
      { kind: 'selection-coverage', field: 'coverageOfDocument', rangeBp: [100] },
      { kind: 'selection-coverage', field: 'coverageOfDocument', rangeBp: [100, 'x'] },
      { kind: 'selection-coverage', field: 'coverageOfDocument', rangeBp: [9000, 100] },
      { kind: 'graph-adjustment-stack-sequence', operations: sparseOperations },
      { kind: 'graph-adjustment-stack-sequence', operations: [''] },
    ];
    for (const malformed of malformedPredicates) {
      expect(evaluateAgentBenchmarkPredicateV1(
        malformed as unknown as AgentBenchmarkPredicateV1,
        EMPTY_EVIDENCE,
      )).toEqual({ verdict: 'unverifiable', code: 'predicate-malformed' });
    }
  });
});

const PASS = { verdict: 'pass', code: 'predicate-pass' } as const;
const FAIL = { verdict: 'fail', code: 'predicate-fail' } as const;
const MISSING = { verdict: 'unverifiable', code: 'evidence-missing' } as const;
