import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

let host: Awaited<ReturnType<typeof startModuleBrowser>>;
let browser: Browser;
beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); browser = host.browser; }, 60_000);
afterAll(async () => { await host?.close(); }, 60_000);

it('prepares the exact programs used by every default and Look without changing rendered pixels', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(host.url);
    const result = await page.evaluate(async () => {
      const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, registry, presets, preparation] = await Promise.all([
        (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('./executor')>, (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
        (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>, (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
        (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('./registry')>, (0, eval)('import("/src/engine/ops/presets.ts")') as Promise<typeof import('./presets')>,
        (0, eval)('import("/src/engine/ops/programPreparation.ts")') as Promise<typeof import('./programPreparation')>,
      ]);
      const width = 9, height = 5;
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2', { premultipliedAlpha: false });
      if (!gl) throw new Error('WebGL2 unavailable');
      const formats = { internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
      const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl);
      const source = new Texture(gl, { width, height, ...formats });
      const pixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? (i % 3) * 127 : (i * 31) % 255);
      source.uploadPixels(pixels, gl.RGBA, gl.UNSIGNED_BYTE);
      const cold = new OpExecutor(gl, formats, pool, quad);
      const warm = new OpExecutor(gl, formats, pool, quad);
      const cases = [
        ...registry.OP_DEFINITIONS.filter(op => op.type !== '3d-lut').map(op => [registry.createAdjustmentNode(op.type)]),
        ...presets.OP_PRESETS.map(preset => presets.instantiateOpPresetNodes(preset, 'shader-proof')),
      ];
      let comparisons = 0;
      try {
        for (const nodes of cases) {
          warm.programCache.clear();
          const planned = [...preparation.sharedPreviewPrograms, ...nodes.flatMap(node => preparation.programsForNode(node, width, height))];
          for (const recipe of planned) warm.programCache.warm(recipe.key, recipe.fragment);
          while (warm.programCache.poll()) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          const prepared = new Set(warm.programCache.states().map(entry => entry.key));
          const render = (executor: typeof cold) => {
            const output = executor.applyEffects(source, nodes, width, height);
            try {
              if (!output.framebuffer) throw new Error('Missing effect framebuffer');
              output.framebuffer.bind();
              const bytes = new Uint8Array(width * height * 4);
              gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
              if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL error');
              return bytes;
            } finally { executor.release(output); }
          };
          const before = render(cold), after = render(warm);
          if (before.some((value, i) => value !== after[i])) throw new Error('Warmed pixels differ: ' + nodes.map(node => node.type).join(','));
          for (const entry of warm.programCache.states()) {
            if (!prepared.has(entry.key)) throw new Error('Unprepared shader: ' + entry.key + ' for ' + nodes.map(node => node.type).join(','));
          }
          comparisons += 1;
        }
        return { comparisons, expected: cases.length };
      } finally { cold.dispose(); warm.dispose(); source.destroy(); pool.dispose(); quad.destroy(); }
    });
    expect(result.comparisons).toBe(result.expected);
    expect(result.comparisons).toBeGreaterThan(60);
  } finally { await page.close(); }
}, 120_000);
