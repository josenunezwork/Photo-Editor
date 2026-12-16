import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

/**
 * The GPU executor against the CPU twin (`@/engine/ops/edgeSafeDetail`) on RGBA16F, and older nodes against the old
 * per-channel formulas: a Sharpen or Clarity node without `edgeSafe: 1` must still run the old shader.
 */
let host: Awaited<ReturnType<typeof startModuleBrowser>>;
let browser: Browser;
beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); browser = host.browser; }, 60_000);
afterAll(async () => { await host?.close(); }, 60_000);

it('renders the edge-safe rule as the CPU twin does, and older nodes with the old formulas', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(host.url);
    const result = await page.evaluate(async () => {
      const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, rule] = await Promise.all([
        (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('@/engine/ops/executor')>,
        (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
        (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
        (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
        (0, eval)('import("/src/engine/ops/edgeSafeDetail.ts")') as Promise<typeof import('@/engine/ops/edgeSafeDetail')>,
      ]);
      const width = 40, height = 24;
      const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false, antialias: false });
      if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Required WebGL2 storage unavailable');
      gl.disable(gl.BLEND);
      const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
      const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl), executor = new OpExecutor(gl, formats, pool, quad);
      const source = new Texture(gl, { width, height, ...formats });
      const pixels = new Float32Array(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const hash = ((x * 73856093) ^ (y * 19349663)) >>> 0;
        const ink = (x >= 12 && x < 16) || (y >= 14 && y < 16);
        const rgb = ink ? [0.06, 0.07, 0.1] : x >= 28 ? [0.55, 0.05, 0.3] : [0.45, 0.46, 0.44];
        const alpha = x < 2 && y < 2 ? 0 : 1;
        pixels.set([...rgb.map((v, c) => v * (1 + (((hash >>> (c * 8)) & 0xff) / 255 - 0.5) * 0.08)), alpha], (y * width + x) * 4);
      }
      source.uploadPixels(pixels, gl.RGBA, gl.FLOAT);
      const read = (node: { type: 'sharpen' | 'clarity' | 'gaussian-blur'; params: Record<string, number> }) => {
        const output = executor.applyEffects(source, [{ id: 'n', enabled: true, ...node }], width, height, null);
        try {
          output.framebuffer!.bind();
          const out = new Float32Array(width * height * 4);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, out);
          if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL error');
          return out;
        } finally { executor.release(output); }
      };
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, source.handle, 0);
      const base = new Float32Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, base);
      gl.deleteFramebuffer(fb);
      const lightness = (i: number) => rule.linearLightness(base[i * 4]!, base[i * 4 + 1]!, base[i * 4 + 2]!);
      const errors: Record<string, number> = {};
      const compare = (label: string, sigma: number, node: Parameters<typeof read>[0], expected: (i: number, blur: Float32Array, out: number[]) => void) => {
        const blur = read({ type: 'gaussian-blur', params: { stdDevX: sigma, stdDevY: sigma } });
        const actual = read(node);
        let worst = 0;
        const out = [0, 0, 0];
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const i = y * width + x;
          if (base[i * 4 + 3] === 0) continue;
          expected(i, blur, out);
          for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(actual[i * 4 + c]! - out[c]!) / Math.max(1, Math.abs(out[c]!)));
          if (actual[i * 4 + 3] !== base[i * 4 + 3]) worst = Infinity;
        }
        errors[label] = worst;
      };
      const edgeSafe = (gainAt: (i: number) => number, threshold: number) => (i: number, blur: Float32Array, out: number[]) => {
        const x = i % width, y = Math.floor(i / width);
        let lo = lightness(i), hi = lo;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const n = Math.min(height - 1, Math.max(0, y + dy)) * width + Math.min(width - 1, Math.max(0, x + dx));
          if (base[n * 4 + 3] === 0) continue;
          lo = Math.min(lo, lightness(n)); hi = Math.max(hi, lightness(n));
        }
        rule.edgeSafeDetailLinear(base[i * 4]!, base[i * 4 + 1]!, base[i * 4 + 2]!,
          rule.linearLightness(blur[i * 4]!, blur[i * 4 + 1]!, blur[i * 4 + 2]!), lo, hi, gainAt(i), threshold, out);
      };
      const clarityGainAt = (amount: number) => (i: number) => rule.clarityGain(amount, base[i * 4]!, base[i * 4 + 1]!, base[i * 4 + 2]!);
      compare('edge-safe sharpen', 1.5, { type: 'sharpen', params: { stdDev: 1.5, scale: 1.2, threshold: 0, edgeSafe: 1 } }, edgeSafe(() => 1.2, 0));
      compare('edge-safe sharpen threshold', 0.75, { type: 'sharpen', params: { stdDev: 0.75, scale: 0.6, threshold: 0.02, edgeSafe: 1 } }, edgeSafe(() => 0.6, 0.02));
      compare('edge-safe clarity', 6, { type: 'clarity', params: { amount: 0.5, radius: 6, edgeSafe: 1 } }, edgeSafe(clarityGainAt(0.5), 0));
      compare('edge-safe clarity negative', 6, { type: 'clarity', params: { amount: -0.5, radius: 6, edgeSafe: 1 } }, edgeSafe(clarityGainAt(-0.5), 0));
      compare('old sharpen', 1.5, { type: 'sharpen', params: { stdDev: 1.5, scale: 1.2, threshold: 0 } }, (i, blur, out) => {
        for (let c = 0; c < 3; c++) out[c] = base[i * 4 + c]! + 1.2 * (base[i * 4 + c]! - blur[i * 4 + c]!);
      });
      compare('old clarity', 6, { type: 'clarity', params: { amount: 0.5, radius: 6 } }, (i, blur, out) => {
        const gain = clarityGainAt(0.5)(i);
        for (let c = 0; c < 3; c++) out[c] = Math.max(0, base[i * 4 + c]! + gain * (base[i * 4 + c]! - blur[i * 4 + c]!));
      });
      return errors;
    });
    console.info('edge-safe GPU vs CPU twin, worst relative error per case:', JSON.stringify(result));
    // RGBA16F stores about three decimal digits.
    for (const error of Object.values(result)) expect(error).toBeLessThan(2e-3);
  } finally {
    await page.close();
  }
}, 120_000);
