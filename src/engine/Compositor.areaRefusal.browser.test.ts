import { startModuleBrowser } from '@/test/moduleBrowser';
import { describe, expect, it } from 'vitest';

describe('an adjustment area the graphics card refuses', () => {
  it('leaves that frame without the adjustment, throws nothing, and is drawn on the next frame', async () => {
    const host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await host.browser.newPage();
      await page.goto(host.url);
      const rows = await page.evaluate(async () => {
        const [{ Compositor }, docs, layers, selections, areas] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
          (0, eval)('import("/src/model/Selection.ts")'),
          (0, eval)('import("/src/model/AdjustmentArea.ts")'),
        ]) as [
          typeof import('./Compositor'),
          typeof import('@/model/Document'),
          typeof import('@/model/Layer'),
          typeof import('@/model/Selection'),
          typeof import('@/model/AdjustmentArea'),
        ];
        const width = 5;
        const height = 8;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl) throw new Error('WebGL2 unavailable');
        // A card out of memory gives a texture no storage and leaves OUT_OF_MEMORY, or gives no texture at all.
        let refuse: 'storage' | 'texture' | null = null;
        let refusals = 0;
        const pending: number[] = [];
        const texImage2D = gl.texImage2D.bind(gl) as (...args: unknown[]) => void;
        const createTexture = gl.createTexture.bind(gl);
        const getError = gl.getError.bind(gl);
        gl.texImage2D = ((...args: unknown[]) => {
          if (refuse !== 'storage' || args[2] !== gl.R8) { texImage2D(...args); return; }
          refusals += 1;
          if (!pending.length) pending.push(gl.OUT_OF_MEMORY);
        }) as typeof gl.texImage2D;
        gl.createTexture = (() => {
          if (refuse !== 'texture') return createTexture();
          // The area is the first texture such a frame asks for; the frame's own targets are not what is tested here.
          refuse = null;
          refusals += 1;
          return null;
        }) as typeof gl.createTexture;
        gl.getError = () => pending.shift() ?? getError();

        const renderer = new Compositor(canvas);
        const invert = (id: string) => ({ id, type: 'invert-perceptual' as const, enabled: true, params: {} });
        const same = (a: ArrayLike<number>, b: ArrayLike<number>) => Array.from(a).every((value, index) => value === b[index]);
        const out: Array<{ owner: string; kind: string; refused: boolean; plain: boolean; retried: boolean; differs: boolean; error: number }> = [];
        try {
          for (const kind of ['storage', 'texture'] as const) {
            for (const owner of ['raster', 'styled', 'adjustment', 'group', 'child of an adjusted group', 'below an adjustment'] as const) {
              const id = `${owner}-${kind}`;
              const base = layers.createRasterLayer({ id: `${id}-base`, name: 'Source', width, height });
              const pixels = new Uint8Array(width * height * 4).fill(255);
              for (let index = 0; index < pixels.length; index += 4) pixels[index] = index;
              renderer.uploadPixelsToLayer(base.id, width, height, pixels);
              const group = layers.createGroupLayer({ id: `${id}-group`, name: 'Group', width, height, blendMode: 'normal' });
              const over = layers.createAdjustmentLayer({ id: `${id}-over`, name: 'Over', width, height, effects: [] });
              let list: import('@/model/Layer').Layer[] = [base];
              let target = base.id;
              if (owner === 'styled') base.styles = [{ ...layers.createLayerStyle('color-overlay'), enabled: true, opacity: 0.5 }];
              if (owner === 'adjustment') { list = [base, over]; target = over.id; }
              if (owner === 'group' || owner === 'child of an adjusted group') {
                base.parentId = group.id;
                list = [group, base];
                if (owner === 'group') target = group.id;
                else group.effects = [invert(`${id}-whole`)];
              }
              if (owner === 'below an adjustment') { over.effects = [invert(`${id}-whole`)]; list = [base, over]; }
              const bare = docs.setDocumentSelection(docs.createDocument({ id, name: 'Refusal', width, height, layers: list }),
                selections.rasterizeRectangle({ x: 1, y: 1, w: 3, h: 2 }, { width, height, antialias: false }));
              const without = renderer.readCompositePixelsSrgb(bare).data.slice();
              const added = areas.addAdjustments(bare, target, [invert(`${id}-area`)]);
              if (!added.ok) throw new Error(added.message);
              // Everything the frame needs besides the area is on the card before it starts refusing.
              const compiled = areas.addAdjustments(bare, target, [invert(`${id}-warm`)]);
              if (!compiled.ok) throw new Error(compiled.message);
              const wanted = renderer.readCompositePixelsSrgb(compiled.document).data.slice();
              renderer.readCompositePixelsSrgb(bare);
              const before = refusals;
              const held = renderer as unknown as { ops: { areaTextures: { dispose(): void } } };
              held.ops.areaTextures.dispose();
              refuse = kind;
              const first = renderer.readCompositePixelsSrgb(added.document).data.slice();
              refuse = null;
              const second = renderer.readCompositePixelsSrgb(added.document).data.slice();
              out.push({ owner, kind, refused: refusals > before, plain: same(first, without), retried: same(second, wanted),
                differs: !same(wanted, without), error: gl.getError() });
            }
          }
        } finally {
          renderer.dispose();
        }
        return out;
      });
      expect(rows).toHaveLength(12);
      for (const row of rows) expect(row).toEqual({ ...row, refused: true, plain: true, retried: true, differs: true, error: 0 });
    } finally {
      await host.close();
    }
  }, 60_000);
});
