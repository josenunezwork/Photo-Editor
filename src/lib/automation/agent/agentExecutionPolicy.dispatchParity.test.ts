import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  AGENT_EXECUTION_POLICY_DISPATCH_V1,
  classifyAgentExecutionCall,
  type AgentExecutionPolicyOptions,
} from './agentExecutionPolicy';
import {
  DISPATCH_PARITY_GOLDEN_V1,
  DISPATCH_PARITY_SCENARIO_DIGEST_V1,
} from './agentExecutionPolicy.dispatchParity.golden';
import { AGENT_TOOL_NAMES } from './capability/agentToolNames';
import { AGENT_TOOL_SURFACE_V1 } from './agentToolSurface';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import { useEditorStore } from '@/state/editorStore';

/**
 * AX1 dispatch-parity suite (.codex/ax1-policy-dispatch-seam.md §3.5).
 *
 * The scenario table below is the input side of the golden fixture in
 * agentExecutionPolicy.dispatchParity.golden.ts, whose outputs were generated
 * by running this exact table through the pre-refactor if-chain. The digest
 * assertion pins the two files together: editing a scenario here without
 * regenerating (deliberately, with the change quoted in a lane report) turns
 * the suite red. A golden row that stops matching is a policy change, not a
 * stale fixture — never edit the golden to make this suite pass.
 */
type DispatchParityStateVariantV1 = 'default' | 'no-based-on' | 'locked-active-layer' | 'selection-active' | 'no-document';

interface DispatchParityScenarioV1 {
  readonly id: string;
  readonly value: unknown;
  readonly goal?: string;
  readonly variant?: DispatchParityStateVariantV1;
  readonly activeLayerHandle?: string | null;
  readonly observedEffectStates?: AgentExecutionPolicyOptions['observedEffectStates'];
  readonly approvedPlanStep?: AgentExecutionPolicyOptions['approvedPlanStep'];
}

function dispatchParityBaseStatus(): AutomationEditorStatus {
  return {
    activeLayer: { blendMode: 'normal', effectCount: 0, hasMask: false, id: 'layer-1', locked: false, name: 'Photo', opacity: 1, parentId: null, styleCount: 0, type: 'raster', visible: true }, activeTool: 'move', automationExecution: { available: true, mode: 'test-fifo' }, canRunRecipes: true,
    colors: { background: '#fff', foreground: '#000' }, document: { dpi: 72, height: 100, id: 'document-1', name: 'Photo', revision: 4, width: 100 },
    effectComparison: { active: false, enabled: false, peek: false, split: 0.5 }, experienceMode: 'essentials', hasDocument: true,
    guides: { count: 0, snapping: false, visible: false }, history: { redoCount: 0, undoCount: 1 }, memory: { bytes: 0, label: '0 B' },
    recipes: { builtIn: 0, custom: 0, total: 0 }, saveStatus: 'Saved', selection: null,
    structure: { effectCount: 0, groupCount: 0, hiddenLayerCount: 0, layerCount: 1, lockedLayerCount: 0, maskCount: 0, statusText: '1 layer', styleCount: 0, visibleLayerCount: 1 },
    viewport: { panX: 0, panY: 0, zoom: 1 },
  };
}

function dispatchParityStatus(variant: DispatchParityStateVariantV1): AutomationEditorStatus {
  const current = dispatchParityBaseStatus();
  if (variant === 'locked-active-layer' && current.activeLayer) current.activeLayer.locked = true;
  if (variant === 'selection-active') current.selection = { active: true, bounds: { x: 1, y: 1, w: 40, h: 40 }, feather: 0, height: 40, width: 40 };
  if (variant === 'no-document') { current.document = null; current.activeLayer = null; current.hasDocument = false; }
  return current;
}

function dispatchParityOptions(scenario: DispatchParityScenarioV1): AgentExecutionPolicyOptions {
  const variant = scenario.variant ?? 'default';
  const current = dispatchParityStatus(variant);
  const options: AgentExecutionPolicyOptions = {
    activeLayerHandle: scenario.activeLayerHandle !== undefined ? scenario.activeLayerHandle : 'layer-1',
    basedOnStatus: variant === 'no-based-on' ? null : current,
    goal: scenario.goal ?? 'Improve this photo.',
    status: current,
  };
  if (scenario.observedEffectStates) options.observedEffectStates = scenario.observedEffectStates;
  if (scenario.approvedPlanStep) options.approvedPlanStep = scenario.approvedPlanStep;
  return options;
}

