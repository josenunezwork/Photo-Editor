import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

/**
 * Real WebGL2: GPU Dodge/Burn and Sponge dabs over a cut-out leave fully
 * transparent texels exactly as stored (alpha and hidden colour), still change
 * the visible subject, and at 0% strength leave every texel untouched.
 */
async function runRetouchDabs(page: Page) {
  return page.evaluate(async () => {
    const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
    const brushMod = await (0, eval)('import("/src/tools/paint/brush.ts")') as typeof import('@/tools/paint/brush');
    type Effect = Parameters<typeof renderer.applyGpuBrushDabsToDrawable>[13];

    const width = 128;
    const height = 64;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    document.body.appendChild(canvas);
    const renderer = new engine.Compositor(canvas);
    if (!await renderer.loadGpuPaint()) throw new Error('GPU dab evaluator unavailable');

    // Left: a visible subject. Right: transparent, hidden colour black (top) or saturated red (bottom).
    const base = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (x < width / 2) base.set([120, 150, 90, 255], i);
      else base.set(y < height / 2 ? [0, 0, 0, 0] : [255, 0, 0, 0], i);
    }

    const run = (label: string, effect: Effect) => {
      const layer = layers.createRasterLayer({ id: `layer-${label}`, name: label, width, height });
      renderer.uploadPixelsToLayer(layer.id, width, height, base);
      const before = Uint8Array.from(renderer.readLayerPixelsSrgb(layer)!.data);
      const backupId = `backup-${label}`;
      if (!renderer.beginLazyLayerBackup(layer.id, backupId)) throw new Error('lazy backup failed');
      const opts = { size: 60, hardness: 100, opacity: 100, flow: 100, spacing: 25, kind: 'brush' as const, deferCpuRaster: true };
      const stroke = brushMod.beginBrushStroke(width, height, { x: 0, y: 0 }, { x: 20, y: 32, pressure: 1 }, opts, null, 0);
      for (let x = 30; x <= 108; x += 6) brushMod.extendBrushStroke(stroke, { x, y: 32, pressure: 1 }, opts, null);
      const rect = brushMod.combinedPendingStrokeDirtyRect([stroke])!;
      const dabs = brushMod.consumePendingStrokeDabs([stroke]);
      const applied = renderer.applyGpuBrushDabsToDrawable(layer.id, 'layer', backupId, backupId, width, height, rect, dabs, true, [1, 1, 1, 1], 1, false, 'normal', effect, null);
      const after = renderer.readLayerPixelsSrgb(layer)!.data;
      let transparentChanged = 0;
      let visibleChanged = 0;
      let anyChanged = 0;
      for (let i = 0; i < before.length; i += 4) {
        const differs = after[i] !== before[i] || after[i + 1] !== before[i + 1] || after[i + 2] !== before[i + 2] || after[i + 3] !== before[i + 3];
        if (differs) anyChanged += 1;
        if (before[i + 3] === 0 && differs) transparentChanged += 1;
        if (before[i + 3] !== 0 && differs) visibleChanged += 1;
      }
      // Hidden colour survives the upload, so the transparent check can see a write.
      const hiddenRed = before[((height - 4) * width + width - 4) * 4];
      return { applied, transparentChanged, visibleChanged, anyChanged, hiddenRed };
    };

    const result = {
      dodgeShadows: run('dodge', { type: 'dodge-burn', exposure: 0.5, range: 'shadows' }),
      burnHighlights: run('burn', { type: 'dodge-burn', exposure: -0.5, range: 'highlights' }),
      sponge: run('sponge', { type: 'sponge', mode: 'saturate', rate: 0.5 }),
      dodgeZero: run('dodge-zero', { type: 'dodge-burn', exposure: 0, range: 'midtones' }),
      spongeZero: run('sponge-zero', { type: 'sponge', mode: 'desaturate', rate: 0 }),
      glError: (canvas.getContext('webgl2') as WebGL2RenderingContext).getError(),
    };
    return result;
  });
}

describe('GPU Dodge/Burn and Sponge over transparency', () => {
  it('leave transparent texels and 0% strength untouched on real WebGL2', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      try {
        await page.goto(url);
        const result = await runRetouchDabs(page);
        expect(result.glError).toBe(0);
        for (const [label, run] of Object.entries(result).filter(([key]) => key !== 'glError')) {
          if (typeof run === 'number') continue;
          expect(run.applied, label).toBe(true);
          expect(run.transparentChanged, label).toBe(0);
        }
        expect(result.dodgeShadows.hiddenRed).toBe(255);
        expect(result.dodgeShadows.visibleChanged).toBeGreaterThan(100);
        expect(result.burnHighlights.visibleChanged).toBeGreaterThan(100);
        expect(result.sponge.visibleChanged).toBeGreaterThan(100);
        expect(result.dodgeZero.anyChanged).toBe(0);
        expect(result.spongeZero.anyChanged).toBe(0);
      } finally {
        await page.close();
      }
    } finally {
      await close();
    }
  }, 60_000);
});
