import { describe, expect, it } from 'vitest';
import { AGENT_LAYER_MASK_OPERATIONS_V1, parseAgentManageLayerMaskV1 } from './agentLayerMask';

describe('agent layer-mask contract', () => {
  it('freezes its closed operation registry', () => expect(Object.isFrozen(AGENT_LAYER_MASK_OPERATIONS_V1)).toBe(true));
  it('accepts only exact own-data payloads', () => {
    expect(parseAgentManageLayerMaskV1({ operation: 'add-white-mask' })).toEqual({ operation: 'add-white-mask' });
    expect(parseAgentManageLayerMaskV1({ operation: 'set-mask-enabled', enabled: false })).toEqual({ operation: 'set-mask-enabled', enabled: false });
    expect(parseAgentManageLayerMaskV1({ operation: 'add-black-mask', extra: true })).toBeNull();
    expect(parseAgentManageLayerMaskV1({ operation: 'set-mask-enabled', enabled: 'false' })).toBeNull();
    expect(parseAgentManageLayerMaskV1(Object.create({ operation: 'add-white-mask' }))).toBeNull();
  });
});
