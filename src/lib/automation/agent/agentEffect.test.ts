import { describe, expect, it } from 'vitest';
import { AGENT_EFFECT_OPS_V1, parseAgentManageEffectV1 } from './agentEffect';

describe('agent effect DTO', () => {
  it('derives a broad frozen scalar-only registry surface', () => {
    expect(Object.isFrozen(AGENT_EFFECT_OPS_V1)).toBe(true);
    expect(AGENT_EFFECT_OPS_V1.length).toBeGreaterThan(30);
    expect(AGENT_EFFECT_OPS_V1).toContain('brightness-contrast');
    expect(AGENT_EFFECT_OPS_V1).toContain('levels');
    expect(AGENT_EFFECT_OPS_V1).toContain('color-balance');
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
