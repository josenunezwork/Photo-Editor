import { describe, expect, it } from 'vitest';
import { OP_DEFINITIONS } from '@/engine/ops/registry';
import { AGENT_EFFECT_OPS_V1 } from '@/lib/automation/agent/agentEffect';
import {
  AGENT_CAPABILITY_CATALOG_V1,
  AGENT_AUTHORITY_PROFILE_SURFACES_V1,
  AGENT_LAYER_STYLE_PRESET_LABELS_V1,
  AGENT_LAYER_STACK_ACTION_LABELS_V1,
  AGENT_PHOTO_ACTION_LABELS_V1,
  AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1,
  AGENT_PROVIDER_UNSAFE_PHOTO_ACTION_IDS_V1,
  AGENT_PORTABLE_LOOK_LABELS_V1,
  AGENT_SCALAR_EFFECT_LABELS_V1,
  AGENT_SELECTION_LABELS_V1,
  agentProviderCapabilitySummaryV1,
  isProviderSafeCapabilityTextV1,
  searchAgentCapabilitiesV1,
} from './agentCapabilityCatalog';
import { AGENT_SELECTION_OPERATIONS_V1 } from '@/lib/automation/agent/selection/agentSelection';
import { AGENT_LAYER_STACK_ACTIONS_V1, AGENT_LAYER_STACK_STYLE_PRESET_IDS_V1 } from '@/lib/automation/agent/layer/agentLayerStack';
import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import { AI_TREATMENT_PORTABLE_LOOK_IDS } from '@/lib/automation/project/aiTreatmentPlan';
import { AUTOMATION_PHOTO_ACTIONS } from '@/lib/automation/recipe/recipeTypes';
import { classifyAgentExecutionCall } from '@/lib/automation/agent/agentExecutionPolicy';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';

const activeRasterStatus: AutomationEditorStatus = {
  activeLayer: { blendMode: 'normal', effectCount: 0, hasMask: false, id: 'layer-1', locked: false, name: 'Photo', opacity: 1, parentId: null, styleCount: 0, type: 'raster', visible: true },
  activeTool: 'move', automationExecution: { available: true, mode: 'test-fifo' }, canRunRecipes: true,
  colors: { background: '#fff', foreground: '#000' }, document: { dpi: 72, height: 100, id: 'document-1', name: 'Photo', revision: 4, width: 100 },
  effectComparison: { active: false, enabled: false, peek: false, split: 0.5 }, experienceMode: 'essentials', hasDocument: true,
  guides: { count: 0, snapping: false, visible: false }, history: { redoCount: 0, undoCount: 1 }, memory: { bytes: 0, label: '0 B' },
  recipes: { builtIn: 0, custom: 0, total: 0 }, saveStatus: 'Saved', selection: null,
  structure: { effectCount: 0, groupCount: 0, hiddenLayerCount: 0, layerCount: 1, lockedLayerCount: 0, maskCount: 0, statusText: '1 layer', styleCount: 0, visibleLayerCount: 1 },
  viewport: { panX: 0, panY: 0, zoom: 1 },
};

