import { describe, expect, it } from 'vitest';

import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { BLOOD_BLOTCHES_PARAM, smoothSkinBlotches } from '@/engine/ops/smoothSkin';
import { smoothSkinBloodFragmentShader, smoothSkinFragmentShader } from '@/engine/shaders/ops/smoothSkin';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { effectAtDefaults, resetEffectParamsValue } from '@/state/effectStateHelpers';

import { findBlotches } from './findBlotches';

const W = 240, H = 240, CX = 120, CY = 120;

function syntheticFace(
  add: (x: number, y: number) => [number, number, number],
  width = W,
  height = H,
  cx = CX,
  cy = CY,
  withTorso = false,
): { data: Uint8Array; coverage: Float32Array } {
  const data = new Uint8Array(width * height * 4);
  const coverage = new Float32Array(width * height);
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) {
    const inHead = Math.hypot((x - cx) / 84, (y - cy) / 98) <= 1;
    const inTorso = withTorso && y >= cy + 88 && Math.abs(x - cx) <= (y < cy + 120 ? 45 : 150);
    if (!inHead && !inTorso) continue;
    const isEye = Math.hypot(x - (cx - 30), y - (cy - 12)) < 9 || Math.hypot(x - (cx + 30), y - (cy - 12)) < 9;
    const isLips = Math.hypot((x - cx) / 22, (y - (cy + 52)) / 8) < 1;
    if (isEye || isLips) { data.set([40, 28, 24, 255], i * 4); continue; }
    const [r, g, b] = add(x, y);
    data.set([r, g, b, 255], i * 4);
    coverage[i] = 1;
  }
  return { data, coverage };
}

describe('findBlotches', () => {
  it('finds a unilateral red blotch while leaving symmetric natural cheek blush untouched', () => {
    const clean = syntheticFace((x, y) => {
      const left = Math.exp(-(((x - (CX - 40)) / 24) ** 2 + ((y - (CY + 16)) / 18) ** 2));
      const right = Math.exp(-(((x - (CX + 40)) / 24) ** 2 + ((y - (CY + 16)) / 18) ** 2));
      const blush = Math.max(left, right);
      return [215, Math.round(168 * (1 - 0.24 * blush)), Math.round(145 * (1 - 0.28 * blush))];
    });
    expect(findBlotches({ width: W, height: H, data: clean.data }, { width: W, height: H, coverage: clean.coverage, face: 168 })).toEqual([]);

    const blotched = syntheticFace((x, y) => {
      const blotch = Math.exp(-(((x - (CX - 26)) / 12) ** 2 + ((y - (CY - 52)) / 10) ** 2));
      return [215, Math.round(168 * (1 - 0.36 * blotch)), Math.round(145 * (1 - 0.40 * blotch))];
    });
    const packed = findBlotches({ width: W, height: H, data: blotched.data }, { width: W, height: H, coverage: blotched.coverage, face: 168 });
    expect(packed.length).toBeGreaterThanOrEqual(5);
    expect(Math.abs(packed[0]! - (CX - 26) / W)).toBeLessThan(0.05);
    expect(Math.abs(packed[1]! - (CY - 52) / H)).toBeLessThan(0.05);
  });

  it.each([
    ['warm golden skin', [215, 168, 110] as const],
    ['olive skin', [176, 142, 96] as const],
  ])('finds a red blotch on %s whose clean blood index is negative', (_, base) => {
    const blotched = syntheticFace((x, y) => {
      const blotch = Math.exp(-(((x - (CX - 26)) / 12) ** 2 + ((y - (CY - 52)) / 10) ** 2));
      return [base[0], Math.round(base[1] * (1 - 0.19 * blotch)), Math.round(base[2] * (1 - 0.22 * blotch))];
    });
    const packed = findBlotches({ width: W, height: H, data: blotched.data }, { width: W, height: H, coverage: blotched.coverage, face: 168 });
    expect(packed.length).toBeGreaterThanOrEqual(5);
    expect(Math.abs(packed[0]! - (CX - 26) / W)).toBeLessThan(0.05);
    expect(Math.abs(packed[1]! - (CY - 52) / H)).toBeLessThan(0.05);
  });

  it('leaves symmetric cheek blush untouched on a half-body portrait with bare shoulders below the face', () => {
    const hw = 360, hh = 520, cx = 180, cy = 120;
    const halfBody = syntheticFace((x, y) => {
      const left = Math.exp(-(((x - (cx - 40)) / 24) ** 2 + ((y - (cy + 16)) / 18) ** 2));
      const right = Math.exp(-(((x - (cx + 40)) / 24) ** 2 + ((y - (cy + 16)) / 18) ** 2));
      const blush = Math.max(left, right);
      return [215, Math.round(168 * (1 - 0.24 * blush)), Math.round(145 * (1 - 0.28 * blush))];
    }, hw, hh, cx, cy, true);
    expect(findBlotches({ width: hw, height: hh, data: halfBody.data }, { width: hw, height: hh, coverage: halfBody.coverage, face: 168 })).toEqual([]);
  });

  it('keeps older Smooth Skin shader free of blotch uniforms, maps blotches via uAreaMap, and honors AbortSignal', () => {
    const older = { ...createNewAdjustmentNode('smooth-skin'), params: { amount: 0.5, spotSize: 40 } };
    expect(smoothSkinBlotches(older).count).toBe(0);
    expect(smoothSkinFragmentShader).not.toContain('uBlotchCount');
    expect(smoothSkinBloodFragmentShader).toContain('uBlotchCount');
    expect(smoothSkinBloodFragmentShader).toContain('uAreaMap');
    expect(smoothSkinBloodFragmentShader).toContain('uAreaSize');

    const ctrl = new AbortController();
    ctrl.abort();
    const sample = syntheticFace(() => [215, 168, 145]);
    expect(() => findBlotches({ width: W, height: H, data: sample.data }, { width: W, height: H, coverage: sample.coverage, face: 168 }, ctrl.signal)).toThrow();
  });

  it('preserves detected blotches across Smooth Skin Reset and does not mark blotches alone as non-default', () => {
    const blotches = [0.386, 0.246, 0.038, 0.029, 0.361];
    const node = createNewAdjustmentNode('smooth-skin');
    node.params[BLOOD_BLOTCHES_PARAM] = [...blotches];
    const photo = { width: 1000, height: 1000 };
    expect(effectAtDefaults(node, photo)).toBe(true);

    const edited = { ...node, params: { ...node.params, amount: 0.9 } };
    const layer = { ...createRasterLayer({ name: 'Photo', width: 1000, height: 1000 }), effects: [edited] };
    const doc = createDocument({ name: 'Portrait', width: 1000, height: 1000, layers: [layer] });
    const resetDoc = resetEffectParamsValue(doc, layer.id, edited.id);
    const resetNode = resetDoc.layers[0]!.effects[0]!;
    expect(resetNode.params.amount).toBe(node.params.amount);
    expect(resetNode.params[BLOOD_BLOTCHES_PARAM]).toEqual(blotches);
    expect(effectAtDefaults(resetNode, photo)).toBe(true);
  });
});
