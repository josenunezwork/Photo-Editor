import { describe, expect, it, vi } from 'vitest';

import { OpExecutor } from './executor';
import { createAdjustmentNode } from './registry';

interface BoundTexture { bind: (unit: number) => void }
interface GradientExecutor {
  pool: { acquire: (width: number, height: number) => { bind: () => void } };
  program: () => { use: () => void; setUniform: () => void };
  gradientRampLut: () => BoundTexture;
  quad: { drawFullscreen: () => void };
}
const apply = (OpExecutor.prototype as unknown as {
  applyGradientMap: (this: GradientExecutor, node: ReturnType<typeof createAdjustmentNode>, source: BoundTexture, width: number, height: number) => unknown;
}).applyGradientMap;

describe('Gradient Map source binding', () => {
  it('keeps the photo on unit zero after a cold or changed ramp uploads there', () => {
    let unitZero = '';
    const source = { bind: (unit: number) => { if (unit === 0) unitZero = 'photo'; } };
    const executor: GradientExecutor = {
      pool: { acquire: () => ({ bind: vi.fn() }) },
      program: () => ({ use: vi.fn(), setUniform: vi.fn() }),
      gradientRampLut: () => {
        unitZero = 'ramp';
        return { bind: vi.fn() };
      },
      quad: { drawFullscreen: () => expect(unitZero).toBe('photo') },
    };
    const node = createAdjustmentNode('gradient-map');
    apply.call(executor, node, source, 40, 30);
    apply.call(executor, { ...node, params: { ...node.params } }, source, 40, 30);
  });
});
