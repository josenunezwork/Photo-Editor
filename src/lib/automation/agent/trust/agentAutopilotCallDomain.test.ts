import { describe, expect, it } from 'vitest';
import { classifyAgentAutopilotCallDomainV1 } from './agentAutopilotCallDomain';

const classify = (name: string, arguments_: Record<string, unknown>) => classifyAgentAutopilotCallDomainV1({ arguments: arguments_, name });

describe('Autopilot call domain V1', () => {
  it('accepts strict numeric inspection without consuming a visual observation class', () => {
    expect(classify('gimpshop.inspect_image', { metrics: ['contrast'], scope: 'document' })?.canonicalCall).toBe('{"arguments":{"metrics":["contrast"],"scope":"document"},"name":"gimpshop.inspect_image"}');
    expect(classify('gimpshop.inspect_image', { metrics: ['contrast'], scope: 'document' })).toMatchObject({ mutating: false, operationClass: 'inspect-document' });
  });

  it('admits only the one-step provider-safe photo-action recipe', () => {
    const good = { recipe: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] } };
    expect(classify('gimpshop.apply_recipe', good)).toMatchObject({ mutating: true, operationClass: 'photo-actions' });
    expect(classify('gimpshop.apply_recipe', { recipe: { steps: [{ action: 'content-aware-fill', type: 'apply-photo-action' }] } })).toBeNull();
    expect(classify('gimpshop.apply_recipe', { recipe: { steps: [{ action: 'denoise', type: 'apply-photo-action' }, { action: 'dehaze', type: 'apply-photo-action' }] } })).toBeNull();
    expect(classify('gimpshop.validate_recipe', good)).toBeNull();
    expect(classify('gimpshop_apply_photo_action', { action: 'denoise' })).toMatchObject({ mutating: true, operationClass: 'photo-actions' });
    expect(classify('gimpshop_apply_photo_action', { action: 'denoise', path: '/tmp/no' })).toBeNull();
  });

  it('keeps the style operation in its own policy class', () => {
    expect(classify('gimpshop.manage_layer_stack', { action: 'rename', layer: 'layer-1', name: 'Clean' })).toMatchObject({ operationClass: 'layer-stack' });
    expect(classify('gimpshop.manage_layer_stack', { action: 'apply-style-preset', layer: 'layer-1', presetId: 'gold-foil' })).toMatchObject({ operationClass: 'layer-style-presets' });
  });

  it('rejects generic, output, and future-catalog-shaped calls', () => {
    expect(classify('gimpshop.request_export', { background: 'white', format: 'png', scope: 'document' })).toBeNull();
    expect(classify('gimpshop.run_editor_command', { id: 'editor.file.save' })).toBeNull();
    expect(classify('gimpshop.manage_effect', { action: 'add', op: 'future-effect', target: 'document' })).toBeNull();
    expect(classify('gimpshop.apply_portable_look', { layer: 'layer-1', presetId: 'future-look' })).toBeNull();
    expect(classify('gimpshop.manage_layer_stack', { action: 'apply-style-preset', layer: 'layer-1', presetId: 'future-style' })).toBeNull();
  });

  it('requires exact parser-shaped arguments and accepts only empty revert', () => {
    expect(classify('gimpshop.revert_last_agent_change', {})).toMatchObject({ mutating: true, operationClass: null });
    expect(classify('gimpshop.revert_last_agent_change', { force: true })).toBeNull();
    expect(classify('gimpshop.get_status', { extra: true })).toBeNull();
    expect(classify('gimpshop.manage_layer_stack', { action: 'rename', layer: 'layer-1', name: 'Clean', path: '/tmp/no' })).toBeNull();
  });

  it('intersects parser-valid nested ids with the fixed literal domain', () => {
    expect(classify('gimpshop.transform_layer', { layer: 'layer-1', operation: 'flip-horizontal' })).toBeNull();
    expect(classify('gimpshop.transform_raster_layer', { layer: 'layer-1', operation: 'flip-horizontal' })).toMatchObject({ operationClass: 'raster-layer-flip' });
    expect(classify('gimpshop.manage_selection', { operation: 'future-selection' })).toBeNull();
    expect(classify('gimpshop.manage_layer_mask', { operation: 'future-mask' })).toBeNull();
  });

  it('admits one strict call from every remaining closed mutation family', () => {
    const cases: readonly [string, Record<string, unknown>, string][] = [
      ['gimpshop.set_layer_properties', { layer: 'layer-1', visible: false }, 'layer-properties'],
      ['gimpshop.add_adjustment', { action: 'add', op: 'brightness-contrast', params: { brightness: 0.2 }, target: 'document' }, 'non-destructive-effects'],
      ['gimpshop.resize_canvas', { anchor: 'center', height: 12, width: 16 }, 'canvas-size'],
      ['gimpshop.resize_canvas', { operation: 'rotate-90-cw' }, 'canvas-size'],
      ['gimpshop.apply_portable_look', { layer: 'layer-1', presetId: 'vivid' }, 'portable-looks'],
      ['gimpshop.add_text_layer', { content: 'Title' }, 'text-creation'],
      ['gimpshop.manage_effect', { action: 'add', op: 'gaussian-blur', target: 'document' }, 'non-destructive-effects'],
      ['gimpshop.manage_effect', { action: 'update', effectIndex: 0, layer: 'layer-1', opacityBps: 8000, op: 'gaussian-blur', target: 'layer' }, 'non-destructive-effects'],
      ['gimpshop.manage_effect', { action: 'remove', effectIndex: 0, layer: 'layer-1', op: 'gaussian-blur', target: 'layer' }, 'non-destructive-effects'],
      ['gimpshop.manage_effect', { action: 'toggle', effectIndex: 0, enabled: false, layer: 'layer-1', op: 'gaussian-blur', target: 'layer' }, 'non-destructive-effects'],
      ['gimpshop.manage_selection', { operation: 'select-all' }, 'selection-algebra'],
      ['gimpshop.manage_layer_stack', { action: 'add-layer' }, 'layer-stack'],
      ['gimpshop.manage_layer_stack', { action: 'add-adjustment-layer', op: 'brightness-contrast' }, 'layer-stack'],
      ['gimpshop.manage_layer_mask', { operation: 'add-white-mask' }, 'layer-mask-authoring'],
      ['gimpshop.transform_raster_layer', { layer: 'layer-1', operation: 'flip-horizontal' }, 'raster-layer-flip'],
    ];
    for (const [name, args, operationClass] of cases) {
      expect(classify(name, args), name).toMatchObject({ mutating: true, operationClass });
    }
  });

  it('does not turn a typed selection or mask call into raw spatial authority', () => {
    expect(classify('gimpshop.manage_selection', { operation: 'selection-from-geometry', source: 'layer-bounds', x: 4, y: 9 })).toBeNull();
    expect(classify('gimpshop.manage_layer_mask', { data: [0, 1], operation: 'add-mask-from-selection' })).toBeNull();
  });

  it('fails closed for hostile argument records', () => {
    const inherited = Object.create({ scope: 'document' }) as Record<string, unknown>;
    inherited.metrics = ['contrast'];
    expect(classify('gimpshop.inspect_image', inherited)).toBeNull();
    const accessor = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(accessor, 'metrics', { enumerable: true, get: () => ['contrast'] });
    Object.defineProperty(accessor, 'scope', { enumerable: true, value: 'document' });
    expect(classify('gimpshop.inspect_image', accessor)).toBeNull();
  });
});
