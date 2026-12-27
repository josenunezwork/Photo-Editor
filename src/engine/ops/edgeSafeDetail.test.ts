import { describe, expect, it, vi } from 'vitest';
import { parseEffects } from '@/lib/project/gimpshop';
import { createAdjustmentLayer } from '@/model/Layer';
import { createDocument } from '@/model/Document';
import { resetEffectParamsValue } from '@/state/effectStateHelpers';
import { areaLevels, areaLuminanceAt } from './areaLevels';
import { areaGrid } from './areaLightness';
import { EDGE_SAFE_MARGIN_CAP, edgeSafeDetailLinear, linearLightness, linearToOklab, sharpenCalmFloor } from './edgeSafeDetail';
import { OP_PRESETS, instantiateOpPresetNodes, isSupportedOpPresetNode } from './presets';
import { programsForNode } from './programPreparation';
import {
  CALM_FLATS_PARAM,
  createAdjustmentNode,
  createNewAdjustmentNode,
  EDGE_SAFE_DETAIL_PARAM,
  usesCalmFlats,
  usesEdgeSafeDetail,
  getOpDefinition,
  defaultGradientRamp,
  isGradientRamp,
  defaultCurveMap,
  defaultLevelsMap,
  LENS_CORRECTION_TOP_Y_PARAM,
  LENS_FLARE_TOP_Y_PARAM,
  SMOOTH_BLUR_TAPS_PARAM,
} from './registry';
import { isNeutralShadowsHighlights, shadowsHighlightsRadius } from './shadowsHighlights';
import { effectStackIsPointwise, opSpatialPadPx } from './opSpatialClass';
import { sampleGradientStops } from '@/tools/paint/gradient';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { AdjustmentNode, CurveControlPoint } from '@/model/AdjustmentNode';
import {
  bakeCurve,
  booleanParam,
  buildCurveLut,
  colorParam,
  cubic,
  desaturateMode,
  floatArrayParam,
  gaussianHalf,
  levelsParam,
  numberParam,
  normalizedPoints,
  orientationCode,
  stringParam,
  tuple3Param,
} from './curveMath';
import type { UniformValue } from '@/engine/gl/program';
import { OpExecutor } from './executor';

