import { describe, expect, it } from 'vitest';
import { ASK_COPY, ASK_REFUSAL_COPY, askSourceRefusalCopy } from './askCopy';

describe('Ask source refusal', () => {
  it.each(['layer-count', 'layer-topology', 'geometry', 'base-coverage', 'effect-count', 'effect-type', 'effect-parameters'] as const)('reports %s and warns when flattening loses editable layers', layerReason => {
    const result = askSourceRefusalCopy({ reason: 'unsupported', source: 'layered', layers: 7, editableLayers: 2, layerReason });
    expect(result).toContain('7 layers');
    expect(result).toContain('2 editable layers');
    expect(result).not.toContain('single-layer');
    expect(result).not.toContain('choose Flatten');
  });
  it('does not claim editability is lost when no editable layers exist', () => {
    expect(askSourceRefusalCopy({ reason: 'unsupported', source: 'layered', layers: 3, editableLayers: 0, layerReason: 'geometry' })).not.toContain('lose editability');
  });
  it('preserves opaque-source and ordinary refusal meanings', () => {
    expect(askSourceRefusalCopy({ reason: 'unsupported', source: 'translucent' })).toBe(ASK_COPY.quickEditsNeedOpaque);
    expect(askSourceRefusalCopy({ reason: 'busy' })).toBe(ASK_REFUSAL_COPY.busy);
  });
  it('explains draft and photo capacity in plain words without saying "resource limit"', () => {
    expect(ASK_REFUSAL_COPY.capacity).not.toMatch(/resource limit/i);
    expect(ASK_REFUSAL_COPY.capacity).toMatch(/Keep this draft first/i);
    expect(askSourceRefusalCopy({ reason: 'capacity' })).not.toMatch(/resource limit/i);
    expect(askSourceRefusalCopy({ reason: 'capacity' })).toMatch(/too large/i);
  });
});
