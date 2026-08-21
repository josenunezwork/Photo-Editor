import { describe, expect, it } from 'vitest';

import { classifyAgentExecutionCall } from '@/lib/automation/agent/agentExecutionPolicy';
import {
  buildAgentLocalPlannerProposalV1,
  matchAgentLocalPlannerCompositeGoalV1,
  matchAgentLocalPlannerGoalV1,
  synthesizeAgentLocalPlannerGoalV1,
  type AgentLocalPlannerBuildContextV1,
} from '@/lib/automation/agent/agentLocalPlannerLexicon';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import { selectByColor } from '@/tools/select/fuzzy';

import { agentBenchmarkFixtureById, renderAgentBenchmarkFixtureV1 } from './benchmarkFixtures';
import {
  AGENT_BENCHMARK_TASKS_V1,
  agentBenchmarkTaskById,
  type AgentBenchmarkTaskV1,
} from './benchmarkTasks';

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
      kind: 'graph-effect-sequence', layerIndex: 0, operations: ['vignette'],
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
    }
  });
});
