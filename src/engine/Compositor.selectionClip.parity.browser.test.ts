import { startModuleBrowser } from '@/test/moduleBrowser';
import { describe, expect, it } from 'vitest';

describe('selection-limited effects on WebGL', () => {
  it.each([false, true])('change only the selected document rows (RGBA8 fallback: %s)', async fallback => {
    const host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await host.browser.newPage();
      try {
        await page.goto(host.url);
        const result = await page.evaluate(async forceFallback => {
          const [{ Compositor }, docs, layers, selections] = await Promise.all([
            (0, eval)('import("/src/engine/Compositor.ts")'),
            (0, eval)('import("/src/model/Document.ts")'),
            (0, eval)('import("/src/model/Layer.ts")'),
            (0, eval)('import("/src/model/Selection.ts")'),
          ]) as [
            typeof import('./Compositor'),
            typeof import('@/model/Document'),
            typeof import('@/model/Layer'),
            typeof import('@/model/Selection'),
          ];
          type Layer = import('@/model/Layer').Layer;
          // A non-square document with a selection above the midpoint exposes a vertical mirror.
          const width = 5;
          const height = 8;
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
          if (!gl) throw new Error('WebGL2 unavailable');
          const extension = gl.getExtension.bind(gl);
          if (forceFallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
          const renderer = new Compositor(canvas);
          const invert = (id: string) => ({ id, type: 'invert-perceptual' as const, enabled: true, params: {} });
          const rows: Array<{ owner: string; changed: number[][]; unexpectedPixels: number }> = [];
          try {
            for (const owner of ['raster', 'adjustment', 'group'] as const) {
              const base = layers.createRasterLayer({ id: `${owner}-base`, name: 'Source', width, height });
              renderer.uploadPixelsToLayer(base.id, width, height, new Uint8Array(width * height * 4).fill(255));
              let documentLayers: Layer[];
              if (owner === 'raster') {
                base.effects = [invert('raster-invert')];
                documentLayers = [base];
              } else if (owner === 'adjustment') {
                documentLayers = [base, layers.createAdjustmentLayer({
                  id: 'selection-adjustment', name: 'Invert', width, height, effects: [invert('adjustment-invert')],
                })];
              } else {
                const group = layers.createGroupLayer({ id: 'selection-group', name: 'Group', width, height, blendMode: 'normal' });
                group.effects = [invert('group-invert')];
                base.parentId = group.id;
                documentLayers = [group, base];
              }
              const unselected = docs.createDocument({ id: `${owner}-document`, name: 'Clip', width, height, layers: documentLayers });
              const fullEffect = renderer.readCompositePixelsSrgb(unselected).data;
              // Columns 1..3 of rows 1..2, near the top of the document.
              const selection = selections.rasterizeRectangle({ x: 1, y: 1, w: 3, h: 2 }, { width, height, antialias: false });
              const selected = docs.setDocumentSelection(unselected, selection);
              renderer.invalidate();
              const pixels = renderer.readCompositePixelsSrgb(selected).data;
              const changed: number[][] = [];
              let unexpectedPixels = 0;
              for (let y = 0; y < height; y += 1) {
                for (let x = 0; x < width; x += 1) {
                  const offset = (y * width + x) * 4;
                  const pixel = pixels.subarray(offset, offset + 4);
                  if (pixel.some(channel => channel !== 255)) changed.push([x, y]);
                  const expected = x >= 1 && x <= 3 && y >= 1 && y <= 2
                    ? fullEffect.subarray(offset, offset + 4)
                    : [255, 255, 255, 255];
                  if (pixel.some((channel, index) => channel !== expected[index])) unexpectedPixels += 1;
                }
              }
              rows.push({ owner, changed, unexpectedPixels });
            }
            return { rows, deep: renderer.deepColorReadbackSupported(), glError: gl.getError() };
          } finally {
            renderer.dispose();
          }
        }, fallback);
        expect(result.deep).toBe(!fallback);
        expect(result.glError).toBe(0);
        const selected = [[1, 1], [2, 1], [3, 1], [1, 2], [2, 2], [3, 2]];
        expect(result.rows).toEqual(['raster', 'adjustment', 'group'].map(owner => ({
          owner, changed: selected, unexpectedPixels: 0,
        })));
      } finally {
        await page.close();
      }
    } finally {
      await host.close();
    }
  }, 60_000);
});
