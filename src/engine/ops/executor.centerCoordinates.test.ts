import { describe, expect, it, vi } from 'vitest';

import type { UniformValue } from '@/engine/gl/program';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { OpExecutor } from './executor';
import { OP_PRESETS, instantiateOpPresetNodes } from './presets';
import { createAdjustmentNode, createNewAdjustmentNode, LENS_CORRECTION_TOP_Y_PARAM, LENS_FLARE_TOP_Y_PARAM } from './registry';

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
