import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

/**
 * Native renderer qualification for the A187 mask-paint history branch. The
 * hook's pointer settlement is covered by its wiring test; this gate proves
 * the formats supplied to that settlement and the retained tile path on
 * Chromium's actual WebGL backend.
 */
async function qualifyMaskHistory(page: Page, forceRgba8: boolean) {
  return page.evaluate(async fallback => {
    const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
    const history = await (0, eval)('import("/src/ui/canvas/pixelOps/regionTileHistory.ts")') as typeof import('./regionTileHistory');
    // One 256px retained tile costs less than the full-resource pair here.
    // Keep renderer and planner dimensions identical: a 4px texture with a
    // synthetic 1024px planner would only prove a fabricated admission path.
    const width = 512;
    const height = 512;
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
      const afterMask = Float32Array.from(beforeMask, (value, index) => index % width < 256 && Math.floor(index / width) < 256 ? [1, 0.5, 0.25, 0][index % 4]! : value);
      renderer.resources.uploadMaskData(layer.id, width, height, beforeMask);
      const initial = renderer.readMaskPixelsSrgb(layer)!.data;
      renderer.copyMaskTexture(layer.id, 'mask-backup');
      renderer.resources.uploadMaskData(layer.id, width, height, afterMask);
      const changed = renderer.readMaskPixelsSrgb(layer)!.data;
      // Stay within one physical history cell. A rect beginning at 128 would
      // cross both grid axes and turn into four tiles, which costs more than
      // the full-resource pair and never reaches the format decision below.
      // uploadMaskData accepts native bottom-up rows; the edited first rows
      // therefore occupy the bottom-left cell in editor coordinates.
      const rects = [{ x: 0, y: 256, width: 256, height: 256 }];
      const plan = history.planRegionTileHistoryFromRects(
        { captureTiles: (sourceId, captureRects) => renderer.captureDrawableTiles(layer.id, 'mask', sourceId, captureRects) },
        'mask-backup',
        layer.id,
        rects,
        width,
        height,
      );
      const beforeTiles = renderer.captureDrawableTiles(layer.id, 'mask', 'mask-backup', rects);
      const afterTiles = renderer.captureDrawableTiles(layer.id, 'mask', layer.id, rects);

      if (plan.status !== 'tiles') throw new Error('Mask history did not retain its tile pair.');
      renderer.restoreDrawableTilesChecked(layer.id, 'mask', plan.diff.before, plan.diff.after);
      const tileUndone = renderer.readMaskPixelsSrgb(layer)!.data;
      renderer.restoreDrawableTilesChecked(layer.id, 'mask', plan.diff.after, plan.diff.before);
      const tileRedone = renderer.readMaskPixelsSrgb(layer)!.data;

      // Full-resource history remains necessary for gestures covering most of a mask.
      renderer.copyMaskTexture(layer.id, 'mask-final');
      renderer.restoreMaskTexture('mask-backup', layer.id);
      const undone = renderer.readMaskPixelsSrgb(layer)!.data;
      renderer.restoreMaskTexture('mask-final', layer.id);
      const redone = renderer.readMaskPixelsSrgb(layer)!.data;
      const same = (left: Uint8Array, right: Uint8Array) => left.length === right.length
        && left.every((value, index) => value === right[index]);

      return {
        float: renderer.deepColorReadbackSupported(),
        beforeStorage: beforeTiles[0]?.storage,
        afterStorage: afterTiles[0]?.storage,
        plan: plan.status,
        tileUndoMatchesInitial: same(tileUndone, initial),
        tileRedoMatchesChanged: same(tileRedone, changed),
        undoMatchesInitial: same(undone, initial),
        redoMatchesChanged: same(redone, changed),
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
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      try {
        await page.goto(url);
        const result = await qualifyMaskHistory(page, forceRgba8);
        expect(result.float).toBe(!forceRgba8);
        expect(result.beforeStorage).toBe('rgba8');
        expect(result.afterStorage).toBe('rgba8');
        expect(result.plan).toBe('tiles');
        expect(result.tileUndoMatchesInitial).toBe(true);
        expect(result.tileRedoMatchesChanged).toBe(true);
        expect(result.undoMatchesInitial).toBe(true);
        expect(result.redoMatchesChanged).toBe(true);
        expect(result.glError).toBe(0);
      } finally {
        await page.close();
      }
    } finally {
      await close();
    }
  }, 60_000);
});
