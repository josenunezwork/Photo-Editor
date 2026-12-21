import { describe, expect, it, vi } from 'vitest';
import { OpExecutor } from '@/engine/ops/executor';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createAdjustmentNode, createNewAdjustmentNode, SMOOTH_RGB_SHIFT_PARAM, usesSmoothRgbShift } from '@/engine/ops/registry';

/**
 * Glitch and Scanlines smooth-shift selection, without a GPU: which nodes carry the setting and
 * which uniform the executor sends. The real WebGL2 pixels are in `stylizeAlpha.browser.test.ts`.
 */
describe('Glitch and Scanlines keep hidden RGB out of cut-out edges and shift smoothly', () => {
  it('only nodes made now carry the smooth-shift setting', () => {
    for (const op of ['glitch', 'scanlines'] as const) {
      expect(createNewAdjustmentNode(op).params[SMOOTH_RGB_SHIFT_PARAM]).toBe(1);
      expect(createAdjustmentNode(op).params).not.toHaveProperty(SMOOTH_RGB_SHIFT_PARAM);
      expect(usesSmoothRgbShift(op, { smoothShift: 1 })).toBe(true);
      expect(usesSmoothRgbShift(op, {})).toBe(false);
      expect(usesSmoothRgbShift(op, { smoothShift: 2 })).toBe(false);
    }
    expect(usesSmoothRgbShift('chromatic-aberration', { smoothShift: 1 })).toBe(false);
  });

  it('the executor selects the rule from the node: stored nodes draw with uSmoothShift 0', () => {
    const smoothShiftFor = (type: 'glitch' | 'scanlines', params: AdjustmentNode['params']) => {
      const texture = { bind: vi.fn(), width: 8, height: 8 };
      const framebuffer = { bind: vi.fn(), texture };
      const setUniform = vi.fn();
      const executor = Object.assign(Object.create(OpExecutor.prototype) as object, {
        pool: { acquire: () => framebuffer, release: vi.fn() },
        program: vi.fn(() => ({ use: vi.fn(), setUniform })),
        quad: { drawFullscreen: vi.fn() },
      }) as unknown as OpExecutor;
      executor.applyEffects(texture as never, [{ ...createAdjustmentNode(type), params }], 8, 8);
      const calls = setUniform.mock.calls.filter(([name]) => name === 'uSmoothShift');
      expect(calls).toHaveLength(1);
      return calls[0]![1];
    };
    for (const op of ['glitch', 'scanlines'] as const) {
      expect(smoothShiftFor(op, createNewAdjustmentNode(op).params)).toEqual({ kind: 'int', value: 1 });
      expect(smoothShiftFor(op, createAdjustmentNode(op).params)).toEqual({ kind: 'int', value: 0 });
      expect(smoothShiftFor(op, { ...createAdjustmentNode(op).params, smoothShift: 2 })).toEqual({ kind: 'int', value: 0 });
    }
  });
});
