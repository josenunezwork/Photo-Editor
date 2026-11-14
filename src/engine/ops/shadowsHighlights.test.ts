import { describe, expect, it } from 'vitest';
import { createAdjustmentNode, getOpDefinition } from './registry';
import { isNeutralShadowsHighlights, shadowsHighlightsRadius } from './shadowsHighlights';
import { programsForNode } from './programPreparation';
import { effectStackIsPointwise, opSpatialPadPx } from './opSpatialClass';
import { instantiateOpPresetNodes, isSupportedOpPresetNode } from './presets';

const node = (radius: number) => ({ ...createAdjustmentNode('shadows-highlights'), params: { shadows: 0, highlights: 0, radius } });

describe('Shadows-Highlights native contract', () => {
  it('starts neutral with three scalar controls beside the tone operations', () => {
    expect(createAdjustmentNode('shadows-highlights')).toMatchObject({
      type: 'shadows-highlights', enabled: true, opacity: 1, params: { shadows: 0, highlights: 0, radius: 0 },
    });
    const definition = getOpDefinition('shadows-highlights');
    expect(definition.category).toBe('Tone');
    expect(definition.params.map(spec => [spec.name, 'min' in spec ? spec.min : undefined, 'max' in spec ? spec.max : undefined])).toEqual([
      ['shadows', -1, 1], ['highlights', -1, 1], ['radius', 0, 1500],
    ]);
    expect(definition.params.every(p => p.kind === 'slider')).toBe(true);
  });

  it('bypasses only neutral Shadows-Highlights, regardless of radius', () => {
    expect(isNeutralShadowsHighlights(node(1500))).toBe(true);
    expect(isNeutralShadowsHighlights({ ...node(0), params: {} })).toBe(true);
    expect(isNeutralShadowsHighlights({ ...node(0), params: { shadows: 0.5 } })).toBe(false);
    expect(isNeutralShadowsHighlights({ ...node(0), params: { highlights: -0.5 } })).toBe(false);
    expect(isNeutralShadowsHighlights(createAdjustmentNode('levels'))).toBe(false);
  });

  it('resolves auto radius from the smaller image axis without changing explicit pixel radii', () => {
    expect(shadowsHighlightsRadius(node(0), 2000, 1000)).toBe(50);
    expect(shadowsHighlightsRadius(node(0), 1000, 2000)).toBe(50);
    expect(shadowsHighlightsRadius(node(25), 2000, 1000)).toBe(25);
    expect(shadowsHighlightsRadius(node(25), 100, 50)).toBe(25);
  });

  it('bounds radius and treats non-finite or negative input as auto', () => {
    expect(shadowsHighlightsRadius(node(10000), 100, 50)).toBe(1500);
    expect(shadowsHighlightsRadius(node(0.01), 100, 50)).toBe(0.1);
    for (const radius of [NaN, Infinity, -1]) expect(shadowsHighlightsRadius(node(radius), 100, 50)).toBe(2.5);
  });

  it('prepares only the copy for neutral settings, but prepares the blur and shader for either control', () => {
    expect(programsForNode(node(0), 100, 50).map(p => p.key)).toEqual(['copy']);
    for (const key of ['shadows', 'highlights']) {
      const active = { ...node(0), params: { ...node(0).params, [key]: 0.5 } };
      const keys = programsForNode(active, 100, 50).map(p => p.key);
      expect(keys).toContain('shadows-highlights');
      expect(keys.some(key => key.startsWith('gaussian-'))).toBe(true);
    }
  });

  it('accounts for neighborhood reach instead of admitting the effect as pointwise', () => {
    expect(effectStackIsPointwise([node(0)])).toBe(false);
    expect(opSpatialPadPx(node(20), { w: 100, h: 100 })).toBeGreaterThan(opSpatialPadPx(node(2), { w: 100, h: 100 })!);
    expect(opSpatialPadPx(node(0), { w: 2000, h: 1000 })).toBeGreaterThan(opSpatialPadPx(node(0), { w: 100, h: 50 })!);
    expect(effectStackIsPointwise([{ ...node(0), enabled: false }])).toBe(true);
  });

  it('round-trips an editable Look node without turning an unknown op into a valid one', () => {
    expect(isSupportedOpPresetNode({ type: 'shadows-highlights', params: { shadows: 0.5, highlights: -0.5, radius: 20 } })).toBe(true);
    expect(isSupportedOpPresetNode({ type: 'unknown-shadows' })).toBe(false);
    const [restored] = instantiateOpPresetNodes({ id: 'local-tones', label: 'Local Tones', nodes: [
      { type: 'shadows-highlights', params: { shadows: 0.5, highlights: -0.5, radius: 20 } },
    ] }, 'test');
    expect(restored).toMatchObject({ type: 'shadows-highlights', params: { shadows: 0.5, highlights: -0.5, radius: 20 } });
  });
});
