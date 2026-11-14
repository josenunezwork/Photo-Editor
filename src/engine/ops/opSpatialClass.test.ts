import { describe, expect, it } from 'vitest';

import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';

import { createAdjustmentNode, OP_DEFINITIONS } from './registry';
import {
  effectStackIsPointwise,
  effectStackSpatialPadPx,
  gaussianReachPx,
  OP_SPATIAL_CLASS,
  opSpatialPadPx,
} from './opSpatialClass';

const LAYER_SIZE = { w: 2048, h: 1536 };

function node(type: AdjustmentOpType, params: Record<string, number> = {}): AdjustmentNode {
  const created = createAdjustmentNode(type);
  return { ...created, params: { ...created.params, ...params } };
}

function padOf(type: AdjustmentOpType, params: Record<string, number> = {}): number | null {
  return opSpatialPadPx(node(type, params), LAYER_SIZE);
}

describe('OP_SPATIAL_CLASS exhaustiveness', () => {
  it('classifies every registered op', () => {
    expect(OP_DEFINITIONS.length).toBe(62);

    for (const definition of OP_DEFINITIONS) {
      const spatialClass = OP_SPATIAL_CLASS[definition.type];
      expect(spatialClass, definition.type).toBeDefined();
      expect(['pointwise', 'spatial', 'unbounded']).toContain(spatialClass.kind);
    }
  });

  it('has no keys outside the registered op set', () => {
    const registered = new Set<string>(OP_DEFINITIONS.map((definition) => definition.type));

    for (const key of Object.keys(OP_SPATIAL_CLASS)) {
      expect(registered.has(key), key).toBe(true);
    }
  });

  it('freezes every class value', () => {
    for (const value of Object.values(OP_SPATIAL_CLASS)) {
      expect(Object.isFrozen(value)).toBe(true);
    }
  });
});

describe('pointwise spot checks (shader-verified own-texel ops)', () => {
  const pointwise: AdjustmentOpType[] = [
    'curves', 'levels', 'hue-saturation', 'vibrance', 'vignette', 'gradient-map',
    'halftone', 'dither', 'film-grain', 'clouds', 'lens-flare', 'light-leak',
    'noise-rgb', 'noise-hsv', 'solarize', 'color-fill',
  ];

  it.each(pointwise)('%s is pointwise with zero pad', (type) => {
    expect(OP_SPATIAL_CLASS[type].kind).toBe('pointwise');
    expect(padOf(type)).toBe(0);
  });
});

describe('unbounded spot checks (warp-domain ops)', () => {
  const unbounded: AdjustmentOpType[] = [
    'polar-coords', 'kaleidoscope', 'glitch', 'tilt-shift', 'twirl', 'pinch',
    'lens-distortion', 'lens-correction', 'radial-blur',
  ].filter((type) => type !== 'tilt-shift') as AdjustmentOpType[];

  it.each(unbounded)('%s is unbounded (null pad)', (type) => {
    expect(OP_SPATIAL_CLASS[type].kind).toBe('unbounded');
    expect(padOf(type)).toBeNull();
  });

  it('tilt-shift is bounded by its blur kernel (implementation-verified deviation)', () => {
    expect(OP_SPATIAL_CLASS['tilt-shift'].kind).toBe('spatial');
    const pad = padOf('tilt-shift', { blur: 14 });
    expect(pad).not.toBeNull();
    expect(pad).toBeGreaterThan(14);
  });
});

