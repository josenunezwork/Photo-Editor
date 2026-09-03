import { describe, expect, it } from 'vitest';

import {
  AGENT_LOCAL_PLANNER_PRESET_ROUTES_V1,
  AGENT_LOCAL_PLANNER_PRESET_ROUTE_REFUSALS_V1,
  resolveAgentLocalPlannerPresetRouteV1,
  type AgentLocalPlannerPresetRouteRefusalV1,
} from './agentLocalPlannerPresetRouting';
import {
  AGENT_LOCAL_PLANNER_INTENTS_V1,
  buildAgentLocalPlannerProposalV1,
  matchAgentLocalPlannerCompositeGoalV1,
  matchAgentLocalPlannerGoalV1,
  type AgentLocalPlannerBuildContextV1,
  type AgentLocalPlannerBuildV1,
  type AgentLocalPlannerIntentIdV1,
  type AgentLocalPlannerIntentV1,
} from './agentLocalPlannerLexicon';
import {
  AGENT_PLAN_PRESETS_V1,
  AGENT_PLAN_PRESET_IDS_V1,
  type AgentPlanPresetIdV1,
} from '@/lib/automation/agent/plan/agentPlanPresets';
import { admitAgentPresetPlanStepV1 } from '@/ui/automation/agentRun/plan/presetPlanAdmission';

const CONTEXT: AgentLocalPlannerBuildContextV1 = Object.freeze({
  activeLayerHandle: 'layer-1',
  activeLayer: Object.freeze({ visible: true, locked: false, opacityBps: 8000, blendMode: 'normal' }),
});

function intentById(id: AgentLocalPlannerIntentIdV1): AgentLocalPlannerIntentV1 {
  const found = AGENT_LOCAL_PLANNER_INTENTS_V1.find((entry) => entry.id === id);
  if (!found) throw new Error(`missing intent ${id}`);
  return found;
}

/**
 * The production entry point, end to end from raw goal text: match with the
 * unchanged closed matcher, build with the unchanged builder, then route. A
 * test that hand-fed a match or a build reason could pass while the real
 * planner never reached the router at all.
 */
function route(goal: string):
  | Readonly<{ kind: 'unrouted'; matchKind: string }>
  | Readonly<{ kind: 'preset'; presetId: AgentPlanPresetIdV1; act: unknown; intentId: AgentLocalPlannerIntentIdV1 }>
  | Readonly<{ kind: 'refusal'; reason: AgentLocalPlannerPresetRouteRefusalV1 }> {
  const match = matchAgentLocalPlannerGoalV1(goal);
  if (match.kind !== 'matched') return Object.freeze({ kind: 'unrouted' as const, matchKind: match.kind });
  const build = buildAgentLocalPlannerProposalV1(match.intent, goal, CONTEXT);
  const outcome = resolveAgentLocalPlannerPresetRouteV1(match.intent, goal, build);
  return outcome.kind === 'preset'
    ? Object.freeze({ kind: 'preset' as const, presetId: outcome.presetId, act: outcome.act, intentId: outcome.intentId })
    : outcome;
}

function reasonOf(goal: string): string {
  const outcome = route(goal);
  return outcome.kind === 'preset' ? `ROUTED:${outcome.presetId}` : outcome.kind === 'unrouted' ? `MATCH:${outcome.matchKind}` : outcome.reason;
}

describe('CR2 preset route table', () => {
  it('pins 13 rules over six intents selecting 12 of the 23 shipped preset ids', () => {
    expect(AGENT_LOCAL_PLANNER_PRESET_ROUTES_V1).toHaveLength(13);
    expect(new Set(AGENT_LOCAL_PLANNER_PRESET_ROUTES_V1.map((entry) => entry.intentId))).toEqual(
      new Set([
        'adjust-color-temperature',
        'adjust-brightness-contrast',
        'adjust-exposure',
        'adjust-sharpen',
        'adjust-vignette',
        'adjust-clarity',
      ]),
    );
    const ids = new Set(AGENT_LOCAL_PLANNER_PRESET_ROUTES_V1.map((entry) => entry.presetId));
    expect(ids.size).toBe(12);
    expect(AGENT_PLAN_PRESET_IDS_V1).toHaveLength(23);
    for (const id of ids) expect(AGENT_PLAN_PRESET_IDS_V1).toContain(id);
  });

  it('proves every routed preset is a document-target add on the intent’s own tool and operation', () => {
    for (const entry of AGENT_LOCAL_PLANNER_PRESET_ROUTES_V1) {
      const intent = intentById(entry.intentId);
      const preset = AGENT_PLAN_PRESETS_V1[entry.presetId];
      expect(preset.targetKind).toBe('document');
      expect(preset.tool).not.toBe('gimpshop.set_layer_properties');
      expect(preset.tool).toBe(intent.tool);
      expect(preset.operation).toBe(intent.adjustmentOp ?? intent.effectOp);
      // Every retained route must yield a baseline observation group from its
      // OWN template, or the two-row plan minimum could only be met by
      // manufacturing a read the repository declined to promise.
      expect(preset.expectationTemplate.length).toBeGreaterThan(0);
    }
  });

  it('never routes vibrance, and never names either chroma preset', () => {
    for (const entry of AGENT_LOCAL_PLANNER_PRESET_ROUTES_V1) {
      expect(entry.intentId).not.toBe('adjust-vibrance');
      expect(entry.presetId).not.toBe('saturate-subtle');
      expect(entry.presetId).not.toBe('desaturate-subtle');
    }
    // A direction-only vibrance goal still refuses: no rule exists for it.
    expect(reasonOf('Make it more vivid.')).toBe('no-route');
    expect(reasonOf('less vivid')).toBe('no-route');
  });

  it('leaves warm-strong and every categorical preset unrouted', () => {
    const routed = new Set(AGENT_LOCAL_PLANNER_PRESET_ROUTES_V1.map((entry) => entry.presetId));
    for (const id of ['warm-strong', 'sepia-classic', 'posterize-classic', 'solarize-classic', 'invert-colors', 'layer-fade-subtle', 'layer-hide', 'layer-show', 'layer-blend-multiply'] as const) {
      expect(routed.has(id)).toBe(false);
    }
  });
});

