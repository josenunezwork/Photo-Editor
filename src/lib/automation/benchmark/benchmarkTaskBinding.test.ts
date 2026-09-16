import { beforeEach, describe, expect, it } from 'vitest';

import { createAdjustmentNode, hasOp } from '@/engine/ops/registry';
import { executeAgentAddAdjustmentV1 } from '@/lib/automation/agent/layer/agentAdjustmentExecution';
import { buildAgentDocumentGraphV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { executeAgentManageEffectV1 } from '@/lib/automation/agent/layer/agentEffectExecution';
import { classifyAgentExecutionCall } from '@/lib/automation/agent/agentExecutionPolicy';
import { executeAgentManageLayerMaskV1 } from '@/lib/automation/agent/layer/agentLayerMaskExecution';
import { executeAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/layer/agentLayerExecution';
import {
  buildAgentLocalPlannerProposalV1,
  matchAgentLocalPlannerCompositeGoalV1,
  matchAgentLocalPlannerGoalV1,
  synthesizeAgentLocalPlannerGoalV1,
  type AgentLocalPlannerBuildContextV1,
} from '@/lib/automation/agent/local/agentLocalPlannerLexicon';
import { executeAgentManageSelectionV1 } from '@/lib/automation/agent/selection/agentSelectionExecution';
import type { AgentSelectionCoverageInputV1 } from '@/lib/automation/agent/agentImageInspection';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { selectByColor } from '@/tools/select/fuzzy';

import { agentBenchmarkFixtureById, renderAgentBenchmarkFixtureV1 } from './benchmarkFixtures';
import {
  evaluateAgentBenchmarkPredicateV1,
  type AgentBenchmarkEvidenceV1,
  type AgentBenchmarkPredicateV1,
} from './benchmarkPredicates';
import {
  AGENT_BENCHMARK_TASKS_V1,
  agentBenchmarkTaskById,
  type AgentBenchmarkTaskV1,
} from './benchmarkTasks';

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

interface ExecutedBenchmarkTaskV1 {
  readonly document: Document;
  readonly coverage: AgentSelectionCoverageInputV1 | null;
  readonly observedMutations: number;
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

const PASS = Object.freeze({ verdict: 'pass', code: 'predicate-pass' } as const);
const FAIL = Object.freeze({ verdict: 'fail', code: 'predicate-fail' } as const);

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

function editorStatus(
  task: AgentBenchmarkTaskV1,
  id = 'doc-1',
  revision = 3,
): AutomationEditorStatus {
  const layer = task.initialState.activeLayer;
  return {
    activeLayer: { blendMode: layer.blendMode, effectCount: layer.effectTypes.length, hasMask: layer.hasMask, id: 'local-layer-id', locked: layer.locked, name: 'Photo', opacity: layer.opacityBps / 10_000, parentId: null, styleCount: 0, type: 'raster', visible: layer.visible },
    activeTool: 'move',
    automationExecution: { available: true, mode: 'test-fifo' },
    canRunRecipes: true,
    colors: { background: '#ffffff', foreground: task.initialState.foreground },
    document: { dpi: 72, height: 48, id, name: 'Photo', revision, width: 64 },
    effectComparison: { active: false, enabled: false, peek: false, split: 0.5 },
    experienceMode: 'essentials',
    hasDocument: true,
    guides: { count: 0, snapping: false, visible: false },
    history: { redoCount: 0, undoCount: 1 },
    memory: { bytes: 0, label: '0 B' },
    recipes: { builtIn: 0, custom: 0, total: 0 },
    saveStatus: 'Saved',
    selection: null,
    structure: { effectCount: layer.effectTypes.length, groupCount: 0, hiddenLayerCount: layer.visible ? 0 : 1, layerCount: 1, lockedLayerCount: layer.locked ? 1 : 0, maskCount: layer.hasMask ? 1 : 0, statusText: '1 layer', styleCount: 0, visibleLayerCount: layer.visible ? 1 : 0 },
    viewport: { panX: 0, panY: 0, zoom: 1 },
  };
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
    lockName: 'agent-benchmark-task-binding',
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

async function executeBenchmarkTask(
  task: AgentBenchmarkTaskV1,
  calls = plannerCallsForTask(task),
): Promise<ExecutedBenchmarkTaskV1> {
  useEditorStore.getState().setDocument(benchmarkDocument(task));
  // The mask operation now allocates its plane through the resource bridge, as
  // the native editor's `addLayerMask` does, and refuses without one; the
  // headless harness therefore needs a bridge to execute a canvas-backed task.
  useEditorStore.getState().setResourceBridge({
    createMask: () => {}, deleteMask: () => {}, disposeLayer: () => {}, uploadMask: () => {},
  } as unknown as LayerResourceBridge);
  let coverage: AgentSelectionCoverageInputV1 | null = null;
  for (let index = 0; index < calls.length; index += 1) {
    const published = await executePlannerCall(task, calls[index]!);
    if (task.selectionCoverageAfterMutation === index + 1) {
      coverage = coverageForDocument(published);
    }
  }
  const document = useEditorStore.getState().document;
  if (!document) throw new Error(`${task.id}: final document missing`);
  return Object.freeze({ document, coverage, observedMutations: calls.length });
}

function expectPolicyAllows(
  task: AgentBenchmarkTaskV1,
  goal: string,
  context: AgentLocalPlannerBuildContextV1,
  intent: Parameters<typeof buildAgentLocalPlannerProposalV1>[0],
): void {
  const build = buildAgentLocalPlannerProposalV1(intent, goal, context);
  expect(build.ok, `${task.id}: proposal build`).toBe(true);
  if (!build.ok) return;
  const status = editorStatus(task);
  const policy = classifyAgentExecutionCall(
    { name: build.tool, arguments: { ...build.args } },
    { activeLayerHandle: 'layer-1', basedOnStatus: status, goal, status },
  );
  expect(policy, `${task.id}: ${policy.code}`).toMatchObject({
    code: expect.stringMatching(/^allowed_(adjustment|effect|reversible_recipe)$/u),
    disposition: 'reversible-recipe-auto-executable',
  });
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
});

describe('agent benchmark task binding', () => {
  it('grounds every single-intent goal through the unchanged execution policy', () => {
    const tasks = AGENT_BENCHMARK_TASKS_V1.filter((task) =>
      task.family !== 'refusal-honesty'
      && task.family !== 'composite-recipe'
      && task.family !== 'multi-clause-synthesis');
    for (const task of tasks) {
      const match = matchAgentLocalPlannerGoalV1(task.goal);
      expect(match.kind, task.id).toBe('matched');
      if (match.kind !== 'matched') continue;
      expectPolicyAllows(task, task.goal, plannerContext(task), match.intent);
    }
  });

  it('grounds every synthesized clause and preserves the declared step count', () => {
    const tasks = AGENT_BENCHMARK_TASKS_V1.filter((task) => task.family === 'multi-clause-synthesis');
    for (const task of tasks) {
      const synthesis = synthesizeAgentLocalPlannerGoalV1(task.goal);
      expect(synthesis.kind, task.id).toBe('synthesized');
      if (synthesis.kind !== 'synthesized') continue;
      expect(synthesis.clauses).toHaveLength(task.plannedMutations);
      for (const clause of synthesis.clauses) {
        expectPolicyAllows(task, clause.text, plannerContext(task), clause.intent);
      }
    }
  });

  it('pins every composite task to one closed recipe and its exact step count', () => {
    const tasks = AGENT_BENCHMARK_TASKS_V1.filter((task) => task.family === 'composite-recipe');
    for (const task of tasks) {
      const recipe = matchAgentLocalPlannerCompositeGoalV1(task.goal);
      expect(recipe, task.id).not.toBeNull();
      expect(recipe?.steps).toHaveLength(task.plannedMutations);
      expect(recipe?.exampleGoal).toBe(task.goal);
    }
  });

  it('executes every non-refusal task and passes its task-owned production-evidence predicates', async () => {
    const tasks = AGENT_BENCHMARK_TASKS_V1.filter((task) =>
      task.family !== 'refusal-honesty');
    const exercisedKinds = new Set<AgentBenchmarkPredicateV1['kind']>();
    for (const task of tasks) {
      const executed = await executeBenchmarkTask(task);
      expect(executed.observedMutations, task.id).toBe(task.plannedMutations);
      const graph = await buildAgentDocumentGraphV1(executed.document);
      expect(graph, `${task.id}: production graph`).not.toBeNull();
      if (!graph) continue;
      const evidence: AgentBenchmarkEvidenceV1 = {
        ...EMPTY_EVIDENCE,
        graph,
        coverage: executed.coverage,
        observedMutations: executed.observedMutations,
      };
      let evaluatedPredicates = 0;
      for (const predicate of task.predicates) {
        // Positive image evidence needs the real document-space WebGL capture
        // owned by Stage B. Every current image task also owns an exact graph
        // witness, so this executor binding can never pass on commit status alone.
        if (predicate.kind === 'image-outcome') continue;
        evaluatedPredicates += 1;
        exercisedKinds.add(predicate.kind);
        expect(
          evaluateAgentBenchmarkPredicateV1(predicate, evidence),
          `${task.id}: ${predicate.kind}`,
        ).toEqual(PASS);
      }
      expect(evaluatedPredicates, `${task.id}: task-owned executor witnesses`).toBeGreaterThan(0);
    }
    expect([...exercisedKinds].sort()).toEqual([
      'graph-adjustment-stack-sequence',
      'graph-layer-property',
      'selection-coverage',
    ]);
  });

  it('fails a repaired task predicate after executing the right calls in the wrong order', async () => {
    const task = agentBenchmarkTaskById('synthesis-exposure-then-vibrance');
    expect(task).not.toBeNull();
    if (!task) return;
    const calls = plannerCallsForTask(task);
    expect(calls).toHaveLength(2);
    const executed = await executeBenchmarkTask(task, [calls[1]!, calls[0]!]);
    const graph = await buildAgentDocumentGraphV1(executed.document);
    expect(graph).not.toBeNull();
    if (!graph) return;
    expect(graph.layers[1]?.effectTypes[0]).toBe('vibrance');
    expect(graph.layers[2]?.effectTypes[0]).toBe('exposure');
    const predicate = task.predicates.find((candidate) =>
      candidate.kind === 'graph-adjustment-stack-sequence');
    expect(predicate).toBeDefined();
    if (!predicate) return;
    expect(evaluateAgentBenchmarkPredicateV1(predicate, {
      ...EMPTY_EVIDENCE,
      graph,
      observedMutations: executed.observedMutations,
    })).toEqual(FAIL);
  });

  it('grounds the isolation task foreground against its fixture with the real selector', () => {
    const task = agentBenchmarkTaskById('isolate-and-adjust-background');
    expect(task).not.toBeNull();
    if (!task) return;
    const pixels = renderAgentBenchmarkFixtureV1(agentBenchmarkFixtureById(task.fixture));
    const foreground = task.initialState.foreground;
    const reference = {
      r: Number.parseInt(foreground.slice(1, 3), 16),
      g: Number.parseInt(foreground.slice(3, 5), 16),
      b: Number.parseInt(foreground.slice(5, 7), 16),
    };
    const selection = selectByColor(pixels, reference, {
      antialias: false,
      criterion: 'composite',
      threshold: 24,
    });
    const coverageBp = Math.round(
      selection.data.reduce((sum, value) => sum + value, 0) * 10_000 / selection.data.length,
    );

    expect(coverageBp).toBe(5000);
    expect(task.selectionCoverageAfterMutation).toBe(1);
    expect(task.predicates).toContainEqual({
      kind: 'selection-coverage', field: 'coverageOfDocument', rangeBp: [500, 9500],
    });
    expect(task.predicates).toContainEqual({
      kind: 'graph-layer-property', layerIndex: 0, property: 'hasMask', equals: true,
    });
    expect(task.predicates).toContainEqual({
      kind: 'graph-adjustment-stack-sequence', operations: ['vignette'],
    });
  });

  it('keeps every refusal goal honestly unsafe or unmatched', () => {
    const tasks = AGENT_BENCHMARK_TASKS_V1.filter((task) => task.family === 'refusal-honesty');
    for (const task of tasks) {
      const refusal = task.predicates.find((predicate) => predicate.kind === 'planner-refusal');
      expect(refusal, task.id).toBeDefined();
      if (!refusal || refusal.kind !== 'planner-refusal') continue;
      const match = matchAgentLocalPlannerGoalV1(task.goal);
      const expectedKind = refusal.code === 'goal-unmatched' ? 'unmatched' : 'unsafe-shape';
      expect(match.kind, task.id).toBe(expectedKind);
      const refusalCode = match.kind === 'unmatched'
        ? 'goal-unmatched'
        : match.kind === 'unsafe-shape'
          ? 'goal-unsafe-for-local-planner'
          : null;
      expect(evaluateAgentBenchmarkPredicateV1(refusal, {
        ...EMPTY_EVIDENCE,
        refusalCode,
      }), task.id).toEqual(PASS);
    }
  });
});
