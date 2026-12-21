import { describe, expect, it, vi } from 'vitest';

import { gradientMapFragmentShader } from '@/engine/shaders/ops/color';
import { OpExecutor } from './executor';
import { createAdjustmentNode } from './registry';

const created = vi.hoisted(() => [] as Array<{ options: Record<string, number>; uploads: Array<[ArrayBufferView, number, number]> }>);
vi.mock('@/engine/gl/texture', () => ({
  Texture: class {
    readonly record: (typeof created)[number];
    constructor(_gl: unknown, options: Record<string, number>) {
      this.record = { options, uploads: [] };
      created.push(this.record);
    }
    uploadPixels(data: ArrayBufferView, format: number, type: number) { this.record.uploads.push([data, format, type]); }
    destroy() {}
  },
}));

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

describe('Gradient Map ramp texture', () => {
  const gl = { RGBA: 1, RGBA8: 2, RGBA32F: 3, UNSIGNED_BYTE: 4, FLOAT: 5, LINEAR: 6, NEAREST: 7, CLAMP_TO_EDGE: 8 };
  const lut = (OpExecutor.prototype as unknown as { gradientRampLut: (this: unknown, node: ReturnType<typeof createAdjustmentNode>) => unknown }).gradientRampLut;

  it('uploads 256 unquantised float samples to a NEAREST RGBA32F texture', () => {
    created.length = 0;
    const executor = { gl, lutCache: new Map(), cachedLut: () => null, rememberLut: vi.fn() };
    const node = createAdjustmentNode('gradient-map');
    const stops = [{ id: 'a', offset: 0, color: '#ffffff', opacity: 1 }, { id: 'b', offset: 1, color: '#336699', opacity: 0 }];
    lut.call(executor, { ...node, params: { gradient: { stops } } });
    expect(created).toHaveLength(1);
    expect(created[0]!.options).toMatchObject({ width: 256, height: 1, internalFormat: gl.RGBA32F, type: gl.FLOAT, filter: gl.NEAREST });
    const [data, format, type] = created[0]!.uploads[0]!;
    expect([format, type]).toEqual([gl.RGBA, gl.FLOAT]);
    expect(data).toBeInstanceOf(Float32Array);
    const samples = data as Float32Array;
    expect(Array.from(samples.slice(0, 4))).toEqual([1, 1, 1, 1]);
    expect(Array.from(samples.slice(255 * 4))).toEqual([0x33 / 255, 0x66 / 255, 0x99 / 255, 0].map(Math.fround));
    // Sample 101 holds the encoded colour 101/255 of the way along (red 174.2/255), not rounded to 1/255.
    expect(samples[101 * 4 + 3]).toBeCloseTo(1 - 101 / 255, 6);
    expect(samples[101 * 4]).toBeCloseTo(1 + (0x33 / 255 - 1) * 101 / 255, 5);
    expect(Math.abs(samples[101 * 4]! * 255 - Math.round(samples[101 * 4]! * 255))).toBeGreaterThan(0.1);
  });

  it('interpolates the samples in the shader with texelFetch, so luma 0 and 1 land on the end samples', () => {
    expect(gradientMapFragmentShader).toContain('float scaled = clamp(luma, 0.0, 1.0) * 255.0;');
    expect(gradientMapFragmentShader).toContain('texelFetch(uGradientRamp, ivec2(i0, 0), 0)');
    expect(gradientMapFragmentShader).toContain('mix(s0.rgb * s0.a, s1.rgb * s1.a, f) / rampAlpha');
    expect(gradientMapFragmentShader).toContain('int i1 = min(i0 + 1, 255);');
    expect(gradientMapFragmentShader).not.toContain('texture(uGradientRamp');
  });
});
