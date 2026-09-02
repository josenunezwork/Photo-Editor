import { describe, expect, it, vi } from 'vitest';

import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';
import { AGENT_LOCAL_PLANNER_NEGATED_CONSTRAINT_COPY_V1 } from '@/lib/automation/agent/local/agentLocalPlannerRefusalCopy';
import { AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1 } from '@/lib/automation/agent/local/agentLocalPlannerLexicon';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import {
  previewAgentGhostPlanV1,
  type PreviewAgentGhostPlanInputV1,
} from './agentGhostPlan';

function status(): AutomationEditorStatus {
  return {
    activeLayer: {
      blendMode: 'normal',
      effectCount: 0,
      hasMask: false,
      id: 'private-layer-id',
      locked: false,
      name: 'Private Layer Name',
      opacity: 1,
      parentId: null,
      styleCount: 0,
      type: 'raster',
      visible: true,
    },
    activeTool: 'move',
    automationExecution: { available: true, mode: 'web-locks' },
    canRunRecipes: true,
    colors: { background: '#000000', foreground: '#ffffff' },
    experienceMode: 'pro',
    effectComparison: {
      active: false,
      enabled: false,
      peek: false,
      split: 0.5,
    },
    document: {
      dpi: 72,
      height: 48,
      id: 'private-document-id',
      name: 'Private Document Name',
      revision: 3,
      width: 64,
    },
    hasDocument: true,
    history: { redoCount: 0, undoCount: 0 },
    guides: { count: 0, snapping: true, visible: true },
    memory: { bytes: 12_288, label: '12 kB' },
    recipes: { builtIn: 0, custom: 0, total: 0 },
    saveStatus: 'Saved',
    selection: null,
    structure: {
      effectCount: 0,
      groupCount: 0,
      hiddenLayerCount: 0,
      layerCount: 1,
      lockedLayerCount: 0,
      maskCount: 0,
      statusText: '1 layer',
      styleCount: 0,
      visibleLayerCount: 1,
    },
    viewport: { panX: 0, panY: 0, zoom: 1 },
  };
}

function input(goal: string): PreviewAgentGhostPlanInputV1 {
  return {
    goal,
    status: status(),
    budget: AGENT_RUN_OPERATIONAL_BUDGET,
  };
}

describe('agent ghost plan', () => {
  it('storyboards the complete warm-vintage plan with its baseline and aligned predictions', async () => {
    const result = await previewAgentGhostPlanV1(
      input('Give this a warm vintage look.'),
    );

    expect(result.kind).toBe('storyboard');
    if (result.kind !== 'storyboard') {
      throw new Error('expected a storyboard');
    }
    const recipe = AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1.find(
      (candidate) => candidate.id === 'warm-vintage',
    );
    if (!recipe) throw new Error('warm-vintage fixture is missing');
    expect(result.steps).toEqual([
      { tool: 'gimpshop.inspect_image', targetKind: 'none' },
      ...recipe.steps.map(({ operation, targetKind, tool }) => ({
        operation,
        targetKind,
        tool,
      })),
    ]);
    expect(result.predictions).toHaveLength(result.steps.length);
    expect(result.predictions[0]).toEqual([]);
    expect(result.predictions.slice(1)).toEqual(
      recipe.steps.map((step) => step.expectationPredictions),
    );
    expect(result.stagingProposals).toHaveLength(recipe.steps.length);
    expect(result.stagingProposals.map((entry) => entry.planIndex)).toEqual([
      1, 2,
    ]);
    expect(
      result.stagingProposals.map((entry) => entry.proposal.args),
    ).toEqual(recipe.steps.map((step) => step.args));
  });

  it('is deterministic for independent calls, including its synthetic id and digests', async () => {
    const subject = input('Give this a warm vintage look.');

    const first = await previewAgentGhostPlanV1(subject);
    const second = await previewAgentGhostPlanV1(subject);

    expect(second).toEqual(first);
    if (first.kind === 'refused' || second.kind === 'refused') {
      throw new Error('expected deterministic planned results');
    }
    expect(second.syntheticRunId).toBe(first.syntheticRunId);
    expect(second.actionDigest).toBe(first.actionDigest);
    expect(second.goalDigest).toBe(first.goalDigest);
    expect(second.stagingDigest).toBe(first.stagingDigest);
  });

  it('plans without making a provider or fetch request', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      await previewAgentGhostPlanV1(input('Give this a warm vintage look.'));
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('carries the local planner refusal sentence verbatim for a negated fixed plan', async () => {
    await expect(
      previewAgentGhostPlanV1(
        input('Make a warm vintage look but do not touch the sky.'),
      ),
    ).resolves.toEqual({
      copy: AGENT_LOCAL_PLANNER_NEGATED_CONSTRAINT_COPY_V1,
      kind: 'refused',
      reasonCode: 'goal-negated-constraint',
    });
  });

  it('mirrors an unarmed simple run instead of inventing a descriptive plan', async () => {
    const result = await previewAgentGhostPlanV1(
      input(
        'Add an exposure adjustment to the whole image with exposure 0.5.',
      ),
    );

    expect(result.kind).toBe('single-step');
    if (result.kind !== 'single-step') {
      throw new Error('expected the ordinary first proposal');
    }
    expect(result.proposal).toEqual({
      kind: 'tool-call',
      tool: 'gimpshop.inspect_image',
      args: { metrics: ['luminance-percentiles'], scope: 'document' },
    });
  });

  it('keeps a non-previewable composite whole for stage admission to refuse', async () => {
    const result = await previewAgentGhostPlanV1(
      input('Select the background, mask it, and add a vignette.'),
    );

    expect(result.kind).toBe('storyboard');
    if (result.kind !== 'storyboard') {
      throw new Error('expected a storyboard');
    }
    expect(result.stagingProposals[0]).toMatchObject({
      // The plan's read-only baseline occupies row zero; the first pixel-changing
      // proposal is still the first stage-admission candidate.
      planIndex: 1,
      proposal: { kind: 'tool-call', tool: 'gimpshop.manage_selection' },
    });
    expect(result.stagingProposals.some(
      (entry) => entry.proposal.tool === 'gimpshop.manage_effect',
    )).toBe(true);
  });
});
