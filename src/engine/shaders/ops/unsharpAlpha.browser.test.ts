import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

/**
 * Unsharp Mask (`unsharpFragmentShader`, shaders/ops/blur.ts) on real WebGL2.
 *
 * Before the fix a dark pixel beside a bright edge came out as negative linear light in RGBA16F
 * (0.02 next to a 0.40 blur at scale 2 gives -0.74), which later blurs smear and blend modes
 * subtract, and an alpha-0 pixel beside an opaque edge had its hidden RGB rewritten. The fixed
 * shader floors each channel at min(base, 0) and passes alpha-0 pixels through.
 *
 * The pre-fix shader text below is a real GPU oracle: the edge fixture must make it go negative
 * (so the guard discriminates) and every pixel it did not push below the floor must match it bit
 * for bit, which is what keeps stored documents that never hit the bug unchanged.
 */

/** Pre-fix shader text (main at 1f1cd5b9e7). */
const legacyUnsharp = [
  '#version 300 es',
  'precision highp float;',
  'precision highp sampler2D;',
  'in vec2 vUv;',
  'uniform sampler2D uBase;',
  'uniform sampler2D uBlurred;',
  'uniform float uScale;',
  'uniform float uThreshold;',
  'out vec4 outColor;',
  'void main() {',
  '  vec4 base = texture(uBase, vUv);',
  '  vec4 blurred = texture(uBlurred, vUv);',
  '  vec3 diff = base.rgb - blurred.rgb;',
  '  vec3 gate = (uThreshold <= 0.0) ? vec3(1.0) : step(vec3(uThreshold), abs(diff));',
  '  outColor = vec4(base.rgb + uScale * diff * gate, base.a);',
  '}',
].join('\n');

const size = 16;

/** Base: dark/bright vertical step, an HDR column, a negative-input column, and an alpha-0 strip with hidden blue. */
function basePixel(x: number, y: number): number[] {
  if (y >= 12) return [0, 0, 0.75, 0]; // hidden RGB under transparency
  if (x === 14) return [1.5, 1.5, 1.5, 1]; // HDR highlight
  if (x === 15) return [-0.0625, -0.0625, -0.0625, 1]; // already-negative input (Exposure with a black level)
  return x < 7 ? [0.02, 0.02, 0.02, 1] : [0.9, 0.6, 0.3, 1];
}

async function runFixture(page: Page, threshold: number) {
  return page.evaluate(async input => {
    const [{ Program }, { Texture }, { FboPool }, { FullscreenQuad }, common, blur, { OpExecutor }, { createAdjustmentNode }] = await Promise.all([
      (0, eval)('import("/src/engine/gl/program.ts")') as Promise<typeof import('@/engine/gl/program')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('@/engine/shaders/common')>,
      (0, eval)('import("/src/engine/shaders/ops/blur.ts")') as Promise<typeof import('./blur')>,
      (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('@/engine/ops/executor')>,
      (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('@/engine/ops/registry')>,
    ]);
    const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false, antialias: false });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Required WebGL2 storage unavailable');
    gl.disable(gl.BLEND);
    const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
    const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl);
    const upload = (pixels: number[]) => {
      const texture = new Texture(gl, { width: input.size, height: input.size, ...formats });
      texture.uploadPixels(Float32Array.from(pixels), gl.RGBA, gl.FLOAT);
      return texture;
    };
    const read = () => {
      const out = new Float32Array(input.size * input.size * 4);
      gl.readPixels(0, 0, input.size, input.size, gl.RGBA, gl.FLOAT, out);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL error');
      return Array.from(out);
    };
    // Blurred stand-in: a flat 0.40 grey everywhere, so the dark side is pushed far below zero.
    const base = upload(input.base), blurred = upload(Array.from({ length: input.size * input.size }, () => [0.4, 0.4, 0.4, 0.5]).flat());
    const draw = (fragment: string) => {
      const target = pool.acquire(input.size, input.size);
      const program = new Program(gl, common.fullscreenVertexShader, fragment);
      try {
        target.bind(); program.use(); base.bind(0); blurred.bind(1);
        program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
        program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
        program.setUniform('uScale', 2);
        program.setUniform('uThreshold', input.threshold);
        quad.drawFullscreen(program);
        return read();
      } finally { program.destroy(); pool.release(target); }
    };
    const fixed = draw(blur.unsharpFragmentShader);
    const legacy = draw(input.legacy);
    // Whole executor path: Unsharp Mask then Gaussian Blur, as a later filter would read it.
    const executor = new OpExecutor(gl, formats, pool, quad);
    const node = (type: 'unsharp-mask' | 'gaussian-blur', params: Record<string, number>) => {
      const fresh = createAdjustmentNode(type);
      return { ...fresh, id: type, enabled: true, params: { ...fresh.params, ...params } };
    };
    const chained = executor.applyEffects(base, [node('unsharp-mask', { stdDev: 2, scale: 3, threshold: 0 }), node('gaussian-blur', { stdDevX: 2, stdDevY: 2 })], input.size, input.size, null);
    chained.framebuffer!.bind();
    const downstream = read();
    executor.release(chained);
    return { fixed, legacy, downstream };
  }, { size, threshold, legacy: legacyUnsharp, base: Array.from({ length: size * size }, (_, p) => basePixel(p % size, Math.floor(p / size))).flat() });
}

describe('Unsharp Mask never writes negative light or rewrites hidden RGB (real WebGL2, RGBA16F)', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  for (const threshold of [0, 0.05]) {
    it(`threshold ${threshold}: floors at min(base, 0), keeps HDR and alpha-0 pixels, and matches the old shader elsewhere`, async () => {
      const page = await host.browser.newPage();
      await page.goto(host.url);
      const { fixed, legacy, downstream } = await runFixture(page, threshold);
      let wentNegative = 0, identical = 0;
      for (let p = 0; p < size * size; p++) {
        const x = p % size, y = Math.floor(p / size);
        const src = basePixel(x, y);
        const out = fixed.slice(p * 4, p * 4 + 4), old = legacy.slice(p * 4, p * 4 + 4);
        if (src[3] === 0) {
          expect(out, `alpha-0 pixel ${x},${y}`).toEqual(src);
          continue;
        }
        const floors = src.slice(0, 3).map(v => Math.min(v, 0));
        if (old.slice(0, 3).some((v, c) => v < floors[c]!)) {
          wentNegative++;
          out.slice(0, 3).forEach((v, c) => expect(v).toBeGreaterThanOrEqual(floors[c]!));
          continue;
        }
        expect(out, `pixel ${x},${y} must match the old shader bit for bit`).toEqual(old);
        identical++;
      }
      // The fixture discriminates (the old shader went negative) and covers plenty of unchanged pixels.
      expect(wentNegative).toBeGreaterThanOrEqual(12 * 7);
      expect(identical).toBeGreaterThanOrEqual(12 * 8);
      expect(fixed[(0 * size + 14) * 4]).toBeGreaterThan(1);
      // Downstream Gaussian Blur over visible pixels never goes below the negative input's floor.
      for (let p = 0; p < 10 * size; p++) {
        const x = p % size;
        if (x < 12) downstream.slice(p * 4, p * 4 + 3).forEach(v => expect(v, `downstream pixel ${p}`).toBeGreaterThanOrEqual(0));
      }
      await page.close();
    }, 60_000);
  }
});