describe('CR2 preset route — the act is the shipped preset', () => {
  it('derives an act deep-equal to the canonical admission builder for every routed id', () => {
    // The router re-derives the act shape rather than importing the UI-side
    // `buildResolution` (no `src/lib` → `src/ui` edge), so THIS assertion is
    // the only thing keeping the two derivations in step. Weakening it is how
    // the design fails silently.
    const covered = new Set<AgentPlanPresetIdV1>();
    for (const [goal, presetId] of ROUTED_GOALS) {
      const outcome = route(goal);
      expect(outcome.kind).toBe('preset');
      if (outcome.kind !== 'preset') continue;
      const preset = AGENT_PLAN_PRESETS_V1[presetId];
      const admitted = admitAgentPresetPlanStepV1(
        {
          tool: preset.tool,
          targetKind: preset.targetKind,
          ...(preset.operation === undefined ? {} : { operation: preset.operation }),
          presetId,
        },
        goal,
      );
      expect(admitted.ok).toBe(true);
      if (!admitted.ok) continue;
      expect(outcome.act).toEqual({ tool: admitted.resolution.act.tool, args: admitted.resolution.act.args });
      covered.add(presetId);
    }
    expect(covered).toEqual(new Set(AGENT_LOCAL_PLANNER_PRESET_ROUTES_V1.map((entry) => entry.presetId)));
    expect(covered.size).toBe(12);
  });
});

/** One goal per pinned rule, in table order. */
const ROUTED_GOALS: readonly (readonly [string, AgentPlanPresetIdV1])[] = Object.freeze([
  ['Make it a little warmer.', 'warm-subtle'],
  ['warm this up', 'warm-subtle'],
  ['Cool it down.', 'cool-subtle'],
  ['Make it a little brighter.', 'brighten-subtle'],
  ['Make it a little darker.', 'darken-subtle'],
  ['Add punchy contrast.', 'contrast-punchy'],
  ['Add more contrast.', 'contrast-subtle'],
  ['Raise exposure a little.', 'exposure-brighten'],
  ['Lower the exposure a little.', 'exposure-darken'],
  ['Make it sharper.', 'sharpen-crisp'],
  ['Add more sharpness.', 'sharpen-crisp'],
  ['Add a touch of vignette.', 'vignette-subtle'],
  ['Add a little clarity.', 'clarity-boost'],
  ['Reduce clarity a little.', 'soften-subtle'],
] as const);

describe('CR2 preset route — positive routes', () => {
  it('routes every pinned rule from raw goal text', () => {
    for (const [goal, presetId] of ROUTED_GOALS) {
      expect(`${goal} => ${reasonOf(goal)}`).toBe(`${goal} => ROUTED:${presetId}`);
    }
  });

  it('covers all 12 selected ids through live goals', () => {
    const covered = new Set(ROUTED_GOALS.map(([, id]) => id));
    expect(covered.size).toBe(12);
    expect(covered).toEqual(new Set(AGENT_LOCAL_PLANNER_PRESET_ROUTES_V1.map((entry) => entry.presetId)));
  });

  it('keeps the full warm-vintage composite ahead of the standalone warm route', () => {
    // Composite matching runs before single-intent matching inside
    // `planLocalTurn`, and the recipe needs all THREE trigger words — `warm`
    // alone is not the composite. Both halves are pinned here: the recipe
    // claims the full phrase, and the router independently refuses it as
    // unknown residue, so even a future reordering cannot let CR2 steal it.
    expect(matchAgentLocalPlannerCompositeGoalV1('Give this a warm vintage look.')?.id).toBe('warm-vintage');
    expect(reasonOf('Give this a warm vintage look.')).toBe('unknown-residue');
    expect(matchAgentLocalPlannerCompositeGoalV1('warm this up')).toBeNull();
    expect(reasonOf('warm this up')).toBe('ROUTED:warm-subtle');
  });

  it('keeps a second matched intent ambiguous rather than routing it', () => {
    expect(reasonOf('warm sharpen photo')).toBe('MATCH:ambiguous');
  });
});