describe('spatial pads are finite, positive, and param-derived', () => {
  const spatialDefaults: AdjustmentOpType[] = [
    'gaussian-blur', 'unsharp-mask', 'sharpen', 'spread', 'pixelize', 'box-blur',
    'motion-blur', 'emboss', 'edge-detect', 'glow', 'ripple', 'waves',
    'chromatic-aberration', 'oil-paint', 'tilt-shift', 'scanlines', 'high-pass',
    'comic', 'sketch', 'clarity', 'shadows-highlights',
  ];

  it('covers exactly the spatial class members', () => {
    const spatialKeys = (Object.keys(OP_SPATIAL_CLASS) as AdjustmentOpType[])
      .filter((type) => OP_SPATIAL_CLASS[type].kind === 'spatial')
      .sort();
    expect(spatialKeys).toEqual([...spatialDefaults].sort());
  });

  it.each(spatialDefaults)('%s default-params pad is a finite positive integer', (type) => {
    const pad = padOf(type);
    expect(pad).not.toBeNull();
    expect(Number.isSafeInteger(pad)).toBe(true);
    expect(pad as number).toBeGreaterThan(0);
    expect(pad as number).toBeLessThan(4096);
  });

  it('gaussian-blur pad covers the FIR kernel half-width and is monotone in sigma', () => {
    const at = (sigma: number) => padOf('gaussian-blur', { stdDevX: sigma, stdDevY: sigma }) as number;
    // GEGL kernel: half ~= ceil(sigma * 6.5) / 2.
    expect(at(5)).toBeGreaterThanOrEqual(Math.floor((Math.ceil(5 * 6.5) - 1) / 2));
    expect(at(5)).toBeLessThanOrEqual(at(10));
    expect(at(10)).toBeLessThanOrEqual(at(20));
    expect(at(20)).toBeLessThanOrEqual(at(40));
  });

  it('gaussian pad stays monotone across the pyramid crossover (sigma 40 -> 41)', () => {
    const direct = gaussianReachPx(40, 40, LAYER_SIZE);
    const pyramid = gaussianReachPx(41, 41, LAYER_SIZE);
    expect(pyramid).toBeGreaterThanOrEqual(direct);
    // sigma 300 (slider max) engages multiple pyramid levels and must stay finite.
    expect(Number.isFinite(gaussianReachPx(300, 300, LAYER_SIZE))).toBe(true);
  });

  it('motion-blur pad is monotone in distance and covers the half-span', () => {
    const at = (distance: number) => padOf('motion-blur', { distance }) as number;
    expect(at(20)).toBeGreaterThanOrEqual(11);
    expect(at(20)).toBeLessThanOrEqual(at(60));
    expect(at(100)).toBeGreaterThanOrEqual(51);
  });

  it('oil-paint pad is monotone in radius and covers the window', () => {
    expect(padOf('oil-paint', { radius: 2 })).toBe(3);
    expect(padOf('oil-paint', { radius: 6 })).toBe(7);
    // Executor clamps radius to 6.
    expect(padOf('oil-paint', { radius: 40 })).toBe(7);
  });

  it('high-pass and glow pads follow their gaussian radius', () => {
    expect(padOf('high-pass', { radius: 10 }) as number).toBeGreaterThanOrEqual(
      Math.floor((Math.ceil(10 * 6.5) - 1) / 2),
    );
    expect(padOf('glow', { radius: 8 }) as number).toBeGreaterThanOrEqual(
      Math.floor((Math.ceil(8 * 6.5) - 1) / 2),
    );
    expect(padOf('glow', { radius: 8 }) as number).toBeLessThanOrEqual(padOf('glow', { radius: 30 }) as number);
  });

  it('displacement-bounded distorts use their amplitude/amount params', () => {
    expect(padOf('ripple', { amplitude: 10 })).toBe(11);
    expect(padOf('waves', { amplitude: 25.5 })).toBe(27);
    expect(padOf('chromatic-aberration', { amount: 6 })).toBe(7);
    expect(padOf('scanlines', { rgbOffset: 1.5 })).toBe(3);
    expect(padOf('spread', { amountX: 12, amountY: 3 })).toBe(13);
    expect(padOf('emboss', { depth: 10 })).toBe(11);
    expect(padOf('pixelize', { sizeX: 32, sizeY: 8 })).toBe(33);
    expect(padOf('box-blur', { radiusX: 7, radiusY: 12 })).toBe(13);
  });
});

describe('effect stack helpers', () => {
  it('sums enabled pads and skips disabled nodes', () => {
    const blur = node('gaussian-blur', { stdDevX: 2, stdDevY: 2 });
    const disabledSpread = { ...node('spread', { amountX: 50, amountY: 50 }), enabled: false };
    const curves = node('curves');
    const total = effectStackSpatialPadPx([blur, disabledSpread, curves], LAYER_SIZE);
    expect(total).toBe(opSpatialPadPx(blur, LAYER_SIZE));
  });

  it('is null when any enabled node is unbounded', () => {
    expect(effectStackSpatialPadPx([node('curves'), node('polar-coords')], LAYER_SIZE)).toBeNull();
  });

  it('ignores a disabled unbounded node', () => {
    const disabled = { ...node('polar-coords'), enabled: false };
    expect(effectStackSpatialPadPx([disabled], LAYER_SIZE)).toBe(0);
  });

  it('is 0 for an empty stack', () => {
    expect(effectStackSpatialPadPx([], LAYER_SIZE)).toBe(0);
  });

  it('rejects unknown forward-compat op types', () => {
    const unknown = { ...node('curves'), type: 'not-a-real-op' as AdjustmentOpType };
    expect(effectStackSpatialPadPx([unknown], LAYER_SIZE)).toBeNull();
    expect(effectStackIsPointwise([unknown])).toBe(false);
  });

  it('effectStackIsPointwise accepts pointwise + disabled spatial, rejects enabled spatial', () => {
    const disabledBlur = { ...node('gaussian-blur'), enabled: false };
    expect(effectStackIsPointwise([node('curves'), node('vignette'), disabledBlur])).toBe(true);
    expect(effectStackIsPointwise([node('curves'), node('gaussian-blur')])).toBe(false);
    expect(effectStackIsPointwise([])).toBe(true);
  });
});
