import { startModuleBrowser } from '@/test/moduleBrowser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const cases = ['raster-clip', 'raster-mask', 'adjustment-clip', 'adjustment-mask',
  'style-color', 'style-gradient', 'style-bevel'] as const;
type Scenario = typeof cases[number];

describe('pooled framebuffer reuse after optional sampler bindings', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;

  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);

  afterAll(async () => {
    await host?.close();
  }, 60_000);

  it.each([false, true])('renders a clipped run followed by nested pass-through groups (RGBA8: %s)', async fallback => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async forceFallback => {
        const [{ Compositor }, docs, layers] = await Promise.all([
          (0, eval)('import("/src/engine/Compositor.ts")'),
          (0, eval)('import("/src/model/Document.ts")'),
          (0, eval)('import("/src/model/Layer.ts")'),
        ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer')];
        const width = 2;
        const height = 2;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl) throw new Error('WebGL2 unavailable');
        const extension = gl.getExtension.bind(gl);
        if (forceFallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
        const renderer = new Compositor(canvas);
        try {
          const base = layers.createRasterLayer({ id: 'base', name: 'Base', width, height });
          const clipped = layers.createRasterLayer({ id: 'clipped', name: 'Clipped', width, height, clipToBelow: true });
          const outer = layers.createGroupLayer({ id: 'outer', name: 'Outer', width, height, blendMode: 'pass-through' });
          const inner = layers.createGroupLayer({ id: 'inner', name: 'Inner', width, height, parentId: outer.id, blendMode: 'pass-through' });
          const first = layers.createRasterLayer({ id: 'first', name: 'First', width, height, parentId: inner.id });
          const last = layers.createRasterLayer({ id: 'last', name: 'Last', width, height, parentId: inner.id });
          const colors = [[base, [255, 0, 0, 255]], [clipped, [0, 255, 0, 255]],
            [first, [255, 0, 0, 255]], [last, [0, 0, 255, 255]]] as const;
          for (const [layer, color] of colors) {
            renderer.uploadPixelsToLayer(layer.id, width, height, Uint8Array.from({ length: width * height * 4 }, (_, index) => color[index % 4]!));
          }
          const model = docs.createDocument({ id: 'document', name: 'Document', width, height,
            layers: [base, clipped, outer, inner, first, last] });
          const pixels = Array.from(renderer.readCompositePixelsSrgb(model).data);
          return { pixels, glError: gl.getError(), deep: renderer.deepColorReadbackSupported() };
        } finally {
          renderer.dispose();
        }
      }, fallback);
      expect(result.deep).toBe(!fallback);
      expect(result.glError).toBe(0);
      expect(result.pixels).toEqual([0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255]);
    } finally {
      await page.close();
    }
  }, 60_000);

  for (const fallback of [false, true]) for (const scenario of cases) {
    it(`${scenario} uses safe samplers after reuse in ${fallback ? 'RGBA8' : 'RGBA16F'}`, async () => {
      const page = await host.browser.newPage();
      try {
        await page.goto(host.url);
        const result = await page.evaluate(async ({ fallback: forceFallback, scenario: selected }) => {
          const [{ Compositor }, docs, layers] = await Promise.all([
            (0, eval)('import("/src/engine/Compositor.ts")'),
            (0, eval)('import("/src/model/Document.ts")'),
            (0, eval)('import("/src/model/Layer.ts")'),
          ]) as [typeof import('./Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer')];
          type Framebuffer = import('./gl/framebuffer').Framebuffer;
          type Texture = import('./gl/texture').Texture;
          type Layer = import('@/model/Layer').Layer;
          type Document = import('@/model/Document').Document;
          type Program = import('./gl/program').Program;
          type Pool = import('./gl/fboPool').FboPool;
          type StyleRenderer = {
            styleOverProgram: Program;
            styleGradientOverProgram: Program;
            styleBevelOverProgram: Program;
            compositeStyleOver: (base: Framebuffer, target: Framebuffer, style: Texture, color: [number, number, number], opacity: number, clip: Texture | null) => void;
            compositeGradientOver: (base: Framebuffer, target: Framebuffer, style: Texture, color1: [number, number, number], color2: [number, number, number], angle: number, opacity: number, clip: Texture | null) => void;
            compositeBevelOver: (base: Framebuffer, target: Framebuffer, style: Texture, highlight: [number, number, number], shadow: [number, number, number], opacity: number, clip: Texture | null) => void;
          };
          type Access = {
            pool: Pool;
            compositeProgram: Program;
            adjustmentMixProgram: Program;
            layerStyles: StyleRenderer;
            ops: { applyEffects: (...args: unknown[]) => Framebuffer; release: (result: Framebuffer) => void };
            drawTextureLayer: (base: Framebuffer, target: Framebuffer, image: Texture, layer: Layer, document: Document, layerIsDocument: boolean, clip: Texture | null) => boolean;
            drawAdjustmentLayer: (base: Framebuffer, target: Framebuffer, layer: Layer, document: Document, variant: 'full', clip: Texture | null) => boolean;
            readTextureSrgb: (texture: Texture, width: number, height: number, mask: boolean) => { data: Uint8Array };
          };
          const width = 2;
          const height = 2;
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
          if (!gl) throw new Error('WebGL2 unavailable');
          const extension = gl.getExtension.bind(gl);
          if (forceFallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
          const renderer = new Compositor(canvas);
          const access = renderer as unknown as Access;
          try {
            const base = access.pool.acquire(width, height);
            const warm = access.pool.acquire(width, height);
            const seed = access.pool.acquire(width, height);
            const effect = access.pool.acquire(width, height);
            const clear = (target: Framebuffer, color: [number, number, number, number]) => {
              target.bind();
              gl.clearColor(...color);
              gl.clear(gl.COLOR_BUFFER_BIT);
            };
            clear(base, [0, 0, 0, 1]);
            clear(warm, [0, 0, 0, 0]);
            clear(seed, [1, 1, 1, 1]);
            clear(effect, selected === 'style-bevel' ? [1, 0, 0, 1] : [1, 1, 1, 1]);
            renderer.uploadPixelsToLayer('raster', width, height, new Uint8Array(width * height * 4).fill(255));
            const image = renderer.resources.getTexture('raster');
            if (!image) throw new Error('Raster texture unavailable');
            const raster = layers.createRasterLayer({ id: 'raster', name: 'Raster', width, height, hasMask: selected === 'raster-mask' });
            const adjustment = layers.createAdjustmentLayer({ id: 'adjustment', name: 'Adjustment', width, height,
              effects: [{ id: 'exposure', type: 'exposure', enabled: true, params: { exposure: 1, blackLevel: 0 } }] });
            adjustment.hasMask = selected === 'adjustment-mask';
            const model = docs.createDocument({ id: 'document', name: 'Document', width, height, layers: [raster] });
            const maskCase = selected.endsWith('-mask');
            let activeMask: Texture | null = maskCase ? seed.texture : null;
            const getMask = renderer.resources.getMask.bind(renderer.resources);
            renderer.resources.getMask = id => id === 'raster' || id === 'adjustment' ? activeMask : getMask(id);
            access.ops.applyEffects = () => effect;
            access.ops.release = () => {};
            const style = access.layerStyles;
            let program: Program;
            let sampler: string;
            let unit: number;
            let expected: number[];
            let draw: (target: Framebuffer, clip: Texture | null) => void;
            if (selected.startsWith('raster-')) {
              program = access.compositeProgram;
              sampler = maskCase ? 'uMask' : 'uClipBase';
              unit = maskCase ? 2 : 3;
              expected = [255, 255, 255, 255];
              draw = (target, clip) => { access.drawTextureLayer(base, target, image, raster, model, false, clip); };
            } else if (selected.startsWith('adjustment-')) {
              program = access.adjustmentMixProgram;
              sampler = maskCase ? 'uMask' : 'uClipBase';
              unit = maskCase ? 3 : 2;
              expected = [255, 255, 255, 255];
              draw = (target, clip) => { access.drawAdjustmentLayer(base, target, adjustment, model, 'full', clip); };
            } else {
              sampler = 'uClipBase';
              unit = 2;
              if (selected === 'style-color') {
                program = style.styleOverProgram;
                expected = [255, 0, 0, 255];
                draw = (target, clip) => style.compositeStyleOver(base, target, effect.texture, [1, 0, 0], 1, clip);
              } else if (selected === 'style-gradient') {
                program = style.styleGradientOverProgram;
                expected = [255, 0, 0, 255];
                draw = (target, clip) => style.compositeGradientOver(base, target, effect.texture, [1, 0, 0], [1, 0, 0], 0, 1, clip);
              } else {
                program = style.styleBevelOverProgram;
                expected = [255, 255, 255, 255];
                draw = (target, clip) => style.compositeBevelOver(base, target, effect.texture, [1, 1, 1], [0, 0, 0], 1, clip);
              }
            }
            draw(warm, maskCase ? null : seed.texture);
            const warmError = gl.getError();
            const location = gl.getUniformLocation(program.handle, sampler);
            if (!location) throw new Error(`Sampler unavailable: ${sampler}`);
            const seededUnit = gl.getUniform(program.handle, location) as number;
            access.pool.release(seed);
            const reused = access.pool.acquire(width, height);
            const reusedSameTarget = reused === seed;
            activeMask = null;
            draw(reused, null);
            const drawError = gl.getError();
            const resolvedUnit = gl.getUniform(program.handle, location) as number;
            const pixels = Array.from(access.readTextureSrgb(reused.texture, width, height, false).data);
            clear(reused, [0, 0, 0, 0]);
            activeMask = maskCase ? reused.texture : null;
            draw(warm, maskCase ? null : reused.texture);
            const restoredError = gl.getError();
            const restoredUnit = gl.getUniform(program.handle, location) as number;
            const flagLocation = gl.getUniformLocation(program.handle, maskCase ? 'uHasMask' : 'uHasClipBase');
            if (!flagLocation) throw new Error('Optional sampler flag unavailable');
            const restoredFlag = gl.getUniform(program.handle, flagLocation) as number;
            const restoredPixels = Array.from(access.readTextureSrgb(warm.texture, width, height, false).data);
            return { deep: renderer.deepColorReadbackSupported(), warmError, drawError, seededUnit, resolvedUnit,
              restoredError, restoredUnit, restoredFlag, restoredPixels, unit, reusedSameTarget, pixels, expected };
          } finally {
            renderer.dispose();
          }
        }, { fallback, scenario: scenario as Scenario });
        expect(result.deep).toBe(!fallback);
        expect(result.warmError).toBe(0);
        expect(result.seededUnit).toBe(result.unit);
        expect(result.reusedSameTarget).toBe(true);
        expect(result.drawError).toBe(0);
        expect(result.resolvedUnit).toBe(0);
        expect(result.restoredError).toBe(0);
        expect(result.restoredUnit).toBe(result.unit);
        expect(result.restoredFlag).toBe(1);
        for (let offset = 0; offset < result.pixels.length; offset += 4) {
          expect(result.pixels.slice(offset, offset + 4)).toEqual(result.expected);
          expect(result.restoredPixels.slice(offset, offset + 4)).toEqual([0, 0, 0, 255]);
        }
      } finally {
        await page.close();
      }
    }, 60_000);
  }
});
