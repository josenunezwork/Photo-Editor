import { describe, expect, it } from 'vitest';

import {
  AGENT_PLAN_PRESET_ID_PATTERN_V1,
  AGENT_PLAN_PRESET_IDS_V1,
  AGENT_PLAN_PRESET_TEACHING_V1,
  AGENT_PLAN_PRESETS_V1,
  resolveAgentPlanPresetV1,
  type AgentPlanPresetIdV1,
  type AgentPlanPresetV1,
} from './agentPlanPresets';
import { parseAgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import { parseAgentManageEffectV1 } from '@/lib/automation/agent/agentEffect';
import { parseAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { AGENT_OUTCOME_METRIC_IDS } from '@/lib/automation/agent/agentOutcomeAssertion';
import { AGENT_PLAN_STEP_OPERATIONS_V1, parseAgentRunPlanStepsV1 } from '@/lib/automation/agent/run/agentRunPlan';
import {
  AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1,
  AGENT_LOCAL_PLANNER_INTENTS_V1,
} from '@/lib/automation/agent/local/agentLocalPlannerLexicon';

const presets: readonly AgentPlanPresetV1[] = AGENT_PLAN_PRESET_IDS_V1.map((id) => AGENT_PLAN_PRESETS_V1[id]);

function recipeStepArgs(recipeId: string, op: string): Readonly<Record<string, unknown>> {
  const recipe = AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1.find((candidate) => candidate.id === recipeId);
  const step = recipe?.steps.find((candidate) => candidate.operation === op);
  if (!step) throw new Error(`Missing lexicon recipe step: ${recipeId} / ${op}`);
  return step.args.params as Readonly<Record<string, unknown>>;
}

describe('agentPlanPresets', () => {
  it('every id matches the closed grammar and keys its own entry', () => {
    for (const id of AGENT_PLAN_PRESET_IDS_V1) {
      expect(id).toMatch(AGENT_PLAN_PRESET_ID_PATTERN_V1);
      expect(AGENT_PLAN_PRESETS_V1[id].id).toBe(id);
    }
    expect(new Set(AGENT_PLAN_PRESET_IDS_V1).size).toBe(AGENT_PLAN_PRESET_IDS_V1.length);
    expect([...AGENT_PLAN_PRESET_IDS_V1]).toEqual([...AGENT_PLAN_PRESET_IDS_V1].sort());
  });

  it('covers every one of the 15 lexicon intents with at least one preset', () => {
    expect(AGENT_LOCAL_PLANNER_INTENTS_V1).toHaveLength(15);
    for (const intent of AGENT_LOCAL_PLANNER_INTENTS_V1) {
      const covered = presets.some((preset) => {
        if (preset.tool !== intent.tool) return false;
        if (intent.tool === 'gimpshop.add_adjustment') return preset.operation === intent.adjustmentOp;
        if (intent.tool === 'gimpshop.manage_effect') return preset.operation === intent.effectOp;
        // Layer-property intents map onto the property their preset sets.
        if (intent.id === 'layer-opacity') return typeof preset.params.opacityBps === 'number';
        if (intent.id === 'layer-visibility-hide') return preset.params.visible === false;
        if (intent.id === 'layer-visibility-show') return preset.params.visible === true;
        return typeof preset.params.blendMode === 'string';
      });
      expect(covered, `no preset covers lexicon intent ${intent.id}`).toBe(true);
    }
  });

  it('ships strength variants where the lexicon ships two magnitudes', () => {
    expect(AGENT_PLAN_PRESETS_V1['warm-subtle'].params.temperature).not.toBe(
      AGENT_PLAN_PRESETS_V1['warm-strong'].params.temperature,
    );
    expect(AGENT_PLAN_PRESETS_V1['contrast-subtle'].params.contrast).not.toBe(
      AGENT_PLAN_PRESETS_V1['contrast-punchy'].params.contrast,
    );
  });

  it('pins recipe-derived values byte-equal to the lexicon literals they cite', () => {
    expect({ ...AGENT_PLAN_PRESETS_V1['warm-strong'].params }).toEqual(
      { ...recipeStepArgs('warm-vintage', 'color-temperature') },
    );
    expect({ ...AGENT_PLAN_PRESETS_V1['warm-subtle'].params }).toEqual(
      { ...recipeStepArgs('portrait-warm-soft', 'color-temperature') },
    );
    expect({ ...AGENT_PLAN_PRESETS_V1['soften-subtle'].params }).toEqual(
      { ...recipeStepArgs('portrait-warm-soft', 'clarity') },
    );
    expect({ ...AGENT_PLAN_PRESETS_V1['vignette-subtle'].params }).toEqual(
      { ...recipeStepArgs('warm-vintage', 'vignette') },
    );
    expect({ ...AGENT_PLAN_PRESETS_V1['saturate-subtle'].params }).toEqual(
      { ...recipeStepArgs('punchy-contrast', 'vibrance') },
    );
    expect({ ...AGENT_PLAN_PRESETS_V1['sharpen-crisp'].params }).toEqual(
      { ...recipeStepArgs('punchy-contrast', 'sharpen') },
    );
    expect(AGENT_PLAN_PRESETS_V1['contrast-punchy'].params.contrast).toBe(
      recipeStepArgs('punchy-contrast', 'brightness-contrast').contrast,
    );
    expect(AGENT_PLAN_PRESETS_V1['contrast-subtle'].params.contrast).toBe(
      recipeStepArgs('black-white-toned', 'brightness-contrast').contrast,
    );
  });

  it('every preset params record passes the SAME parser the equivalent direct call faces', () => {
    for (const preset of presets) {
      if (preset.tool === 'gimpshop.add_adjustment') {
        const parsed = parseAgentAddAdjustmentV1({
          action: 'add', target: 'document', op: preset.operation, params: { ...preset.params },
        });
        expect(parsed, `add_adjustment parser refused preset ${preset.id}`).not.toBeNull();
        expect({ ...parsed?.params }).toEqual({ ...preset.params });
      } else if (preset.tool === 'gimpshop.manage_effect') {
        const parsed = parseAgentManageEffectV1({
          action: 'add', target: 'document', op: preset.operation, params: { ...preset.params },
        });
        expect(parsed, `manage_effect parser refused preset ${preset.id}`).not.toBeNull();
        expect({ ...parsed?.params }).toEqual({ ...preset.params });
      } else {
        // A direct call must name a layer handle; the preset deliberately
        // ships only the property record, so the equivalent call appends one.
        const parsed = parseAgentSetLayerPropertiesV1({ layer: 'layer-1', ...preset.params });
        expect(parsed, `set_layer_properties parser refused preset ${preset.id}`).not.toBeNull();
      }
    }
  });

  it('every preset operation is a member of the plan-step operation vocabulary', () => {
    for (const preset of presets) {
      const vocabulary = AGENT_PLAN_STEP_OPERATIONS_V1[preset.tool];
      if (vocabulary.length === 0) {
        expect(preset.operation, `${preset.id} must not name an operation`).toBeUndefined();
      } else {
        expect(typeof preset.operation).toBe('string');
        expect(vocabulary, `${preset.id} operation outside the closed vocabulary`).toContain(preset.operation);
      }
      // The resolved {tool, targetKind, operation?} triple must therefore
      // admit through the operator-facing plan-step parse (paired to satisfy
      // the two-step minimum).
      const step = {
        tool: preset.tool,
        targetKind: preset.targetKind,
        ...(preset.operation === undefined ? {} : { operation: preset.operation }),
      };
      const parsed = parseAgentRunPlanStepsV1([{ tool: 'gimpshop.inspect_image', targetKind: 'none' }, step]);
      expect(parsed.ok, `plan-step parse refused preset ${preset.id}`).toBe(true);
    }
  });

  it('expectation templates use only the closed outcome-metric vocabulary and signs', () => {
    for (const preset of presets) {
      for (const prediction of preset.expectationTemplate) {
        expect(AGENT_OUTCOME_METRIC_IDS).toContain(prediction.metric);
        expect([1, -1]).toContain(prediction.sign);
      }
    }
  });

  it('resolveAgentPlanPresetV1 returns the same frozen record every call, null otherwise', () => {
    for (const id of AGENT_PLAN_PRESET_IDS_V1) {
      const first = resolveAgentPlanPresetV1(id);
      expect(first).not.toBeNull();
      expect(Object.is(first, resolveAgentPlanPresetV1(id))).toBe(true);
      expect(Object.isFrozen(first)).toBe(true);
      expect(Object.isFrozen(first?.params)).toBe(true);
      expect(Object.isFrozen(first?.expectationTemplate)).toBe(true);
    }
    expect(resolveAgentPlanPresetV1('no-such-preset')).toBeNull();
    expect(resolveAgentPlanPresetV1('Warm-Subtle')).toBeNull();
    expect(resolveAgentPlanPresetV1('x')).toBeNull();
    expect(resolveAgentPlanPresetV1(7)).toBeNull();
    expect(resolveAgentPlanPresetV1(null)).toBeNull();
    expect(resolveAgentPlanPresetV1(undefined)).toBeNull();
  });

  it('the taught catalog names every preset id and stays a stable constant', () => {
    for (const id of AGENT_PLAN_PRESET_IDS_V1) {
      expect(AGENT_PLAN_PRESET_TEACHING_V1).toContain(`- ${id}: `);
    }
    // Cache stability within a run: the constant is a single frozen string.
    expect(typeof AGENT_PLAN_PRESET_TEACHING_V1).toBe('string');
  });

  it('exhaustive id list: the record and the list agree exactly', () => {
    const recordIds = Object.keys(AGENT_PLAN_PRESETS_V1).sort() as AgentPlanPresetIdV1[];
    expect(recordIds).toEqual([...AGENT_PLAN_PRESET_IDS_V1]);
  });
});
