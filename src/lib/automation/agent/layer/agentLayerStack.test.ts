import { describe, expect, it } from 'vitest';

import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';

import { AGENT_LAYER_STACK_ACTIONS_V1, AGENT_LAYER_STACK_STYLE_PRESET_IDS_V1, buildAgentLayerStackPlanV1, parseAgentManageLayerStackV1 } from './agentLayerStack';

function fixture() {
  const base = createRasterLayer({ id: 'private-base', name: 'Base', width: 30, height: 20 });
  const target = createRasterLayer({ id: 'private-target', name: 'Target', width: 30, height: 20, hasMask: true });
  const adjustment = createAdjustmentLayer({ id: 'private-adjustment', name: 'Grade', width: 30, height: 20, effects: [] });
  const document = createDocument({ id: 'private-document', name: 'Test', width: 30, height: 20, layers: [base, target, adjustment], activeLayerId: target.id });
  document.revision = 9;
  return document;
}
function bind(document = fixture(), handle = 'layer-2') { return { documentId: document.id, revision: document.revision, handle }; }
function plan(document: ReturnType<typeof fixture>, input: unknown) { return buildAgentLayerStackPlanV1(document, bind(document), input); }
function after(document: ReturnType<typeof fixture>, input: unknown) { const result = plan(document, input); if (!result.ok) throw new Error(result.reason); return result.after; }

