import { describe, expect, it, vi } from 'vitest';

import type { UniformValue } from '@/engine/gl/program';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { OpExecutor } from './executor';
import { OP_PRESETS, instantiateOpPresetNodes } from './presets';
import { createAdjustmentNode, createNewAdjustmentNode, LENS_CORRECTION_TOP_Y_PARAM, LENS_FLARE_TOP_Y_PARAM, SMOOTH_BLUR_TAPS_PARAM } from './registry';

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
