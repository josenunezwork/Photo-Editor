import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

/**
 * Motion Blur and Radial Blur through the real OpExecutor. Nodes carrying `smoothTaps: 1` read every tap with
 * `sampleBilinear`; nodes without it must render exactly as before, so the pre-fix shader text is rebuilt from the
 * shipped text (pinned by hash to main at 1f1cd5b9e7), preloaded into a second executor's program cache under the
 * same keys, and compared byte for byte.
 */
const LEGACY_SHADER_SHA256: Record<string, string> = {
  'motion-blur': '481c9a622e7cccb228cd1a1a383cff2171028a720d21bac48ce9e45273d09f93',
  'motion-blur-strided': 'a170bb527962bb4690342ced4cf107eeb3ab328e3855508357b9f0620b62f5ea',
  'radial-blur': '16c0f5c38813b66df091033610439fd9e03ef129f88a7dd28d5115bbef7f8da5',
};

async function legacyBlurShaders(): Promise<Record<string, string>> {
  const [{ createHash }, blur, { bilinearGLSL }] = await Promise.all([import('node:crypto'), import('./blur'), import('./shared')]);
  const derive = (source: string, sampler: string) => source.replace(`${bilinearGLSL}\n`, '').replace(/^vec4 tap\(.*\n/m, '')
    .replace('uniform int uSmooth;\nuniform vec2 uTexel;\n', '').replaceAll('tap(', `texture(${sampler}, `);
  const legacy: Record<string, string> = {
    'motion-blur': derive(blur.motionBlurFragmentShader, 'uSource'),
    'motion-blur-strided': derive(blur.motionBlurStridedFragmentShader, 'uOriginal'),
    'radial-blur': blur.radialBlurFragmentShader.replace(`${bilinearGLSL}\n`, '')
      .replace('uniform int uSmooth;\nuniform int uTaps;\nuniform int uLast;\nuniform vec2 uTexel;\n', '')
      .replace(/ {2}if \(uSmooth != 0\) \{[\s\S]*?\n {2}\}\n/, ''),
  };
  for (const [key, source] of Object.entries(legacy)) {
    expect(createHash('sha256').update(source).digest('hex'), `${key}: rebuilt pre-fix text`).toBe(LEGACY_SHADER_SHA256[key]);
  }
  return legacy;
}

type BlurCase = { type: 'motion-blur' | 'radial-blur'; params: Record<string, number | string>; exact?: boolean; legacy?: boolean };
const BLUR_SIZE = 96;

/** Opaque varied colour in the top half; an opaque red square in a transparent hidden-blue field in the bottom half. */
function blurSourcePixel(x: number, y: number): number[] {
  if (y < BLUR_SIZE / 2) return [((x * 7) % 16) / 15, ((y * 5) % 16) / 15, ((x + y) % 8) / 7, 1];
  return x >= 30 && x < 66 && y >= 56 && y < 88 ? [1, 0, 0, 1] : [0, 0, 1, 0];
}

async function renderBlurs(
  page: Page, cases: BlurCase[], legacy: Record<string, string>,
  size = BLUR_SIZE, pixel: (x: number, y: number) => number[] = blurSourcePixel,
): Promise<number[][]> {
  return page.evaluate(async input => {
    const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, { createAdjustmentNode }] = await Promise.all([
      (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('@/engine/ops/executor')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('@/engine/ops/registry')>,
    ]);
    const size = input.size;
    const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false, antialias: false });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Required WebGL2 storage unavailable');
    gl.disable(gl.BLEND);
    const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
    const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl);
    const shipped = new OpExecutor(gl, formats, pool, quad), older = new OpExecutor(gl, formats, pool, quad);
    for (const [key, source] of Object.entries(input.legacy)) older.programCache.get(key, source);
    const source = new Texture(gl, { width: size, height: size, ...formats });
    source.uploadPixels(Float32Array.from(input.pixels), gl.RGBA, gl.FLOAT);
    return input.cases.map(entry => {
      const executor = entry.legacy ? older : shipped;
      const base = createAdjustmentNode(entry.type);
      const nodes = [{ ...base, id: 'n', enabled: true, params: { ...base.params, ...entry.params } }];
      const run = () => executor.applyEffects(source, nodes, size, size, null);
      const output = entry.exact ? executor.withExactSpatialOps(run) : run();
      try {
        output.framebuffer!.bind();
        const pixels = new Float32Array(size * size * 4);
        gl.readPixels(0, 0, size, size, gl.RGBA, gl.FLOAT, pixels);
        if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL error');
        return Array.from(pixels);
      } finally { executor.release(output); }
    });
  }, { cases, legacy, size, pixels: Array.from({ length: size * size }, (_, p) => pixel(p % size, Math.floor(p / size))).flat() });
}

