import { describe, expect, it } from 'vitest';
import { parseEffects } from '@/lib/project/gimpshop';
import { createAdjustmentLayer } from '@/model/Layer';
import { createDocument } from '@/model/Document';
import { resetEffectParamsValue } from '@/state/effectStateHelpers';
import { EDGE_SAFE_DETAIL_PARAM, edgeSafeDetailLinear, linearLightness, usesEdgeSafeDetail } from './edgeSafeDetail';
import { OP_PRESETS, instantiateOpPresetNodes } from './presets';
import { programsForNode } from './programPreparation';
import { createAdjustmentNode, createNewAdjustmentNode } from './registry';

describe('which Sharpen and Clarity nodes use the edge-safe rule', () => {
  it('nodes a person adds now carry it; Unsharp Mask and every other op do not', () => {
    expect(createNewAdjustmentNode('sharpen').params[EDGE_SAFE_DETAIL_PARAM]).toBe(1);
    expect(createNewAdjustmentNode('clarity').params[EDGE_SAFE_DETAIL_PARAM]).toBe(1);
    expect(createNewAdjustmentNode('unsharp-mask').params).not.toHaveProperty(EDGE_SAFE_DETAIL_PARAM);
    expect(createNewAdjustmentNode('levels').params).not.toHaveProperty(EDGE_SAFE_DETAIL_PARAM);
  });

  it('the rebuild factory used by Looks, recipes, methods and engine programs never adds it', () => {
    expect(createAdjustmentNode('sharpen').params).not.toHaveProperty(EDGE_SAFE_DETAIL_PARAM);
    expect(createAdjustmentNode('clarity').params).not.toHaveProperty(EDGE_SAFE_DETAIL_PARAM);
  });

  it('built-in Looks instantiate exactly as before: no node gains the parameter', () => {
    const nodes = OP_PRESETS.flatMap(preset => instantiateOpPresetNodes(preset, 'k'));
    expect(nodes.some(node => node.type === 'clarity')).toBe(true);
    expect(nodes.filter(node => EDGE_SAFE_DETAIL_PARAM in node.params)).toEqual([]);
  });

  it('a saved project keeps what each node held: old nodes stay old, new nodes stay new', () => {
    const old = { id: 'a', type: 'sharpen', params: { stdDev: 0.75, scale: 0.6, threshold: 0 }, enabled: true, opacity: 1 };
    const fresh = { id: 'b', type: 'clarity', params: { amount: 0.3, radius: 40, edgeSafe: 1 }, enabled: true, opacity: 1 };
    const [loadedOld, loadedNew] = parseEffects(JSON.parse(JSON.stringify([old, fresh])));
    expect(loadedOld!.params).toEqual(old.params);
    expect(usesEdgeSafeDetail(loadedOld!.type, loadedOld!.params)).toBe(false);
    expect(usesEdgeSafeDetail(loadedNew!.type, loadedNew!.params)).toBe(true);
  });

  it('old nodes compile the old shaders; new nodes the edge-safe one', () => {
    const keys = (node: ReturnType<typeof createAdjustmentNode>) => programsForNode(node, 512, 512).map(recipe => recipe.key);
    expect(keys(createAdjustmentNode('sharpen'))).toContain('unsharp');
    expect(keys(createAdjustmentNode('clarity'))).toContain('clarity');
    expect(keys(createNewAdjustmentNode('sharpen'))).toContain('edge-safe-detail');
    expect(keys(createNewAdjustmentNode('clarity'))).toContain('edge-safe-detail');
    expect(keys(createNewAdjustmentNode('unsharp-mask'))).toContain('unsharp');
  });

  it('Reset returns the settings and keeps the rule the node was made with', () => {
    const node = createNewAdjustmentNode('sharpen');
    node.params.scale = 2;
    const old = createAdjustmentNode('sharpen');
    old.params.scale = 2;
    const layer = createAdjustmentLayer({ name: 'Sharpen', width: 8, height: 8, effects: [node, old] });
    const document = createDocument({ name: 'd', width: 8, height: 8, layers: [layer] });
    const reset = resetEffectParamsValue(resetEffectParamsValue(document, layer.id, node.id), layer.id, old.id);
    const [resetNew, resetOld] = reset.layers[0]!.effects;
    expect(resetNew!.params).toEqual({ ...createNewAdjustmentNode('sharpen').params });
    expect(resetOld!.params).toEqual({ ...createAdjustmentNode('sharpen').params });
    // A node already at its defaults is left alone (no History entry).
    expect(resetEffectParamsValue(reset, layer.id, node.id)).toBe(reset);
  });
});

describe('edgeSafeDetailLinear', () => {
  it('moves lightness only: a coloured pixel keeps its channel ratios', () => {
    const out = [0, 0, 0];
    edgeSafeDetailLinear(0.4, 0.1, 0.25, linearLightness(0.3, 0.08, 0.2), 0.3, 0.8, 1, 0, out);
    expect(out[0]! / out[1]!).toBeCloseTo(4, 6);
    expect(out[2]! / out[1]!).toBeCloseTo(2.5, 6);
    expect(linearLightness(out[0]!, out[1]!, out[2]!)).toBeGreaterThan(linearLightness(0.4, 0.1, 0.25));
  });

  it('is clamped to the neighbours plus the margin, and leaves detail below the noise floor nearly alone', () => {
    const out = [0, 0, 0];
    edgeSafeDetailLinear(0.5, 0.5, 0.5, 0.2, 0.7, 0.74, 3, 0, out);
    const limit = 0.74 + 0.002;
    expect(linearLightness(out[0]!, out[1]!, out[2]!)).toBeCloseTo(limit, 6);
    const l = linearLightness(0.5, 0.5, 0.5);
    edgeSafeDetailLinear(0.5, 0.5, 0.5, l - 0.002, l - 0.01, l + 0.01, 1, 0, out);
    expect(Math.abs(linearLightness(out[0]!, out[1]!, out[2]!) - l)).toBeLessThan(0.0002);
  });

  it('a pixel pushed past white moves towards grey at the same luminance, never towards another hue', () => {
    const out = [0, 0, 0];
    edgeSafeDetailLinear(0.95, 0.6, 0.2, 0.5, 0.5, 1, 4, 0, out);
    expect(Math.max(...out)).toBeLessThanOrEqual(1 + 1e-9);
    expect(out[0]!).toBeGreaterThanOrEqual(out[1]!);
    expect(out[1]!).toBeGreaterThanOrEqual(out[2]!);
  });
});