describe('CR2 preset route — refusals', () => {
  it('refuses no-op and target-unavailable build reasons before routing', () => {
    const intent = intentById('adjust-color-temperature');
    const goal = 'Make it a little warmer.';
    for (const reason of ['no-op', 'target-unavailable'] as const) {
      const outcome = resolveAgentLocalPlannerPresetRouteV1(
        intent,
        goal,
        Object.freeze({ ok: false as const, reason }) satisfies AgentLocalPlannerBuildV1,
      );
      expect(outcome).toEqual({ kind: 'refusal', reason: 'not-incomplete-command' });
    }
    // A SUCCESSFUL direct build never routes either: direct construction has
    // precedence even when the text also carries a sign word.
    const built = buildAgentLocalPlannerProposalV1(intent, 'Make it warmer with temperature 0.2.', CONTEXT);
    expect(built.ok).toBe(true);
    expect(resolveAgentLocalPlannerPresetRouteV1(intent, 'Make it warmer with temperature 0.2.', built))
      .toEqual({ kind: 'refusal', reason: 'not-incomplete-command' });
  });

  it('refuses any text that attempts a numeric magnitude', () => {
    // Malformed, partial, and out-of-range values all reach the router as
    // `incomplete-command`. None of them may receive a substitute preset: an
    // attempted `500` must never become a shipped `0.18`.
    for (const goal of [
      'Make it warmer 0.5.',
      'Make it warmer -0.5.',
      'Make it warmer 500.',
      'Make it warmer 50%.',
      'Make it half warmer.',
      'Make it warmer 1/2.',
      'Make it warmer -.',
      'Make it a little brighter 12.',
      'Make it sharper 0.9.',
      'Add a touch of vignette 3.',
    ]) {
      expect(`${goal} => ${reasonOf(goal)}`).toBe(`${goal} => numeric-present`);
    }
  });

  it('refuses an attempted parameter binding rather than laundering it into a preset', () => {
    for (const goal of [
      'Make it warmer, temperature is',
      'Make it sharper with std dev:',
      'Make it warmer, set the temperature',
      'Make it a little brighter, change the brightness',
    ]) {
      expect(`${goal} => ${reasonOf(goal)}`).toBe(`${goal} => attempted-binding`);
    }
  });

  it('refuses unknown content residue instead of letting it disappear', () => {
    expect(reasonOf('Make it warmer, temperature banana.')).toBe('unknown-residue');
    expect(reasonOf('Make it sharper like a banana.')).toBe('unknown-residue');
  });

  it('refuses a negated goal', () => {
    expect(reasonOf('Do not make it warmer.')).toBe('negated');
    expect(reasonOf('Make it sharper, but never the whole photo.')).toBe('negated');
  });

  it('refuses reverse and conflicting direction, and same-id dedup cannot hide the qualifier', () => {
    expect(reasonOf('warmer but less warm')).toBe('reverse-qualified');
    expect(reasonOf('a little less vignette')).toBe('reverse-qualified');
    expect(reasonOf('Make it warmer and cooler.')).toBe('conflicting-route');
  });

  it('refuses a spatially qualified goal before any plan exists', () => {
    for (const goal of ['warm only the background', 'sharpen the face', 'clarity on the subject']) {
      expect(`${goal} => ${reasonOf(goal)}`).toBe(`${goal} => spatial-qualified`);
    }
  });

  it('refuses a bare direction-free operation word', () => {
    // The operation word alone never assumes a direction: `vignette` does not
    // mean add-or-remove, `sharpness` and `contrast` do not mean more-or-less,
    // and bare `exposure` does not mean up-or-down.
    for (const goal of ['vignette', 'sharpness', 'the contrast', 'exposure', 'clarity']) {
      expect(`${goal} => ${reasonOf(goal)}`).toBe(`${goal} => no-route`);
    }
  });

  it('produces only closed refusal codes', () => {
    const observed = new Set<string>();
    for (const goal of [
      'Make it warmer 500.',
      'Make it warmer, temperature is',
      'Do not make it warmer.',
      'warmer but less warm',
      'warm only the background',
      'Make it warmer, temperature banana.',
      'Add a vignette.',
      'Make it warmer and cooler.',
    ]) {
      const outcome = route(goal);
      if (outcome.kind === 'refusal') observed.add(outcome.reason);
    }
    for (const reason of observed) {
      expect(AGENT_LOCAL_PLANNER_PRESET_ROUTE_REFUSALS_V1).toContain(reason as AgentLocalPlannerPresetRouteRefusalV1);
    }
    expect(observed.size).toBeGreaterThanOrEqual(7);
  });
});
