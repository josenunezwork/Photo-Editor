import { startModuleBrowser } from '@/test/moduleBrowser';
import { expect, it } from 'vitest';

/** Composites each stack before and after it is grouped on the real compositor. */
it('groups adjustments and layers that share a clipping base without changing the photo, and knows when it may', async () => {
  const host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  try {
    const page = await host.browser.newPage();
    await page.goto(host.url);
    const rows = await page.evaluate(async () => {
      const [{ Compositor }, docs, layers, grouping, { createAdjustmentNode }] = await Promise.all([
        (0, eval)('import("/src/engine/Compositor.ts")'), (0, eval)('import("/src/model/Document.ts")'), (0, eval)('import("/src/model/Layer.ts")'),
        (0, eval)('import("/src/lib/layer/layerGrouping.ts")'), (0, eval)('import("/src/engine/ops/registry.ts")'),
      ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'),
        typeof import('@/lib/layer/layerGrouping'), typeof import('./ops/registry')];
      type Layer = import('@/model/Layer').Layer;
      const [width, height] = [12, 8], canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, premultipliedAlpha: false, stencil: false });
      if (!gl) throw new Error('WebGL2 unavailable');
      const renderer = new Compositor(canvas);
      /** One plain color on the columns from `from` to `to`. */
      const plain = (id: string, color: readonly [number, number, number], from: number, to: number, more: Partial<Layer> = {}): Layer => {
        renderer.uploadPixelsToLayer(id, width, height, Uint8Array.from({ length: width * height * 4 }, (_, at) => {
          const column = (at >> 2) % width;
          return at % 4 === 3 ? (column >= from && column < to ? 255 : 0) : color[at % 4]!;
        }));
        return { ...layers.createRasterLayer({ height, id, name: id, width }), ...more };
      };
      const exposure = (id: string, stops: number, more: Partial<Layer> = {}): Layer => {
        const node = createAdjustmentNode('exposure');
        if (!('exposure' in node.params)) throw new Error('Exposure has no setting of this name');
        return { ...layers.createAdjustmentLayer({ effects: [{ ...node, params: { ...node.params, exposure: stops } }], height, id, name: id, width }), clipToBelow: true, ...more };
      };
      const photo = plain('photo', [90, 120, 60], 0, width), base = plain('base', [200, 170, 90], 2, 9);
      const red = plain('red', [180, 60, 50], 0, 6, { clipToBelow: true }), blue = plain('blue', [50, 80, 160], 4, 12);
      const see = { ...plain('see', [200, 170, 90], 2, 9), blendMode: 'multiply' as const, opacity: 0.6 };
      const cases: { chosen: string[]; differs?: true; layers: Layer[]; may?: true; name: string }[] = [
        { chosen: ['up', 'down'], layers: [photo, exposure('up', 0.8), exposure('down', -1.5)], may: true, name: 'two adjustments on the photo' },
        { chosen: ['up'], layers: [photo, exposure('up', 0.8), exposure('down', -1.5)], name: 'one of two adjustments' },
        { chosen: ['red', 'up'], layers: [photo, base, red, exposure('up', 1.2)], may: true, name: 'a layer and an adjustment' },
        { chosen: ['red', 'up'], layers: [photo, see, red, exposure('up', 1.2)], may: true, name: 'the same on a see-through multiplied base' },
        { chosen: ['half', 'up'], layers: [photo, base, exposure('half', 1.5, { opacity: 0.5 }), exposure('up', -0.5)], may: true, name: 'a half-clear adjustment' },
        { chosen: ['photo', 'blue'], layers: [photo, blue, exposure('up', 1)], differs: true, may: true, name: 'an adjustment left with a group under it' },
        { chosen: ['red', 'blue'], layers: [photo, base, red, blue], differs: true, may: true, name: 'a clipped and a plain layer' },
        { chosen: ['base', 'over'], layers: [photo, base, blue, plain('over', [20, 200, 20], 5, 12)], differs: true, may: true, name: 'two layers with one between them' },
        { chosen: ['base', 'blue'], layers: [photo, base, blue], name: 'two plain layers' },
      ];
      const read = (target: Parameters<typeof renderer.readCompositePixelsSrgb>[0]) => { renderer.invalidate(); return Uint8Array.from(renderer.readCompositePixelsSrgb(target).data); };
      const apart = (a: Uint8Array, b: Uint8Array) => Math.max(...a.map((value, index) => Math.abs(value - b[index]!)));
      try {
        return cases.map(({ chosen, differs = false, layers: stack, may = false, name }) => {
          const before = docs.createDocument({ activeLayerId: chosen.at(-1)!, height, layers: stack, name, width }), plan = grouping.planLayerGrouping(before, chosen)!;
          const wanted = read(before), got = read(grouping.projectLayerGrouping(before, plan, layers.createGroupLayer({ height, id: 'group', name: 'group', width })));
          const idle = stack.filter(({ type }) => type === 'adjustment')
            .filter(({ id }) => apart(wanted, read({ ...before, layers: before.layers.map((layer) => (layer.id === id ? { ...layer, visible: false } : layer)) })) < 10).map(({ id }) => id);
          return { asExpected: grouping.groupingMayLookDifferent(before, plan) === may, differs: apart(wanted, got) > 3 === differs, idle, name };
        });
      } finally {
        renderer.dispose();
      }
    });
    expect(rows).toEqual(rows.map(({ name }) => ({ asExpected: true, differs: true, idle: [], name })));
    await page.close();
  } finally {
    await host.close();
  }
}, 60_000);