describe('which Sharpen and Clarity nodes use the edge-safe rule', () => {
  it('nodes a person adds now carry it; Unsharp Mask and every other op do not', () => {
    expect(createNewAdjustmentNode('sharpen').params[EDGE_SAFE_DETAIL_PARAM]).toBe(1);
    expect(createNewAdjustmentNode('sharpen').params[CALM_FLATS_PARAM]).toBe(1);
    expect(createNewAdjustmentNode('clarity').params[EDGE_SAFE_DETAIL_PARAM]).toBe(1);
    expect(createNewAdjustmentNode('clarity').params).not.toHaveProperty(CALM_FLATS_PARAM);
    expect(createNewAdjustmentNode('unsharp-mask').params).not.toHaveProperty(EDGE_SAFE_DETAIL_PARAM);
    expect(createNewAdjustmentNode('levels').params).not.toHaveProperty(EDGE_SAFE_DETAIL_PARAM);
  });

  it('the rebuild factory used by Looks, recipes, methods and engine programs never adds it', () => {
    expect(createAdjustmentNode('sharpen').params).not.toHaveProperty(EDGE_SAFE_DETAIL_PARAM);
    expect(createAdjustmentNode('sharpen').params).not.toHaveProperty(CALM_FLATS_PARAM);
    expect(createAdjustmentNode('clarity').params).not.toHaveProperty(EDGE_SAFE_DETAIL_PARAM);
  });

  it('built-in Looks instantiate exactly as before: no node gains the parameter', () => {
    const nodes = OP_PRESETS.flatMap(preset => instantiateOpPresetNodes(preset, 'k'));
    expect(nodes.some(node => node.type === 'clarity')).toBe(true);
    expect(nodes.filter(node => EDGE_SAFE_DETAIL_PARAM in node.params || CALM_FLATS_PARAM in node.params)).toEqual([]);
  });

  it('a saved project keeps what each node held: old nodes stay old, new nodes stay new', () => {
    const old = { id: 'a', type: 'sharpen', params: { stdDev: 0.75, scale: 0.6, threshold: 0 }, enabled: true, opacity: 1 };
    const fresh = { id: 'b', type: 'clarity', params: { amount: 0.3, radius: 40, edgeSafe: 1 }, enabled: true, opacity: 1 };
    const edgeOnly = { id: 'c', type: 'sharpen', params: { stdDev: 0.75, scale: 0.6, threshold: 0, edgeSafe: 1 }, enabled: true, opacity: 1 };
    const calm = { id: 'd', type: 'sharpen', params: { stdDev: 0.75, scale: 0.6, threshold: 0, edgeSafe: 1, calmFlats: 1 }, enabled: true, opacity: 1 };
    const [loadedOld, loadedFresh, loadedEdgeOnly, loadedCalm] = parseEffects(JSON.parse(JSON.stringify([old, fresh, edgeOnly, calm])));
    expect(loadedOld!.params).toEqual(old.params);
    expect(usesEdgeSafeDetail(loadedOld!.type, loadedOld!.params)).toBe(false);
    expect(usesEdgeSafeDetail(loadedFresh!.type, loadedFresh!.params)).toBe(true);
    expect(usesEdgeSafeDetail(loadedEdgeOnly!.type, loadedEdgeOnly!.params)).toBe(true);
    expect(usesCalmFlats(loadedEdgeOnly!.params)).toBe(false);
    expect(usesCalmFlats(loadedCalm!.params)).toBe(true);
    expect(usesEdgeSafeDetail('sharpen', { calmFlats: 1 })).toBe(true);
    expect(usesEdgeSafeDetail('clarity', { calmFlats: 1 })).toBe(false);
    expect(usesCalmFlats({ calmFlats: 2 })).toBe(false);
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
  const oklab = (rgb: readonly number[]) => { const out = [0, 0, 0]; linearToOklab(rgb[0]!, rgb[1]!, rgb[2]!, out); return out; };

  it('moves lightness only: Oklab a and b of a coloured pixel stay', () => {
    const out = [0, 0, 0];
    const l = linearLightness(0.4, 0.1, 0.25);
    edgeSafeDetailLinear(0.4, 0.1, 0.25, l - 0.03, l - 0.05, l + 0.05, 1, 0, false, out);
    const [l0, a0, b0] = oklab([0.4, 0.1, 0.25]);
    const [l1, a1, b1] = oklab(out);
    expect(l1!).toBeGreaterThan(l0! + 0.02);
    expect(a1!).toBeCloseTo(a0!, 6);
    expect(b1!).toBeCloseTo(b0!, 6);
  });

  it('Sharpen may pass its neighbours by a few L* (20 % of their range + 0.015, at most 0.04), no more', () => {
    const out = [0, 0, 0];
    const l = linearLightness(0.5, 0.5, 0.5);
    edgeSafeDetailLinear(0.5, 0.5, 0.5, l - 0.3, l - 0.02, l + 0.02, 3, 0, false, out);
    expect(linearLightness(out[0]!, out[1]!, out[2]!)).toBeLessThanOrEqual(l + 0.02 + 0.2 * 0.04 + 0.015 + 1e-9);
    edgeSafeDetailLinear(0.5, 0.5, 0.5, l - 0.3, l - 0.3, l + 0.3, 3, 0, false, out);
    expect(linearLightness(out[0]!, out[1]!, out[2]!)).toBeLessThanOrEqual(l + 0.3 + EDGE_SAFE_MARGIN_CAP + 1e-9);
  });

  it('leaves detail below the noise floor nearly alone', () => {
    const out = [0, 0, 0];
    const l = linearLightness(0.5, 0.5, 0.5);
    edgeSafeDetailLinear(0.5, 0.5, 0.5, l - 0.002, l - 0.01, l + 0.01, 1, 0, false, out);
    expect(Math.abs(linearLightness(out[0]!, out[1]!, out[2]!) - l)).toBeLessThan(0.0005);
  });

  it('calmFlats leaves flat spread untouched, keeps strong edges equal to calm=0, and caps with radius', () => {
    expect(sharpenCalmFloor(0)).toBe(0);
    expect(sharpenCalmFloor(1)).toBeCloseTo(0.016, 6);
    expect(sharpenCalmFloor(3)).toBe(0.03);
    const l = linearLightness(0.4, 0.3, 0.25);
    const calm = sharpenCalmFloor(1.5);
    const flat = [0, 0, 0], edge = [0, 0, 0], edgeZero = [0, 0, 0];
    edgeSafeDetailLinear(0.4, 0.3, 0.25, l - 0.02, l - 0.01, l + 0.01, 1.5, 0, false, flat, calm);
    expect(flat).toEqual([0.4, 0.3, 0.25]);
    edgeSafeDetailLinear(0.4, 0.3, 0.25, l - 0.04, l - 0.05, l + 0.05, 1.5, 0, false, edge, calm);
    edgeSafeDetailLinear(0.4, 0.3, 0.25, l - 0.04, l - 0.05, l + 0.05, 1.5, 0, false, edgeZero);
    expect(edge).toEqual(edgeZero);
  });

  it('Clarity keeps a flat pixel flat even when the base is far away (no glow or dark band beside an edge)', () => {
    const out = [0, 0, 0];
    const l = linearLightness(0.3, 0.3, 0.3);
    edgeSafeDetailLinear(0.3, 0.3, 0.3, l - 0.2, l, l, 1, 0, true, out);
    expect(Math.abs(linearLightness(out[0]!, out[1]!, out[2]!) - l)).toBeLessThanOrEqual(0.004 + 1e-9);
  });

  it('negative Clarity smooths towards the base and never inverts the detail', () => {
    const out = [0, 0, 0];
    const l = linearLightness(0.2, 0.2, 0.2);
    edgeSafeDetailLinear(0.2, 0.2, 0.2, l - 0.03, l - 0.05, l + 0.05, -1, 0, true, out);
    const now = linearLightness(out[0]!, out[1]!, out[2]!);
    expect(now).toBeLessThan(l);
    expect(now).toBeGreaterThanOrEqual(l - 0.03 - 1e-9);
  });

  it('rolls shadows and highlights off: dark print never reaches black, a bright pixel never clips', () => {
    const out = [0, 0, 0];
    const dark = linearLightness(0.01, 0.01, 0.012);
    edgeSafeDetailLinear(0.01, 0.01, 0.012, dark + 0.3, 0, dark + 0.3, 5, 0, true, out);
    expect(linearLightness(out[0]!, out[1]!, out[2]!)).toBeGreaterThan(dark * 0.35);
    const bright = linearLightness(0.9, 0.9, 0.9);
    edgeSafeDetailLinear(0.9, 0.9, 0.9, bright - 0.3, bright - 0.3, 1, 5, 0, true, out);
    expect(Math.max(...out)).toBeLessThan(1);
  });

  it('a pixel pushed past white steps back towards itself: in range, same hue order, still brighter', () => {
    const out = [0, 0, 0];
    edgeSafeDetailLinear(0.95, 0.6, 0.2, 0.5, 0.5, 1, 4, 0, false, out);
    expect(Math.max(...out)).toBeLessThanOrEqual(1 + 1e-9);
    expect(Math.min(...out)).toBeGreaterThanOrEqual(-1e-9);
    expect(out[0]!).toBeGreaterThanOrEqual(out[1]!);
    expect(out[1]!).toBeGreaterThanOrEqual(out[2]!);
    expect(linearLightness(out[0]!, out[1]!, out[2]!)).toBeGreaterThan(linearLightness(0.95, 0.6, 0.2));
  });
});

describe('shadowsHighlights', () => {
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

    it('judges a dark wall beside a bright window by the wall, alike at half size and in a part of the photo', () => {
      const area = (width: number, height: number, x: number, y: number, left = 0) => {
        const light = (px: number, py: number) => (px >= width / 3 && px < width * 2 / 3 && py >= height / 3 && py < height * 2 / 3 ? 0.9 : 0.03);
        const grid = areaGrid(height * 0.05, width - left, height, { x: left, y: 0, fullWidth: width, fullHeight: height })!;
        const levels = areaLevels(grid, width - left, height, (row, luminance, coverage) => {
          coverage.fill(1);
          for (let i = 0; i < luminance.length; i += 1) luminance[i] = light(left + i, row);
        });
        return areaLuminanceAt(levels, x - left, y, light(x, y));
      };
      // 12 px beside the window at a radius of 20 px, where a plain blur reads 0.26.
      const wall = area(600, 400, 412, 200);
      expect(wall).toBeLessThan(0.04);
      expect(area(300, 200, 206, 100)).toBeCloseTo(wall, 3);
      expect(area(600, 400, 412, 200, 250)).toBeCloseTo(wall, 6);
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
});

describe('gradientRamp', () => {
  describe('Gradient Map ramp parameters', () => {
    it('creates a serializable multi-stop ramp by default', () => {
      const node = createAdjustmentNode('gradient-map');
      expect(node.params.gradient).toEqual(defaultGradientRamp());
      expect(isGradientRamp(node.params.gradient)).toBe(true);
      expect(getOpDefinition('gradient-map').params.map((spec) => spec.kind)).toEqual(['gradient']);
    });

    it('preserves an intermediate stop in the shared perceptual interpolation', () => {
      const color = sampleGradientStops([
        { id: 'black', offset: 0, color: '#000000', opacity: 1 },
        { id: 'green', offset: 0.5, color: '#00ff00', opacity: 1 },
        { id: 'white', offset: 1, color: '#ffffff', opacity: 1 },
      ], 0.5, 'perceptual');
      expect(color).toEqual({ r: 0, g: 1, b: 0, a: 1 });
    });

    it('round-trips ramp samples through the encoded 1D texture boundary exactly once', () => {
      const samples = [0, 0.5, 1].map((ratio) => sampleGradientStops([
        { id: 'black', offset: 0, color: '#000000', opacity: 1 },
        { id: 'gray', offset: 0.5, color: '#808080', opacity: 1 },
        { id: 'white', offset: 1, color: '#ffffff', opacity: 1 },
      ], ratio, 'perceptual').r);
      expect(samples[0]).toBe(0);
      expect(samples[2]).toBe(1);
      for (const sample of samples) expect(srgbToLinearChannel(linearToSrgbChannel(sample))).toBeCloseTo(sample, 6);
    });

    it('uses the same linear-light contract at endpoints and interior stops', () => {
      const stops = [
        { id: 'black', offset: 0, color: '#000000', opacity: 1 },
        { id: 'gray', offset: 0.5, color: '#808080', opacity: 1 },
        { id: 'white', offset: 1, color: '#ffffff', opacity: 1 },
      ];
      const expectedGray = srgbToLinearChannel(128 / 255);
      expect(sampleGradientStops(stops, 0, 'perceptual').r).toBe(0);
      expect(sampleGradientStops(stops, 0.5, 'perceptual').r).toBeCloseTo(expectedGray, 6);
      expect(sampleGradientStops(stops, 1, 'perceptual').r).toBe(1);
    });

    it('rejects malformed and unbounded ramps', () => {
      expect(isGradientRamp({ stops: [{ id: 'one', color: '#000000', offset: 0, opacity: 1 }] } as never)).toBe(false);
      expect(isGradientRamp({ stops: Array.from({ length: 33 }, (_, index) => ({ id: String(index), color: '#000000', offset: 0, opacity: 1 })) } as never)).toBe(false);
      expect(isGradientRamp({ stops: [{ id: 'same', color: '#000000', offset: 0, opacity: 1 }, { id: 'same', color: '#ffffff', offset: 1, opacity: 1 }] } as never)).toBe(false);
      expect(isGradientRamp({ stops: [{ id: '', color: 'red', offset: -1, opacity: 2 }, { id: 'second', color: '#ffffff', offset: 1, opacity: 1 }] } as never)).toBe(false);
      expect(isGradientRamp({ stops: [{ id: 'later', color: '#ffffff', offset: 1, opacity: 1 }, { id: 'earlier', color: '#000000', offset: 0, opacity: 1 }] } as never)).toBe(false);
    });
  });
});

describe('curveMath', () => {
  function makeNode(params: AdjustmentNode['params']): AdjustmentNode {
    return { id: 'n', type: 'curves', params, enabled: true };
  }

  const identityLine: CurveControlPoint[] = [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ];

  describe('bakeCurve', () => {
    it('preserves supplied point identities while sorting a curve', () => {
      expect(normalizedPoints([
        { id: 'high', x: 1, y: 1 },
        { id: 'mid', x: 0.5, y: 0.4 },
        { id: 'low', x: 0, y: 0 },
      ]).map((point) => point.id)).toEqual(['low', 'mid', 'high']);
    });

    it('allocates collision-free stable ids for legacy and duplicate point ids', () => {
      const ids = normalizedPoints([
        { id: 'curve-point-0', x: 0, y: 0 },
        { x: 0.2, y: 0.2 },
        { id: 'curve-point-0', x: 0.4, y: 0.4 },
        { id: 'curve-endpoint-high', x: 0.8, y: 0.8 },
      ]).map((point) => point.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toContain('curve-point-0');
      expect(ids).toContain('curve-point-0-1');
    });

    it('preserves every id at equal x with deterministic strict separation and safe endpoints', () => {
      const normalized = normalizedPoints([
        { id: 'low', x: 0, y: 0 },
        { id: 'selected', x: 0.5, y: 0.4 },
        { id: 'neighbour', x: 0.5, y: 0.6 },
        { id: 'high', x: 1, y: 1 },
      ]);
      expect(normalized.map((point) => point.id)).toEqual(['low', 'selected', 'neighbour', 'high']);
      expect(new Set(normalized.map((point) => point.id)).size).toBe(4);
      expect(normalized.every((point, index) => index === 0 || point.x > normalized[index - 1]!.x)).toBe(true);
      expect(normalized[0]!.x).toBe(0);
      expect(normalized[normalized.length - 1]!.x).toBe(1);
    });

    it.each([
      ['low boundary', 0],
      ['high boundary', 1],
    ])('keeps every id strictly ordered when points collide at the %s', (_label, boundary) => {
      const normalized = normalizedPoints([
        { id: 'low', x: 0, y: 0 },
        { id: 'selected', x: boundary, y: 0.4 },
        { id: 'neighbour', x: boundary, y: 0.6 },
        { id: 'high', x: 1, y: 1 },
      ]);
      expect(normalized.map((point) => point.id)).toEqual(['low', 'selected', 'neighbour', 'high']);
      expect(normalized.every((point, index) => index === 0 || point.x > normalized[index - 1]!.x)).toBe(true);
      expect(normalized[0]!.x).toBe(0);
      expect(normalized[normalized.length - 1]!.x).toBe(1);
    });

    it('maps an identity control line to an identity LUT', () => {
      const lut = bakeCurve(identityLine);

      expect(lut).toHaveLength(256);
      for (let index = 0; index < 256; index += 1) {
        expect(lut[index]).toBeCloseTo(index / 255, 5);
      }
    });

    it('lifts the midtones when a midpoint control point is bumped up', () => {
      const lut = bakeCurve([
        { x: 0, y: 0 },
        { x: 0.5, y: 0.7 },
        { x: 1, y: 1 },
      ]);

      // Endpoints are pinned; the interior sample sits above the identity value.
      expect(lut[0]).toBeCloseTo(0, 5);
      expect(lut[255]).toBeCloseTo(1, 5);
      expect(lut[128]!).toBeGreaterThan(128 / 255);
      // Every sample stays clamped to the unit range.
      for (const sample of lut) {
        expect(sample).toBeGreaterThanOrEqual(0);
        expect(sample).toBeLessThanOrEqual(1);
      }
    });

    it.each([
      { name: 'Lighten', middle: [{ x: 0.5, y: 0.65 }], samples: [[24, 35], [198, 222]] },
      { name: 'Darken', middle: [{ x: 0.5, y: 0.35 }], samples: [[24, 13], [195, 169]] },
      { name: 'Contrast', middle: [{ x: 0.25, y: 0.18 }, { x: 0.75, y: 0.82 }], samples: [[10, 5], [245, 250]] },
    ] as const)('matches GIMP’s 8-bit $name end segments within one code value', ({ middle, samples }) => {
      // Reference samples from GIMP's gimp_curve_calculate and gimp_curve_plot.
      const lut = bakeCurve([{ x: 0, y: 0 }, ...middle, { x: 1, y: 1 }]);

      for (const [input, expected] of samples) {
        expect(Math.abs(Math.round(lut[input]! * 255) - expected), `input ${input}`).toBeLessThanOrEqual(1);
      }
    });

    it('clamps and reorders unsorted / out-of-range control points', () => {
      const lut = bakeCurve([
        { x: 1, y: 1 },
        { x: 0, y: 0 },
        { x: 2, y: 5 },
        { x: -1, y: -1 },
      ]);

      expect(lut[0]).toBeCloseTo(0, 5);
      expect(lut[255]).toBeCloseTo(1, 5);
    });

    it('falls back to a flat zero curve when given no finite points', () => {
      // Filtering drops the non-finite point, then the domain endpoints are
      // synthesized at y=0, yielding a flat 0 -> 0 line.
      const lut = bakeCurve([{ x: Number.NaN, y: Number.NaN }]);

      for (let index = 0; index < 256; index += 1) {
        expect(lut[index]).toBeCloseTo(0, 5);
      }
    });
  });

  describe('buildCurveLut', () => {
    it('produces an identity value/RGB LUT for the default curve map', () => {
      const data = buildCurveLut(defaultCurveMap());

      expect(data).toHaveLength(256 * 2 * 4);
      for (let index = 0; index < 256; index += 1) {
        const row0 = index * 4;
        const expected = index / 255;
        expect(data[row0]).toBeCloseTo(expected, 5); // value
        expect(data[row0 + 1]).toBeCloseTo(expected, 5); // red
        expect(data[row0 + 2]).toBeCloseTo(expected, 5); // green
        expect(data[row0 + 3]).toBeCloseTo(expected, 5); // blue

        const row1 = 256 * 4 + index * 4;
        expect(data[row1]).toBeCloseTo(expected, 5); // alpha
        expect(data[row1 + 1]).toBe(0);
        expect(data[row1 + 2]).toBe(0);
        expect(data[row1 + 3]).toBe(1);
      }
    });
  });

  describe('cubic', () => {
    it('matches the standard cubic Bezier basis at the endpoints and thirds', () => {
      // y = y0(1-t)^3 + 3 y1 (1-t)^2 t + 3 y2 (1-t) t^2 + y3 t^3 (GIMP_ALGORITHMS.md 2.1)
      expect(cubic(0.1, 0.4, 0.6, 0.9, 0)).toBeCloseTo(0.1, 10);
      expect(cubic(0.1, 0.4, 0.6, 0.9, 1)).toBeCloseTo(0.9, 10);
      // A collinear control set reproduces the straight line at any t.
      expect(cubic(0, 0.25, 0.5, 0.75, 1 / 3)).toBeCloseTo(0.25, 10);
      expect(cubic(0, 0.25, 0.5, 0.75, 2 / 3)).toBeCloseTo(0.5, 10);
    });
  });

  describe('colorParam', () => {
    it('parses a 6-digit hex string with or without a leading hash', () => {
      expect(colorParam(makeNode({ c: '#ff8000' }), 'c', '#000000')).toEqual([1, 128 / 255, 0]);
      expect(colorParam(makeNode({ c: '00ff00' }), 'c', '#000000')).toEqual([0, 1, 0]);
    });

    it('parses the fallback when the param is missing or not a string', () => {
      expect(colorParam(makeNode({}), 'c', '#0000ff')).toEqual([0, 0, 1]);
      expect(colorParam(makeNode({ c: 42 }), 'c', '#ffffff')).toEqual([1, 1, 1]);
    });

    it('returns black for an invalid hex value', () => {
      expect(colorParam(makeNode({ c: 'nothex' }), 'c', 'alsobad')).toEqual([0, 0, 0]);
      expect(colorParam(makeNode({ c: '#fff' }), 'c', '#fff')).toEqual([0, 0, 0]);
    });
  });

  describe('numberParam', () => {
    it('returns finite numeric params and falls back otherwise', () => {
      expect(numberParam(makeNode({ v: 3.5 }), 'v', 1)).toBe(3.5);
      expect(numberParam(makeNode({}), 'v', 1)).toBe(1);
      expect(numberParam(makeNode({ v: 'x' }), 'v', 1)).toBe(1);
      expect(numberParam(makeNode({ v: Number.POSITIVE_INFINITY }), 'v', 1)).toBe(1);
    });
  });

  describe('stringParam', () => {
    it('returns string params and falls back otherwise', () => {
      expect(stringParam(makeNode({ s: 'zoom' }), 's', 'spin')).toBe('zoom');
      expect(stringParam(makeNode({}), 's', 'spin')).toBe('spin');
      expect(stringParam(makeNode({ s: 7 }), 's', 'spin')).toBe('spin');
    });
  });

  describe('booleanParam', () => {
    it('returns boolean params and falls back otherwise', () => {
      expect(booleanParam(makeNode({ b: false }), 'b', true)).toBe(false);
      expect(booleanParam(makeNode({}), 'b', true)).toBe(true);
      expect(booleanParam(makeNode({ b: 'true' }), 'b', true)).toBe(true);
    });
  });

  describe('floatArrayParam', () => {
    it('copies a numeric array into a fixed-length Float32Array', () => {
      const result = floatArrayParam(makeNode({ a: [1, 2, 3] }), 'a', 3);
      expect(Array.from(result)).toEqual([1, 2, 3]);
    });

    it('zero-fills missing, non-finite, and non-array params', () => {
      expect(Array.from(floatArrayParam(makeNode({}), 'a', 2))).toEqual([0, 0]);
      expect(Array.from(floatArrayParam(makeNode({ a: [1, Number.NaN, 3] }), 'a', 3))).toEqual([1, 0, 3]);
      // A non-numeric slot is zeroed at runtime (cast past the number[] param type).
      expect(Array.from(floatArrayParam(makeNode({ a: [1, 'x', 3] as unknown as number[] }), 'a', 3))).toEqual([1, 0, 3]);
      // Length truncates a longer source and pads a shorter one.
      expect(Array.from(floatArrayParam(makeNode({ a: [1, 2, 3, 4] }), 'a', 2))).toEqual([1, 2]);
      expect(Array.from(floatArrayParam(makeNode({ a: [5] }), 'a', 3))).toEqual([5, 0, 0]);
    });
  });

  describe('tuple3Param', () => {
    it('returns the first three numbers, zeroing non-numeric slots', () => {
      expect(tuple3Param(makeNode({ t: [1, 2, 3] }), 't')).toEqual([1, 2, 3]);
      expect(tuple3Param(makeNode({ t: [1, 'x', 3] as unknown as number[] }), 't')).toEqual([1, 0, 3]);
    });

    it('returns the zero tuple when the param is missing or not an array', () => {
      expect(tuple3Param(makeNode({}), 't')).toEqual([0, 0, 0]);
      expect(tuple3Param(makeNode({ t: 5 }), 't')).toEqual([0, 0, 0]);
    });
  });

  describe('orientationCode', () => {
    it('maps orientation strings to their numeric codes', () => {
      expect(orientationCode('vertical')).toBe(1);
      expect(orientationCode('both')).toBe(2);
      expect(orientationCode('horizontal')).toBe(0);
      expect(orientationCode('anything-else')).toBe(0);
    });
  });

  describe('desaturateMode', () => {
    it('maps desaturate mode names to their numeric codes', () => {
      expect(desaturateMode('luma')).toBe(1);
      expect(desaturateMode('lightness')).toBe(2);
      expect(desaturateMode('average')).toBe(3);
      expect(desaturateMode('value')).toBe(4);
      expect(desaturateMode(undefined)).toBe(0);
      expect(desaturateMode('other')).toBe(0);
    });
  });

  describe('levelsParam', () => {
    it('returns a valid levels map unchanged and defaults otherwise', () => {
      const map = defaultLevelsMap();
      expect(levelsParam(map)).toBe(map);
      expect(levelsParam(undefined)).toEqual(defaultLevelsMap());
      expect(levelsParam(5)).toEqual(defaultLevelsMap());
    });
  });

  describe('gaussianHalf', () => {
    it('returns 0 for negligible sigma', () => {
      expect(gaussianHalf(0)).toBe(0);
      expect(gaussianHalf(1e-7)).toBe(0);
    });

    it('grows the half-width with sigma and caps at 160', () => {
      // half = floor((clen - 1) / 2) where clen = ceil(sigma*6.5) rounded up to odd.
      expect(gaussianHalf(1)).toBe(3);
      expect(gaussianHalf(1.5)).toBe(5);
      expect(gaussianHalf(1000)).toBe(160);
      // Monotonic non-decreasing over a sweep.
      let prev = -1;
      for (let sigma = 0.1; sigma <= 60; sigma += 0.1) {
        const half = gaussianHalf(sigma);
        expect(half).toBeGreaterThanOrEqual(prev);
        prev = half;
      }
    });
  });
});

describe('executor.centerCoordinates', () => {
  const windowFrame = { glOriginX: 20, glOriginY: 10, fullWidth: 160, fullHeight: 120 };

  function renderUniforms(
    type: AdjustmentNode['type'],
    params: AdjustmentNode['params'],
    frame: Parameters<OpExecutor['setDocumentCoordFrame']>[0] = null,
  ) {
    const width = 80;
    const height = 60;
    const texture = { bind: vi.fn(), width, height };
    const framebuffer = { bind: vi.fn(), texture };
    const setUniform = vi.fn<(name: string, value: UniformValue) => void>();
    const program = vi.fn(() => ({ use: vi.fn(), setUniform }));
    const drawFullscreen = vi.fn();
    const executor = Object.assign(Object.create(OpExecutor.prototype) as object, {
      pool: { acquire: () => framebuffer, release: vi.fn() },
      program,
      quad: { drawFullscreen },
      applyGaussianBlur: () => framebuffer,
    }) as unknown as OpExecutor;

    const node = createAdjustmentNode(type);
    executor.setDocumentCoordFrame(frame);
    executor.applyEffects(texture as unknown as Parameters<OpExecutor['applyEffects']>[0], [
      { ...node, params: { ...node.params, ...params } },
    ], width, height);

    expect(program).toHaveBeenCalledExactlyOnceWith(type, expect.any(String));
    expect(drawFullscreen).toHaveBeenCalledTimes(1);
    return setUniform;
  }

  describe('effect centers in the bottom-up WebGL frame', () => {
    it.each(['spin', 'zoom'])('places Radial Blur (%s) at a top-based center', (mode) => {
      const uniform = renderUniforms('radial-blur', { mode, centerX: 0.375, centerY: 0.25 });
      expect(uniform).toHaveBeenCalledWith('uCenter', [0.375, 0.75]);
      expect(uniform).toHaveBeenCalledWith('uMode', { kind: 'int', value: mode === 'zoom' ? 1 : 0 });
    });

    it('places Waves at a top-based center', () => {
      const uniform = renderUniforms('waves', { centerX: 0.375, centerY: 0.25 });
      expect(uniform).toHaveBeenCalledWith('uCenter', [0.375, 0.75]);
    });

    it('keeps Waves centered on the same document pixel in a windowed preview', () => {
      const uniform = renderUniforms('waves', { centerX: 0.375, centerY: 0.25 }, windowFrame);
      // The document-space GL center is (60, 90). The 80 × 60 window starts at (20, 10).
      expect(uniform).toHaveBeenCalledWith('uCenter', [0.5, 80 / 60]);
    });

    it('places a horizontal Tilt-Shift band from the top of the whole document', () => {
      const uniform = renderUniforms('tilt-shift', { center: 0.25 }, windowFrame);
      expect(uniform).toHaveBeenCalledWith('uCenter', 0.75);
      expect(uniform).toHaveBeenCalledWith('uGlOrigin', [20, 10]);
      expect(uniform).toHaveBeenCalledWith('uDocSize', [160, 120]);
    });

    it('places a vertical Tilt-Shift band from the left', () => {
      const uniform = renderUniforms('tilt-shift', { center: 0.25, orientation: 'vertical' });
      expect(uniform).toHaveBeenCalledWith('uCenter', 0.25);
      expect(uniform).toHaveBeenCalledWith('uOrient', { kind: 'int', value: 1 });
    });

    it('preserves the top-based Vignette center', () => {
      const uniform = renderUniforms('vignette', { centerX: 0.375, centerY: 0.25 }, windowFrame);
      expect(uniform).toHaveBeenCalledWith('uCenter', [0.375, 0.75]);
      expect(uniform).toHaveBeenCalledWith('uDocSize', [160, 120]);
    });

    it.each([
      ['radial-blur', [0.5, 0.5]],
      ['waves', [0.5, 0.5]],
      ['tilt-shift', 0.5],
    ] as const)('preserves the default midpoint for %s', (type, center) => {
      expect(renderUniforms(type, {})).toHaveBeenCalledWith('uCenter', center);
    });
  });

  describe('Lens Flare position', () => {
    it('reads Position Y from the top on nodes made now, like the position pad and the other positional effects', () => {
      const fresh = createNewAdjustmentNode('lens-flare').params;
      expect(fresh[LENS_FLARE_TOP_Y_PARAM]).toBe(1);
      expect(renderUniforms('lens-flare', { ...fresh, posX: 0.76, posY: 0.24 })).toHaveBeenCalledWith('uPos', [0.76, 0.76]);
      expect(renderUniforms('lens-flare', fresh)).toHaveBeenCalledWith('uPos', [0.7, 0.7]);
      expect(renderUniforms('lens-flare', { ...fresh, posX: 0.5, posY: 0.5 })).toHaveBeenCalledWith('uPos', [0.5, 0.5]);
      expect(renderUniforms('lens-flare', { ...fresh, posY: 0 })).toHaveBeenCalledWith('uPos', [0.7, 1]);
    });

    it('places the built-in Cinematic Flare Look in the upper sky', () => {
      const preset = OP_PRESETS.find(entry => entry.id === 'cinematic-flare')!;
      const flare = instantiateOpPresetNodes(preset, 'k').find(node => node.type === 'lens-flare')!;
      expect(renderUniforms('lens-flare', flare.params)).toHaveBeenCalledWith('uPos', [0.76, 0.76]);
    });

    it('keeps stored flares without the setting where they were drawn (bottom-based Y)', () => {
      expect(renderUniforms('lens-flare', { posX: 0.76, posY: 0.24 })).toHaveBeenCalledWith('uPos', [0.76, 0.24]);
      expect(renderUniforms('lens-flare', {})).toHaveBeenCalledWith('uPos', [0.7, 0.3]);
      expect(renderUniforms('lens-flare', { posY: 0.24, [LENS_FLARE_TOP_Y_PARAM]: 2 })).toHaveBeenCalledWith('uPos', [0.7, 0.24]);
    });
  });

  describe('Lens Correction Y Shift', () => {
    it('moves the optical centre down for a positive Y Shift on nodes made now (GL Y is bottom-up)', () => {
      const fresh = createNewAdjustmentNode('lens-correction').params;
      expect(fresh[LENS_CORRECTION_TOP_Y_PARAM]).toBe(1);
      expect(renderUniforms('lens-correction', { ...fresh, yShift: 40 })).toHaveBeenCalledWith('uYShift', -40);
      expect(renderUniforms('lens-correction', { ...fresh, yShift: -25 })).toHaveBeenCalledWith('uYShift', 25);
      expect(renderUniforms('lens-correction', { ...fresh, xShift: 30 })).toHaveBeenCalledWith('uXShift', 30);
    });

    it('keeps stored corrections without the setting where they were drawn', () => {
      expect(renderUniforms('lens-correction', { yShift: 40 })).toHaveBeenCalledWith('uYShift', 40);
      expect(renderUniforms('lens-correction', { yShift: 40, [LENS_CORRECTION_TOP_Y_PARAM]: 2 })).toHaveBeenCalledWith('uYShift', 40);
    });
  });

  describe('Radial Blur smooth taps', () => {
    /** Runs one Radial Blur node on a mocked executor and returns the per-pass uniforms and the filter calls. */
    function radialPasses(params: AdjustmentNode['params'], width: number, height: number) {
      const filters: string[] = [];
      const released = vi.fn();
      const framebuffer = () => {
        const texture = { bind: vi.fn(), width, height, setFilter: (f: number) => filters.push(f === 0x2601 ? 'LINEAR' : 'NEAREST') };
        return { bind: vi.fn(), texture };
      };
      const passes: Array<Record<string, UniformValue>> = [];
      let current: Record<string, UniformValue> = {};
      const program = { use: () => { current = {}; passes.push(current); }, setUniform: (name: string, value: UniformValue) => { current[name] = value; } };
      const executor = Object.assign(Object.create(OpExecutor.prototype) as object, {
        gl: { LINEAR: 0x2601, NEAREST: 0x2600 },
        pool: { acquire: framebuffer, release: released },
        program: () => program,
        quad: { drawFullscreen: vi.fn() },
      }) as unknown as OpExecutor;
      const node = createAdjustmentNode('radial-blur');
      const source = framebuffer().texture as unknown as Parameters<OpExecutor['applyEffects']>[0];
      executor.applyEffects(source, [{ ...node, params: { ...node.params, ...params } }], width, height);
      return { passes, filters, released };
    }

    it('makes new nodes carry the setting, and keeps the older single 24-tap pass for nodes without it', () => {
      expect(createNewAdjustmentNode('radial-blur').params[SMOOTH_BLUR_TAPS_PARAM]).toBe(1);
      const { passes, filters } = radialPasses({ amount: 100 }, 4000, 3000);
      expect(passes).toHaveLength(1);
      expect(passes[0]!.uAmount).toBeCloseTo(0.6);
      expect(filters).toEqual([]);
    });

    it('runs one pass on small layers and three multiplying passes on a 4000 x 3000 photo, restoring NEAREST', () => {
      expect(radialPasses({ amount: 20, [SMOOTH_BLUR_TAPS_PARAM]: 1 }, 80, 60).passes).toHaveLength(1);
      const { passes, filters, released } = radialPasses({ amount: 100, mode: 'zoom', [SMOOTH_BLUR_TAPS_PARAM]: 1 }, 4000, 3000);
      expect(passes.map(pass => pass.uSmooth)).toEqual([{ kind: 'int', value: 1 }, { kind: 'int', value: 2 }, { kind: 'int', value: 2 }]);
      expect(passes.map(pass => pass.uLast)).toEqual([{ kind: 'int', value: 0 }, { kind: 'int', value: 0 }, { kind: 'int', value: 1 }]);
      // Spacings multiply by 12, so 12^3 evenly spaced taps cover the 0.6 sweep.
      const amounts = passes.map(pass => pass.uAmount as number);
      expect(amounts[0]! / 11 * 1728).toBeCloseTo(0.6);
      expect(amounts[1]! / amounts[0]!).toBeCloseTo(12);
      expect(amounts[2]! / amounts[1]!).toBeCloseTo(12);
      expect(filters).toEqual(['LINEAR', 'NEAREST', 'LINEAR', 'NEAREST']);
      expect(released).toHaveBeenCalledTimes(2);
    });

    it('counts the sweep at the corner farthest from an off-centre centre', () => {
      // 256 x 256, Amount 11 (0.066 rad): 12 px at half the diagonal, 24 px at the far corner from (0, 1).
      expect(radialPasses({ amount: 11, [SMOOTH_BLUR_TAPS_PARAM]: 1 }, 256, 256).passes).toHaveLength(1);
      expect(radialPasses({ amount: 11, centerX: 0, centerY: 1, [SMOOTH_BLUR_TAPS_PARAM]: 1 }, 256, 256).passes).toHaveLength(2);
    });
  });
});
