import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

/**
 * Real WebGL2: GPU Brush dabs in Multiply and Screen blend only against the
 * backdrop's opaque fraction, so a faint soft edge does not turn into a solid
 * black (Multiply) or white (Screen) fringe. Opaque pixels and Normal mode keep
 * their previous result.
 */
async function runBlendDabs(page: Page) {
  return page.evaluate(async () => {
    const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
    const brushMod = await (0, eval)('import("/src/tools/paint/brush.ts")') as typeof import('@/tools/paint/brush');

    const width = 64;
    const height = 32;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    document.body.appendChild(canvas);
    const renderer = new engine.Compositor(canvas);
    if (!await renderer.loadGpuPaint()) throw new Error('GPU dab evaluator unavailable');

    // Left half: an opaque backdrop. Right half: a faint (5%) edge of the same colour.
    const paint = (label: string, backdrop: readonly [number, number, number], color: [number, number, number, number], mode: 'normal' | 'multiply' | 'screen') => {
      const base = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
        base.set([...backdrop, x < width / 2 ? 255 : 13], (y * width + x) * 4);
      }
      const layer = layers.createRasterLayer({ id: `layer-${label}`, name: label, width, height });
      renderer.uploadPixelsToLayer(layer.id, width, height, base);
      const backupId = `backup-${label}`;
      if (!renderer.beginLazyLayerBackup(layer.id, backupId)) throw new Error('lazy backup failed');
      const opts = { size: 24, hardness: 100, opacity: 100, flow: 100, spacing: 10, kind: 'brush' as const, deferCpuRaster: true };
      const stroke = brushMod.beginBrushStroke(width, height, { x: 0, y: 0 }, { x: 4, y: 16, pressure: 1 }, opts, null, 0);
      for (let x = 8; x <= 60; x += 4) brushMod.extendBrushStroke(stroke, { x, y: 16, pressure: 1 }, opts, null);
      const rect = brushMod.combinedPendingStrokeDirtyRect([stroke])!;
      const dabs = brushMod.consumePendingStrokeDabs([stroke]);
      const applied = renderer.applyGpuBrushDabsToDrawable(layer.id, 'layer', backupId, backupId, width, height, rect, dabs, true, color, 1, false, mode, undefined, null);
      const after = renderer.readLayerPixelsSrgb(layer)!.data;
      const at = (x: number) => Array.from(after.slice((16 * width + x) * 4, (16 * width + x) * 4 + 4));
      return { applied, opaque: at(16), faint: at(48) };
    };

    // The same stroke through the coverage shader, which strokes the GPU dabs do not take still use.
    const cover = (label: string, backdrop: readonly [number, number, number], color: [number, number, number, number], mode: 'multiply' | 'screen') => {
      const base = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
        base.set([...backdrop, x < width / 2 ? 255 : 13], (y * width + x) * 4);
      }
      const layer = layers.createRasterLayer({ id: `cover-${label}`, name: label, width, height });
      renderer.uploadPixelsToLayer(layer.id, width, height, base);
      renderer.applyCoverageToDrawable(layer.id, 'layer', width, height, new Uint8Array(width * height * 4).fill(255), color, 1, false, mode);
      const after = renderer.readLayerPixelsSrgb(layer)!.data;
      const at = (x: number) => Array.from(after.slice((16 * width + x) * 4, (16 * width + x) * 4 + 4));
      return { opaque: at(16), faint: at(48) };
    };

    return {
      coverMultiply: cover('multiply', [0, 0, 0], [1, 0, 0, 1], 'multiply'),
      coverScreen: cover('screen', [255, 255, 255], [0, 0, 0, 1], 'screen'),
      multiply: paint('multiply', [0, 0, 0], [1, 0, 0, 1], 'multiply'),
      multiplyGrey: paint('multiply-grey', [128, 128, 128], [1, 0, 0, 1], 'multiply'),
      screen: paint('screen', [255, 255, 255], [0, 0, 0, 1], 'screen'),
      normal: paint('normal', [0, 0, 0], [1, 0, 0, 1], 'normal'),
      glError: (canvas.getContext('webgl2') as WebGL2RenderingContext).getError(),
    };
  });
}

describe('Brush Multiply and Screen over a faint edge', () => {
  it('blend only against the opaque fraction on real WebGL2', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      try {
        await page.goto(url);
        const result = await runBlendDabs(page);
        expect(result.glError).toBe(0);
        for (const run of [result.multiply, result.multiplyGrey, result.screen, result.normal]) expect(run.applied).toBe(true);

        // Opaque backdrop: the blend itself is unchanged (red x black = black, red x grey = dark red, black screen white = white).
        expect(result.multiply.opaque).toEqual([0, 0, 0, 255]);
        expect(result.multiplyGrey.opaque[0]).toBeGreaterThanOrEqual(127);
        expect(result.multiplyGrey.opaque[0]).toBeLessThanOrEqual(129);
        expect(result.multiplyGrey.opaque.slice(1)).toEqual([0, 0, 255]);
        expect(result.screen.opaque).toEqual([255, 255, 255, 255]);

        // 5% edge: 95% of the stroke lands unblended (linear 0.95 red, 0.05 white), not a solid fringe.
        expect(result.multiply.faint[3]).toBe(255);
        expect(result.multiply.faint[0]).toBeGreaterThanOrEqual(245);
        expect(result.multiply.faint.slice(1, 3)).toEqual([0, 0]);
        expect(result.screen.faint[3]).toBe(255);
        for (const channel of result.screen.faint.slice(0, 3)) {
          expect(channel).toBeGreaterThanOrEqual(55);
          expect(channel).toBeLessThanOrEqual(70);
        }

        // The coverage shader gives the same picture as the GPU dabs.
        expect(result.coverMultiply).toEqual({ opaque: result.multiply.opaque, faint: result.multiply.faint });
        expect(result.coverScreen).toEqual({ opaque: result.screen.opaque, faint: result.screen.faint });

        // Normal mode is untouched: the stroke covers the faint edge with solid red.
        expect(result.normal.faint).toEqual([255, 0, 0, 255]);
      } finally {
        await page.close();
      }
    } finally {
      await close();
    }
  }, 60_000);
});
