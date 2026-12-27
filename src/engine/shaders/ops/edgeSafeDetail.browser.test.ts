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
    const { errors: result, floored, calmDiff, resetExact } = await page.evaluate(async () => {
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
      let floored = 0;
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
        return actual;
      };
      const range = (i: number): [number, number] => {
        const x = i % width, y = Math.floor(i / width);
        let lo = lightness(i), hi = lo;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const n = Math.min(height - 1, Math.max(0, y + dy)) * width + Math.min(width - 1, Math.max(0, x + dx));
          if (base[n * 4 + 3] === 0) continue;
          lo = Math.min(lo, lightness(n)); hi = Math.max(hi, lightness(n));
        }
        return [lo, hi];
      };
      const sharpen = (amount: number, threshold: number, calm = 0) => (i: number, blur: Float32Array, out: number[]) => {
        const [lo, hi] = range(i);
        rule.edgeSafeDetailLinear(base[i * 4]!, base[i * 4 + 1]!, base[i * 4 + 2]!,
          rule.linearLightness(blur[i * 4]!, blur[i * 4 + 1]!, blur[i * 4 + 2]!), lo, hi, amount, threshold, false, out, calm);
      };
      // The guided filter's blurs run on the executor's own Gaussian, so this isolates the shaders' arithmetic.
      const blurPixels = (values: Float32Array, sigma: number) => {
        const texture = new Texture(gl, { width, height, ...formats });
        texture.uploadPixels(values, gl.RGBA, gl.FLOAT);
        const blurred = executor.blurTexture(texture, width, height, sigma);
        const out = new Float32Array(width * height * 4);
        blurred.bind();
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, out);
        pool.release(blurred);
        texture.destroy();
        return out;
      };
      const guidedBase = (sigma: number) => {
        const packed = new Float32Array(width * height * 4);
        for (let i = 0; i < width * height; i++) packed.set([lightness(i), lightness(i) ** 2, 0, base[i * 4 + 3]!], i * 4);
        const moments = blurPixels(packed, sigma);
        const coefficients = new Float32Array(width * height * 4);
        for (let i = 0; i < width * height; i++) {
          const mean = moments[i * 4]!, variance = Math.max(0, moments[i * 4 + 1]! - mean * mean);
          const a = variance / (variance + rule.CLARITY_EPS);
          coefficients.set([a, mean - a * mean, 0, base[i * 4 + 3]!], i * 4);
        }
        const ab = blurPixels(coefficients, sigma);
        return (i: number) => ab[i * 4]! * lightness(i) + ab[i * 4 + 1]!;
      };
      const clarity = (amount: number, radius: number) => {
        const baseL = guidedBase(rule.clarityGuideSigma(radius));
        return (i: number, _blur: Float32Array, out: number[]) => {
          const [lo, hi] = range(i);
          rule.edgeSafeDetailLinear(base[i * 4]!, base[i * 4 + 1]!, base[i * 4 + 2]!, baseL(i), lo, hi, amount, 0, true, out);
        };
      };
      const clarityGainAt = (amount: number) => (i: number) => {
        const c = [0, 1, 2].map(k => Math.min(1, Math.max(0, base[i * 4 + k]!)));
        const encode = (v: number) => v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
        const luma = encode(c[0]!) * 0.2126 + encode(c[1]!) * 0.7152 + encode(c[2]!) * 0.0722;
        return amount * (0.5 + 0.5 * (1 - Math.abs(luma * 2 - 1))) * 2;
      };
      const plain = compare('edge-safe sharpen', 1.5, { type: 'sharpen', params: { stdDev: 1.5, scale: 1.2, threshold: 0, edgeSafe: 1 } }, sharpen(1.2, 0));
      const calmOut = compare('edge-safe sharpen calm flats', 1.5, { type: 'sharpen', params: { stdDev: 1.5, scale: 1.2, threshold: 0, edgeSafe: 1, calmFlats: 1 } }, sharpen(1.2, 0, rule.sharpenCalmFloor(1.5)));
      const plainAfter = read({ type: 'sharpen', params: { stdDev: 1.5, scale: 1.2, threshold: 0, edgeSafe: 1 } });
      let calmDiff = 0;
      let resetExact = true;
      for (let i = 0; i < plain.length; i++) {
        calmDiff = Math.max(calmDiff, Math.abs(plain[i]! - calmOut[i]!));
        if (plain[i] !== plainAfter[i]) resetExact = false;
      }
      compare('edge-safe sharpen threshold', 0.75, { type: 'sharpen', params: { stdDev: 0.75, scale: 0.6, threshold: 0.02, edgeSafe: 1 } }, sharpen(0.6, 0.02));
      compare('edge-safe clarity', 6, { type: 'clarity', params: { amount: 0.5, radius: 12, edgeSafe: 1 } }, clarity(0.5, 12));
      compare('edge-safe clarity negative', 6, { type: 'clarity', params: { amount: -0.5, radius: 12, edgeSafe: 1 } }, clarity(-0.5, 12));
      // No detail, no change: a sub-pixel blur returns the layer exactly (8-bit exports of tiny documents stay unchanged).
      compare('edge-safe sharpen at a sub-pixel radius', 0.024, { type: 'sharpen', params: { stdDev: 0.024, scale: 0.9, threshold: 0, edgeSafe: 1 } },
        (i, _blur, out) => { for (let c = 0; c < 3; c++) out[c] = base[i * 4 + c]!; });
      compare('old sharpen', 1.5, { type: 'sharpen', params: { stdDev: 1.5, scale: 1.2, threshold: 0 } }, (i, blur, out) => {
        // The per-channel shader never writes light below zero (unsharpAlpha.browser.test.ts); the dark ink here reaches that floor.
        for (let c = 0; c < 3; c++) {
          const v = base[i * 4 + c]!, raw = v + 1.2 * (v - blur[i * 4 + c]!), floor = Math.min(v, 0);
          if (raw < floor) floored += 1;
          out[c] = Math.max(raw, floor);
        }
      });
      compare('old clarity', 6, { type: 'clarity', params: { amount: 0.5, radius: 6 } }, (i, blur, out) => {
        const gain = clarityGainAt(0.5)(i);
        for (let c = 0; c < 3; c++) out[c] = Math.max(0, base[i * 4 + c]! + gain * (base[i * 4 + c]! - blur[i * 4 + c]!));
      });
      return { errors, floored, calmDiff, resetExact };
    });
    console.info('edge-safe GPU vs CPU twin, worst relative error per case:', JSON.stringify(result));
    // RGBA16F stores about three decimal digits. Clarity's guided coefficients pass through two half-float targets; a
    // one-unit rounding difference there (GPU write vs upload) is amplified by the gain and by Oklab's cube on saturated
    // colours, to under 0.6 % of a channel (well under 0.1 L*).
    for (const [label, error] of Object.entries(result)) expect(error).toBeLessThan(label.startsWith('edge-safe clarity') ? 6e-3 : 2e-3);
    expect(result['edge-safe sharpen at a sub-pixel radius']).toBe(0);
    expect(floored).toBeGreaterThan(0);
    expect(calmDiff).toBeGreaterThan(0.01);
    expect(resetExact).toBe(true);
  } finally {
    await page.close();
  }
}, 120_000);
