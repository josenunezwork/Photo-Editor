import { describe, expect, it, vi } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { OpExecutor, type SelectionClip } from './executor';
import { OP_DEFINITIONS, createAdjustmentNode } from './registry';

const FAULT = 'injected GPU fault';

interface StubTexture { width: number; height: number; bind: () => void; setFilter: () => void }
interface StubFramebuffer { bind: () => void; destroy: () => void; setSize: (width: number, height: number) => void; texture: StubTexture }

/**
 * A stub `this` whose pool counts leases and whose program lookups, LUT
 * lookups and draws share one fault counter, so a test can fail the Nth GPU
 * step of any op and then read what the pool still counts as in use.
 */
function createHarness(context = false) {
  const leased = new Set<StubFramebuffer>();
  const cacheFramebuffers = new Set<StubFramebuffer>();
  let steps = 0;
  let failAt = Number.POSITIVE_INFINITY;
  const step = () => {
    steps += 1;
    if (steps === failAt) throw new Error(FAULT);
  };
  const texture = (width: number, height: number): StubTexture => ({ width, height, bind: vi.fn(), setFilter: vi.fn() });
  const framebuffer = (width: number, height: number, owner: Set<StubFramebuffer>): StubFramebuffer => {
    const made: StubFramebuffer = {
      bind: vi.fn(),
      destroy: () => { leased.delete(made); cacheFramebuffers.delete(made); },
      setSize: (w, h) => { made.texture.width = w; made.texture.height = h; },
      texture: texture(width, height),
    };
    owner.add(made);
    return made;
  };
  const lut = () => { step(); return texture(256, 1); };
  const executor = Object.assign(Object.create(OpExecutor.prototype) as object, {
    gl: { LINEAR: 0x2601, NEAREST: 0x2600 },
    pool: {
      acquire: (width: number, height: number) => framebuffer(width, height, leased),
      release: (target: StubFramebuffer) => {
        if (!leased.delete(target)) throw new Error('Released a framebuffer the pool did not lease.');
      },
      // A detached lease is a cache framebuffer from then on; an adopted one is idle pool stock.
      detach: (target: StubFramebuffer) => {
        if (!leased.delete(target)) throw new Error('Detached a framebuffer the pool did not lease.');
        cacheFramebuffers.add(target);
      },
      adopt: (target: StubFramebuffer) => {
        if (!cacheFramebuffers.delete(target)) throw new Error('Adopted a framebuffer no cache owned.');
      },
    },
    program: () => { step(); return { use: vi.fn(), setUniform: vi.fn() }; },
    quad: { drawFullscreen: step },
    createFramebuffer: (width: number, height: number) => { step(); return framebuffer(width, height, cacheFramebuffers); },
    curveLut: lut,
    gradientRampLut: lut,
    lut3d: lut,
    lutAssets: { asset: { digest: 'digest', domainMin: [0, 0, 0], domainMax: [1, 1, 1], size: 2 } },
    homographyScratch: new Float32Array(9),
    docCoordFrame: null,
    exactSpatialOps: false,
    cachedIntermediateBlur: null,
    activeEffectInputContext: context ? { layerId: 'layer', baseKey: 'base', upstreamHash: '' } : null,
  }) as unknown as OpExecutor;
  return {
    executor, leased, cacheFramebuffers, texture,
    arm(at: number) { steps = 0; failAt = at; },
    get steps() { return steps; },
  };
}

type Harness = ReturnType<typeof createHarness>;
type Run = (harness: Harness) => { framebuffer: unknown };

/** Fails every GPU step of `run` in turn; each fault must leave the pool with nothing leased. */
function expectEveryFaultReleasesItsLeases(run: Run, context = false): number {
  let faults = 0;
  for (let failAt = 1; ; failAt += 1) {
    const harness = createHarness(context);
    harness.arm(failAt);
    let result: { framebuffer: unknown } | null = null;
    try {
      result = run(harness);
    } catch (error) {
      expect((error as Error).message).toBe(FAULT);
    }
    if (result) {
      // The fault index is past the op's last GPU step: the only lease left is the result.
      expect(harness.steps).toBeLessThan(failAt);
      expect([...harness.leased]).toEqual(result.framebuffer ? [result.framebuffer] : []);
      return faults;
    }
    faults += 1;
    expect(harness.leased.size, `leases stranded by a fault at GPU step ${String(failAt)}`).toBe(0);
    if (failAt > 200) throw new Error('The op never completed.');
  }
}

