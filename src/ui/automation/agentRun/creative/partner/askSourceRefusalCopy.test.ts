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
    expect(askSourceRefusalCopy({ reason: 'unsupported', source: 'nothing-visible' })).toBe(ASK_COPY.nothingVisible);
    expect(askSourceRefusalCopy({ reason: 'busy' })).toBe(ASK_REFUSAL_COPY.busy);
  });
  it('explains draft and photo capacity in plain words without saying "resource limit" or "quick edits"', () => {
    expect(ASK_REFUSAL_COPY.capacity).not.toMatch(/resource limit/i);
    expect(ASK_REFUSAL_COPY.capacity).toMatch(/Keep this draft first/i);
    expect(askSourceRefusalCopy({ reason: 'capacity' })).toBe('This photo is too large to edit on this device. Make it smaller with Image Size, then ask again.');
    for (const layerReason of ['layer-count', 'layer-topology', 'geometry', 'effect-count', 'effect-type', 'effect-parameters'] as const) {
      const result = askSourceRefusalCopy({ reason: 'unsupported', source: 'layered', layers: 3, layerReason });
      expect(result, layerReason).not.toMatch(/quick edits|cannot/i);
      expect(result, layerReason).toContain('on this device');
    }
    expect(askSourceRefusalCopy({ reason: 'unsupported', source: 'layered', layers: 3 })).not.toMatch(/quick edits|cannot/i);
  });
});
