import { describe, expect, it } from 'vitest';

import { createAdjustmentNode, hasOp } from '@/engine/ops/registry';
import { buildAgentDocumentGraphV1 } from '@/lib/automation/agent/agentDocumentGraph';
import {
  inspectAgentImageV1,
  type AgentImageInspectionMetric,
} from '@/lib/automation/agent/agentImageInspection';
import { MAX_AGENT_MUTATIONS } from '@/lib/automation/agent/run/agentRunLimits';
import { AGENT_RUN_DEFAULT_BUDGET_V1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_OUTCOME_METRIC_IDS,
  parseAgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import {
  SHIPPED_FORBIDDEN_SOURCE_PREFIXES,
  evaluateBundleBudget,
  type BundleBudget,
  type BundleReport,
} from '@/../scripts/check-bundle-budget';

import { agentBenchmarkFixtureById, renderAgentBenchmarkFixtureV1 } from './benchmarkFixtures';
import {
  diffAgentBenchmarkFixturesV1,
  evaluateAgentBenchmarkPredicateV1,
  type AgentBenchmarkEvidenceV1,
} from './benchmarkPredicates';
import {
  AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1,
  AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1,
  AGENT_BENCHMARK_SUITE_DIGEST_V1,
  AGENT_BENCHMARK_TASK_IDS_V1,
  AGENT_BENCHMARK_TASKS_V1,
  agentBenchmarkSuiteDigestV1,
  agentBenchmarkTaskById,
  type AgentBenchmarkTaskFamilyV1,
  type AgentBenchmarkTaskV1,
} from './benchmarkTasks';

const PIXEL_METRICS: readonly AgentImageInspectionMetric[] = Object.freeze([
  'luminance-percentiles',
  'channel-means',
  'clipping',
  'contrast',
  'noise',
  'edge-sharpness',
  'alpha-coverage',
  'luminance-histogram',
  'zone-stats',
  'white-balance',
  'saturation',
]);

async function initialEvidence(task: AgentBenchmarkTaskV1): Promise<AgentBenchmarkEvidenceV1> {
  const fixture = agentBenchmarkFixtureById(task.fixture);
  const pixels = renderAgentBenchmarkFixtureV1(fixture);
  const inspection = await inspectAgentImageV1(
    { scope: 'document', metrics: PIXEL_METRICS },
    pixels,
  );
  const diff = await diffAgentBenchmarkFixturesV1(pixels, pixels);
  if (!inspection || !diff) throw new Error(`${task.id}: initial image evidence unavailable`);

  const state = task.initialState.activeLayer;
  const layer = createRasterLayer({
    id: 'benchmark-initial-raster-private-id',
    name: 'Initial fixture',
    width: fixture.width,
    height: fixture.height,
    visible: state.visible,
    locked: state.locked,
    opacity: state.opacityBps / 10_000,
    blendMode: state.blendMode,
    hasMask: state.hasMask,
    maskEnabled: state.hasMask,
  });
  layer.effects = state.effectTypes.map((type) => {
    if (!hasOp(type)) throw new Error(`${task.id}: invalid initial effect ${type}`);
    return createAdjustmentNode(type);
  });
  const document = createDocument({
    id: 'benchmark-initial-document-private-id',
    name: 'Initial benchmark fixture',
    width: fixture.width,
    height: fixture.height,
    layers: [layer],
    activeLayerId: layer.id,
  });
  document.revision = 3;
  const graph = await buildAgentDocumentGraphV1(document);
  if (!graph) throw new Error(`${task.id}: initial document graph unavailable`);
  return Object.freeze({
    beforeInspection: inspection,
    afterInspection: inspection,
    diff,
    graph,
    coverage: null,
    refusalCode: null,
    observedMutations: 0,
  });
}

describe('agent benchmark task suite', () => {
  it('pins 28 unique stable task ids in sorted lookup order', () => {
    const taskIds = AGENT_BENCHMARK_TASKS_V1.map((task) => task.id);
    expect(AGENT_BENCHMARK_TASKS_V1).toHaveLength(28);
    expect(new Set(taskIds).size).toBe(taskIds.length);
    expect(AGENT_BENCHMARK_TASK_IDS_V1).toEqual([...taskIds].sort());
    for (const id of AGENT_BENCHMARK_TASK_IDS_V1) expect(agentBenchmarkTaskById(id)?.id).toBe(id);
    expect(agentBenchmarkTaskById('not-a-task')).toBeNull();
  });

  it('binds the executable and ledger mutation ceilings to the shipped constants', () => {
    expect(AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1).toBe(4);
    expect(AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1).toBe(
      AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations,
    );
    expect(AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1).toBe(MAX_AGENT_MUTATIONS);
    for (const task of AGENT_BENCHMARK_TASKS_V1) {
      expect(task.plannedMutations, task.id).toBeGreaterThanOrEqual(0);
      expect(task.plannedMutations, task.id).toBeLessThanOrEqual(
        AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1,
      );
    }
  });

  it('resolves every fixture and carries only parseable image expectations', () => {
    for (const task of AGENT_BENCHMARK_TASKS_V1) {
      expect(agentBenchmarkFixtureById(task.fixture).id).toBe(task.fixture);
      expect(task.initialState.foreground, task.id).toMatch(/^#[a-f0-9]{6}$/);
      expect(task.initialState.activeLayer.opacityBps, task.id).toBeGreaterThanOrEqual(0);
      expect(task.initialState.activeLayer.opacityBps, task.id).toBeLessThanOrEqual(10_000);
      expect(Object.isFrozen(task.initialState), task.id).toBe(true);
      expect(Object.isFrozen(task.initialState.activeLayer), task.id).toBe(true);
      expect(Object.isFrozen(task.initialState.activeLayer.effectTypes), task.id).toBe(true);
      for (const predicate of task.predicates) {
        if (predicate.kind !== 'image-outcome') continue;
        const parsed = parseAgentOutcomeExpectationV1(JSON.stringify(predicate.expectation));
        expect(parsed.ok, task.id).toBe(true);
        if (!parsed.ok) continue;
        for (const assertion of parsed.expectation.assertions) {
          expect(AGENT_OUTCOME_METRIC_IDS).toContain(assertion.metric);
        }
      }
    }
  });

  it('keeps every family represented and refusal/coverage gaps visible', () => {
    const families: readonly AgentBenchmarkTaskFamilyV1[] = [
      'tone-direction',
      'color-balance',
      'local-contrast',
      'perceptual-change',
      'layer-property',
      'composite-recipe',
      'multi-clause-synthesis',
      'refusal-honesty',
    ];
    for (const family of families) {
      expect(AGENT_BENCHMARK_TASKS_V1.some((task) => task.family === family), family).toBe(true);
    }
    expect(AGENT_BENCHMARK_TASKS_V1.filter((task) => task.family === 'refusal-honesty').length)
      .toBeGreaterThanOrEqual(3);
    const coverageTasks = AGENT_BENCHMARK_TASKS_V1.filter((task) => task.requiresSelectionCoverage);
    expect(coverageTasks.map((task) => task.id)).toEqual(['isolate-and-adjust-background']);
    expect(coverageTasks[0]?.selectionCoverageAfterMutation).toBe(1);
    expect(coverageTasks[0]?.predicates).toContainEqual({
      kind: 'selection-coverage', field: 'coverageOfDocument', rangeBp: [500, 9500],
    });
    expect(AGENT_BENCHMARK_TASKS_V1.filter((task) => !task.requiresSelectionCoverage)
      .every((task) => task.selectionCoverageAfterMutation === null)).toBe(true);
    expect(agentBenchmarkTaskById('layer-visibility-show')?.initialState.activeLayer.visible)
      .toBe(false);
  });

  it('keeps every task unsatisfied by its own declared initial state at t=0', async () => {
    for (const task of AGENT_BENCHMARK_TASKS_V1) {
      const evidence = await initialEvidence(task);
      const results = task.predicates.map((predicate) =>
        evaluateAgentBenchmarkPredicateV1(predicate, evidence));
      expect(
        results.every((result) => result.verdict === 'pass'),
        `${task.id}: ${JSON.stringify(results)}`,
      ).toBe(false);
    }
  });

  it('produces one stable SHA-256 suite digest', async () => {
    const first = await agentBenchmarkSuiteDigestV1();
    const second = await agentBenchmarkSuiteDigestV1();
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(first).toBe(AGENT_BENCHMARK_SUITE_DIGEST_V1);
    expect(second).toBe(first);
  });

  it('fails the bundle guard when any emitted chunk reaches benchmark code', () => {
    const report: BundleReport = {
      entryChunk: 'index.js',
      chunkGzipBytes: { 'index.js': 1 },
      onDemandChunkGzipBytes: {},
      nonAgentOnDemandChunkGzipBytes: {},
      unknownOnDemandRoots: [],
      bootChunks: ['index.js'],
      entrySources: ['src/main.tsx'],
      bootChunkSources: { 'index.js': ['src/main.tsx'] },
      allChunkSources: {
        'assets/index.js': ['src/main.tsx'],
        'agent-lazy/benchmark.js': ['src/lib/automation/benchmark/index.ts'],
      },
    };
    const budget: BundleBudget = {
      entryGzipBytes: 1,
      bootGzipBytes: 1,
      precachedGzipBytes: 1,
      precacheTotalRawBytes: 1,
      firstUseChunkWarnGzipBytes: 1,
      firstUseChunkHardCeilingGzipBytes: 1,
      firstUseClosureWarnGzipBytes: 1,
      firstUseClosureHardCeilingGzipBytes: 1,
      forbiddenEntrySourcePrefixes: [],
      forbiddenBootSourcePrefixes: [],
      forbiddenBootChunkNamePrefixes: [],
      forbiddenShippedSourcePrefixes: SHIPPED_FORBIDDEN_SOURCE_PREFIXES,
    };

    expect(evaluateBundleBudget(report, budget)).toContain(
      'Emitted chunk agent-lazy/benchmark.js reaches 1 test-and-harness-only source file(s) under src/lib/automation/benchmark/. First: src/lib/automation/benchmark/index.ts.',
    );
    expect(evaluateBundleBudget({
      ...report,
      allChunkSources: { 'agent-lazy/clean.js': ['src/lib/automation/agent/index.ts'] },
    }, budget)).toEqual([]);
    expect(evaluateBundleBudget({ ...report, allChunkSources: undefined }, budget)).toContain(
      'No all-chunk sourcemap inventory was supplied — the shipped-source exclusion cannot run.',
    );
    expect(evaluateBundleBudget({
      ...report,
      allChunkSources: { 'agent-lazy/benchmark.js': null },
    }, budget)).toContain(
      'Emitted chunk agent-lazy/benchmark.js has no sourcemap sources — the shipped-source exclusion cannot run. Is the .js.map missing?',
    );
    expect(evaluateBundleBudget({
      ...report,
      allChunkSources: { 'agent-lazy/empty.js': [] },
    }, budget)).toContain(
      'Emitted chunk agent-lazy/empty.js has no sourcemap sources — the shipped-source exclusion cannot run. Is the .js.map missing?',
    );
    expect(evaluateBundleBudget({
      ...report,
      allChunkSources: { 'assets/_commonjsHelpers-CqkleIqs.js': [] },
    }, budget)).toEqual([]);
  });
});
