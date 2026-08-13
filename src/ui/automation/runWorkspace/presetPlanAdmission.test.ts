import { describe, expect, it } from 'vitest';

import {
  AGENT_PRESET_PLAN_REFUSAL_CODES_V1,
  admitAgentPresetPlanStepV1,
  admitAgentPresetPlanStepsV1,
  agentPresetPlanActMatchesV1,
  type AgentPresetPlanRefusalCodeV1,
} from './presetPlanAdmission';
import {
  AGENT_PLAN_PRESET_IDS_V1,
  AGENT_PLAN_PRESETS_V1,
  type AgentPlanPresetV1,
} from '@/lib/automation/agent/agentPlanPresets';
import { parseAgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import { parseAgentManageEffectV1 } from '@/lib/automation/agent/agentEffect';
import { parseAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { parseAgentRunPlanStepsV1 } from '@/lib/automation/agent/agentRunPlan';

const GOAL = 'Warm this up a bit.';

function wireStep(preset: AgentPlanPresetV1): Record<string, unknown> {
  return {
    tool: preset.tool,
    targetKind: preset.targetKind,
    ...(preset.operation === undefined ? {} : { operation: preset.operation }),
    presetId: preset.id,
  };
}

function refusalCode(result: ReturnType<typeof admitAgentPresetPlanStepV1>): AgentPresetPlanRefusalCodeV1 | null {
  return result.ok ? null : result.code;
}

describe('presetPlanAdmission', () => {
  it('every shipped preset resolves through admission', () => {
    for (const id of AGENT_PLAN_PRESET_IDS_V1) {
      const preset = AGENT_PLAN_PRESETS_V1[id];
      const admission = admitAgentPresetPlanStepV1(wireStep(preset), GOAL);
      expect(admission.ok, `preset ${id} failed admission`).toBe(true);
      if (!admission.ok) continue;
      const { resolution } = admission;
      expect(resolution.presetId).toBe(id);
      // The exact AgentPlanStepV1 shape: no presetId key survives resolution,
      // operation present only where the tool has a vocabulary.
      expect(Object.keys(resolution.planStep).sort()).toEqual(
        preset.operation === undefined ? ['targetKind', 'tool'] : ['operation', 'targetKind', 'tool'],
      );
      expect(resolution.planStep.tool).toBe(preset.tool);
      expect(resolution.planStep.targetKind).toBe(preset.targetKind);
      expect(resolution.planStep.operation).toBe(preset.operation);
      // The resolved step admits through the operator-facing plan parse.
      const parsed = parseAgentRunPlanStepsV1([
        { tool: 'gimpshop.inspect_image', targetKind: 'none' },
        { ...resolution.planStep },
      ]);
      expect(parsed.ok).toBe(true);
      // Display copy names the label and one row per shipped value.
      expect(resolution.display.label).toBe(preset.label);
      expect(resolution.display.values).toHaveLength(Object.keys(preset.params).length);
      // The expectation template rides through verbatim.
      expect(resolution.expectationTemplate).toBe(preset.expectationTemplate);
    }
  });

  it('resolved acts pass the same parsers the equivalent direct calls face', () => {
    for (const id of AGENT_PLAN_PRESET_IDS_V1) {
      const admission = admitAgentPresetPlanStepV1(wireStep(AGENT_PLAN_PRESETS_V1[id]), GOAL);
      expect(admission.ok).toBe(true);
      if (!admission.ok) continue;
      const { act, actArgsNeedActiveLayer } = admission.resolution;
      if (act.tool === 'gimpshop.add_adjustment') {
        expect(actArgsNeedActiveLayer).toBe(false);
        expect(parseAgentAddAdjustmentV1({ ...act.args, params: { ...(act.args.params as object) } })).not.toBeNull();
      } else if (act.tool === 'gimpshop.manage_effect') {
        expect(actArgsNeedActiveLayer).toBe(false);
        expect(parseAgentManageEffectV1({ ...act.args, params: { ...(act.args.params as object) } })).not.toBeNull();
      } else {
        expect(actArgsNeedActiveLayer).toBe(true);
        expect(Object.keys(act.args)).not.toContain('layer');
        expect(parseAgentSetLayerPropertiesV1({ layer: 'layer-2', ...act.args })).not.toBeNull();
      }
    }
  });

  it('resolutions are Object.is-stable across calls', () => {
    for (const id of AGENT_PLAN_PRESET_IDS_V1) {
      const step = wireStep(AGENT_PLAN_PRESETS_V1[id]);
      const first = admitAgentPresetPlanStepV1(step, GOAL);
      const second = admitAgentPresetPlanStepV1({ ...step }, 'A different well-formed goal.');
      expect(first.ok && second.ok).toBe(true);
      if (first.ok && second.ok) {
        expect(Object.is(first.resolution, second.resolution)).toBe(true);
        expect(Object.is(first.resolution.act.args, second.resolution.act.args)).toBe(true);
      }
    }
  });

  it('an unknown pattern-valid id refuses unknown-preset', () => {
    const step = { ...wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']), presetId: 'no-such-preset' };
    expect(refusalCode(admitAgentPresetPlanStepV1(step, GOAL))).toBe('unknown-preset');
  });

  it('a malformed id refuses preset-id-malformed', () => {
    const base = wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']);
    for (const bad of ['Warm-Subtle', 'x', '-warm', 'a'.repeat(60), 7, null, undefined, ['warm-subtle']]) {
      expect(refusalCode(admitAgentPresetPlanStepV1({ ...base, presetId: bad }, GOAL))).toBe('preset-id-malformed');
    }
  });

  it('tool, operation, and target mismatches refuse with their own codes', () => {
    const base = wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']);
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...base, tool: 'gimpshop.manage_effect' }, GOAL)))
      .toBe('preset-tool-mismatch');
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...base, tool: undefined }, GOAL)))
      .toBe('preset-tool-mismatch');
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...base, operation: 'vibrance' }, GOAL)))
      .toBe('preset-operation-mismatch');
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...base, operation: undefined }, GOAL)))
      .toBe('preset-operation-mismatch');
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...base, targetKind: 'active-layer' }, GOAL)))
      .toBe('preset-target-mismatch');
    // A layer preset must not name an operation (its vocabulary is empty).
    const layerStep = wireStep(AGENT_PLAN_PRESETS_V1['layer-hide']);
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...layerStep, operation: 'clarity' }, GOAL)))
      .toBe('preset-operation-mismatch');
    expect(refusalCode(admitAgentPresetPlanStepV1({ ...layerStep, targetKind: 'document' }, GOAL)))
      .toBe('preset-target-mismatch');
  });

  it('a malformed goal refuses goal-malformed before anything resolves', () => {
    const step = wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']);
    for (const badGoal of [undefined, null, 7, '', '   ', 'g'.repeat(2_001), 'warm it ‮ up']) {
      expect(refusalCode(admitAgentPresetPlanStepV1(step, badGoal))).toBe('goal-malformed');
    }
  });

  it('the refusal codes are exhaustive: every closed code is producible', () => {
    const base = wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']);
    const produced = new Set<AgentPresetPlanRefusalCodeV1>();
    const collect = (result: ReturnType<typeof admitAgentPresetPlanStepV1>): void => {
      if (!result.ok) produced.add(result.code);
    };
    collect(admitAgentPresetPlanStepV1(base, ''));
    collect(admitAgentPresetPlanStepV1({ ...base, presetId: 'Nope' }, GOAL));
    collect(admitAgentPresetPlanStepV1({ ...base, presetId: 'no-such-preset' }, GOAL));
    collect(admitAgentPresetPlanStepV1({ ...base, tool: 'gimpshop.manage_selection' }, GOAL));
    collect(admitAgentPresetPlanStepV1({ ...base, operation: 'exposure' }, GOAL));
    collect(admitAgentPresetPlanStepV1({ ...base, targetKind: 'none' }, GOAL));
    expect([...produced].sort()).toEqual([...AGENT_PRESET_PLAN_REFUSAL_CODES_V1].sort());
  });

  it('batch admission passes preset-free steps through untouched', () => {
    const plain = Object.freeze({ tool: 'gimpshop.inspect_image', targetKind: 'none' });
    const preset = wireStep(AGENT_PLAN_PRESETS_V1['vignette-subtle']);
    const result = admitAgentPresetPlanStepsV1([plain, preset], GOAL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.is(result.steps[0], plain)).toBe(true);
    expect(result.resolutions[0]).toBeNull();
    expect(result.resolutions[1]?.presetId).toBe('vignette-subtle');
    expect(result.steps[1]).toEqual({
      tool: 'gimpshop.manage_effect', targetKind: 'document', operation: 'vignette',
    });
  });

  it('batch admission refuses the whole plan with the failing step index', () => {
    const plain = { tool: 'gimpshop.inspect_image', targetKind: 'none' };
    const bad = { ...wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']), presetId: 'no-such-preset' };
    const result = admitAgentPresetPlanStepsV1([plain, bad], GOAL);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('unknown-preset');
    expect(result.stepIndex).toBe(1);
  });

  it('act pinning: only the exact displayed values match', () => {
    const warm = admitAgentPresetPlanStepV1(wireStep(AGENT_PLAN_PRESETS_V1['warm-subtle']), GOAL);
    expect(warm.ok).toBe(true);
    if (!warm.ok) return;
    const resolution = warm.resolution;
    const exact = {
      action: 'add', target: 'document', op: 'color-temperature',
      params: { temperature: 0.18, tint: 0.04 },
    };
    expect(agentPresetPlanActMatchesV1(resolution, 'gimpshop.add_adjustment', exact, null)).toBe(true);
    // A deviated value, an extra key, a dropped key, or the wrong tool all fail.
    expect(agentPresetPlanActMatchesV1(resolution, 'gimpshop.add_adjustment', {
      ...exact, params: { temperature: 0.4, tint: 0.04 },
    }, null)).toBe(false);
    expect(agentPresetPlanActMatchesV1(resolution, 'gimpshop.add_adjustment', {
      ...exact, opacityBps: 5_000,
    }, null)).toBe(false);
    expect(agentPresetPlanActMatchesV1(resolution, 'gimpshop.add_adjustment', {
      ...exact, params: { temperature: 0.18 },
    }, null)).toBe(false);
    expect(agentPresetPlanActMatchesV1(resolution, 'gimpshop.manage_effect', exact, null)).toBe(false);
  });

  it('act pinning for layer presets requires the observed active-layer handle', () => {
    const hide = admitAgentPresetPlanStepV1(wireStep(AGENT_PLAN_PRESETS_V1['layer-hide']), GOAL);
    expect(hide.ok).toBe(true);
    if (!hide.ok) return;
    const resolution = hide.resolution;
    expect(agentPresetPlanActMatchesV1(
      resolution, 'gimpshop.set_layer_properties', { layer: 'layer-3', visible: false }, 'layer-3',
    )).toBe(true);
    expect(agentPresetPlanActMatchesV1(
      resolution, 'gimpshop.set_layer_properties', { layer: 'layer-4', visible: false }, 'layer-3',
    )).toBe(false);
    expect(agentPresetPlanActMatchesV1(
      resolution, 'gimpshop.set_layer_properties', { layer: 'layer-3', visible: true }, 'layer-3',
    )).toBe(false);
    expect(agentPresetPlanActMatchesV1(
      resolution, 'gimpshop.set_layer_properties', { layer: 'layer-3', visible: false, opacityBps: 1 }, 'layer-3',
    )).toBe(false);
    expect(agentPresetPlanActMatchesV1(
      resolution, 'gimpshop.set_layer_properties', { layer: 'layer-3', visible: false }, null,
    )).toBe(false);
  });
});
