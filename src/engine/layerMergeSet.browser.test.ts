import { startModuleBrowser } from '@/test/moduleBrowser';
import { expect, it } from 'vitest';

/** Composites each stack before and after a merge on the real compositor. */
it('merges masks, blending, opacity, hidden layers, groups and adjustments without changing the photo', async () => {
  const host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  try {
    const page = await host.browser.newPage();
    await page.goto(host.url);
    const result = await page.evaluate(async () => {
      const [{ Compositor }, docs, layers, sets] = await Promise.all([
        (0, eval)('import("/src/engine/Compositor.ts")'),
        (0, eval)('import("/src/model/Document.ts")'),
        (0, eval)('import("/src/model/Layer.ts")'),
        (0, eval)('import("/src/lib/layer/layerMergeSet.ts")'),
      ]) as [
        typeof import('./Compositor'),
        typeof import('@/model/Document'),
        typeof import('@/model/Layer'),
        typeof import('@/lib/layer/layerMergeSet'),
      ];
      type Layer = import('@/model/Layer').Layer;
      const [width, height] = [7, 5];
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
      if (!gl) throw new Error('WebGL2 unavailable');
      const renderer = new Compositor(canvas);
      const paint = (id: string, seed: number, alpha: (x: number, y: number) => number) => {
        const data = new Uint8Array(width * height * 4);
        for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
          data.set([(seed * 53 + x * 31) % 256, (seed * 97 + y * 47) % 256, (seed * 29 + x * y * 11) % 256, alpha(x, y)], (y * width + x) * 4);
        }
        renderer.uploadPixelsToLayer(id, width, height, data);
      };
      let seed = 0;
      const raster = (id: string, more: Partial<Layer> = {}, alpha: (x: number, y: number) => number = () => 255): Layer => {
        paint(id, seed += 1, alpha);
        return { ...layers.createRasterLayer({ height, id, name: id, width }), ...more };
      };
      const masked = (layer: Layer): Layer => {
        renderer.uploadMaskDataTopDown(layer.id, width, height, Float32Array.from({ length: width * height }, (_, index) => (index % width) / 7));
        return { ...layer, hasMask: true, maskEnabled: true };
      };
      const invert = (id: string, more: Partial<Layer> = {}): Layer => ({ ...layers.createAdjustmentLayer({
        effects: [{ enabled: true, id: `${id}-fx`, params: {}, type: 'invert-perceptual' }], height, id, name: id, width,
      }), ...more });
      const group = (id: string, more: Partial<Layer> = {}): Layer => ({ ...layers.createGroupLayer({ height, id, name: id, width }), ...more });
      const half = (x: number) => (x < 4 ? 255 : 90);
      const cases: Array<{ kind: 'selected' | 'visible'; layers: Layer[]; maybe?: true; name: string; roots?: string[] }> = [
        { kind: 'visible', layers: [raster('v1'), masked(raster('v2', { blendMode: 'multiply', opacity: 0.7 })), raster('v3', { visible: false }), invert('v4', { opacity: 0.5 })], name: 'visible stack' },
        { kind: 'visible', layers: [raster('w1', {}, half), group('wg', { blendMode: 'screen', opacity: 0.6 }), raster('w2', { parentId: 'wg' }), raster('w3', { parentId: 'wg', visible: false })], name: 'visible group with a hidden layer' },
        { kind: 'selected', layers: [raster('a0'), masked(raster('a1')), raster('a2', { opacity: 0.4 })], name: 'mask and opacity', roots: ['a1', 'a2'] },
        { kind: 'selected', layers: [raster('b0'), raster('b1', { blendMode: 'multiply', opacity: 0.5 }, half), raster('b2', { blendMode: 'screen', clipToBelow: true })], name: 'blended base with a clipped layer', roots: ['b1', 'b2'] },
        { kind: 'selected', layers: [raster('c0'), group('cg', { blendMode: 'overlay', opacity: 0.8 }), raster('c1', { parentId: 'cg' }, half), raster('c2', { blendMode: 'difference', parentId: 'cg' })], name: 'blended group', roots: ['cg'] },
        { kind: 'selected', layers: [raster('d0'), raster('d1', { blendMode: 'multiply' }), invert('d2')], name: 'adjustment over the whole photo', roots: ['d0', 'd1', 'd2'] },
        { kind: 'selected', layers: [raster('e0'), raster('e1', { clipToBelow: true }), raster('e2', { clipToBelow: true, opacity: 0.5 }), raster('e3', { opacity: 0.3 })], maybe: true, name: 'two layers clipped to a solid base below', roots: ['e1', 'e2'] },
      ];
      try {
        const read = (target: Parameters<typeof renderer.readCompositePixelsSrgb>[0]) => {
          renderer.invalidate();
          return Uint8Array.from(renderer.readCompositePixelsSrgb(target).data);
        };
        return cases.map(({ kind, layers: stack, maybe = false, name, roots }) => {
          const before = docs.createDocument({ height, id: name, layers: stack, name, width });
          const { disabledReason, plan } = sets.layerMergeSetMeta(before, kind, roots);
          if (!plan) throw new Error(`${name}: ${disabledReason}`);
          const wanted = read(before);
          const merged = layers.createRasterLayer({ ...plan.merged, height, width });
          renderer.uploadPixelsToLayer(merged.id, width, height, read(plan.readTarget));
          const got = read(docs.replaceLayers(before, sets.layersAfterMergeSet(before, plan, merged), merged.id));
          return { drift: Math.max(...wanted.map((value, index) => Math.abs(value - got[index]!))), flat: new Set(wanted).size < 8, name, flagged: plan.mayLookDifferent === maybe };
        });
      } finally {
        renderer.dispose();
      }
    });
    for (const row of result) {
      expect(row.flat, row.name).toBe(false);
      expect(row.flagged, row.name).toBe(true);
      // Two 8-bit roundings: the merged pixels, then the photo made from them.
      expect(row.drift, row.name).toBeLessThanOrEqual(2);
    }
    await page.close();
  } finally {
    await host.close();
  }
}, 60_000);
