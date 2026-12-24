import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

type Scenario = 'fade-alpha' | 'selection-alpha' | 'gradient-map' | 'scaled' | 'scaled-rotated';

/** Native shader readback: no display encoding or Canvas2D alpha round trip. */
async function runFixture(page: Page, fallback: boolean, scenario: Scenario) {
  return page.evaluate(async input => {
    const [{ Program }, { Texture }, { FboPool }, { FullscreenQuad }, { OpExecutor }, common, composite, regional, areas, homography, layers, selections] = await Promise.all([
      (0, eval)('import("/src/engine/gl/program.ts")') as Promise<typeof import('@/engine/gl/program')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('@/engine/ops/executor')>,
      (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('@/engine/shaders/common')>,
      (0, eval)('import("/src/engine/shaders/ops/composite.ts")') as Promise<typeof import('./composite')>,
      (0, eval)('import("/src/engine/shaders/ops/regionalGaussianBlur.ts")') as Promise<typeof import('./regionalGaussianBlur')>,
      (0, eval)('import("/src/model/AdjustmentArea.ts")') as Promise<typeof import('@/model/AdjustmentArea')>,
      (0, eval)('import("/src/lib/homography.ts")') as Promise<typeof import('@/lib/homography')>,
      (0, eval)('import("/src/model/Layer.ts")') as Promise<typeof import('@/model/Layer')>,
      (0, eval)('import("/src/model/Selection.ts")') as Promise<typeof import('@/model/Selection')>,
    ]);
    type Pixel = readonly [number, number, number, number];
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
    let checkedChannels = 0;
    const assert = (condition: boolean, reason: string) => { if (!condition) throw new Error(reason); };
    const texture = (width: number, height: number, pixels: readonly number[], byte = input.fallback) => {
      const value = new Texture(gl, { width, height, internalFormat: byte ? gl.RGBA8 : gl.RGBA16F,
        format: gl.RGBA, type: byte ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT });
      textures.push(value);
      value.uploadPixels(byte ? Uint8Array.from(pixels, channel => Math.round(channel * 255)) : Float32Array.from(pixels),
        gl.RGBA, byte ? gl.UNSIGNED_BYTE : gl.FLOAT);
      return value;
    };
    const read = (width: number, height: number) => {
      const pixels = input.fallback ? new Uint8Array(width * height * 4) : new Float32Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT, pixels);
      assert(gl.getError() === gl.NO_ERROR, 'Native shader GL error');
      return Array.from(pixels, value => input.fallback ? value / 255 : value);
    };
    const draw = (shader: string, width: number, height: number, samplers: Record<string, GpuTexture>, uniforms: Record<string, Uniform>) => {
      const target = pool.acquire(width, height);
      try {
        const program = new Program(gl, common.fullscreenVertexShader, shader);
        programs.push(program);
        target.bind(); program.use();
        Object.entries(samplers).forEach(([name, value], unit) => {
          value.bind(unit);
          program.setUniform(name, { kind: 'sampler2D', value: unit });
        });
        Object.entries(uniforms).forEach(([name, value]) => program.setUniform(name, value));
        quad.drawFullscreen(program);
        return read(width, height);
      } finally { pool.release(target); }
    };
    const check = (actual: readonly number[], expected: readonly number[], label: string, passes = 1, exact = false) => {
      assert(actual.length === expected.length, `${label}: dimensions`);
      expected.forEach((value, index) => {
        // One native storage step per pass plus a small float32 arithmetic allowance.
        // The below-epsilon case is exact so an alpha guard regression cannot hide here.
        const step = input.fallback ? 1 / 255 : 2 ** Math.max(-24, Math.floor(Math.log2(Math.abs(value) || 2 ** -24)) - 10);
        const bound = exact || value === 0 ? 0 : passes * (step + 8 * 2 ** -24);
        assert(Number.isFinite(actual[index]) && Math.abs(actual[index] - value) <= bound,
          `${label}: channel ${index}: ${actual[index]} != ${value} (bound ${bound})`);
        checkedChannels++;
      });
    };
    // Independent weighted-color oracle, with straight-alpha inputs and output.
    const mix = (a: Pixel, b: Pixel, amount: number): Pixel => {
      const alphaA = a[3] * (1 - amount), alphaB = b[3] * amount;
      const alpha = alphaA + alphaB;
      return alpha > 1e-6 ? [(a[0] * alphaA + b[0] * alphaB) / alpha,
        (a[1] * alphaA + b[1] * alphaB) / alpha, (a[2] * alphaA + b[2] * alphaB) / alpha, alpha] : [0, 0, 0, 0];
    };
    const areaUniforms = (width: number, height: number, map: import('@/lib/homography').Homography): Record<string, Uniform> => ({
      uAreaSize: [width, height], uAreaMap: homography.homographyToColumnMajor(map, new Float32Array(9)),
    });
    const geometry = (width: number, height: number): Record<string, Uniform> => ({
      uSourceSize: [width, height], uDocumentSize: [width, height], uLayerOffset: [0, 0],
      uLayerSize: [width, height], uLayerRotation: 0,
      uLayerIsDocument: { kind: 'int', value: 0 }, uUseHomography: { kind: 'int', value: 0 },
    });
    try {
      if (input.scenario === 'fade-alpha' || input.scenario === 'selection-alpha') {
        const q = (value: number) => input.fallback ? Math.round(value * 255) / 255 : value;
        const pairs: Array<{ name: string; a: Pixel; b: Pixel; amount: number }> = [
          { name: 'hidden adjusted blue', a: [1, 0, 0, 1], b: [0, 0, 1, 0], amount: 0.5 },
          { name: 'hidden original blue', a: [0, 0, 1, 0], b: [1, 0, 0, 1], amount: 0.25 },
          { name: 'unequal fractional alpha', a: [1, 0, 0, q(0.25)], b: [0, 0, 1, q(0.75)], amount: 0.5 },
          { name: 'zero coverage', a: [1, 0, 0, q(0.25)], b: [0, 0, 1, q(0.75)], amount: 0 },
          { name: 'full coverage', a: [1, 0, 0, q(0.25)], b: [0, 0, 1, q(0.75)], amount: 1 },
          { name: 'both transparent', a: [1, 0, 0, 0], b: [0, 0, 1, 0], amount: 0.5 },
          { name: 'hidden zero-coverage endpoint', a: [q(0.25), q(0.5), q(0.75), 0], b: [0, 0, 1, 1], amount: 0 },
          { name: 'hidden full-coverage endpoint', a: [1, 0, 0, 1], b: [q(0.75), q(0.5), q(0.25), 0], amount: 1 },
        ];
        if (!input.fallback) pairs.push(
          { name: 'below alpha epsilon', a: [1, 0, 0, 2 ** -22], b: [0, 0, 1, 2 ** -22], amount: 0.5 },
          { name: 'above alpha epsilon', a: [1, 0, 0, 2 ** -18], b: [0, 0, 1, 2 ** -18], amount: 0.5 },
          { name: 'faint zero-coverage endpoint', a: [0.25, 0.5, 0.75, 2 ** -22], b: [0, 0, 1, 1], amount: 0 },
          { name: 'faint full-coverage endpoint', a: [1, 0, 0, 1], b: [0.75, 0.5, 0.25, 2 ** -22], amount: 1 },
        );
        for (const pair of pairs) {
          const original = texture(1, 1, pair.a), adjusted = texture(1, 1, pair.b);
          // Use alpha8 coverage for parity with reviewed masks. Ordinary selections
          // can also use R16F; the shader consumes the same normalized red channel.
          const amount = input.scenario === 'selection-alpha' ? Math.round(pair.amount * 255) / 255 : pair.amount;
          const actual = input.scenario === 'fade-alpha'
            ? draw(composite.effectFadeFragmentShader, 1, 1, { uInput: original, uAdjusted: adjusted }, { uMix: amount })
            : draw(composite.selectionClipFragmentShader, 1, 1,
              { uOriginal: original, uAdjusted: adjusted, uArea: texture(1, 1, [amount, 0, 0, 1], true) }, areaUniforms(1, 1, [1, 0, 0, 0, 1, 0, 0, 0, 1]));
          const endpoint = amount === 0 || amount === 1;
          const expected = amount === 0 ? pair.a : amount === 1 ? pair.b : mix(pair.a, pair.b, amount);
          check(actual, expected, pair.name, 1, endpoint);
        }
      } else if (input.scenario === 'gradient-map') {
        const source = texture(1, 1, [1, 0, 0, 1]);
        const coverage = 128 / 255;
        const layer = layers.createRasterLayer({ name: 'Pixel', width: 1, height: 1 });
        const stamped = areas.stampAdjustmentArea({ layers: [layer], width: 1, height: 1, selection: selections.createSelectionFromMask(1, 1, Float32Array.of(coverage)) }, layer, {
          id: 'alpha-changing-gradient', type: 'gradient-map', enabled: true, opacity: 0.5,
          params: { gradient: { stops: [
            { id: 'start', offset: 0, color: '#0000ff', opacity: 0 },
            { id: 'end', offset: 1, color: '#0000ff', opacity: 0 },
          ] } },
        });
        if (!stamped.ok) throw new Error(stamped.message);
        const applied = executor.applyEffects(source, [stamped.node], 1, 1);
        try {
          if (!applied.framebuffer) throw new Error('Gradient Map did not render');
          assert(applied.texture.internalFormat === formats.internalFormat, 'Actual executor storage');
          applied.framebuffer.bind();
          // Red -> transparent blue at half fade, followed by fractional selection.
          // Alpha = 1 - opacity * selection; blue has no visible contribution.
          check(read(1, 1), [1, 0, 0, 1 - 0.5 * coverage], 'Gradient Map + fade + selection', 2);
        } finally { executor.release(applied); }
      } else {
        const width = 5, height = 3, docWidth = 17, docHeight = 15;
        const layerWidth = 10, layerHeight = 9;
        const angle = input.scenario === 'scaled-rotated' ? 0.61 : 0;
        const original = texture(width, height, Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 1 : 0));
        const adjusted = texture(width, height, Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 0 || i % 4 === 3 ? 1 : 0));
        const mask = Array.from({ length: docWidth * docHeight }, (_, i) => ((i % docWidth) * 37 + Math.floor(i / docWidth) * 71 + 19) % 256 / 255);
        const reviewed = texture(docWidth, docHeight, Array.from({ length: mask.length * 4 }, (_, i) =>
          i % 4 === 0 ? mask[Math.floor(i / 4)] : i % 4 === 3 ? 1 : 0), true);
        for (const offset of [[2.25, 1.25], [-4.25, -2.25]] as const) {
          const uniforms: Record<string, Uniform> = { ...geometry(width, height), uDocumentSize: [docWidth, docHeight],
            uLayerSize: [layerWidth, layerHeight], uLayerOffset: offset, uLayerRotation: angle };
          const layer = { ...layers.createRasterLayer({ name: 'Placed', width: layerWidth, height: layerHeight }), rotation: angle, offset: { x: offset[0], y: offset[1] } };
          const clipped = draw(composite.selectionClipFragmentShader, width, height,
            { uOriginal: original, uAdjusted: adjusted, uArea: reviewed }, areaUniforms(docWidth, docHeight, areas.layerUnitMap(layer, docWidth, docHeight)));
          const regionalResult = draw(regional.regionalGaussianBlurMixFragmentShader, width, height,
            { uOriginal: original, uBlurred: adjusted, uMask: reviewed }, { ...uniforms, uInvertMask: { kind: 'int', value: 0 } });
          const expected: number[] = [];
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            // CPU affine oracle in normalized source coordinates; readPixels starts at bottom row.
            const dx = ((x + 0.5) / width - 0.5) * layerWidth;
            const dy = (0.5 - (y + 0.5) / height) * layerHeight;
            const docX = Math.floor(offset[0] + layerWidth / 2 + Math.cos(angle) * dx - Math.sin(angle) * dy);
            const docY = Math.floor(offset[1] + layerHeight / 2 + Math.sin(angle) * dx + Math.cos(angle) * dy);
            const coverage = docX < 0 || docY < 0 || docX >= docWidth || docY >= docHeight ? 0 : mask[docY * docWidth + docX];
            expected.push(coverage, 0, 0, 1);
          }
          assert(new Set(expected.filter((_, i) => i % 4 === 0)).size > 3, 'Asymmetric coverage fixture');
          check(clipped, expected, `Selection ${input.scenario} at ${offset}`);
          check(regionalResult, expected, `Regional ${input.scenario} at ${offset}`);
          check(clipped, regionalResult, `Affine path parity at ${offset}`);
        }
      }
      assert(gl.getError() === gl.NO_ERROR, 'Final native GL error');
      return { checkedChannels, storage: input.fallback ? 'RGBA8' : 'RGBA16F' };
    } finally {
      programs.forEach(program => program.destroy());
      executor.dispose(); pool.dispose(); quad.destroy(); textures.forEach(value => value.destroy());
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }, { fallback, scenario });
}

describe('GR1 native effect mixing and affine selection parity', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);
  afterAll(async () => { await host?.close(); });
  for (const fallback of [false, true]) {
    for (const scenario of ['fade-alpha', 'selection-alpha', 'gradient-map', 'scaled', 'scaled-rotated'] as const) {
      it(`${scenario} in ${fallback ? 'RGBA8' : 'RGBA16F'}`, async () => {
        const page = await host.browser.newPage();
        try {
          await page.goto(host.url);
          const result = await runFixture(page, fallback, scenario);
          expect(result.storage).toBe(fallback ? 'RGBA8' : 'RGBA16F');
          expect(result.checkedChannels).toBe(scenario === 'gradient-map' ? 4
            : scenario === 'scaled' || scenario === 'scaled-rotated' ? 360 : fallback ? 32 : 48);
        } finally { await page.close(); }
      }, 60_000);
    }
  }
});
