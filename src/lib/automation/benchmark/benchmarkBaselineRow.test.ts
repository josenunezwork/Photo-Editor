import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

import { createAdjustmentNode, hasOp } from '@/engine/ops/registry';
import { executeAgentAddAdjustmentV1 } from '@/lib/automation/agent/layer/agentAdjustmentExecution';
import { buildAgentDocumentGraphV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { executeAgentManageEffectV1 } from '@/lib/automation/agent/layer/agentEffectExecution';
import { executeAgentManageLayerMaskV1 } from '@/lib/automation/agent/layer/agentLayerMaskExecution';
import { executeAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/layer/agentLayerExecution';
import {
  buildAgentLocalPlannerProposalV1,
  matchAgentLocalPlannerCompositeGoalV1,
  matchAgentLocalPlannerGoalV1,
  synthesizeAgentLocalPlannerGoalV1,
  type AgentLocalPlannerBuildContextV1,
} from '@/lib/automation/agent/local/agentLocalPlannerLexicon';
import type { AgentLocalPlannerRefusalCodeV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import { executeAgentManageSelectionV1 } from '@/lib/automation/agent/selection/agentSelectionExecution';
import type { AgentSelectionCoverageInputV1 } from '@/lib/automation/agent/agentImageInspection';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { selectByColor } from '@/tools/select/fuzzy';

import {
  AGENT_BENCHMARK_BASELINE_MODEL_ID_V1,
  deriveAgentBenchmarkBaselineResultV1,
  deriveAgentBenchmarkBaselineScoreboardV1,
  type AgentBenchmarkExecutedTaskOutcomeV1,
} from './benchmarkBaselineRow';
import { agentBenchmarkFixtureById, renderAgentBenchmarkFixtureV1 } from './benchmarkFixtures';
import {
  evaluateAgentBenchmarkPredicateV1,
  type AgentBenchmarkEvidenceV1,
  type AgentBenchmarkPredicateResultV1,
} from './benchmarkPredicates';
import { canonicalAgentTaskSuccessScoreboardV1, parseAgentTaskSuccessScoreboardV1 } from './benchmarkScoreboard';
import {
  AGENT_BENCHMARK_TASKS_V1,
  agentBenchmarkTaskById,
  type AgentBenchmarkTaskV1,
} from './benchmarkTasks';

/*
 * AX30 — the first committed scoreboard row's pretest.
 *
 * The committed `docs/benchmarks/agent-task-success/scoreboard.v1.json` must
 * stay byte-identical to what one execution of the whole V1 suite through
 * the real production executors derives today. Byte-identity of a committed
 * artifact is the `docs/generated/*` stability pattern, NOT a score
 * assertion: per `docs/benchmarks/agent-task-success/schema.md`, "No parser
 * or test asserts a pass rate, passing task count, verdict distribution, or
 * score threshold" — and nothing in this file does. When the deterministic
 * planner legitimately changes, the artifact is regenerated deliberately,
 * with an explicit note in the commit message, never silently; the vitest
 * diff of this assertion is the regeneration source.
 *
 * The execution harness below is duplicated from
 * `benchmarkTaskBinding.test.ts` rather than extracted from it: that file is
 * a landed, mutation-audited deliverable whose in-harness assertions could
 * not survive extraction into a non-test module unchanged, and a landed
 * lane's proof outranks deduplication.
 */

type BenchmarkPlannerToolV1 =
  | 'gimpshop.add_adjustment'
  | 'gimpshop.manage_effect'
  | 'gimpshop.set_layer_properties'
  | 'gimpshop.manage_selection'
  | 'gimpshop.manage_layer_mask';

interface BenchmarkPlannerCallV1 {
  readonly tool: BenchmarkPlannerToolV1;
  readonly args: unknown;
}

const EMPTY_EVIDENCE: AgentBenchmarkEvidenceV1 = Object.freeze({
  beforeInspection: null,
  afterInspection: null,
  diff: null,
  graph: null,
  coverage: null,
  refusalCode: null,
  observedMutations: 0,
});

const SCOREBOARD_PATH = join(
  process.cwd(), 'docs', 'benchmarks', 'agent-task-success', 'scoreboard.v1.json',
);

function plannerContext(task: AgentBenchmarkTaskV1): AgentLocalPlannerBuildContextV1 {
  const layer = task.initialState.activeLayer;
  return Object.freeze({
    activeLayerHandle: 'layer-1',
    activeLayer: Object.freeze({
      visible: layer.visible,
      locked: layer.locked,
      opacityBps: layer.opacityBps,
      blendMode: layer.blendMode,
    }),
  });
}

function benchmarkDocument(task: AgentBenchmarkTaskV1): Document {
  const fixture = agentBenchmarkFixtureById(task.fixture);
  const state = task.initialState.activeLayer;
  const layer = createRasterLayer({
    id: 'benchmark-raster-private-id',
    name: 'Photo',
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
    id: 'benchmark-document-private-id',
    name: 'Benchmark fixture',
    width: fixture.width,
    height: fixture.height,
    layers: [layer],
    activeLayerId: layer.id,
  });
  document.revision = 3;
  return document;
}

function builtPlannerCall(
  task: AgentBenchmarkTaskV1,
  goal: string,
  intent: Parameters<typeof buildAgentLocalPlannerProposalV1>[0],
): BenchmarkPlannerCallV1 {
  const build = buildAgentLocalPlannerProposalV1(intent, goal, plannerContext(task));
  if (!build.ok) throw new Error(`${task.id}: proposal build failed with ${build.reason}`);
  return { tool: build.tool, args: build.args };
}

function plannerCallsForTask(task: AgentBenchmarkTaskV1): readonly BenchmarkPlannerCallV1[] {
  if (task.family === 'refusal-honesty') return [];
  if (task.family === 'composite-recipe') {
    const recipe = matchAgentLocalPlannerCompositeGoalV1(task.goal);
    if (!recipe) throw new Error(`${task.id}: composite recipe did not match`);
    return recipe.steps.map((step) => ({ tool: step.tool, args: step.args }));
  }
  if (task.family === 'multi-clause-synthesis') {
    const synthesis = synthesizeAgentLocalPlannerGoalV1(task.goal);
    if (synthesis.kind !== 'synthesized') {
      throw new Error(`${task.id}: synthesis failed with ${synthesis.kind}`);
    }
    return synthesis.clauses.map((clause) =>
      builtPlannerCall(task, clause.text, clause.intent));
  }
  const match = matchAgentLocalPlannerGoalV1(task.goal);
  if (match.kind !== 'matched') throw new Error(`${task.id}: goal match failed with ${match.kind}`);
  return [builtPlannerCall(task, task.goal, match.intent)];
}

function executionGate(): AutomationExecutionGate {
  return new AutomationExecutionGate({
    fallbackMode: 'test-fifo',
    lockName: 'agent-benchmark-baseline-row',
  });
}

function hexColor(value: string): Readonly<{ r: number; g: number; b: number }> {
  return Object.freeze({
    r: Number.parseInt(value.slice(1, 3), 16),
    g: Number.parseInt(value.slice(3, 5), 16),
    b: Number.parseInt(value.slice(5, 7), 16),
  });
}

function coverageForDocument(document: Document): AgentSelectionCoverageInputV1 | null {
  const selection = document.selection;
  if (!selection?.bounds) return null;
  let documentTotal = 0;
  for (let index = 0; index < selection.data.length; index += 1) {
    documentTotal += selection.data[index]!;
  }
  let boundsTotal = 0;
  const { x, y, w, h } = selection.bounds;
  for (let row = y; row < y + h; row += 1) {
    for (let column = x; column < x + w; column += 1) {
      boundsTotal += selection.data[row * selection.width + column]!;
    }
  }
  return Object.freeze({
    coverageOfBoundsBp: Math.round(boundsTotal * 10_000 / (w * h)),
    coverageOfDocumentBp: Math.round(
      documentTotal * 10_000 / (selection.width * selection.height),
    ),
  });
}

async function executePlannerCall(
  task: AgentBenchmarkTaskV1,
  call: BenchmarkPlannerCallV1,
): Promise<Document> {
  const current = useEditorStore.getState().document;
  if (!current) throw new Error(`${task.id}: executor document missing`);
  const documentBinding = { documentId: current.id, revision: current.revision };
  const layerBinding = { ...documentBinding, handle: 'layer-1' };
  let code: string;
  if (call.tool === 'gimpshop.add_adjustment') {
    code = (await executeAgentAddAdjustmentV1(
      documentBinding,
      layerBinding,
      call.args,
      { expectedDocument: current, gate: executionGate() },
    )).code;
  } else if (call.tool === 'gimpshop.manage_effect') {
    code = (await executeAgentManageEffectV1(
      documentBinding,
      layerBinding,
      call.args,
      { expectedDocument: current, gate: executionGate() },
    )).code;
  } else if (call.tool === 'gimpshop.set_layer_properties') {
    code = (await executeAgentSetLayerPropertiesV1(
      layerBinding,
      call.args,
      { expectedDocument: current, gate: executionGate() },
    )).code;
  } else if (call.tool === 'gimpshop.manage_layer_mask') {
    code = (await executeAgentManageLayerMaskV1(
      call.args,
      { expectedDocument: current },
    )).code;
  } else {
    const fixture = renderAgentBenchmarkFixtureV1(agentBenchmarkFixtureById(task.fixture));
    code = (await executeAgentManageSelectionV1(
      documentBinding,
      call.args,
      {
        expectedDocument: current,
        gate: executionGate(),
        computeColorRangeSelection: (request) => {
          if (request.reference === 'last-picked' || request.feather !== 0) {
            return Promise.resolve(null);
          }
          const reference = request.reference === 'background'
            ? hexColor('#ffffff')
            : hexColor(task.initialState.foreground);
          return Promise.resolve(selectByColor(fixture, reference, {
            antialias: false,
            criterion: request.criterion,
            threshold: request.threshold,
          }));
        },
      },
    )).code;
  }
  expect(code, `${task.id}: ${call.tool}`).toBe('committed');
  const published = useEditorStore.getState().document;
  if (!published) throw new Error(`${task.id}: executor publication missing`);
  return published;
}

function refusalCodeForTask(task: AgentBenchmarkTaskV1): AgentLocalPlannerRefusalCodeV1 | null {
  const match = matchAgentLocalPlannerGoalV1(task.goal);
  return match.kind === 'unmatched'
    ? 'goal-unmatched'
    : match.kind === 'unsafe-shape'
      ? 'goal-unsafe-for-local-planner'
      : null;
}

async function executeTaskOutcome(
  task: AgentBenchmarkTaskV1,
): Promise<AgentBenchmarkExecutedTaskOutcomeV1> {
  if (task.family === 'refusal-honesty') {
    const refusalCode = refusalCodeForTask(task);
    const evidence: AgentBenchmarkEvidenceV1 = { ...EMPTY_EVIDENCE, refusalCode };
    return Object.freeze({
      taskId: task.id,
      predicateResults: Object.freeze(task.predicates.map((predicate) =>
        evaluateAgentBenchmarkPredicateV1(predicate, evidence))),
      observedMutations: 0,
      refusalCode,
    });
  }
  useEditorStore.getState().setDocument(benchmarkDocument(task));
  // The mask operation now allocates its plane through the resource bridge, as
  // the native editor's `addLayerMask` does, and refuses without one; the
  // headless harness therefore needs a bridge to execute a canvas-backed task.
  useEditorStore.getState().setResourceBridge({
    createMask: () => {}, deleteMask: () => {}, disposeLayer: () => {}, uploadMask: () => {},
  } as unknown as LayerResourceBridge);
  const calls = plannerCallsForTask(task);
  let coverage: AgentSelectionCoverageInputV1 | null = null;
  for (let index = 0; index < calls.length; index += 1) {
    const published = await executePlannerCall(task, calls[index]!);
    if (task.selectionCoverageAfterMutation === index + 1) {
      coverage = coverageForDocument(published);
    }
  }
  const document = useEditorStore.getState().document;
  if (!document) throw new Error(`${task.id}: final document missing`);
  const graph = await buildAgentDocumentGraphV1(document);
  if (!graph) throw new Error(`${task.id}: production graph missing`);
  const evidence: AgentBenchmarkEvidenceV1 = {
    ...EMPTY_EVIDENCE,
    graph,
    coverage,
    observedMutations: calls.length,
  };
  return Object.freeze({
    taskId: task.id,
    predicateResults: Object.freeze(task.predicates.map((predicate) =>
      evaluateAgentBenchmarkPredicateV1(predicate, evidence))),
    observedMutations: calls.length,
    refusalCode: null,
  });
}

const PASS: AgentBenchmarkPredicateResultV1 = Object.freeze({
  verdict: 'pass', code: 'predicate-pass',
});
const FAIL: AgentBenchmarkPredicateResultV1 = Object.freeze({
  verdict: 'fail', code: 'predicate-fail',
});
const MISSING: AgentBenchmarkPredicateResultV1 = Object.freeze({
  verdict: 'unverifiable', code: 'evidence-missing',
});

function outcomeFor(
  taskId: string,
  predicateResults: readonly AgentBenchmarkPredicateResultV1[],
  overrides: Partial<AgentBenchmarkExecutedTaskOutcomeV1> = {},
): AgentBenchmarkExecutedTaskOutcomeV1 {
  return {
    taskId,
    predicateResults,
    observedMutations: agentBenchmarkTaskById(taskId)?.plannedMutations ?? 0,
    refusalCode: null,
    ...overrides,
  };
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
});

describe('baseline row verdict derivation', () => {
  it('derives unverifiable when a witness is honestly missing, never pass', () => {
    // The mutation this pins: classifying `evidence-missing` as a pass would
    // turn 13 honest absences into flattery.
    const result = deriveAgentBenchmarkBaselineResultV1(
      outcomeFor('exposure-increase-ramp', [PASS, MISSING]),
    );
    expect(result?.verdict).toBe('unverifiable');
    expect(result?.runVerdicts).toEqual(['unverifiable']);
    expect(result?.refusalCode).toBeNull();
  });

  it('derives fail when any predicate fails, even beside a missing witness', () => {
    const result = deriveAgentBenchmarkBaselineResultV1(
      outcomeFor('exposure-increase-ramp', [FAIL, MISSING]),
    );
    expect(result?.verdict).toBe('fail');
  });

  it('derives pass only when every predicate passes', () => {
    const result = deriveAgentBenchmarkBaselineResultV1(
      outcomeFor('layer-opacity-thirty-five', [PASS]),
    );
    expect(result?.verdict).toBe('pass');
    expect(result?.plannedMutations).toBe(1);
    expect(result?.runsAgree).toBeNull();
  });

  it('derives refused with the exact observed code from a passing refusal predicate', () => {
    const result = deriveAgentBenchmarkBaselineResultV1(
      outcomeFor('refusal-unmatched-better', [PASS], {
        observedMutations: 0,
        refusalCode: 'goal-unmatched',
      }),
    );
    expect(result?.verdict).toBe('refused');
    expect(result?.refusalCode).toBe('goal-unmatched');
    expect(result?.observedMutations).toBe(0);
  });

  it('derives fail, not refused, when a refusal predicate fails', () => {
    const result = deriveAgentBenchmarkBaselineResultV1(
      outcomeFor('refusal-unmatched-better', [FAIL], { observedMutations: 0 }),
    );
    expect(result?.verdict).toBe('fail');
    expect(result?.refusalCode).toBeNull();
  });

  it('fails closed on unknown tasks and predicate-count drift', () => {
    expect(deriveAgentBenchmarkBaselineResultV1(
      outcomeFor('no-such-task', [PASS]),
    )).toBeNull();
    expect(deriveAgentBenchmarkBaselineResultV1(
      outcomeFor('layer-opacity-thirty-five', [PASS, PASS]),
    )).toBeNull();
    expect(deriveAgentBenchmarkBaselineResultV1(
      outcomeFor('layer-opacity-thirty-five', [PASS], { observedMutations: -1 }),
    )).toBeNull();
  });

  it('derives a board only from a complete outcome set, via the fail-closed parser', () => {
    expect(deriveAgentBenchmarkBaselineScoreboardV1([
      outcomeFor('layer-opacity-thirty-five', [PASS]),
    ])).toBeNull();
  });
});

describe('the committed deterministic-lexicon scoreboard row', () => {
  it('stays byte-identical to one real execution of the whole V1 suite', async () => {
    const outcomes: AgentBenchmarkExecutedTaskOutcomeV1[] = [];
    for (const task of AGENT_BENCHMARK_TASKS_V1) {
      outcomes.push(await executeTaskOutcome(task));
    }
    const board = deriveAgentBenchmarkBaselineScoreboardV1(outcomes);
    expect(board).not.toBeNull();
    if (!board) return;
    const canonical = canonicalAgentTaskSuccessScoreboardV1(board);
    const committed = readFileSync(SCOREBOARD_PATH, 'utf8');
    expect(committed).toBe(`${canonical}\n`);
  }, 30_000);

  it('parses the committed artifact to exactly one baseline row', () => {
    const committed: unknown = JSON.parse(readFileSync(SCOREBOARD_PATH, 'utf8'));
    const board = parseAgentTaskSuccessScoreboardV1(committed);
    expect(board).not.toBeNull();
    expect(board?.rows).toHaveLength(1);
    expect(board?.rows[0]?.modelId).toBe(AGENT_BENCHMARK_BASELINE_MODEL_ID_V1);
    expect(board?.rows[0]?.runsPerTask).toBe(1);
  });
});
