import { chromium, type Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

/**
 * Native renderer qualification for the A187 mask-paint history branch. The
 * hook's pointer settlement is covered by its wiring test; this gate proves
 * the formats supplied to that settlement and the full-resource fallback on
 * Chromium's actual WebGL backend.
 */
async function qualifyMaskHistory(page: Page, forceRgba8: boolean) {
  return page.evaluate(async fallback => {
    const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
    const history = await (0, eval)('import("/src/ui/canvas/pixelOps/regionTileHistory.ts")') as typeof import('./regionTileHistory');
    const width = 4;
    const height = 4;
    const layer = layers.createRasterLayer({ id: 'mask-layer', name: 'Mask layer', width, height });
    layer.hasMask = true;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    document.body.appendChild(canvas);
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) throw new Error('WebGL2 unavailable');
    const extension = gl.getExtension.bind(gl);
    if (fallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
    const renderer = new engine.Compositor(canvas);

    try {
      renderer.uploadPixelsToLayer(layer.id, width, height, Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3 ? 255 : 80));
      const beforeMask = Float32Array.from({ length: width * height }, (_, index) => [0, 0.25, 0.5, 1][index % 4]!);
      const afterMask = Float32Array.from({ length: width * height }, (_, index) => [1, 0.5, 0.25, 0][index % 4]!);
      renderer.resources.uploadMaskData(layer.id, width, height, beforeMask);
      const initial = [...renderer.readMaskPixelsSrgb(layer)!.data];
      renderer.copyMaskTexture(layer.id, 'mask-backup');
      renderer.resources.uploadMaskData(layer.id, width, height, afterMask);
      const changed = [...renderer.readMaskPixelsSrgb(layer)!.data];
      const rects = [{ x: 0, y: 0, width, height }];
      const plan = history.planRegionTileHistoryFromRects(
        { captureTiles: (sourceId, captureRects) => renderer.captureDrawableTiles(layer.id, 'mask', sourceId, captureRects) },
        'mask-backup',
        layer.id,
        rects,
        1024,
        1024,
      );
      const beforeTiles = renderer.captureDrawableTiles(layer.id, 'mask', 'mask-backup', rects);
      const afterTiles = renderer.captureDrawableTiles(layer.id, 'mask', layer.id, rects);

      // This is the same full-resource command body used after an unavailable
      // plan. Its captures must remain available and replay both directions.
      renderer.copyMaskTexture(layer.id, 'mask-final');
      renderer.restoreMaskTexture('mask-backup', layer.id);
      const undone = [...renderer.readMaskPixelsSrgb(layer)!.data];
      renderer.restoreMaskTexture('mask-final', layer.id);
      const redone = [...renderer.readMaskPixelsSrgb(layer)!.data];

      return {
        float: renderer.deepColorReadbackSupported(),
        beforeStorage: beforeTiles[0]?.storage,
        afterStorage: afterTiles[0]?.storage,
        plan: plan.status,
        initial,
        changed,
        undone,
        redone,
        glError: gl.getError(),
      };
    } finally {
      renderer.dispose();
      canvas.remove();
    }
  }, forceRgba8);
}

describe('mask-paint tile history native storage qualification', () => {
  it.each([false, true])('keeps float/RGBA8 fallback and RGBA8 retained tiles undoable (RGBA8=%s)', async forceRgba8 => {
    const { server, url } = await startModuleBrowserServer();
    let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

    try {
      browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
      const page = await browser.newPage();
      try {
        await page.goto(url);
        const result = await qualifyMaskHistory(page, forceRgba8);
        expect(result.float).toBe(!forceRgba8);
        expect(result.beforeStorage).toBe(forceRgba8 ? 'rgba8' : 'rgba16f-float32');
        expect(result.afterStorage).toBe('rgba8');
        expect(result.plan).toBe(forceRgba8 ? 'tiles' : 'unavailable');
        expect(result.undone).toEqual(result.initial);
        expect(result.redone).toEqual(result.changed);
        expect(result.glError).toBe(0);
      } finally {
        await page.close();
      }
    } finally {
      await browser?.close();
      await server.close();
    }
  }, 60_000);
});
