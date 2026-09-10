import { type Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchModuleBrowser } from '@/test/moduleBrowser';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

/** Real executor, native destinations and an independent normalized FIR alpha oracle. */
describe('Gaussian native alpha contract', () => {
  let browser: Browser;
  let host: Awaited<ReturnType<typeof startModuleBrowserServer>>;
  beforeAll(async () => {
    host = await startModuleBrowserServer();
    try { browser = await launchModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }
    catch (error) { await host.server.close(); throw error; }
  });
  afterAll(async () => { try { await browser?.close(); } finally { await host?.server.close(); } });

  it.each([false, true])('preserves constant alpha exactly and convolves transparent edges (RGBA8=%s)', async fallback => {
    const page = await browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async fallback => {
        const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }] = await Promise.all([
          (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('./executor')>,
          (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
          (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
          (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
        ]);
        const canvas = document.createElement('canvas');
        const width = 9, height = 5;
        canvas.width = width; canvas.height = height;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false });
        if (!gl || (!fallback && !gl.getExtension('EXT_color_buffer_float'))) throw new Error('Required WebGL2 storage unavailable');
        gl.disable(gl.BLEND);
        const formats = { internalFormat: fallback ? gl.RGBA8 : gl.RGBA16F, format: gl.RGBA, type: fallback ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT };
        const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl);
        const executor = new OpExecutor(gl, formats, pool, quad);
        const source = new Texture(gl, { width, height, ...formats });
        const upload = (alpha: readonly number[]) => {
          // Hidden blue must contribute no color; every visible sample is pure linear red.
          const pixels = new Float32Array(width * height * 4);
          for (let pixel = 0; pixel < alpha.length; pixel++) pixels.set([alpha[pixel] ? 1 : 0, 0, alpha[pixel] ? 0 : 1, alpha[pixel]], pixel * 4);
          source.uploadPixels(fallback ? Uint8Array.from(pixels, value => value * 255) : pixels, gl.RGBA, fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
        };
        const read = (x: number, y: number) => {
          const applied = executor.applyEffects(source, [{ id: 'blur', type: 'gaussian-blur', enabled: true, params: { stdDevX: x, stdDevY: y } }], width, height);
          try {
            if (!applied.framebuffer || applied.texture.internalFormat !== formats.internalFormat) throw new Error('Wrong Gaussian destination');
            applied.framebuffer.bind();
            const pixels = fallback ? new Uint8Array(width * height * 4) : new Float32Array(width * height * 4);
            gl.readPixels(0, 0, width, height, gl.RGBA, fallback ? gl.UNSIGNED_BYTE : gl.FLOAT, pixels);
            if (gl.getError() !== gl.NO_ERROR) throw new Error('Gaussian WebGL error');
            return Array.from(pixels, value => fallback ? value / 255 : value);
          } finally { executor.release(applied); }
        };
        let exactConstantChannels = 0, transparentChannels = 0;
        try {
          // Identity, single-axis, separable FIR, direct cap and pyramid paths.
          for (const alpha of [1, fallback ? 128 / 255 : 0.5, 0]) {
            upload(new Array<number>(width * height).fill(alpha));
            for (const sigma of [0, 0.75, 1.25, 8, 40, 80]) {
              for (const [x, y] of [[sigma, 0], [0, sigma], [sigma, sigma]]) {
                const pixels = read(x, y);
                for (let index = 3; index < pixels.length; index += 4) {
                  if (pixels[index] !== alpha) throw new Error(`Constant alpha ${pixels[index]} != ${alpha} at ${index}, sigma=${x},${y}`);
                  exactConstantChannels++;
                }
              }
            }
          }
          // One axis at a time gives exactly one destination quantization. This CPU
          // oracle follows GIMP_ALGORITHMS §4.1, without importing production kernel math.
          const sigma = 1.25, length = Math.ceil(sigma * 6.5) | 1, half = (length - 1) / 2;
          const weights = Array.from({ length }, (_, i) => Math.exp(-((i - half) ** 2) / (2 * sigma ** 2)));
          const weightSum = weights.reduce((a, b) => a + b, 0);
          // One magnitude-dependent native step plus 16 float32 roundoffs for
          // this nine-tap FIR. Constant alpha above always requires exact equality.
          const arithmetic = 16 * 2 ** -24;
          const bound = (expected: number) => arithmetic + (fallback ? 1 / 255
            : expected + arithmetic < 2 ** -14 ? 2 ** -24 : 2 ** (Math.floor(Math.log2(expected + arithmetic)) - 10));
          for (const axis of [0, 1]) {
            const alpha = Array.from({ length: width * height }, (_, pixel) => ((pixel % width + Math.floor(pixel / width)) % 4 === 0 ? 1 : 0));
            upload(alpha);
            const pixels = read(axis === 0 ? sigma : 0, axis === 1 ? sigma : 0);
            let spread = false;
            for (let pixel = 0; pixel < alpha.length; pixel++) {
              const x = pixel % width, y = Math.floor(pixel / width);
              let expected = 0;
              for (let tap = -half; tap <= half; tap++) {
                const sx = Math.max(0, Math.min(width - 1, x + (axis === 0 ? tap : 0)));
                const sy = Math.max(0, Math.min(height - 1, y + (axis === 1 ? tap : 0)));
                expected += weights[tap + half] * alpha[sy * width + sx] / weightSum;
              }
              const at = pixel * 4, actual = pixels[at + 3];
              if (Math.abs(actual - expected) > bound(expected)) throw new Error(`Fractional alpha ${actual} != ${expected} at ${pixel}, axis=${axis}`);
              if (pixels[at + 1] !== 0 || pixels[at + 2] !== 0 || Math.abs(pixels[at] - 1) > bound(1)) throw new Error(`Hidden color bled at ${pixel}, axis=${axis}`);
              spread ||= actual > 0 && actual < 1 && actual !== alpha[pixel];
              transparentChannels++;
            }
            if (!spread) throw new Error('Gaussian did not spread alpha across transparent edges');
          }
          return { exactConstantChannels, transparentChannels };
        } finally { executor.dispose(); pool.dispose(); quad.destroy(); source.destroy(); }
      }, fallback);
      expect(result).toEqual({ exactConstantChannels: 2430, transparentChannels: 90 });
    } finally { await page.close(); }
  });
});
