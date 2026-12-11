import { type Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchModuleBrowser } from '@/test/moduleBrowser';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

describe('subject-safe Gaussian native sampling', () => {
  let browser: Browser;
  let host: Awaited<ReturnType<typeof startModuleBrowserServer>>;
  beforeAll(async () => {
    host = await startModuleBrowserServer();
    try { browser = await launchModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }
    catch (error) { await host.server.close(); throw error; }
  }, 60_000);
  afterAll(async () => { try { await browser?.close(); } finally { await host?.server.close(); } }, 60_000);
  it.each([false, true])('excludes feather and subject samples and matches all-ones legacy (RGBA8=%s)', async fallback => {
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
        const width = 32, height = 8, canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false });
        if (!gl || (!fallback && !gl.getExtension('EXT_color_buffer_float'))) throw new Error('Required WebGL2 storage unavailable');
        gl.disable(gl.BLEND);
        const formats = { internalFormat: fallback ? gl.RGBA8 : gl.RGBA16F, format: gl.RGBA, type: fallback ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT };
        const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl), executor = new OpExecutor(gl, formats, pool, quad);
        const source = new Texture(gl, { width, height, ...formats }), mask = new Texture(gl, { width, height, ...formats });
        const data = new Uint8Array(width * height * 4), coverage = new Uint8Array(data.length);
        for (let i = 0; i < width * height; i++) {
          const x = i % width;
          data.set(x >= 14 && x <= 18 ? [255, 0, 0, 128] : [0, 128, 0, 128], i * 4);
          coverage.set([x >= 14 && x <= 18 ? 0 : x === 13 || x === 19 ? 128 : 255, 0, 0, 255], i * 4);
        }
        source.uploadPixels(fallback ? data : Float32Array.from(data, v => v / 255), gl.RGBA, fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
        const node = { id: 'blur', type: 'gaussian-blur' as const, enabled: true, params: { stdDevX: 2, stdDevY: 2, subjectSafeMask: true } };
        const read = (safe: boolean, enabled = true) => {
          const effect = enabled ? node : { ...node, params: { ...node.params, subjectSafeMask: false } };
          const out = executor.applyEffects(source, [effect], width, height, null, safe ? mask : null);
          try {
            if (!out.framebuffer) throw new Error('Missing output');
            out.framebuffer.bind();
            const pixels = fallback ? new Uint8Array(data.length) : new Float32Array(data.length);
            gl.readPixels(0, 0, width, height, gl.RGBA, fallback ? gl.UNSIGNED_BYTE : gl.FLOAT, pixels);
            if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL error');
            return Array.from(pixels, value => fallback ? value / 255 : value);
          } finally { executor.release(out); }
        };
        try {
          mask.uploadPixels(fallback ? coverage : Float32Array.from(coverage, v => v / 255), gl.RGBA, fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
          const safe = read(true), old = read(false), disabled = read(true, false);
          if (disabled.some((value, i) => value !== old[i])) throw new Error('Disabled flag changed the existing blur');
          for (const x of [12, 13, 19, 20]) {
            const index = (4 * width + x) * 4;
            if (safe[index] > 0.02 || Math.abs(safe[index + 1] - 128 / 255) > 0.025 || Math.abs(safe[index + 3] - 128 / 255) > 0.025) throw new Error(`Subject bleed or alpha error at ${x}: ${safe.slice(index, index + 4)}`);
            if (old[index] < 0.02) throw new Error('Control did not detect bleed');
          }
          for (let i = 0; i < coverage.length; i += 4) coverage[i] = 255;
          mask.uploadPixels(fallback ? coverage : Float32Array.from(coverage, v => v / 255), gl.RGBA, fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
          for (let i = 0; i < width * height; i++) data[i * 4 + 3] = 32 + (i % width) * 7;
          source.uploadPixels(fallback ? data : Float32Array.from(data, v => v / 255), gl.RGBA, fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
          const unmasked = read(false), all = read(true);
          const allOnesError = Math.max(...all.map((value, i) => Math.abs(value - unmasked[i])));
          for (let i = 0; i < width * height; i++) {
            const x = i % width;
            data.set([0, 96 + x, 0, 255], i * 4);
            coverage[i * 4] = x >= 14 && x <= 18 ? 0 : x === 13 || x === 19 ? 128 : 255;
          }
          source.uploadPixels(fallback ? data : Float32Array.from(data, v => v / 255), gl.RGBA, fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
          const pureBackground = read(false);
          for (let i = 0; i < width * height; i++) {
            const x = i % width;
            if (x >= 14 && x <= 18) data.set([255, 0, 0, 255], i * 4);
          }
          source.uploadPixels(fallback ? data : Float32Array.from(data, v => v / 255), gl.RGBA, fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
          mask.uploadPixels(fallback ? coverage : Float32Array.from(coverage, v => v / 255), gl.RGBA, fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
          const gradient = read(true);
          for (let i = 3; i < gradient.length; i += 4) {
            if (gradient[i] !== 1) throw new Error(`Opaque alpha changed at ${i}: ${gradient[i]}`);
          }
          let gradientError = 0;
          for (const x of [12, 13, 19, 20]) {
            const index = (4 * width + x) * 4;
            gradientError = Math.max(gradientError, ...gradient.slice(index, index + 4).map((value, channel) => Math.abs(value - pureBackground[index + channel])));
          }
          return { allOnesError, gradientError };
        } finally { executor.dispose(); pool.dispose(); quad.destroy(); source.destroy(); mask.destroy(); }
      }, fallback);
      console.info(`RGBA8=${fallback}: all-ones max error ${result.allOnesError}, gradient edge max error ${result.gradientError}`);
      expect(result.allOnesError).toBeLessThanOrEqual(1 / 255);
      expect(result.gradientError).toBeLessThan(0.025);
    } finally { await page.close(); }
  });
});
