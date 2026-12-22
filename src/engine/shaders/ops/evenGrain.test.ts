import { describe, expect, it, vi } from 'vitest';
import { OpExecutor } from '@/engine/ops/executor';
import { createAdjustmentNode, createNewAdjustmentNode, usesEvenGrain } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { filmGrainFragmentShader } from './noise';

const fract = (value: number) => value - Math.floor(value);

/** `grainHash` of the shader: the older grain. */
function olderHash(x: number, y: number): number {
  let px = fract(x * 123.34);
  let py = fract(y * 456.21);
  const d = px * (px + 45.32) + py * (py + 45.32);
  px += d;
  py += d;
  return fract(px * py);
}

/** `evenHash` of the shader: grain made now. */
function evenHash(x: number, y: number, seed: number): number {
  let a = fract(x * 0.1031 + seed * 0.017);
  let b = fract(y * 0.1031 + seed * 0.017);
  let c = fract(x * 0.1031 + seed * 0.017);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d;
  b += d;
  c += d;
  return fract((a + b) * c);
}

/** How strongly the grain matches itself moved by up to 60 cells: 0 is no repeat, 1 is an exact one. */
function strongestRepeat(hash: (x: number, y: number) => number): number {
  const size = 64;
  const mean = (sum: number) => sum / (size * size);
  let strongest = 0;
  for (let shift = 1; shift <= 60; shift += 1) {
    for (const [dx, dy] of [[shift, 0], [0, shift]] as const) {
      let sum = 0;
      for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) sum += (hash(x, y) - 0.5) * (hash(x + dx, y + dy) - 0.5);
      strongest = Math.max(strongest, Math.abs(mean(sum)) * 12);
    }
  }
  return strongest;
}

describe('Film Grain has no repeating pattern', () => {
  it('grain made now does not repeat, where the older grain did', () => {
    expect(strongestRepeat(olderHash)).toBeGreaterThan(0.6);
    expect(strongestRepeat((x, y) => evenHash(x, y, 4021))).toBeLessThan(0.1);
    // The copies above are only worth testing while the shader holds the same arithmetic.
    expect(filmGrainFragmentShader).toContain('vec3(p.xyx) * 0.1031 + uSeed * 0.017');
    expect(filmGrainFragmentShader).toContain('dot(p3, p3.yzx + 33.33)');
  });

  it('stored grain keeps the older rule', () => {
    const evenFor = (params: AdjustmentNode['params']) => {
      const texture = { bind: vi.fn(), width: 8, height: 8 };
      const framebuffer = { bind: vi.fn(), texture };
      const setUniform = vi.fn();
      const executor = Object.assign(Object.create(OpExecutor.prototype) as object, {
        pool: { acquire: () => framebuffer, release: vi.fn() },
        program: vi.fn(() => ({ use: vi.fn(), setUniform })),
        quad: { drawFullscreen: vi.fn() },
      }) as unknown as OpExecutor;
      executor.applyEffects(texture as never, [{ ...createAdjustmentNode('film-grain'), params }], 8, 8);
      return setUniform.mock.calls.filter(([name]) => name === 'uEven').map(([, value]) => value as unknown);
    };
    expect(evenFor(createNewAdjustmentNode('film-grain').params)).toEqual([{ kind: 'int', value: 1 }]);
    expect(evenFor(createAdjustmentNode('film-grain').params)).toEqual([{ kind: 'int', value: 0 }]);
    expect(usesEvenGrain({ evenGrain: 2 })).toBe(false);
  });
});
