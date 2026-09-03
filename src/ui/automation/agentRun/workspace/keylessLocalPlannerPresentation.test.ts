import { describe, expect, it } from 'vitest';

import {
  AGENT_LOCAL_PLANNER_REFUSAL_CODES,
  AGENT_LOCAL_PLANNER_REFUSAL_COPY,
} from '@/lib/automation/agent/local/agentLocalPlanner';
import {
  AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1,
  AGENT_LOCAL_PLANNER_INTENTS_V1,
} from '@/lib/automation/agent/local/agentLocalPlannerLexicon';
import {
  KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_STARTERS_V1,
  agentLocalPlannerRefusalCopyV1,
} from './keylessLocalPlannerPresentation';
import {
  buildAgentLocalPlannerProposalV1,
  matchAgentLocalPlannerGoalV1,
} from '@/lib/automation/agent/local/agentLocalPlannerLexicon';
import { resolveAgentLocalPlannerPresetRouteV1 } from '@/lib/automation/agent/local/agentLocalPlannerPresetRouting';

describe('keyless local planner starters', () => {
  it('projects one runnable starter per matchable intent and fixed plan', () => {
    expect(KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1).toBe(
      AGENT_LOCAL_PLANNER_INTENTS_V1,
    );
    expect(KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1).toBe(
      AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1,
    );
    expect(KEYLESS_LOCAL_PLANNER_STARTERS_V1).toHaveLength(
      AGENT_LOCAL_PLANNER_INTENTS_V1.length +
        AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1.length,
    );
    for (const starter of KEYLESS_LOCAL_PLANNER_STARTERS_V1) {
      expect(starter.goal.length).toBeGreaterThan(0);
      expect(starter.title.length).toBeGreaterThan(0);
      expect(Object.isFrozen(starter)).toBe(true);
    }
    expect(new Set(KEYLESS_LOCAL_PLANNER_STARTERS_V1.map((starter) => starter.id)).size)
      .toBe(KEYLESS_LOCAL_PLANNER_STARTERS_V1.length);
  });

  it('keeps reviewed plan drafts byte-identical to the planner recipes', () => {
    const planStarters = KEYLESS_LOCAL_PLANNER_STARTERS_V1.filter(
      (starter) => starter.kind === 'reviewed-plan',
    );
    expect(planStarters).toHaveLength(
      AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1.length,
    );
    for (const recipe of AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1) {
      const starter = planStarters.find(
        (candidate) => candidate.recipe === recipe,
      );
      expect(starter?.goal).toBe(recipe.exampleGoal);
      expect(starter?.stepCount).toBe(recipe.steps.length);
    }
  });
});

describe('local planner refusal copy for display', () => {
  it('returns the closed local copy unchanged when no companion is reachable', () => {
    for (const code of AGENT_LOCAL_PLANNER_REFUSAL_CODES) {
      expect(agentLocalPlannerRefusalCopyV1(code, { companionAvailable: false }))
        .toBe(AGENT_LOCAL_PLANNER_REFUSAL_COPY[code]);
    }
  });

  it('never names a provider in a keyless build', () => {
    // The permanent leak guard for the display path: a shipped build has no
    // provider source to select, so the name must not appear at all.
    for (const code of AGENT_LOCAL_PLANNER_REFUSAL_CODES) {
      expect(
        agentLocalPlannerRefusalCopyV1(code, { companionAvailable: false }),
      ).not.toMatch(/gemini/iu);
    }
  });

  it('suggests the provider source only for an unmatched goal, and only when it exists', () => {
    const withCompanion = agentLocalPlannerRefusalCopyV1('goal-unmatched', {
      companionAvailable: true,
    });
    expect(withCompanion).toMatch(/gemini/iu);
    expect(withCompanion.startsWith(AGENT_LOCAL_PLANNER_REFUSAL_COPY['goal-unmatched']))
      .toBe(true);
    expect(
      agentLocalPlannerRefusalCopyV1('goal-unmatched', {
        companionAvailable: false,
      }),
    ).not.toMatch(/gemini/iu);
  });

  it('never appends the suggestion to any other refusal code', () => {
    for (const code of AGENT_LOCAL_PLANNER_REFUSAL_CODES) {
      if (code === 'goal-unmatched') continue;
      for (const companionAvailable of [true, false]) {
        const copy = agentLocalPlannerRefusalCopyV1(code, { companionAvailable });
        expect(copy).toBe(AGENT_LOCAL_PLANNER_REFUSAL_COPY[code]);
        expect(copy).not.toMatch(/gemini/iu);
      }
    }
  });
});

