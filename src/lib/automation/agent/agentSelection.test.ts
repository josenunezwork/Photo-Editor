import { describe, expect, it } from 'vitest';
import { parseAgentManageSelectionV1 } from './agentSelection';

describe('agent selection DTO', () => {
  it.each([{ operation: 'select-all' }, { operation: 'clear' }, { operation: 'invert' }, { operation: 'feather', radius: 1 }, { operation: 'grow', radius: 512 }, { operation: 'shrink', radius: 2 }, { operation: 'border', radius: 3 }])('accepts the strict algebra %o', (value) => expect(parseAgentManageSelectionV1(value)).toEqual(value));
  it.each([{ operation: 'feather' }, { operation: 'clear', radius: 1 }, { operation: 'grow', radius: 0 }, { operation: 'border', radius: 513 }, { operation: 'invert', x: 1 }, { operation: 'select-all', mask: [] }, { operation: 'clear', documentId: 'private' }, { operation: 'clear', authority: true }, { operation: 'region', radius: 1 }])('rejects forbidden or malformed input %o', (value) => expect(parseAgentManageSelectionV1(value)).toBeNull());
  it('does not invoke hostile getters or inherited properties', () => {
    const hostile = Object.create({ operation: 'clear' }); Object.defineProperty(hostile, 'operation', { enumerable: true, get: () => { throw new Error('no'); } });
    expect(parseAgentManageSelectionV1(hostile)).toBeNull();
  });
});
