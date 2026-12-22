import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

/**
 * Shift-click lines drawn in see-through paint, on real WebGL layers. The first stroke is stamped by the
 * GPU as in the editor and each line joins onto it; the result must match the same path drawn in one drag.
 */
async function drawJoinedAndWhole(page: Page) {
  return page.evaluate(async () => {
    const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
    const brush = await (0, eval)('import("/src/tools/paint/brush.ts")') as typeof import('@/tools/paint/brush');

    const width = 640;
    const height = 480;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    document.body.appendChild(canvas);
    const renderer = new engine.Compositor(canvas);
    if (!await renderer.loadGpuPaint()) throw new Error('GPU dab evaluator unavailable');
    const base = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      base.set([60 + (i % width) / 5, 90 + Math.floor(i / width) / 5, 140, 255], i * 4);
    }
    const corners = [{ x: 120, y: 120 }, { x: 480, y: 160 }, { x: 420, y: 380 }, { x: 180, y: 300 }]
      .map((point) => ({ ...point, pressure: 1 }));
    const color = [0.8, 0.05, 0.02, 1] as const;

    const run = (id: string, erase: boolean, opacity: number, join: boolean, mode: 'one' | 'lines') => {
      const layer = layers.createRasterLayer({ id, name: id, width, height });
      renderer.uploadPixelsToLayer(id, width, height, base);
      const options = { size: 90, hardness: 50, opacity: opacity * 100, flow: 100, spacing: 10, kind: erase ? 'eraser' as const : 'brush' as const };
      const composite = (stroke: ReturnType<typeof brush.beginBrushStroke>, gpu: boolean) => {
        const backup = `${id}-backup`;
        if (!renderer.copyLayerTexture(id, backup)) throw new Error('backup failed');
        const rect = brush.strokeDirtyRect(stroke)!;
        if (gpu) {
          if (!renderer.applyGpuBrushDabsToDrawable(
            id, 'layer', backup, backup, width, height, rect, brush.consumePendingStrokeDabs([stroke]), true, color, opacity, erase,
          )) throw new Error('GPU dabs failed');
        } else {
          const bytes = brush.coverageToTextureBytesRegion(brush.strokeCoverageSource(stroke), width, rect);
          renderer.applyCoverageRegionToDrawable(id, 'layer', backup, width, height, rect, bytes, color, opacity, erase);
        }
        renderer.disposeBackupResource(backup);
      };
      const deferred = { ...options, deferCpuRaster: true };
      const first = brush.beginBrushStroke(width, height, { x: 0, y: 0 }, corners[0]!, deferred, null);
      // A line always stamps its clicked end, so the one-drag reference stamps its corners too.
      if (mode === 'one') for (const corner of corners.slice(1)) brush.extendBrushStroke(first, corner, deferred, null, true);
      composite(first, true);
      if (mode === 'lines') {
        let earlier = brush.strokeCoverageStore(first)!;
        let gap = first.distanceSinceLastDab;
        for (let i = 1; i < corners.length; i += 1) {
          const line = brush.beginBrushStroke(width, height, { x: 0, y: 0 }, corners[i - 1]!, { ...options, resumeDistance: gap }, null);
          if (join && !brush.joinBrushStroke(line, earlier)) throw new Error('join refused');
          brush.extendBrushStroke(line, corners[i]!, options, null, true);
          if (join) earlier = brush.settleJoinedStroke(line, earlier, opacity);
          gap = line.distanceSinceLastDab;
          composite(line, false);
        }
      }
      const pixels = Uint8Array.from(renderer.readLayerPixelsSrgb(layer)!.data);
      renderer.disposeLayerResource(id);
      return pixels;
    };
    const worst = (a: Uint8Array, b: Uint8Array) => a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i]!)), 0);
    try {
      return [[false, 0.5], [false, 0.25], [true, 0.5]].map(([erase, opacity]) => {
        const setting = [erase as boolean, opacity as number] as const;
        const whole = run('whole', ...setting, false, 'one');
        return {
          painted: worst(whole, base),
          joined: worst(run('joined', ...setting, true, 'lines'), whole),
          separate: worst(run('separate', ...setting, false, 'lines'), whole),
        };
      });
    } finally {
      renderer.dispose();
      canvas.remove();
    }
  });
}

describe('see-through Shift-click lines', () => {
  it('match one continuous stroke at the joints, painting and erasing', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      await page.goto(url);
      const results = await drawJoinedAndWhole(page);
      for (const result of results) {
        expect(result.painted).toBeGreaterThan(20);
        expect(result.joined).toBeLessThanOrEqual(3);
        // The same lines painted one over the other show the dark joint this guards against.
        expect(result.separate).toBeGreaterThan(12);
      }
    } finally {
      await close();
    }
  }, 120_000);
});
