import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

/**
 * Straight-alpha interpolation guards for the two remaining effect-compositing mixes:
 * the final adjustment-layer coverage in `Compositor.ts` and the Tilt-Shift transition band
 * in `shaders/ops/blur.ts`. Both operands can carry different alpha — Gradient Map's ramp
 * opacity multiplies output alpha, and a Gaussian blur spreads coverage past a transparent
 * edge — so a straight `mix()` drags the more transparent operand's hidden RGB into the
 * visible colour. The oracle here is weighted by alpha on purpose: a component-wise oracle
 * over an alpha-preserving effect cannot see this defect at all.
 */
type Scenario = 'adjustment-layer-alpha' | 'tilt-shift-band' | 'tilt-shift-transparent-edge';

async function runFixture(page: Page, fallback: boolean, scenario: Scenario) {
  return page.evaluate(async input => {
    type Pixel = readonly [number, number, number, number];
    let checkedChannels = 0;
    let discriminatingChannels = 0;
    const assert = (condition: boolean, reason: string) => { if (!condition) throw new Error(reason); };
    // Straight-alpha inputs and output, weighted by each operand's contributed coverage.
    const premultipliedMix = (a: Pixel, b: Pixel, amount: number): Pixel => {
      if (amount <= 0) return a;
      if (amount >= 1) return b;
      const weightA = a[3] * (1 - amount), weightB = b[3] * amount;
      const alpha = weightA + weightB;
      return alpha > 1e-6
        ? [(a[0] * weightA + b[0] * weightB) / alpha, (a[1] * weightA + b[1] * weightB) / alpha,
          (a[2] * weightA + b[2] * weightB) / alpha, alpha]
        : [0, 0, 0, 0];
    };
    const straightMix = (a: Pixel, b: Pixel, amount: number): Pixel =>
      [a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount,
        a[2] + (b[2] - a[2]) * amount, a[3] + (b[3] - a[3]) * amount];
    const tolerance = (value: number, passes: number, exact: boolean) => {
      if (exact) return 0;
      const step = input.fallback ? 1 / 255 : 2 ** Math.max(-24, Math.floor(Math.log2(Math.abs(value) || 2 ** -24)) - 10);
      return passes * (step + 8 * 2 ** -24);
    };
    const check = (actual: readonly number[], expected: readonly number[], label: string, passes = 1, exact = false) => {
      assert(actual.length === expected.length, `${label}: dimensions`);
      expected.forEach((value, index) => {
        const bound = tolerance(value, passes, exact);
        assert(Number.isFinite(actual[index]) && Math.abs(actual[index] - value) <= bound,
          `${label}: channel ${index}: ${actual[index]} != ${value} (bound ${bound})`);
        checkedChannels++;
      });
    };
    /** The fixture is only a guard if the straight-alpha answer is outside the accepted band. */
    const discriminates = (expected: readonly number[], wrong: readonly number[], label: string, passes = 1) => {
      const separated = expected.filter((value, index) => Math.abs(wrong[index] - value) > 4 * tolerance(value, passes, false) + 0.01);
      assert(separated.length > 0, `${label}: straight-alpha result is indistinguishable — fixture proves nothing`);
      discriminatingChannels += separated.length;
    };
    const smoothstep = (edge0: number, edge1: number, x: number) => {
      const u = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
      return u * u * (3 - 2 * u);
    };
    const transparentBlueRamp = (id: string): import('@/model/AdjustmentNode').AdjustmentNode => ({
      id, type: 'gradient-map', enabled: true,
      // Both stops fully transparent: out.a = src.a * ramp.a = 0, so the adjusted operand's
      // alpha differs from the backdrop's at every pixel while its RGB stays blue.
      params: { gradient: { stops: [
        { id: 'start', offset: 0, color: '#0000ff', opacity: 0 },
        { id: 'end', offset: 1, color: '#0000ff', opacity: 0 },
      ] } },
    });

    if (input.scenario === 'adjustment-layer-alpha') {
      const [docs, layers, engine] = await Promise.all([
        (0, eval)('import("/src/model/Document.ts")') as Promise<typeof import('@/model/Document')>,
        (0, eval)('import("/src/model/Layer.ts")') as Promise<typeof import('@/model/Layer')>,
        (0, eval)('import("/src/engine/Compositor.ts")') as Promise<typeof import('./Compositor')>,
      ]);
      type Layer = import('@/model/Layer').Layer;
      const width = 4, height = 2, count = width * height;
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      document.body.appendChild(canvas);
      const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
      if (!gl) throw new Error('WebGL2 unavailable');
      const extension = gl.getExtension.bind(gl);
      if (input.fallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
      const renderer = new engine.Compositor(canvas);
      try {
        assert(renderer.deepColorReadbackSupported() === !input.fallback, 'Actual framebuffer precision');
        const read = (entries: Layer[]) => {
          const model = docs.createDocument({ id: 'effect-alpha', name: 'Effect alpha mixing', width, height, layers: entries });
          renderer.invalidate();
          const snapshot = renderer.captureCreativeNativeSnapshot(model);
          if (!snapshot) throw new Error('Native snapshot unavailable');
          assert(snapshot.storage === (input.fallback ? 'rgba8' : 'rgba16f-float32'), 'Actual native storage backend');
          return Array.from(snapshot.data, value => input.fallback ? value / 255 : value);
        };
        const pixel = (values: readonly number[], index: number): Pixel =>
          [values[index * 4], values[index * 4 + 1], values[index * 4 + 2], values[index * 4 + 3]];
        const raster = layers.createRasterLayer({ id: 'opaque-red', name: 'Opaque red backdrop', width, height });
        renderer.uploadPixelsToLayer(raster.id, width, height,
          Uint8Array.from({ length: count * 4 }, (_, index) => index % 4 === 0 || index % 4 === 3 ? 255 : 0));
        const base = read([raster]);
        assert(base.every((value, index) => Math.abs(value - (index % 4 === 0 || index % 4 === 3 ? 1 : 0)) < 0.01), 'Opaque red backdrop');
        const build = (id: string, opacity: number, mask: number[] | null): Layer => {
          const layer = layers.createAdjustmentLayer({ id, name: id, width, height, effects: [transparentBlueRamp(`${id}-ramp`)], opacity });
          if (mask) {
            layer.hasMask = true;
            renderer.createMask(layer, 1);
            renderer.resources.uploadMaskData(id, width, height, Float32Array.from(mask));
          }
          return layer;
        };
        const unmasked = build('full-strength', 1, null);
        const adjusted = read([raster, unmasked]);
        assert(adjusted.every((value, index) => index % 4 !== 3 || value === 0), 'Gradient Map ramp opacity must zero the adjusted alpha');
        assert(adjusted.some((value, index) => index % 4 === 2 && value > 0.5), 'Adjusted operand must carry hidden blue');
        // Layer opacity is an exact float uniform, so the fractional coverage is exactly 0.5.
        const half = read([raster, build('half-opacity', 0.5, null)]);
        for (let index = 0; index < count; index++) {
          const expected = premultipliedMix(pixel(base, index), pixel(adjusted, index), 0.5);
          const wrong = straightMix(pixel(base, index), pixel(adjusted, index), 0.5);
          discriminates(expected, wrong, `Half opacity pixel ${index}`, 2);
          check(half.slice(index * 4, index * 4 + 4), expected, `Half opacity pixel ${index}`, 2);
        }
        // A layer mask reaches the same coverage term. Quantize the oracle the way the
        // alpha8 mask resource does so the endpoints stay exact.
        const maskValues = [0, 64 / 255, 128 / 255, 1, 32 / 255, 192 / 255, 1, 0];
        const opacity = 0.75;
        const masked = read([raster, build('masked', opacity, maskValues)]);
        for (let index = 0; index < count; index++) {
          const coverage = Math.round(maskValues[index] * 255) / 255 * opacity;
          const expected = premultipliedMix(pixel(base, index), pixel(adjusted, index), coverage);
          if (coverage > 0 && coverage < 1) {
            discriminates(expected, straightMix(pixel(base, index), pixel(adjusted, index), coverage), `Masked pixel ${index}`, 2);
          }
          check(masked.slice(index * 4, index * 4 + 4), expected, `Masked pixel ${index}`, 2, coverage === 0);
        }
        assert(gl.getError() === gl.NO_ERROR, 'Final native GL error');
        return { checkedChannels, discriminatingChannels, storage: input.fallback ? 'RGBA8' : 'RGBA16F' };
      } finally { renderer.dispose(); canvas.remove(); }
    }

    const [{ Program }, { Texture }, { FboPool }, { FullscreenQuad }, { OpExecutor }, common, blur] = await Promise.all([
      (0, eval)('import("/src/engine/gl/program.ts")') as Promise<typeof import('@/engine/gl/program')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('@/engine/ops/executor')>,
      (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('@/engine/shaders/common')>,
      (0, eval)('import("/src/engine/shaders/ops/blur.ts")') as Promise<typeof import('@/engine/shaders/ops/blur')>,
    ]);
    type Uniform = import('@/engine/gl/program').UniformValue;
    type GpuTexture = import('@/engine/gl/texture').Texture;
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false });
    if (!gl || (!input.fallback && !gl.getExtension('EXT_color_buffer_float'))) throw new Error('Required WebGL2 storage unavailable');
    gl.disable(gl.BLEND);
    gl.disable(gl.DITHER);
    const formats = { internalFormat: input.fallback ? gl.RGBA8 : gl.RGBA16F, format: gl.RGBA,
      type: input.fallback ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT };
    const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl);
    const executor = new OpExecutor(gl, formats, pool, quad);
    const textures: GpuTexture[] = [];
    const programs: InstanceType<typeof Program>[] = [];
    const texture = (width: number, height: number, pixels: readonly number[]) => {
      const value = new Texture(gl, { width, height, internalFormat: formats.internalFormat,
        format: gl.RGBA, type: formats.type });
      textures.push(value);
      value.uploadPixels(input.fallback ? Uint8Array.from(pixels, channel => Math.round(channel * 255)) : Float32Array.from(pixels),
        gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
      return value;
    };
    const read = (width: number, height: number) => {
      const pixels = input.fallback ? new Uint8Array(width * height * 4) : new Float32Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT, pixels);
      assert(gl.getError() === gl.NO_ERROR, 'Native shader GL error');
      return Array.from(pixels, value => input.fallback ? value / 255 : value);
    };
    try {
      if (input.scenario === 'tilt-shift-band') {
        const q = (value: number) => input.fallback ? Math.round(value * 255) / 255 : value;
        // vUv is (0.5, 0.5) on a 1x1 target, so `uCenter` alone selects the band position and
        // the CPU repeats the shader's own smoothstep to recover the transition weight.
        const bands = [
          { center: 0.5, width: 0.22 }, { center: 0, width: 0.22 },
          { center: 0.25, width: 0.16 }, { center: 0.295, width: 0.16 }, { center: 0.205, width: 0.16 },
        ];
        const pairs: Array<{ name: string; original: Pixel; blurred: Pixel }> = [
          { name: 'hidden blurred blue', original: [1, 0, 0, 1], blurred: [0, 0, 1, 0] },
          { name: 'hidden original blue', original: [0, 0, 1, 0], blurred: [1, 0, 0, 1] },
          { name: 'unequal fractional alpha', original: [1, 0, 0, q(0.25)], blurred: [0, 0, 1, q(0.75)] },
          { name: 'both transparent', original: [1, 0, 0, 0], blurred: [0, 0, 1, 0] },
          { name: 'equal alpha', original: [1, 0, 0, q(0.5)], blurred: [0, 0, 1, q(0.5)] },
        ];
        if (!input.fallback) pairs.push(
          { name: 'below alpha epsilon', original: [1, 0, 0, 2 ** -22], blurred: [0, 0, 1, 2 ** -22] },
          { name: 'faint focus-band original', original: [0.25, 0.5, 0.75, 2 ** -22], blurred: [0, 0, 1, 1] },
        );
        for (const band of bands) {
          const t = smoothstep(band.width, band.width + 0.18, Math.abs(0.5 - band.center));
          for (const orientation of [0, 1]) {
            for (const pair of pairs) {
              // Allocate before binding: uploadPixels binds unit 0 itself.
              const originalTexture = texture(1, 1, pair.original), blurredTexture = texture(1, 1, pair.blurred);
              const actual = (() => {
                const target = pool.acquire(1, 1);
                try {
                  const program = new Program(gl, common.fullscreenVertexShader, blur.tiltShiftCompositeFragmentShader);
                  programs.push(program);
                  target.bind(); program.use();
                  originalTexture.bind(0);
                  blurredTexture.bind(1);
                  const uniforms: Record<string, Uniform> = {
                    uOriginal: { kind: 'sampler2D', value: 0 }, uBlurred: { kind: 'sampler2D', value: 1 },
                    uCenter: band.center, uWidth: band.width, uOrient: { kind: 'int', value: orientation },
                  };
                  Object.entries(uniforms).forEach(([name, value]) => program.setUniform(name, value));
                  quad.drawFullscreen(program);
                  return read(1, 1);
                } finally { pool.release(target); }
              })();
              const label = `${pair.name} at center ${band.center}/${orientation}`;
              const expected = premultipliedMix(pair.original, pair.blurred, t);
              // Equal-alpha operands (and the both-transparent case) make the two forms agree by
              // construction; they are kept as regressions, not as discriminating evidence.
              if (t > 0 && t < 1 && pair.original[3] !== pair.blurred[3]) {
                discriminates(expected, straightMix(pair.original, pair.blurred, t), label);
              }
              check(actual, expected, label, 1, t === 0 || t === 1);
            }
          }
        }
      } else {
        // End to end through the shipped op: an opaque red stripe on a transparent-blue field.
        // The Gaussian premultiplies, so the blurred operand is pure red wherever it has any
        // coverage; every pixel whose original is fully transparent must therefore come back
        // red, never tinted by the hidden blue the transition band would otherwise reveal.
        const width = 3, height = 32;
        const opaqueRow = (row: number) => row >= 12 && row <= 19;
        const source = texture(width, height, Array.from({ length: width * height * 4 }, (_, index) => {
          const row = Math.floor(Math.floor(index / 4) / width), channel = index % 4;
          if (opaqueRow(row)) return channel === 0 || channel === 3 ? 1 : 0;
          return channel === 2 ? 1 : 0;
        }));
        const effect: import('@/model/AdjustmentNode').AdjustmentNode = {
          id: 'tilt-shift-edge', type: 'tilt-shift', enabled: true,
          params: { blur: 3, center: 0.5, width: 0.02, orientation: 'horizontal' },
        };
        const applied = executor.applyEffects(source, [effect], width, height);
        try {
          if (!applied.framebuffer) throw new Error('Tilt-Shift did not render');
          applied.framebuffer.bind();
          const actual = read(width, height);
          let covered = 0;
          for (let row = 0; row < height; row++) {
            const t = smoothstep(0.02, 0.2, Math.abs((row + 0.5) / height - 0.5));
            if (opaqueRow(row) || t <= 0 || t >= 1) continue;
            // A straight mix would carry (1 - t) of the transparent original's blue.
            assert(1 - t >= 0.05, `Row ${row} cannot discriminate a straight mix`);
            for (let column = 0; column < width; column++) {
              const index = (row * width + column) * 4;
              assert(Math.abs(actual[index + 2]) <= 0.02,
                `Row ${row} column ${column}: hidden blue leaked into the transition band: ${actual[index + 2]}`);
              checkedChannels++;
              discriminatingChannels++;
              if (actual[index + 3] > 1e-3) {
                assert(actual[index] >= 0.9, `Row ${row} column ${column}: blurred red lost: ${actual[index]}`);
                checkedChannels++;
                covered++;
              }
            }
          }
          assert(covered >= 4, `Transition band must carry blurred coverage: ${covered}`);
          // The focus band is the shader's exact-original endpoint and must be untouched.
          for (let row = 0; row < height; row++) {
            if (smoothstep(0.02, 0.2, Math.abs((row + 0.5) / height - 0.5)) !== 0) continue;
            for (let column = 0; column < width; column++) {
              const index = (row * width + column) * 4;
              check(actual.slice(index, index + 4), opaqueRow(row) ? [1, 0, 0, 1] : [0, 0, 1, 0], `Focus band row ${row}`, 1, true);
            }
          }
        } finally { executor.release(applied); }
      }
      assert(gl.getError() === gl.NO_ERROR, 'Final native GL error');
      return { checkedChannels, discriminatingChannels, storage: input.fallback ? 'RGBA8' : 'RGBA16F' };
    } finally {
      programs.forEach(program => program.destroy());
      executor.dispose(); pool.dispose(); quad.destroy(); textures.forEach(value => value.destroy());
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }, { fallback, scenario });
}

describe('Effect compositing interpolates premultiplied, not straight, alpha', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);
  afterAll(async () => { await host?.close(); });
  for (const fallback of [false, true]) {
    for (const scenario of ['adjustment-layer-alpha', 'tilt-shift-band', 'tilt-shift-transparent-edge'] as const) {
      it(`${scenario} in ${fallback ? 'RGBA8' : 'RGBA16F'}`, async () => {
        const page = await host.browser.newPage();
        try {
          await page.goto(host.url);
          const result = await runFixture(page, fallback, scenario);
          expect(result.storage).toBe(fallback ? 'RGBA8' : 'RGBA16F');
          expect(result.checkedChannels).toBeGreaterThanOrEqual(scenario === 'tilt-shift-transparent-edge' ? 16 : 40);
          expect(result.discriminatingChannels).toBeGreaterThanOrEqual(8);
        } finally { await page.close(); }
      }, 90_000);
    }
  }
});
