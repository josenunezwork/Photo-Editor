import { describe, expect, it } from 'vitest';
import { AGENT_EFFECT_OPS_V1, parseAgentManageEffectV1 } from './agentEffect';

describe('agent effect DTO', () => {
  it('derives a broad frozen scalar-only registry surface', () => {
    expect(Object.isFrozen(AGENT_EFFECT_OPS_V1)).toBe(true);
    expect(AGENT_EFFECT_OPS_V1.length).toBeGreaterThan(30);
    expect(AGENT_EFFECT_OPS_V1).toContain('brightness-contrast');
    expect(AGENT_EFFECT_OPS_V1).not.toContain('levels');
    expect(AGENT_EFFECT_OPS_V1).not.toContain('film-grain');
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
    expect(parseAgentManageEffectV1({ ...base, op: 'levels', params: {} })).toBeNull();
    expect(parseAgentManageEffectV1({ ...base, op: 'clouds', params: {} })).toBeNull();
    expect(parseAgentManageEffectV1({ ...base, params: { vibrance: 9 } })).toBeNull();
    let reads = 0; const hostile = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(hostile, 'action', { enumerable: true, get: () => { reads += 1; return 'add'; } });
    Object.assign(hostile, { target: 'document', op: 'vibrance', params: { vibrance: .1 } });
    expect(parseAgentManageEffectV1(hostile)).toBeNull(); expect(reads).toBe(0);
  });
});