describe('CR2 — the six direction-only starters', () => {
  /** Exactly the sentences CR2 replaced, and their routed preset id. */
  const CR2_STARTERS = Object.freeze([
    ['adjust-exposure', 'Raise exposure a little.', 'exposure-brighten'],
    ['adjust-brightness-contrast', 'Make it a little brighter.', 'brighten-subtle'],
    ['adjust-color-temperature', 'Make it a little warmer.', 'warm-subtle'],
    ['adjust-sharpen', 'Make it sharper.', 'sharpen-crisp'],
    ['adjust-vignette', 'Add a touch of vignette.', 'vignette-subtle'],
    ['adjust-clarity', 'Add a little clarity.', 'clarity-boost'],
  ] as const);

  it('pins the six replaced sentences verbatim', () => {
    for (const [id, goal] of CR2_STARTERS) {
      const starter = KEYLESS_LOCAL_PLANNER_STARTERS_V1.find(
        (candidate) => candidate.kind === 'single-edit' && candidate.id === id,
      );
      expect(`${id}: ${starter?.goal ?? 'MISSING'}`).toBe(`${id}: ${goal}`);
    }
  });

  it('resolves every replaced sentence through the frozen route table', () => {
    // A starter that advertises a sentence the planner refuses is worse than
    // the float it replaced, so the pairing is a test, not a convention.
    for (const [, goal, presetId] of CR2_STARTERS) {
      const match = matchAgentLocalPlannerGoalV1(goal);
      expect(`${goal}: ${match.kind}`).toBe(`${goal}: matched`);
      if (match.kind !== 'matched') continue;
      const build = buildAgentLocalPlannerProposalV1(match.intent, goal, {
        activeLayerHandle: 'layer-1',
        activeLayer: { visible: true, locked: false, opacityBps: 8000, blendMode: 'normal' },
      });
      const route = resolveAgentLocalPlannerPresetRouteV1(match.intent, goal, build);
      expect(`${goal}: ${route.kind === 'preset' ? route.presetId : route.reason}`)
        .toBe(`${goal}: ${presetId}`);
    }
  });

  it('leaves the vibrance starter and the eight remaining sentences unchanged', () => {
    const byId = new Map(
      KEYLESS_LOCAL_PLANNER_STARTERS_V1
        .filter((starter) => starter.kind === 'single-edit')
        .map((starter) => [starter.id, starter.goal] as const),
    );
    // Vibrance keeps its float on purpose: CR2 ships no vibrance route,
    // because no closed metric predicts saturation and a plan with no honest
    // baseline read cannot reach the two-row minimum.
    expect(byId.get('adjust-vibrance')).toBe('Set vibrance to 0.1.');
    expect(byId.get('adjust-posterize')).toBe('Add a posterize effect to the whole image with levels 4.');
    expect(byId.get('adjust-solarize')).toBe('Add a solarize effect to the whole image with threshold 0.5.');
    expect(byId.get('adjust-invert')).toBe('Apply an invert filter to the whole image.');
    expect(byId.get('adjust-sepia')).toBe('Add a sepia effect to the whole image with amount 0.8.');
    expect(byId.get('layer-opacity')).toBe('Set the active layer opacity to 80%.');
    expect(byId.get('layer-visibility-hide')).toBe('Hide the active layer.');
    expect(byId.get('layer-visibility-show')).toBe('Show the active layer.');
    expect(byId.get('layer-blend-mode')).toBe('Set the active layer blend mode to multiply.');
  });

  it('keeps every starter a sentence the planner can serve', () => {
    // Nine starters still name their values; six now name only a direction.
    // Either way the closed matcher must recognise the sentence.
    for (const starter of KEYLESS_LOCAL_PLANNER_STARTERS_V1) {
      if (starter.kind !== 'single-edit') continue;
      expect(`${starter.id}: ${matchAgentLocalPlannerGoalV1(starter.goal).kind}`)
        .toBe(`${starter.id}: matched`);
    }
  });
});
