import { describe, expect, it } from 'vitest';

import { AGENT_ADJUSTMENT_OPS_V1, parseAgentAddAdjustmentV1 } from './agentAdjustment';

describe('agent adjustment V1 parser', () => {
  it('accepts only the compact scalar registry-backed V1 surface', () => {
    expect(AGENT_ADJUSTMENT_OPS_V1).toEqual(['brightness-contrast', 'exposure', 'vibrance', 'color-temperature', 'sharpen']);
    expect(parseAgentAddAdjustmentV1({
      action: 'add', target: 'layer', layer: 'layer-2', op: 'brightness-contrast', params: { contrast: .25 }, opacityBps: 7500,
    })).toEqual({ action: 'add', target: 'layer', layer: 'layer-2', op: 'brightness-contrast', params: { contrast: .25 }, opacityBps: 7500 });
    expect(parseAgentAddAdjustmentV1({
      action: 'add', target: 'document', op: 'exposure', params: { exposure: 1.25, blackLevel: .01 },
    })).toMatchObject({ target: 'document', op: 'exposure', params: { exposure: 1.25, blackLevel: .01 } });
  });

  it('rejects maps, spatial/procedural ops, ranges, extra authority, and malformed targets', () => {
    const base = { action: 'add', target: 'layer', layer: 'layer-2', op: 'vibrance', params: { vibrance: .2 } };
    expect(parseAgentAddAdjustmentV1({ ...base, op: 'levels', params: { levels: {} } })).toBeNull();
    expect(parseAgentAddAdjustmentV1({ ...base, op: 'hue-saturation', params: { hue: [0, 0, 0, 0, 0, 0, 0] } })).toBeNull();
    expect(parseAgentAddAdjustmentV1({ ...base, op: 'gaussian-blur', params: { stdDevX: 1 } })).toBeNull();
    expect(parseAgentAddAdjustmentV1({ ...base, params: { vibrance: 1.01 } })).toBeNull();
    expect(parseAgentAddAdjustmentV1({ ...base, params: { seed: 1 } })).toBeNull();
    expect(parseAgentAddAdjustmentV1({ ...base, documentId: 'private-id' })).toBeNull();
    expect(parseAgentAddAdjustmentV1({ ...base, layer: 'private-id' })).toBeNull();
    expect(parseAgentAddAdjustmentV1({ ...base, target: 'document' })).toBeNull();
    expect(parseAgentAddAdjustmentV1({ ...base, opacityBps: 0 })).toBeNull();
  });

  it('never invokes provider accessors or inherited properties', () => {
    let reads = 0;
    const accessor = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(accessor, 'action', { enumerable: true, get: () => { reads += 1; return 'add'; } });
    Object.defineProperty(accessor, 'target', { enumerable: true, value: 'document' });
    Object.defineProperty(accessor, 'op', { enumerable: true, value: 'vibrance' });
    Object.defineProperty(accessor, 'params', { enumerable: true, value: { vibrance: .1 } });
    expect(parseAgentAddAdjustmentV1(accessor)).toBeNull();
    expect(reads).toBe(0);

    const inherited = Object.create({ action: 'add' });
    Object.assign(inherited, { target: 'document', op: 'vibrance', params: { vibrance: .1 } });
    expect(parseAgentAddAdjustmentV1(inherited)).toBeNull();
  });
});