describe('Agent capability catalog', () => {
  it('advertises profile surfaces without expanding the provider catalog', () => {
    expect(AGENT_AUTHORITY_PROFILE_SURFACES_V1).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'interactive-s', surface: 'agent-run', ready: true }),
      expect.objectContaining({ id: 'procedure-m', surface: 'reviewed-procedure-v3', ready: true }),
      expect.objectContaining({ id: 'project-l', surface: 'project-batch', ready: true }),
    ]));
  });
  it('derives public operation labels from the closed local registries', () => {
    expect(AGENT_SCALAR_EFFECT_LABELS_V1).toHaveLength(AGENT_EFFECT_OPS_V1.length);
    expect(AGENT_SCALAR_EFFECT_LABELS_V1).toEqual(AGENT_EFFECT_OPS_V1.map((operation) => OP_DEFINITIONS.find((definition) => definition.type === operation)?.label));
    expect(AGENT_SELECTION_LABELS_V1).toHaveLength(AGENT_SELECTION_OPERATIONS_V1.length);
    expect(AGENT_LAYER_STACK_ACTION_LABELS_V1).toHaveLength(AGENT_LAYER_STACK_ACTIONS_V1.length);
    expect(AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1).toEqual(AUTOMATION_PHOTO_ACTIONS
      .map((action) => action.id)
      .filter((action) => !AGENT_PROVIDER_UNSAFE_PHOTO_ACTION_IDS_V1.includes(action as typeof AGENT_PROVIDER_UNSAFE_PHOTO_ACTION_IDS_V1[number])));
    expect(AGENT_PHOTO_ACTION_LABELS_V1).toEqual(AUTOMATION_PHOTO_ACTIONS
      .filter((action) => AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1.includes(action.id))
      .map((action) => action.label));
    expect(AGENT_PHOTO_ACTION_LABELS_V1).not.toEqual(expect.arrayContaining(['Content-Aware Fill', 'Extract Palette', 'Match Color To Below']));
    expect(AGENT_LAYER_STYLE_PRESET_LABELS_V1).toEqual(AGENT_LAYER_STACK_STYLE_PRESET_IDS_V1.map((presetId) => LAYER_STYLE_PRESETS.find((preset) => preset.id === presetId)?.label));
    expect(AGENT_PORTABLE_LOOK_LABELS_V1).toHaveLength(AI_TREATMENT_PORTABLE_LOOK_IDS.length);
  });

  it('uses unique catalog keys and honest availability/authority pairings', () => {
    const keys = AGENT_CAPABILITY_CATALOG_V1.map((item) => item.id);
    expect(new Set(keys).size).toBe(keys.length);
    expect(AGENT_CAPABILITY_CATALOG_V1.some((item) => item.id === 'non-destructive-effects' && item.availability === 'agent-run' && item.authority === 'agent-with-review')).toBe(true);
    expect(AGENT_CAPABILITY_CATALOG_V1.some((item) => item.id === 'validate-recipe')).toBe(false);
    expect(AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'raster-layer-flip')).toMatchObject({ availability: 'agent-run', authority: 'checked-local' });
    expect(AGENT_CAPABILITY_CATALOG_V1.some((item) => item.id === 'healing-and-clone' && item.availability === 'reviewed-local' && item.authority === 'human-target-and-review')).toBe(true);
    expect(AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'reviewed-bounded-export')).toMatchObject({ availability: 'reviewed-local', authority: 'human-gesture-required' });
    expect(AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'reviewed-cross-document-copy')).toMatchObject({ availability: 'reviewed-local', authority: 'human-target-and-review' });
    expect(AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'open-save')).toMatchObject({ availability: 'manual-only', authority: 'human-gesture-required' });
    expect(AGENT_CAPABILITY_CATALOG_V1.every((item) => item.availability !== 'agent-run' || item.authority === 'agent-with-review' || item.authority === 'checked-local')).toBe(true);
    expect(AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'layer-properties')).toMatchObject({ profiles: ['interactive-s', 'procedure-m'], checkedLocalProofKinds: ['set-layer-opacity', 'set-layer-visibility'] });
    expect(AGENT_CAPABILITY_CATALOG_V1.find((item) => item.id === 'canvas-size')?.checkedLocalProofKinds).toEqual([]);
  });

  it('keeps the provider disclosure bounded and free of private authority or spatial claims', () => {
    const summary = agentProviderCapabilitySummaryV1();
    expect(summary.length).toBeLessThanOrEqual(4_096);
    expect(summary).toContain('Non-Destructive Effects');
    expect(summary).not.toContain('Reviewed Bounded Export');
    expect(summary).not.toContain('Reviewed Embedded Document Copy');
    expect(isProviderSafeCapabilityTextV1(summary)).toBe(true);
    expect(summary).not.toMatch(/layer-[0-9]|\b(?:file|folder|path|seed)\b|\b(?:coordinate|coordinates)\b|\b[xy]\s*:/iu);
    expect(isProviderSafeCapabilityTextV1('change layer-1 at x: 10')).toBe(false);
    expect(agentProviderCapabilitySummaryV1(256).length).toBeLessThanOrEqual(256);
  });

  it('supports intent, availability, and word-fragment discovery for Browse Capabilities', () => {
    expect(searchAgentCapabilitiesV1({ query: 'glow' }).map((item) => item.id)).toContain('layer-style-presets');
    expect(searchAgentCapabilitiesV1({ query: 'denois' }).map((item) => item.id)).toContain('photo-actions');
    expect(searchAgentCapabilitiesV1({ query: 'mirror' }).map((item) => item.id)).toContain('raster-layer-flip');
    expect(searchAgentCapabilitiesV1({ intent: 'selection' }).map((item) => item.id)).toEqual(['selection-algebra']);
    expect(searchAgentCapabilitiesV1({ availability: 'manual-only' }).map((item) => item.id)).toEqual(expect.arrayContaining(['masks-and-merge', 'open-save']));
    expect(searchAgentCapabilitiesV1({ query: 'embedded copy' }).map((item) => item.id)).toContain('reviewed-cross-document-copy');
    expect(searchAgentCapabilitiesV1({ query: 'not-a-capability' })).toEqual([]);
    expect(searchAgentCapabilitiesV1({ limit: 1 })).toHaveLength(1);
  });

  it('keeps the advertised effect and portable-look examples executable under the local policy', () => {
    const options = (goal: string) => ({ activeLayerHandle: 'layer-1', basedOnStatus: activeRasterStatus, goal, status: activeRasterStatus });
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.manage_effect', arguments: { action: 'add', layer: 'layer-1', op: 'brightness-contrast', params: { brightness: 0.08, contrast: 0.12 }, target: 'layer' } },
      options('Add a Brightness-Contrast effect to the active layer with brightness 0.08 and contrast 0.12.'),
    )).toMatchObject({ code: 'allowed_effect', disposition: 'reversible-recipe-auto-executable' });
    expect(classifyAgentExecutionCall(
      { name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'vivid' } },
      options('Apply the Vivid look to the active layer.'),
    )).toMatchObject({ code: 'allowed_recipe_action', disposition: 'reversible-recipe-auto-executable' });
  });
});
