import { describe, expect, it } from 'vitest';

import { classifyAgentExecutionCall, type AgentExecutionPolicyOptions } from '@/lib/automation/agent/agentExecutionPolicy';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';

// Registry param labels are also goal words: the Ask admission policy binds a goal's
// "radius x 5" or "size x 4" to a parameter through its label. These verdicts are the ones on
// main before the blur wording change; display wording lives in effectParamLabels, not here.

function status(): AutomationEditorStatus {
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

function options(goal: string): AgentExecutionPolicyOptions {
  const current = status();
  return { activeLayerHandle: 'layer-1', basedOnStatus: current, goal, status: current };
}

function add(op: string, params: Record<string, number>) {
  return { name: 'gimpshop.manage_effect', arguments: { action: 'add', layer: 'layer-1', op, params, target: 'layer' } };
}

function update(op: string, params: Record<string, number>) {
  return { name: 'gimpshop.manage_effect', arguments: { action: 'update', effectIndex: 0, layer: 'layer-1', op, params, target: 'layer' } };
}

describe('blur parameter labels as Ask goal words', () => {
  it.each([
    ['box blur add with radius x and radius y', add('box-blur', { radiusX: 5, radiusY: 7 }), 'Add Box Blur to the active layer with radius x 5 and radius y 7.', 'allowed_effect'],
    ['box blur add with radius x and radius y (second phrasing)', add('box-blur', { radiusX: 4, radiusY: 6 }), 'Add Box Blur effect on the active layer with radius x 4 and radius y 6.', 'allowed_effect'],
    ['box blur update with radius x', update('box-blur', { radiusX: 8 }), 'Set the first Box Blur on the active layer with radius x 8.', 'allowed_effect'],
    ['gaussian update naming size x', update('gaussian-blur', { stdDevX: 4 }), 'Set the first Gaussian Blur on the active layer with size x 4.', 'allowed_effect'],
    ['box blur add with horizontal and vertical radius (unitless)', add('box-blur', { radiusX: 5, radiusY: 7 }), 'Add Box Blur to the active layer with horizontal radius 5 and vertical radius 7.', 'effect_goal_unproven'],
    ['gaussian update with unitless horizontal radius', update('gaussian-blur', { stdDevX: 4 }), 'Set the first Gaussian Blur on the active layer with horizontal radius 4.', 'effect_goal_unproven'],
  ] as const)('%s keeps its main verdict', (_name, call, goal, code) => {
    expect(classifyAgentExecutionCall(call, options(goal)).code).toBe(code);
  });
});