const DISPATCH_PARITY_DENOISE_RECIPE = { steps: [{ action: 'denoise', type: 'apply-photo-action' }] };
const DISPATCH_PARITY_OIL_PAINT_RECIPE = { steps: [{ action: 'oil-paint', type: 'apply-photo-action' }] };
const DISPATCH_PARITY_REGION_GOAL = 'Remove the background logo.';

const DISPATCH_PARITY_SCENARIOS_V1: readonly DispatchParityScenarioV1[] = [
  // gimpshop.get_status — deliberately dispatched by the converter epilogue (§1.3/§3.3).
  { id: 'get_status/allowed', value: { name: 'gimpshop.get_status', arguments: {} } },
  { id: 'get_status/allow-ui', value: { name: 'gimpshop.get_status', arguments: { allowUi: true } } },
  { id: 'get_status/extra-key', value: { name: 'gimpshop.get_status', arguments: { bogus: true } } },
  { id: 'get_status/region-goal', value: { name: 'gimpshop.get_status', arguments: {} }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'get_status/no-based-on', value: { name: 'gimpshop.get_status', arguments: {} }, variant: 'no-based-on' },
  { id: 'get_status/no-document', value: { name: 'gimpshop.get_status', arguments: {} }, variant: 'no-document', activeLayerHandle: null },
  { id: 'get_status/token-key', value: { name: 'gimpshop.get_status', arguments: { token: 'x' } } },
  // gimpshop.inspect_image
  { id: 'inspect_image/allowed', value: { name: 'gimpshop.inspect_image', arguments: { metrics: ['noise', 'contrast'], scope: 'document' } } },
  { id: 'inspect_image/allow-ui', value: { name: 'gimpshop.inspect_image', arguments: { allowUi: true, metrics: ['noise'], scope: 'document' } } },
  { id: 'inspect_image/extra-key', value: { name: 'gimpshop.inspect_image', arguments: { bogus: true, metrics: ['noise'], scope: 'document' } } },
  { id: 'inspect_image/region-goal', value: { name: 'gimpshop.inspect_image', arguments: { metrics: ['noise'], scope: 'selection' } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'inspect_image/no-based-on', value: { name: 'gimpshop.inspect_image', arguments: { metrics: ['noise'], scope: 'document' } }, variant: 'no-based-on' },
  { id: 'inspect_image/locked-layer', value: { name: 'gimpshop.inspect_image', arguments: { metrics: ['noise'], scope: 'document' } }, variant: 'locked-active-layer' },
  // gimpshop.inspect_rect
  { id: 'inspect_rect/allowed', value: { name: 'gimpshop.inspect_rect', arguments: { metrics: ['noise'], rect: { height: 10, width: 10, x: 0, y: 0 }, scope: 'rect' } } },
  { id: 'inspect_rect/allow-ui', value: { name: 'gimpshop.inspect_rect', arguments: { allowUi: true, metrics: ['noise'], rect: { height: 10, width: 10, x: 0, y: 0 }, scope: 'rect' } } },
  { id: 'inspect_rect/extra-key', value: { name: 'gimpshop.inspect_rect', arguments: { bogus: true, metrics: ['noise'], rect: { height: 10, width: 10, x: 0, y: 0 }, scope: 'rect' } } },
  { id: 'inspect_rect/region-goal', value: { name: 'gimpshop.inspect_rect', arguments: { metrics: ['noise'], rect: { height: 10, width: 10, x: 0, y: 0 }, scope: 'rect' } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'inspect_rect/no-based-on', value: { name: 'gimpshop.inspect_rect', arguments: { metrics: ['noise'], rect: { height: 10, width: 10, x: 0, y: 0 }, scope: 'rect' } }, variant: 'no-based-on' },
  { id: 'inspect_rect/wrong-scope', value: { name: 'gimpshop.inspect_rect', arguments: { metrics: ['noise'], scope: 'document' } } },
  // gimpshop.validate_recipe — deliberately NO hasProviderAuthority / fence / goal checks today.
  { id: 'validate_recipe/allowed', value: { name: 'gimpshop.validate_recipe', arguments: { recipe: DISPATCH_PARITY_DENOISE_RECIPE } } },
  { id: 'validate_recipe/allow-ui', value: { name: 'gimpshop.validate_recipe', arguments: { allowUi: true, recipe: DISPATCH_PARITY_DENOISE_RECIPE } } },
  { id: 'validate_recipe/extra-key', value: { name: 'gimpshop.validate_recipe', arguments: { bogus: true, recipe: DISPATCH_PARITY_DENOISE_RECIPE } } },
  { id: 'validate_recipe/region-goal', value: { name: 'gimpshop.validate_recipe', arguments: { recipe: DISPATCH_PARITY_DENOISE_RECIPE } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'validate_recipe/no-based-on', value: { name: 'gimpshop.validate_recipe', arguments: { recipe: DISPATCH_PARITY_DENOISE_RECIPE } }, variant: 'no-based-on' },
  { id: 'validate_recipe/no-document', value: { name: 'gimpshop.validate_recipe', arguments: { recipe: DISPATCH_PARITY_DENOISE_RECIPE } }, variant: 'no-document', activeLayerHandle: null },
  // gimpshop.apply_recipe
  { id: 'apply_recipe/allowed', value: { name: 'gimpshop.apply_recipe', arguments: { recipe: DISPATCH_PARITY_OIL_PAINT_RECIPE } }, goal: 'Apply Oil Paint to the whole image.' },
  { id: 'apply_recipe/allow-ui', value: { name: 'gimpshop.apply_recipe', arguments: { allowUi: true, recipe: DISPATCH_PARITY_OIL_PAINT_RECIPE } }, goal: 'Apply Oil Paint to the whole image.' },
  { id: 'apply_recipe/extra-key', value: { name: 'gimpshop.apply_recipe', arguments: { bogus: true, recipe: DISPATCH_PARITY_OIL_PAINT_RECIPE } }, goal: 'Apply Oil Paint to the whole image.' },
  { id: 'apply_recipe/region-goal', value: { name: 'gimpshop.apply_recipe', arguments: { recipe: DISPATCH_PARITY_OIL_PAINT_RECIPE } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'apply_recipe/no-based-on', value: { name: 'gimpshop.apply_recipe', arguments: { recipe: DISPATCH_PARITY_OIL_PAINT_RECIPE } }, goal: 'Apply Oil Paint to the whole image.', variant: 'no-based-on' },
  { id: 'apply_recipe/locked-layer', value: { name: 'gimpshop.apply_recipe', arguments: { recipe: DISPATCH_PARITY_OIL_PAINT_RECIPE } }, goal: 'Apply Oil Paint to the whole image.', variant: 'locked-active-layer' },
  // gimpshop.set_layer_properties
  { id: 'set_layer_properties/allowed', value: { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: true } }, goal: 'Set the active layer visible.' },
  { id: 'set_layer_properties/allow-ui', value: { name: 'gimpshop.set_layer_properties', arguments: { allowUi: true, layer: 'layer-1', visible: true } }, goal: 'Set the active layer visible.' },
  { id: 'set_layer_properties/extra-key', value: { name: 'gimpshop.set_layer_properties', arguments: { bogus: true, layer: 'layer-1', visible: true } }, goal: 'Set the active layer visible.' },
  { id: 'set_layer_properties/region-goal', value: { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: true } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'set_layer_properties/no-based-on', value: { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: true } }, goal: 'Set the active layer visible.', variant: 'no-based-on' },
  { id: 'set_layer_properties/locked-layer', value: { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', visible: true } }, goal: 'Set the active layer visible.', variant: 'locked-active-layer' },
  // gimpshop.add_adjustment
  { id: 'add_adjustment/allowed', value: { name: 'gimpshop.add_adjustment', arguments: { action: 'add', op: 'exposure', params: { exposure: 1 }, target: 'document' } }, goal: 'Add an Exposure adjustment to the whole image with exposure 1.' },
  { id: 'add_adjustment/allow-ui', value: { name: 'gimpshop.add_adjustment', arguments: { action: 'add', allowUi: true, op: 'exposure', params: { exposure: 1 }, target: 'document' } }, goal: 'Add an Exposure adjustment to the whole image with exposure 1.' },
  { id: 'add_adjustment/extra-key', value: { name: 'gimpshop.add_adjustment', arguments: { action: 'add', bogus: true, op: 'exposure', params: { exposure: 1 }, target: 'document' } }, goal: 'Add an Exposure adjustment to the whole image with exposure 1.' },
  { id: 'add_adjustment/region-goal', value: { name: 'gimpshop.add_adjustment', arguments: { action: 'add', op: 'exposure', params: { exposure: 1 }, target: 'document' } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'add_adjustment/no-based-on', value: { name: 'gimpshop.add_adjustment', arguments: { action: 'add', op: 'exposure', params: { exposure: 1 }, target: 'document' } }, goal: 'Add an Exposure adjustment to the whole image with exposure 1.', variant: 'no-based-on' },
  { id: 'add_adjustment/selection-active', value: { name: 'gimpshop.add_adjustment', arguments: { action: 'add', op: 'exposure', params: { exposure: 1 }, target: 'document' } }, goal: 'Add an Exposure adjustment to the whole image with exposure 1.', variant: 'selection-active' },
  // gimpshop.transform_layer
  { id: 'transform_layer/allowed', value: { name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'set-position', x: 12, y: 7 } }, goal: 'Move the active layer position to x 12 and y 7.' },
  { id: 'transform_layer/allow-ui', value: { name: 'gimpshop.transform_layer', arguments: { allowUi: true, layer: 'layer-1', operation: 'set-position', x: 12, y: 7 } }, goal: 'Move the active layer position to x 12 and y 7.' },
  { id: 'transform_layer/extra-key', value: { name: 'gimpshop.transform_layer', arguments: { bogus: true, layer: 'layer-1', operation: 'set-position', x: 12, y: 7 } }, goal: 'Move the active layer position to x 12 and y 7.' },
  { id: 'transform_layer/region-goal', value: { name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'set-position', x: 12, y: 7 } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'transform_layer/no-based-on', value: { name: 'gimpshop.transform_layer', arguments: { layer: 'layer-1', operation: 'set-position', x: 12, y: 7 } }, goal: 'Move the active layer position to x 12 and y 7.', variant: 'no-based-on' },
  { id: 'transform_layer/selection-unavailable', value: { name: 'gimpshop.transform_layer', arguments: { edge: 'left', layer: 'layer-1', operation: 'align', target: 'selection' } }, goal: 'Align the active layer to the left of the selection.' },
  // gimpshop.revert_last_agent_change
  { id: 'revert_last_agent_change/allowed', value: { name: 'gimpshop.revert_last_agent_change', arguments: {} }, goal: 'Undo the last agent change.' },
  { id: 'revert_last_agent_change/allow-ui', value: { name: 'gimpshop.revert_last_agent_change', arguments: { allowUi: true } }, goal: 'Undo the last agent change.' },
  { id: 'revert_last_agent_change/extra-key', value: { name: 'gimpshop.revert_last_agent_change', arguments: { bogus: true } }, goal: 'Undo the last agent change.' },
  { id: 'revert_last_agent_change/region-goal', value: { name: 'gimpshop.revert_last_agent_change', arguments: {} }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'revert_last_agent_change/no-based-on', value: { name: 'gimpshop.revert_last_agent_change', arguments: {} }, goal: 'Undo the last agent change.', variant: 'no-based-on' },
  { id: 'revert_last_agent_change/no-document', value: { name: 'gimpshop.revert_last_agent_change', arguments: {} }, goal: 'Undo the last agent change.', variant: 'no-document', activeLayerHandle: null },
  // gimpshop.resize_canvas
  { id: 'resize_canvas/allowed', value: { name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', height: 600, width: 800 } }, goal: 'Resize the canvas to 800 by 600 anchored center.' },
  { id: 'resize_canvas/allow-ui', value: { name: 'gimpshop.resize_canvas', arguments: { allowUi: true, anchor: 'center', height: 600, width: 800 } }, goal: 'Resize the canvas to 800 by 600 anchored center.' },
  { id: 'resize_canvas/extra-key', value: { name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', bogus: true, height: 600, width: 800 } }, goal: 'Resize the canvas to 800 by 600 anchored center.' },
  { id: 'resize_canvas/region-goal', value: { name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', height: 600, width: 800 } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'resize_canvas/no-based-on', value: { name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', height: 600, width: 800 } }, goal: 'Resize the canvas to 800 by 600 anchored center.', variant: 'no-based-on' },
  { id: 'resize_canvas/no-document', value: { name: 'gimpshop.resize_canvas', arguments: { anchor: 'center', height: 600, width: 800 } }, goal: 'Resize the canvas to 800 by 600 anchored center.', variant: 'no-document', activeLayerHandle: null },
  // gimpshop.apply_portable_look
  { id: 'apply_portable_look/allowed', value: { name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, goal: 'Apply Sepia to the active layer.' },
  { id: 'apply_portable_look/allow-ui', value: { name: 'gimpshop.apply_portable_look', arguments: { allowUi: true, layer: 'layer-1', presetId: 'sepia' } }, goal: 'Apply Sepia to the active layer.' },
  { id: 'apply_portable_look/extra-key', value: { name: 'gimpshop.apply_portable_look', arguments: { bogus: true, layer: 'layer-1', presetId: 'sepia' } }, goal: 'Apply Sepia to the active layer.' },
  { id: 'apply_portable_look/region-goal', value: { name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'apply_portable_look/no-based-on', value: { name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, goal: 'Apply Sepia to the active layer.', variant: 'no-based-on' },
  { id: 'apply_portable_look/locked-layer', value: { name: 'gimpshop.apply_portable_look', arguments: { layer: 'layer-1', presetId: 'sepia' } }, goal: 'Apply Sepia to the active layer.', variant: 'locked-active-layer' },
  // gimpshop.add_text_layer
  { id: 'add_text_layer/allowed', value: { name: 'gimpshop.add_text_layer', arguments: { content: 'Hello' } }, goal: 'Add a text layer “Hello” at the default position.' },
  { id: 'add_text_layer/allow-ui', value: { name: 'gimpshop.add_text_layer', arguments: { allowUi: true, content: 'Hello' } }, goal: 'Add a text layer “Hello” at the default position.' },
  { id: 'add_text_layer/extra-key', value: { name: 'gimpshop.add_text_layer', arguments: { bogus: true, content: 'Hello' } }, goal: 'Add a text layer “Hello” at the default position.' },
  { id: 'add_text_layer/region-goal', value: { name: 'gimpshop.add_text_layer', arguments: { content: 'Hello' } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'add_text_layer/no-based-on', value: { name: 'gimpshop.add_text_layer', arguments: { content: 'Hello' } }, goal: 'Add a text layer “Hello” at the default position.', variant: 'no-based-on' },
  { id: 'add_text_layer/locked-layer', value: { name: 'gimpshop.add_text_layer', arguments: { content: 'Hello' } }, goal: 'Add a text layer “Hello” at the default position.', variant: 'locked-active-layer' },
  // gimpshop.manage_effect
  { id: 'manage_effect/allowed', value: { name: 'gimpshop.manage_effect', arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' } }, goal: 'Add Gaussian Blur to the active layer with radius 2 pixels.' },
  { id: 'manage_effect/allow-ui', value: { name: 'gimpshop.manage_effect', arguments: { action: 'add', allowUi: true, layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' } }, goal: 'Add Gaussian Blur to the active layer with radius 2 pixels.' },
  { id: 'manage_effect/extra-key', value: { name: 'gimpshop.manage_effect', arguments: { action: 'add', bogus: true, layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' } }, goal: 'Add Gaussian Blur to the active layer with radius 2 pixels.' },
  { id: 'manage_effect/region-goal', value: { name: 'gimpshop.manage_effect', arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'manage_effect/no-based-on', value: { name: 'gimpshop.manage_effect', arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' } }, goal: 'Add Gaussian Blur to the active layer with radius 2 pixels.', variant: 'no-based-on' },
  { id: 'manage_effect/locked-layer', value: { name: 'gimpshop.manage_effect', arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' } }, goal: 'Add Gaussian Blur to the active layer with radius 2 pixels.', variant: 'locked-active-layer' },
  // gimpshop.manage_selection
  { id: 'manage_selection/allowed', value: { name: 'gimpshop.manage_selection', arguments: { operation: 'select-all' } }, goal: 'Select all.' },
  { id: 'manage_selection/allow-ui', value: { name: 'gimpshop.manage_selection', arguments: { allowUi: true, operation: 'select-all' } }, goal: 'Select all.' },
  { id: 'manage_selection/extra-key', value: { name: 'gimpshop.manage_selection', arguments: { bogus: true, operation: 'select-all' } }, goal: 'Select all.' },
  { id: 'manage_selection/region-goal', value: { name: 'gimpshop.manage_selection', arguments: { operation: 'select-all' } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'manage_selection/no-based-on', value: { name: 'gimpshop.manage_selection', arguments: { operation: 'select-all' } }, goal: 'Select all.', variant: 'no-based-on' },
  { id: 'manage_selection/no-live-selection', value: { name: 'gimpshop.manage_selection', arguments: { operation: 'feather', radius: 8 } }, goal: 'Feather the selection by 8 pixels.' },
  // gimpshop.manage_layer_stack
  { id: 'manage_layer_stack/allowed', value: { name: 'gimpshop.manage_layer_stack', arguments: { action: 'rename', layer: 'layer-1', name: 'Retouch' } }, goal: 'Rename the active layer to “Retouch”.' },
  { id: 'manage_layer_stack/allow-ui', value: { name: 'gimpshop.manage_layer_stack', arguments: { action: 'rename', allowUi: true, layer: 'layer-1', name: 'Retouch' } }, goal: 'Rename the active layer to “Retouch”.' },
  { id: 'manage_layer_stack/extra-key', value: { name: 'gimpshop.manage_layer_stack', arguments: { action: 'rename', bogus: true, layer: 'layer-1', name: 'Retouch' } }, goal: 'Rename the active layer to “Retouch”.' },
  { id: 'manage_layer_stack/region-goal', value: { name: 'gimpshop.manage_layer_stack', arguments: { action: 'rename', layer: 'layer-1', name: 'Retouch' } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'manage_layer_stack/no-based-on', value: { name: 'gimpshop.manage_layer_stack', arguments: { action: 'rename', layer: 'layer-1', name: 'Retouch' } }, goal: 'Rename the active layer to “Retouch”.', variant: 'no-based-on' },
  { id: 'manage_layer_stack/locked-layer', value: { name: 'gimpshop.manage_layer_stack', arguments: { action: 'rename', layer: 'layer-1', name: 'Retouch' } }, goal: 'Rename the active layer to “Retouch”.', variant: 'locked-active-layer' },
  // gimpshop.manage_layer_mask
  { id: 'manage_layer_mask/allowed', value: { name: 'gimpshop.manage_layer_mask', arguments: { operation: 'add-white-mask' } }, goal: 'Add a white layer mask to the active layer.' },
  { id: 'manage_layer_mask/allow-ui', value: { name: 'gimpshop.manage_layer_mask', arguments: { allowUi: true, operation: 'add-white-mask' } }, goal: 'Add a white layer mask to the active layer.' },
  { id: 'manage_layer_mask/extra-key', value: { name: 'gimpshop.manage_layer_mask', arguments: { bogus: true, operation: 'add-white-mask' } }, goal: 'Add a white layer mask to the active layer.' },
  { id: 'manage_layer_mask/region-goal', value: { name: 'gimpshop.manage_layer_mask', arguments: { operation: 'add-white-mask' } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'manage_layer_mask/no-based-on', value: { name: 'gimpshop.manage_layer_mask', arguments: { operation: 'add-white-mask' } }, goal: 'Add a white layer mask to the active layer.', variant: 'no-based-on' },
  { id: 'manage_layer_mask/locked-layer', value: { name: 'gimpshop.manage_layer_mask', arguments: { operation: 'add-white-mask' } }, goal: 'Add a white layer mask to the active layer.', variant: 'locked-active-layer' },
  // gimpshop.transform_raster_layer
  { id: 'transform_raster_layer/allowed', value: { name: 'gimpshop.transform_raster_layer', arguments: { layer: 'layer-1', operation: 'flip-horizontal' } }, goal: 'Flip the active layer horizontally.' },
  { id: 'transform_raster_layer/allow-ui', value: { name: 'gimpshop.transform_raster_layer', arguments: { allowUi: true, layer: 'layer-1', operation: 'flip-horizontal' } }, goal: 'Flip the active layer horizontally.' },
  { id: 'transform_raster_layer/extra-key', value: { name: 'gimpshop.transform_raster_layer', arguments: { bogus: true, layer: 'layer-1', operation: 'flip-horizontal' } }, goal: 'Flip the active layer horizontally.' },
  { id: 'transform_raster_layer/region-goal', value: { name: 'gimpshop.transform_raster_layer', arguments: { layer: 'layer-1', operation: 'flip-horizontal' } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'transform_raster_layer/no-based-on', value: { name: 'gimpshop.transform_raster_layer', arguments: { layer: 'layer-1', operation: 'flip-horizontal' } }, goal: 'Flip the active layer horizontally.', variant: 'no-based-on' },
  { id: 'transform_raster_layer/locked-layer', value: { name: 'gimpshop.transform_raster_layer', arguments: { layer: 'layer-1', operation: 'flip-horizontal' } }, goal: 'Flip the active layer horizontally.', variant: 'locked-active-layer' },
  // gimpshop.request_export — deliberately NO region-goal check today.
  { id: 'request_export/allowed', value: { name: 'gimpshop.request_export', arguments: { background: 'transparent', format: 'png', scope: 'document' } } },
  { id: 'request_export/allow-ui', value: { name: 'gimpshop.request_export', arguments: { allowUi: true, background: 'transparent', format: 'png', scope: 'document' } } },
  { id: 'request_export/extra-key', value: { name: 'gimpshop.request_export', arguments: { background: 'transparent', bogus: true, format: 'png', scope: 'document' } } },
  { id: 'request_export/region-goal', value: { name: 'gimpshop.request_export', arguments: { background: 'transparent', format: 'png', scope: 'document' } }, goal: DISPATCH_PARITY_REGION_GOAL },
  { id: 'request_export/no-based-on', value: { name: 'gimpshop.request_export', arguments: { background: 'transparent', format: 'png', scope: 'document' } }, variant: 'no-based-on' },
  { id: 'request_export/no-document', value: { name: 'gimpshop.request_export', arguments: { background: 'transparent', format: 'png', scope: 'document' } }, variant: 'no-document', activeLayerHandle: null },
  // ADR 0021 approved-plan-step rows: the arms pass `canonicalName` to
  // approvedPlanStepMatches, so these pin the tool identity each handler binds.
  { id: 'plan/set_layer_properties', value: { name: 'gimpshop.set_layer_properties', arguments: { layer: 'layer-1', opacityBps: 6000 } }, goal: 'Prepare a warm composite treatment.', approvedPlanStep: { targetKind: 'active-layer', tool: 'gimpshop.set_layer_properties' } },
  { id: 'plan/add_adjustment', value: { name: 'gimpshop.add_adjustment', arguments: { action: 'add', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 }, target: 'layer' } }, goal: 'Prepare a warm composite treatment.', approvedPlanStep: { operation: 'vibrance', targetKind: 'active-layer', tool: 'gimpshop.add_adjustment' } },
  { id: 'plan/manage_effect', value: { name: 'gimpshop.manage_effect', arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' } }, goal: 'Prepare a warm composite treatment.', approvedPlanStep: { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop.manage_effect' } },
  { id: 'plan/manage_selection', value: { name: 'gimpshop.manage_selection', arguments: { operation: 'feather', radius: 8 } }, goal: 'Prepare a warm composite treatment.', variant: 'selection-active', approvedPlanStep: { operation: 'feather', targetKind: 'document', tool: 'gimpshop.manage_selection' } },
  { id: 'plan/manage_layer_mask', value: { name: 'gimpshop.manage_layer_mask', arguments: { operation: 'add-white-mask' } }, goal: 'Prepare a warm composite treatment.', approvedPlanStep: { operation: 'add-white-mask', targetKind: 'active-layer', tool: 'gimpshop.manage_layer_mask' } },
  { id: 'plan/add_text_layer', value: { name: 'gimpshop.add_text_layer', arguments: { content: 'Summer sale', fontSize: 32 } }, goal: 'Prepare a warm composite treatment.', approvedPlanStep: { targetKind: 'document', tool: 'gimpshop.add_text_layer' } },
  // Live-editor-store reads (:1414, :1432-1433), pinned at the deterministic
  // store state both the generator and the suite install before running.
  { id: 'store/manage_selection-color-range', value: { name: 'gimpshop.manage_selection', arguments: { operation: 'color-range', reference: 'last-picked', threshold: 32 } }, goal: 'Select the color range of the last picked color with threshold 32.' },
  { id: 'store/manage_layer_stack-add-layer', value: { name: 'gimpshop.manage_layer_stack', arguments: { action: 'add-layer' } }, goal: 'Add a new layer.' },
  // Envelope rows that are not per-tool.
  { id: 'envelope/complete-canonical', value: { name: 'gimpshop.complete', arguments: {} } },
  { id: 'envelope/complete-api-safe', value: { name: 'gimpshop_complete', arguments: {} } },
  { id: 'envelope/alias-get-status', value: { name: 'gimpshop_get_status', arguments: {} } },
  { id: 'envelope/alias-validate-recipe', value: { name: 'gimpshop_validate_recipe', arguments: { recipe: DISPATCH_PARITY_DENOISE_RECIPE } } },
  { id: 'envelope/alias-apply-recipe', value: { name: 'gimpshop_apply_recipe', arguments: { recipe: DISPATCH_PARITY_OIL_PAINT_RECIPE } }, goal: 'Apply Oil Paint to the whole image.' },
  { id: 'envelope/alias-unmapped-tool', value: { name: 'gimpshop_manage_effect', arguments: { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, target: 'layer' } }, goal: 'Add Gaussian Blur to the active layer with radius 2 pixels.' },
  { id: 'envelope/narration-intent', value: { name: 'gimpshop.inspect_image', arguments: { intent: 'Check the noise floor first.', metrics: ['noise'], scope: 'document' } } },
  { id: 'envelope/narration-expectation', value: { name: 'gimpshop.set_layer_properties', arguments: { expectation: 'The layer becomes visible.', layer: 'layer-1', visible: true } }, goal: 'Set the active layer visible.' },
  { id: 'envelope/list-editor-commands', value: { name: 'gimpshop_list_editor_commands', arguments: {} } },
  { id: 'envelope/unknown-regional-name', value: { name: 'gimpshop.redact_region_mask', arguments: {} } },
  { id: 'envelope/unknown-regional-args', value: { name: 'gimpshop_list_editor_commands', arguments: { filter: 'mask' } } },
  { id: 'envelope/non-object-value', value: 42 },
  { id: 'envelope/empty-name', value: { name: '', arguments: {} } },
  { id: 'envelope/prototype-constructor', value: { name: 'constructor', arguments: {} } },
  { id: 'envelope/prototype-tostring', value: { name: 'toString', arguments: {} } },
];

function dispatchParityInstallDeterministicStoreState(): void {
  useEditorStore.setState({ document: null, lastPickedColor: null });
}

function jsonProjection(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

describe('agent execution policy dispatch parity (AX1)', () => {
  it('binds the scenario table to the golden it generated', () => {
    expect(createHash('sha256').update(JSON.stringify(DISPATCH_PARITY_SCENARIOS_V1), 'utf8').digest('hex')).toBe(DISPATCH_PARITY_SCENARIO_DIGEST_V1);
    expect(DISPATCH_PARITY_GOLDEN_V1.map((row) => row.id)).toStrictEqual(DISPATCH_PARITY_SCENARIOS_V1.map((scenario) => scenario.id));
    expect(new Set(DISPATCH_PARITY_SCENARIOS_V1.map((scenario) => scenario.id)).size).toBe(DISPATCH_PARITY_SCENARIOS_V1.length);
  });

  const goldenById = new Map(DISPATCH_PARITY_GOLDEN_V1.map((row) => [row.id, row.expected]));
  for (const scenario of DISPATCH_PARITY_SCENARIOS_V1) {
    it(`decides ${scenario.id} exactly as the pre-refactor if-chain did`, () => {
      dispatchParityInstallDeterministicStoreState();
      const expected = goldenById.get(scenario.id);
      expect(expected, scenario.id).toBeDefined();
      expect(jsonProjection(classifyAgentExecutionCall(scenario.value, dispatchParityOptions(scenario))), scenario.id).toStrictEqual(expected);
    });
  }
});

describe('agent execution policy dispatch registry (AX1)', () => {
  it('keys the dispatch table by exactly the eighteen agent tool names', () => {
    expect(Object.keys(AGENT_EXECUTION_POLICY_DISPATCH_V1).sort()).toStrictEqual([...AGENT_TOOL_NAMES].sort());
  });

  it('mirrors every executionPolicyBranch label on the tool surface', () => {
    for (const tool of AGENT_TOOL_NAMES) {
      expect(AGENT_EXECUTION_POLICY_DISPATCH_V1[tool].branch, tool).toBe(AGENT_TOOL_SURFACE_V1[tool].executionPolicyBranch);
    }
  });

  it('keeps gimpshop.get_status as the single converter-epilogue tool', () => {
    const epilogueTools = AGENT_TOOL_NAMES.filter((tool) => AGENT_EXECUTION_POLICY_DISPATCH_V1[tool].classify === null);
    expect(epilogueTools).toStrictEqual(['gimpshop.get_status']);
  });

  it('shares a branch label across exactly the two documented tool pairs', () => {
    const toolsByBranch = new Map<string, string[]>();
    for (const tool of AGENT_TOOL_NAMES) {
      const branch = AGENT_EXECUTION_POLICY_DISPATCH_V1[tool].branch;
      toolsByBranch.set(branch, [...(toolsByBranch.get(branch) ?? []), tool]);
    }
    const shared = [...toolsByBranch.entries()].filter(([, tools]) => tools.length > 1);
    expect(new Map(shared)).toStrictEqual(new Map([
      ['inspect-image-or-rect', ['gimpshop.inspect_image', 'gimpshop.inspect_rect']],
      ['apply-or-validate-recipe', ['gimpshop.validate_recipe', 'gimpshop.apply_recipe']],
    ]));
  });
});
