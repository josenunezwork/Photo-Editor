import { describe, expect, it } from 'vitest';
import { AGENT_EFFECT_OPS_V1, parseAgentManageEffectV1 } from './agentEffect';
import { agentToolSurfaceV1 } from './agentToolSurface';
import { getOpDefinition } from '@/engine/ops/registry';

describe('agent effect DTO', () => {
  it('derives a broad frozen scalar-only registry surface', () => {
    expect(Object.isFrozen(AGENT_EFFECT_OPS_V1)).toBe(true);
    expect(AGENT_EFFECT_OPS_V1.length).toBeGreaterThan(30);
    expect(AGENT_EFFECT_OPS_V1).toContain('brightness-contrast');
    expect(AGENT_EFFECT_OPS_V1).toContain('levels');
    expect(AGENT_EFFECT_OPS_V1).toContain('color-balance');
    expect(AGENT_EFFECT_OPS_V1).toContain('gradient-map');
    expect(AGENT_EFFECT_OPS_V1).toContain('hue-saturation');
    expect(AGENT_EFFECT_OPS_V1).not.toContain('curves');
    expect(AGENT_EFFECT_OPS_V1).not.toContain('film-grain');
  });

  it('accepts only dense fixed-length bounded vectors and fixed-shape Levels maps', () => {
    const base = { action: 'add', target: 'document', op: 'color-balance' };
    expect(parseAgentManageEffectV1({ ...base, params: { cyanRed: [.1, 0, -.1] } })?.params).toEqual({ cyanRed: [.1, 0, -.1] });
    expect(parseAgentManageEffectV1({ ...base, params: { cyanRed: [.1, 0] } })).toBeNull();
    expect(parseAgentManageEffectV1({ ...base, params: { cyanRed: [.1, Infinity, 0] } })).toBeNull();
    expect(parseAgentManageEffectV1({ ...base, params: { cyanRed: [.1, 2, 0] } })).toBeNull();
    const sparse = [.1, 0, -.1]; delete sparse[1];
    expect(parseAgentManageEffectV1({ ...base, params: { cyanRed: sparse } })).toBeNull();
    expect(parseAgentManageEffectV1({ ...base, params: { cyanRed: [.1, {}, 0] } })).toBeNull();
    const polluted = Object.create({ 0: .1, 1: 0, 2: -.1 }); polluted.length = 3;
    expect(parseAgentManageEffectV1({ ...base, params: { cyanRed: polluted } })).toBeNull();
  });

  it('accepts each action with only its authority-free exact fields', () => {
    expect(parseAgentManageEffectV1({ action: 'add', target: 'document', op: 'invert-linear', params: {} })).toEqual({ action: 'add', target: 'document', op: 'invert-linear', params: {} });
    expect(parseAgentManageEffectV1({ action: 'update', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'vibrance', params: { vibrance: .2 }, opacityBps: 8500 })).toMatchObject({ action: 'update', effectIndex: 0, params: { vibrance: .2 } });
    expect(parseAgentManageEffectV1({ action: 'remove', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'vibrance' })).toMatchObject({ action: 'remove' });
    expect(parseAgentManageEffectV1({ action: 'toggle', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'vibrance', enabled: false })).toMatchObject({ action: 'toggle', enabled: false });
    expect(parseAgentManageEffectV1({ action: 'toggle', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'vibrance' })).toBeNull();
    expect(parseAgentManageEffectV1({ action: 'toggle', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'vibrance', enabled: 'false' })).toBeNull();
    expect(parseAgentManageEffectV1({ action: 'remove', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'vibrance', enabled: false })).toBeNull();
    expect(parseAgentManageEffectV1({ action: 'add', target: 'document', op: 'gradient-map' })).toMatchObject({ action: 'add', op: 'gradient-map', params: {} });
    expect(parseAgentManageEffectV1({ action: 'update', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'gradient-map', opacityBps: 7500 })).toMatchObject({ action: 'update', opacityBps: 7500 });
    expect(parseAgentManageEffectV1({ action: 'add', target: 'document', op: 'gradient-map', params: { gradient: { stops: [] } } })).toBeNull();
    const branches = agentToolSurfaceV1('gimpshop.manage_effect').providerSchema?.anyOf ?? [];
    expect(JSON.stringify(branches)).not.toContain('"gradient"');
    expect(parseAgentManageEffectV1({ action: 'update', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'vibrance', params: {} })).toBeNull();
  });

  it('keeps every provider-schema action/op branch aligned with the strict parser', () => {
    const schema = agentToolSurfaceV1('gimpshop.manage_effect').providerSchema;
    const branches = schema?.anyOf ?? [];
    const rootProperties = schema?.properties ?? {};
    expect(branches).toHaveLength(0);
    expect(rootProperties.params).toBeUndefined();
    expect(rootProperties.edits).toBeUndefined();
    expect(rootProperties.op).toEqual({ description: 'A known local effect registry id. Unsupported ids are rejected locally.', type: 'string' });
    expect(JSON.stringify(schema)).not.toMatch(/"(?:oneOf|anyOf|params|edits)"/);
    const acceptsShape = (input: Record<string, unknown>): boolean => {
      if (!['action', 'target', 'op'].every((key) => key in input) || !Object.keys(input).every((key) => key in rootProperties)) return false;
      return true;
    };
    for (const op of AGENT_EFFECT_OPS_V1) {
      const params = Object.fromEntries(getOpDefinition(op).params
        .filter((param) => param.kind !== 'gradient')
        .map((param) => [param.name, structuredClone(param.defaultValue)]));
      const addDocument = { action: 'add', target: 'document', op, params };
      const addLayer = { action: 'add', target: 'layer', layer: 'layer-2', op, params, opacityBps: 8500 };
      const update = Object.keys(params).length > 0
        ? { action: 'update', target: 'layer', layer: 'layer-2', effectIndex: 0, op, params, opacityBps: 8500 }
        : { action: 'update', target: 'layer', layer: 'layer-2', effectIndex: 0, op, opacityBps: 8500 };
      const toggle = { action: 'toggle', target: 'layer', layer: 'layer-2', effectIndex: 0, op, enabled: true };
      const remove = { action: 'remove', target: 'layer', layer: 'layer-2', effectIndex: 0, op };
      for (const input of [addDocument, addLayer, update, toggle, remove]) {
        expect(parseAgentManageEffectV1(input), `parser rejected ${op} ${input.action}`).not.toBeNull();
      }
    }
    for (const invalid of [
      { action: 'toggle', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'vibrance' },
    ]) {
      expect(parseAgentManageEffectV1(invalid)).toBeNull();
    }
    // The live provider schema is intentionally lifecycle-only; local calls
    // retain the full canonical parameter grammar and exact op compatibility.
    const wrongOpParam = { action: 'add', target: 'document', op: 'vibrance', params: { stdDevX: 2 } };
    expect(acceptsShape(wrongOpParam)).toBe(false);
    expect(parseAgentManageEffectV1(wrongOpParam)).toBeNull();
    const providerOnlyUnknownOp = { action: 'add', target: 'document', op: 'not-a-registry-effect' };
    expect(acceptsShape(providerOnlyUnknownOp)).toBe(true);
    expect(parseAgentManageEffectV1(providerOnlyUnknownOp)).toBeNull();
    for (const parserOnlyInvalid of [
      { action: 'remove', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'vibrance', params: { vibrance: .2 } },
      { action: 'add', target: 'document', op: 'vibrance', enabled: true },
    ]) expect(parseAgentManageEffectV1(parserOnlyInvalid)).toBeNull();
  });

  it('rejects hidden authority, maps/seeds, extras, and accessors without reading them', () => {
    const base = { action: 'add', target: 'layer', layer: 'layer-2', op: 'vibrance', params: { vibrance: .2 } };
    expect(parseAgentManageEffectV1({ ...base, documentId: 'private' })).toBeNull();
    expect(parseAgentManageEffectV1({ ...base, op: 'curves', params: {} })).toBeNull();
    expect(parseAgentManageEffectV1({ ...base, op: 'clouds', params: {} })).toBeNull();
    expect(parseAgentManageEffectV1({ ...base, params: { vibrance: 9 } })).toBeNull();
    let reads = 0; const hostile = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(hostile, 'action', { enumerable: true, get: () => { reads += 1; return 'add'; } });
    Object.assign(hostile, { target: 'document', op: 'vibrance', params: { vibrance: .1 } });
    expect(parseAgentManageEffectV1(hostile)).toBeNull(); expect(reads).toBe(0);
  });
});
