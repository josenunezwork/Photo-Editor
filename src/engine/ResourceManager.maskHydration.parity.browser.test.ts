import { startModuleBrowser } from '@/test/moduleBrowser';
import { describe, expect, it } from 'vitest';

describe('persisted mask hydration on WebGL', () => {
  it.each([false, true])('preserves upper-left coverage and native-row uploads (RGBA8 fallback: %s)', async fallback => {
    const host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await host.browser.newPage();
      try {
        await page.goto(host.url);
        const result = await page.evaluate(async forceFallback => {
          const [{ Compositor }, docs, layers] = await Promise.all([
            (0, eval)('import("/src/engine/Compositor.ts")'),
            (0, eval)('import("/src/model/Document.ts")'),
            (0, eval)('import("/src/model/Layer.ts")'),
          ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer')];
          const width = 3;
          const height = 2;
          const bytes = [0, 64, 255, 192, 32, 128];
          const coverage = Float32Array.from(bytes, value => value / 255);
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
          if (!gl) throw new Error('WebGL2 unavailable');
          const extension = gl.getExtension.bind(gl);
          if (forceFallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
          const renderer = new Compositor(canvas);
          const rows: Array<{ kind: string; mask: number[]; samples: number[]; composite: number[]; unmasked: number[]; restored: number[]; legacy: number[] }> = [];
          try {
            for (const kind of ['raster', 'group', 'adjustment'] as const) {
              const base = layers.createRasterLayer({ id: `${kind}-base`, name: 'Source', width, height });
              const pixels = Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3 ? 255 : 96);
              renderer.uploadPixelsToLayer(base.id, width, height, pixels);
              let owner: import('@/model/Layer').Layer;
              let documentLayers: import('@/model/Layer').Layer[];
              if (kind === 'raster') {
                owner = base;
                owner.hasMask = true;
                documentLayers = [owner];
              } else if (kind === 'group') {
                owner = layers.createGroupLayer({ id: 'masked-group', name: 'Group', width, height, blendMode: 'normal', hasMask: true });
                base.parentId = owner.id;
                documentLayers = [owner, base];
              } else {
                owner = layers.createAdjustmentLayer({ id: 'masked-adjustment', name: 'Adjustment', width, height,
                  effects: [{ id: 'exposure', type: 'exposure', enabled: true, params: { exposure: 1, blackLevel: 0 } }] });
                owner.hasMask = true;
                documentLayers = [base, owner];
              }
              if (kind !== 'raster') renderer.resources.createLayerSourceTexture(owner);
              renderer.resources.uploadMaskDataTopDown(owner.id, width, height, coverage);
              const readMask = () => {
                const mask = renderer.readMaskPixelsSrgb(owner);
                if (!mask) throw new Error('Mask readback unavailable');
                return Array.from(mask.data).filter((_, index) => index % 4 === 0);
              };
              const mask = readMask();
              const samples = bytes.map((_, index) => renderer.sampleMaskPixelSrgb(owner, index % width, Math.floor(index / width)));
              if (samples.some(value => value === null)) throw new Error('Mask sample unavailable');
              const document = docs.createDocument({ id: `${kind}-document`, name: 'Mask', width, height, layers: documentLayers });
              renderer.invalidate();
              const composite = Array.from(renderer.readCompositePixelsSrgb(document).data);
              owner.maskEnabled = false;
              renderer.invalidate();
              const unmasked = Array.from(renderer.readCompositePixelsSrgb(document).data);
              owner.maskEnabled = true;
              renderer.invalidate();
              const restored = Array.from(renderer.readCompositePixelsSrgb(document).data);
              renderer.resources.uploadMaskData(owner.id, width, height, coverage);
              rows.push({ kind, mask, samples: samples as number[], composite, unmasked, restored, legacy: readMask() });
            }
            return { rows, deep: renderer.deepColorReadbackSupported(), glError: gl.getError() };
          } finally {
            renderer.dispose();
          }
        }, fallback);
        expect(result.deep).toBe(!fallback);
        expect(result.glError).toBe(0);
        for (const row of result.rows) {
          expect(row.mask).toEqual([0, 64, 255, 192, 32, 128]);
          expect(row.samples).toEqual(row.mask.map(value => value / 255));
          expect(row.legacy).toEqual([192, 32, 128, 0, 64, 255]);
          expect(row.restored).toEqual(row.composite);
          if (row.kind === 'adjustment') {
            expect(row.composite.slice(0, 4)).not.toEqual(row.unmasked.slice(0, 4));
            expect(row.composite.slice(8, 12)).toEqual(row.unmasked.slice(8, 12));
          } else {
            const alpha = row.composite.filter((_, index) => index % 4 === 3);
            alpha.forEach((value, index) => expect(Math.abs(value - row.mask[index]!)).toBeLessThanOrEqual(1));
            expect(row.unmasked.filter((_, index) => index % 4 === 3)).toEqual([255, 255, 255, 255, 255, 255]);
          }
        }
      } finally {
        await page.close();
      }
    } finally {
      await host.close();
    }
  }, 60_000);
});