describe('agent layer-stack planner', () => {
  it('adds a sibling group above a clipping run without rebasing it', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 30, height: 20 });
    const clip = createRasterLayer({ id: 'clip', name: 'Clip', width: 30, height: 20, clipToBelow: true });
    const document = createDocument({ name: 'Clipped', width: 30, height: 20, layers: [base, clip], activeLayerId: base.id });
    const result = buildAgentLayerStackPlanV1(document, bind(document, 'layer-1'), { layer: 'layer-1', action: 'add-group' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.after.layers.map((layer) => layer.id).slice(0, 2)).toEqual([base.id, clip.id]);
    expect(result.after.layers[2]?.type).toBe('group');
    expect(clippingBaseForLayer(result.after.layers, clip.id)?.id).toBe(base.id);
  });

  it('refuses masked-group Ungroup on the typed route despite the editor review surface', () => {
    const group = createGroupLayer({ id: 'group', name: 'Masked group', width: 10, height: 10, hasMask: true });
    const document = createDocument({ name: 'Masked', width: 10, height: 10, layers: [group] });
    expect(buildAgentLayerStackPlanV1(document, bind(document, 'layer-1'), { layer: 'layer-1', action: 'ungroup' })).toEqual({ ok: false, reason: 'target-incompatible' });
    expect(document.layers).toEqual([group]);
  });

  it('exports the closed action and built-in preset lists', () => {
    expect(AGENT_LAYER_STACK_ACTIONS_V1).toEqual([
      'rename', 'set-lock', 'set-color-label', 'set-clipping', 'set-mask-enabled',
      'set-adjustment-scope', 'move', 'group', 'ungroup', 'add-group', 'apply-style-preset',
      'add-layer', 'add-adjustment-layer',
    ]);
    expect(AGENT_LAYER_STACK_STYLE_PRESET_IDS_V1).toEqual(LAYER_STYLE_PRESETS.map((preset) => preset.id));
    expect(Object.isFrozen(AGENT_LAYER_STACK_ACTIONS_V1)).toBe(true);
  });

  it('parses every exact action and rejects authority or hostile input', () => {
    const inputs: unknown[] = [
      { layer: 'layer-1', action: 'rename', name: '  New name  ' }, { layer: 'layer-1', action: 'set-lock', locked: true }, { layer: 'layer-1', action: 'set-color-label', colorLabel: 'red' }, { layer: 'layer-1', action: 'set-clipping', clipToBelow: true }, { layer: 'layer-1', action: 'set-mask-enabled', maskEnabled: false }, { layer: 'layer-1', action: 'set-adjustment-scope', adjustmentScope: 'backdrop' }, { layer: 'layer-1', action: 'move', direction: 'up' }, { layer: 'layer-1', action: 'group' }, { layer: 'layer-1', action: 'ungroup' }, { layer: 'layer-1', action: 'add-group', name: 'Folder' }, { layer: 'layer-1', action: 'apply-style-preset', presetId: 'neon' }, { action: 'add-layer', name: 'New layer' }, { action: 'add-adjustment-layer', op: 'brightness-contrast' },
    ];
    expect(inputs.map(parseAgentManageLayerStackV1).every(Boolean)).toBe(true);
    expect(parseAgentManageLayerStackV1({ layer: 'layer-1', action: 'rename', name: 'x', documentId: 'authority' })).toBeNull();
    expect(parseAgentManageLayerStackV1({ layer: 'layer-1', action: 'rename', name: 'bad\nname' })).toBeNull();
    expect(parseAgentManageLayerStackV1(new Proxy({}, { get() { throw new Error('read'); }, ownKeys() { throw new Error('keys'); } }))).toBeNull();
    const accessor = { layer: 'layer-1', action: 'group' }; Object.defineProperty(accessor, 'layer', { enumerable: true, get() { throw new Error('getter'); } });
    expect(parseAgentManageLayerStackV1(accessor)).toBeNull();
  });

  it('builds revision-neutral property, mask, clipping, scope, and grouping plans', () => {
    const document = fixture();
    expect(after(document, { layer: 'layer-2', action: 'rename', name: '  Retouch  ' }).layers[1]?.name).toBe('Retouch');
    expect(after(document, { layer: 'layer-2', action: 'set-lock', locked: true }).layers[1]?.locked).toBe(true);
    expect(after(document, { layer: 'layer-2', action: 'set-color-label', colorLabel: 'blue' }).layers[1]?.colorLabel).toBe('blue');
    expect(after(document, { layer: 'layer-2', action: 'set-mask-enabled', maskEnabled: false }).layers[1]?.maskEnabled).toBe(false);
    expect(after(document, { layer: 'layer-2', action: 'set-clipping', clipToBelow: true }).layers[1]?.clipToBelow).toBe(true);
    const scoped = buildAgentLayerStackPlanV1(document, { ...bind(document), handle: 'layer-3' }, { layer: 'layer-3', action: 'set-adjustment-scope', adjustmentScope: 'clipping-base' });
    expect(scoped.ok && scoped.after.layers[2]?.adjustmentScope).toBe('clipping-base');
    const grouped = after(document, { layer: 'layer-2', action: 'group' });
    expect(grouped.revision).toBe(document.revision);
    expect(grouped.layers[1]?.type).toBe('group'); expect(grouped.layers[2]?.parentId).toBe(grouped.layers[1]?.id);
  });

  it('moves leaf siblings, refuses subtree moves, and normalizes clipping after structural operations', () => {
    const document = fixture();
    expect(after(document, { layer: 'layer-2', action: 'move', direction: 'bottom' }).layers.map((layer) => layer.name)).toEqual(['Target', 'Base', 'Grade']);
    const group = createGroupLayer({ id: 'private-group', name: 'Group', width: 30, height: 20 }); const child = createRasterLayer({ id: 'private-child', name: 'Child', width: 30, height: 20, parentId: group.id });
    const tree = createDocument({ name: 'tree', width: 30, height: 20, layers: [group, child] }); tree.revision = 9;
    expect(buildAgentLayerStackPlanV1(tree, bind(tree, 'layer-1'), { layer: 'layer-1', action: 'move', direction: 'up' })).toEqual({ ok: false, reason: 'target-incompatible' });
    const clipped = after(document, { layer: 'layer-2', action: 'group' });
    expect(clipped.layers.every((layer) => !layer.clipToBelow || layer.parentId === clipped.layers.find((candidate) => candidate.id === layer.parentId)?.id)).toBe(true);
  });

  it('supports ungroup/add-group/style cloning without public local IDs and fails closed for stale, locked, incompatible, and no-op actions', () => {
    const document = fixture();
    const grouped = after(document, { layer: 'layer-2', action: 'group' }); const groupHandle = 'layer-2';
    const ungrouped = buildAgentLayerStackPlanV1(grouped, { documentId: grouped.id, revision: grouped.revision, handle: groupHandle }, { layer: groupHandle, action: 'ungroup' });
    expect(ungrouped.ok && ungrouped.after.layers.some((layer) => layer.type === 'group')).toBe(false);
    const added = after(document, { layer: 'layer-2', action: 'add-group', name: '  Added  ' }); expect(added.layers[2]?.name).toBe('Added');
    const styled = after(document, { layer: 'layer-2', action: 'apply-style-preset', presetId: 'neon' }); const first = styled.layers[1]?.styles[0]; expect(first?.params).toEqual(LAYER_STYLE_PRESETS[3]?.styles[0]?.params); expect(first?.params).not.toBe(LAYER_STYLE_PRESETS[3]?.styles[0]?.params);
    const publicResult = plan(document, { layer: 'layer-2', action: 'apply-style-preset', presetId: 'neon' }); expect(JSON.stringify(publicResult.ok ? publicResult.action : publicResult)).not.toContain('private-');
    expect(buildAgentLayerStackPlanV1(document, { ...bind(document), revision: 8 }, { layer: 'layer-2', action: 'group' })).toEqual({ ok: false, reason: 'revision-changed' });
    document.layers[1] = { ...document.layers[1]!, locked: true }; expect(plan(document, { layer: 'layer-2', action: 'rename', name: 'x' })).toEqual({ ok: false, reason: 'target-locked' });
    expect(buildAgentLayerStackPlanV1(fixture(), bind(fixture()), { layer: 'layer-2', action: 'set-mask-enabled', maskEnabled: true })).toEqual({ ok: false, reason: 'no-op' });
  });
});
