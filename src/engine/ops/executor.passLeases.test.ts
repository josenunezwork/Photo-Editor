import { describe, expect, it, vi } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { stampAdjustmentAreas } from '@/model/AdjustmentArea';
import { createRasterLayer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { AdjustmentAreaTextures } from './adjustmentAreaTextures';
import { OpExecutor } from './executor';
import { OP_DEFINITIONS, STOPS_AT_EDGES_PARAM, createAdjustmentNode } from './registry';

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
  let areaUploads = 0;
  const areaGl = new Proxy({}, {
    get: (_target, name: string) => /^[A-Z]/.test(name) ? name.length
      : (...args: unknown[]) => { if (/^tex(Sub)?Image2D$/.test(name) && args.at(-1) instanceof Uint8Array) areaUploads += 1; return name === 'getParameter' ? 4 : name === 'getError' ? 'NO_ERROR'.length : {}; },
  }) as WebGL2RenderingContext;
  const executor = Object.assign(Object.create(OpExecutor.prototype) as object, {
    gl: { LINEAR: 0x2601, NEAREST: 0x2600, HALF_FLOAT: 0x140b },
    formats: { type: 0x140b },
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
    areaTextures: new AdjustmentAreaTextures(areaGl),
    exactSpatialOps: false,
    cachedIntermediateBlur: null,
    activeEffectInputContext: context ? { layerId: 'layer', baseKey: 'base', upstreamHash: '' } : null,
  }) as unknown as OpExecutor;
  return {
    executor, leased, cacheFramebuffers, texture,
    arm(at: number) { steps = 0; failAt = at; },
    get steps() { return steps; },
    get areaUploads() { return areaUploads; },
  };
}

/** The nodes as they are added while a marquee is on the picture. */
function inArea(nodes: AdjustmentNode[]): AdjustmentNode[] {
  const layer = createRasterLayer({ name: 'Layer', width: 96, height: 64 });
  const stamped = stampAdjustmentAreas({ layers: [layer], width: 96, height: 64,
    selection: rasterizeRectangle({ x: 8, y: 8, w: 40, h: 20 }, { width: 96, height: 64 }) }, layer, nodes);
  if (!stamped.ok) throw new Error(stamped.message);
  return stamped.nodes;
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
    ['Shadows/Highlights that stops at edges', node('shadows-highlights', { shadows: 0.5, radius: 20, [STOPS_AT_EDGES_PARAM]: 1 })],
    ['a faded op', node('vibrance', {}, 0.5)],
  ] as const)('%s hands back every lease', (_label, effect) => {
    expectEveryFaultReleasesItsLeases((harness) => harness.executor.applyEffects(source(harness), [effect], 96, 64));
  });

  it('a two-node stack made in one area hands back every lease', () => {
    const effects = inArea([node('vibrance', {}, 0.5), node('sepia')]);
    expectEveryFaultReleasesItsLeases((harness) => harness.executor.applyEffects(source(harness), effects, 96, 64));
  });

  it('a slider drag in an area costs one extra pass a tick and uploads the area once', () => {
    const harness = createHarness();
    const [made] = inArea([node('exposure')]);
    const cost = (effects: AdjustmentNode[]) => {
      const before = harness.steps;
      harness.executor.applyEffects(source(harness), effects, 96, 64);
      return harness.steps - before;
    };
    const plain = cost([node('exposure')]);
    const ticks = Array.from({ length: 20 }, (_, tick) => cost([{ ...made!, params: { ...made!.params, exposure: tick / 20 } }]));
    // A program lookup and a draw: what the clip by the live selection cost before areas.
    expect(new Set(ticks)).toEqual(new Set([plain + 2]));
    expect(harness.areaUploads).toBe(1);
  });

  it.each([
    ['gaussian-blur', {}],
    ['color-fill', {}],
  ] as const)('a subject-safe %s hands back every lease', (type, params) => {
    expectEveryFaultReleasesItsLeases((harness) => harness.executor.applyEffects(
      source(harness), [node(type, { ...params, subjectSafeMask: true })], 96, 64,
      harness.texture(96, 64) as unknown as Parameters<OpExecutor['applyEffects']>[4]));
  });
});