describe('Motion Blur and Radial Blur smooth taps (real WebGL2, RGBA16F)', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  let page: Page;
  let legacy: Record<string, string>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    page = await host.browser.newPage();
    await page.goto(host.url);
    legacy = await legacyBlurShaders();
  }, 180_000);
  afterAll(async () => { await host?.close(); }, 180_000);

  it('Motion Blur nodes without the setting render byte for byte as before (direct and strided, every angle)', async () => {
    const cases: BlurCase[] = [];
    for (const angle of [0, 30, 45, -90, 135]) for (const distance of [10, 60]) cases.push({ type: 'motion-blur', params: { distance, angle } });
    const shipped = await renderBlurs(page, cases, legacy);
    const older = await renderBlurs(page, cases.map(entry => ({ ...entry, legacy: true })), legacy);
    shipped.forEach((pixels, i) => expect(pixels.every((v, k) => Object.is(v, older[i]![k])), JSON.stringify(cases[i])).toBe(true));
  }, 180_000);

  it('Radial Blur with the setting sweeps a continuous arc and streak instead of separate copies', async () => {
    // 512 px: a white spoke from radius 200 to 250 (3 px thick) and a white tangential bar 200 px above the centre, on black.
    const size = 512, c = 256;
    const spoke = (x: number, y: number) => {
      const white = (Math.abs(y - c) <= 1 && x - c >= 200 && x - c <= 250) || (Math.abs(y - c + 200) <= 1 && Math.abs(x - c) <= 30);
      return white ? [1, 1, 1, 1] : [0, 0, 0, 1];
    };
    const spin = { mode: 'spin', amount: 100 }, zoom = { mode: 'zoom', amount: 100 };
    const [smoothSpin, oldSpin, smoothZoom, oldZoom] = await renderBlurs(page, [
      { type: 'radial-blur', params: { ...spin, smoothTaps: 1 } },
      { type: 'radial-blur', params: spin },
      { type: 'radial-blur', params: { ...zoom, smoothTaps: 1 } },
      { type: 'radial-blur', params: zoom },
    ], legacy, size, spoke);
    const at = (pixels: number[], x: number, y: number) => pixels[(Math.round(y) * size + Math.round(x)) * 4]!;
    // Along the arc at radius 225 within +-0.2 rad of the spoke (the sweep is +-0.3 rad).
    const arc = (pixels: number[]) => Array.from({ length: 81 }, (_, k) => { const a = -0.2 + k * 0.005; return at(pixels, c + 225 * Math.cos(a), c + 225 * Math.sin(a)); });
    // Along the zoom streak of the bar, radius 160 to 240 on the vertical through the centre.
    const streak = (pixels: number[]) => Array.from({ length: 81 }, (_, k) => at(pixels, c, c - 160 - k));
    const spread = (values: number[]) => ({ min: Math.min(...values), mean: values.reduce((t, v) => t + v, 0) / values.length });
    const [s, o, sz, oz] = [spread(arc(smoothSpin!)), spread(arc(oldSpin!)), spread(streak(smoothZoom!)), spread(streak(oldZoom!))];
    console.info(`radial arc min/mean smooth ${s.min.toFixed(4)}/${s.mean.toFixed(4)} older ${o.min.toFixed(4)}/${o.mean.toFixed(4)}; `
      + `zoom streak smooth ${sz.min.toFixed(4)}/${sz.mean.toFixed(4)} older ${oz.min.toFixed(4)}/${oz.mean.toFixed(4)}`);
    expect(s.min).toBeGreaterThan(s.mean * 0.5);
    expect(o.min).toBeLessThan(o.mean * 0.1);
    expect(sz.min).toBeGreaterThan(sz.mean * 0.5);
    expect(oz.min).toBeLessThan(oz.mean * 0.1);
  }, 180_000);

  it('Radial Blur with the setting stays continuous at the far corner of an off-centre blur', async () => {
    // Centre at the bottom-left corner (row 0 of the upload); a 1 px diagonal spoke from radius 300 to 350.
    const size = 256;
    const spoke = (x: number, y: number) => {
      const r = Math.hypot(x, y);
      return x === y && r >= 300 && r <= 350 ? [1, 1, 1, 1] : [0, 0, 0, 1];
    };
    const [out] = await renderBlurs(page, [{ type: 'radial-blur', params: { mode: 'spin', amount: 11, centerX: 0, centerY: 1, smoothTaps: 1 } }], legacy, size, spoke);
    // The arc at radius 320 within +-0.02 rad of the spoke (the sweep is +-0.033 rad).
    const arc = Array.from({ length: 41 }, (_, k) => {
      const a = Math.PI / 4 - 0.02 + k * 0.001;
      return out![(Math.round(320 * Math.sin(a)) * size + Math.round(320 * Math.cos(a))) * 4]!;
    });
    const min = Math.min(...arc), mean = arc.reduce((t, v) => t + v, 0) / arc.length;
    console.info(`off-centre radial arc min/mean ${min.toFixed(4)}/${mean.toFixed(4)}`);
    expect(min).toBeGreaterThan(mean * 0.5);
  }, 180_000);
});