const source = (harness: Harness) => harness.texture(96, 64) as unknown as Parameters<OpExecutor['applyEffects']>[0];
const node = (type: AdjustmentNode['type'], params: AdjustmentNode['params'] = {}, opacity = 1): AdjustmentNode => {
  const created = createAdjustmentNode(type);
  return { ...created, opacity, params: { ...created.params, ...params } };
};

describe('OpExecutor pool leases under a faulting GPU step', () => {
  it.each(OP_DEFINITIONS.map((definition) => definition.type))('%s hands back every lease', (type) => {
    const params: AdjustmentNode['params'] = type === '3d-lut' ? { assetId: 'asset', digest: 'digest' } : {};
    const faults = expectEveryFaultReleasesItsLeases((harness) => harness.executor.applyEffects(source(harness), [node(type, params)], 96, 64));
    expect(faults).toBeGreaterThan(0);
  });

  it.each([
    ['a strided box blur', node('box-blur', { radiusX: 40, radiusY: 40 })],
    ['a one-axis box blur', node('box-blur', { radiusX: 3, radiusY: 0 })],
    ['a strided motion blur', node('motion-blur', { distance: 120 })],
    ['a pyramid Gaussian blur', node('gaussian-blur', { stdDevX: 60, stdDevY: 60 })],
    ['a one-axis Gaussian blur', node('gaussian-blur', { stdDevX: 0, stdDevY: 4 })],
    ['a neutral Gaussian blur', node('gaussian-blur', { stdDevX: 0, stdDevY: 0 })],
    ['active Shadows/Highlights', node('shadows-highlights', { shadows: 0.5, highlights: -0.25 })],
    ['a faded op', node('vibrance', {}, 0.5)],
  ] as const)('%s hands back every lease', (_label, effect) => {
    expectEveryFaultReleasesItsLeases((harness) => harness.executor.applyEffects(source(harness), [effect], 96, 64));
  });

  it('a clipped two-node stack hands back every lease', () => {
    const clip = (harness: Harness) => ({
      texture: harness.texture(96, 64), documentSize: [96, 64], layerOffset: [0, 0], layerSize: [96, 64],
      layerRotation: 0, layerIsDocument: true, layerHomography: null, cacheKey: 'clip',
    }) as unknown as SelectionClip;
    expectEveryFaultReleasesItsLeases((harness) => harness.executor.applyEffects(
      source(harness), [node('vibrance', {}, 0.5), node('sepia')], 96, 64, clip(harness)));
  });

  it.each([
    ['gaussian-blur', {}],
    ['color-fill', {}],
  ] as const)('a subject-safe %s hands back every lease', (type, params) => {
    expectEveryFaultReleasesItsLeases((harness) => harness.executor.applyEffects(
      source(harness), [node(type, { ...params, subjectSafeMask: true })], 96, 64, null,
      harness.texture(96, 64) as unknown as Parameters<OpExecutor['applyEffects']>[5]));
  });

  it.each(['unsharp-mask', 'glow', 'clarity', 'tilt-shift', 'high-pass'] as const)(
    '%s with a blur checkpoint hands back every lease and never strands a fresh checkpoint', (type) => {
      for (let failAt = 1; failAt < 200; failAt += 1) {
        const harness = createHarness(true);
        harness.arm(failAt);
        try {
          harness.executor.applyEffects(source(harness), [node(type)], 96, 64);
          expect(harness.leased.size).toBe(1);
          return;
        } catch (error) {
          expect((error as Error).message).toBe(FAULT);
        }
        expect(harness.leased.size, `leases stranded by a fault at GPU step ${String(failAt)}`).toBe(0);
        const retained = (harness.executor as unknown as { cachedIntermediateBlur: { framebuffer: StubFramebuffer } | null }).cachedIntermediateBlur;
        // Every checkpoint framebuffer still allocated is the one the executor can reach and later destroy.
        expect([...harness.cacheFramebuffers]).toEqual(retained ? [retained.framebuffer] : []);
      }
      throw new Error('The op never completed.');
    });

  it('the fixed regional blur and the public blur hand back every lease', () => {
    expectEveryFaultReleasesItsLeases((harness) => ({
      framebuffer: harness.executor.applyFixedRegionalGaussianBlur(source(harness), source(harness), [96, 64], [0, 0], [96, 64], 0),
    }));
    expectEveryFaultReleasesItsLeases((harness) => ({ framebuffer: harness.executor.blurTexture(source(harness), 96, 64, 3) }));
  });
});
