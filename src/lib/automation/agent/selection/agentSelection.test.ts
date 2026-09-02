import { describe, expect, it } from 'vitest';
import { AGENT_SELECTION_GEOMETRY_SOURCES_V1, parseAgentManageSelectionV1 } from './agentSelection';

describe('agent selection DTO', () => {
  it.each([{ operation: 'select-all' }, { operation: 'clear' }, { operation: 'invert' }, { operation: 'feather', radius: 1 }, { operation: 'grow', radius: 512 }, { operation: 'shrink', radius: 2 }, { operation: 'border', radius: 3 }])('accepts the strict algebra %o', (value) => expect(parseAgentManageSelectionV1(value)).toEqual(value));
  it.each([{ operation: 'feather' }, { operation: 'clear', radius: 1 }, { operation: 'grow', radius: 0 }, { operation: 'border', radius: 513 }, { operation: 'invert', x: 1 }, { operation: 'select-all', mask: [] }, { operation: 'clear', documentId: 'private' }, { operation: 'clear', authority: true }, { operation: 'region', radius: 1 }])('rejects forbidden or malformed input %o', (value) => expect(parseAgentManageSelectionV1(value)).toBeNull());
  it('does not invoke hostile getters or inherited properties', () => {
    const hostile = Object.create({ operation: 'clear' }); Object.defineProperty(hostile, 'operation', { enumerable: true, get: () => { throw new Error('no'); } });
    expect(parseAgentManageSelectionV1(hostile)).toBeNull();
  });
  it('admits only observed-layer geometry sources and the shared closed combine modes', () => {
    expect(AGENT_SELECTION_GEOMETRY_SOURCES_V1).toEqual(['layer-bounds', 'text-outline']);
    expect(parseAgentManageSelectionV1({ operation: 'selection-from-geometry', source: 'layer-bounds', combine: 'intersect' })).toEqual({ operation: 'selection-from-geometry', source: 'layer-bounds', combine: 'intersect' });
    for (const value of [
      { operation: 'selection-from-geometry', source: 'alpha' },
      { operation: 'selection-from-geometry', source: 'text-outline', combine: 'xor' },
      { operation: 'selection-from-geometry', source: 'layer-bounds', x: 1 },
      { operation: 'selection-from-geometry', source: 'layer-bounds', layer: 'private-handle' },
    ]) expect(parseAgentManageSelectionV1(value)).toBeNull();
  });
});
