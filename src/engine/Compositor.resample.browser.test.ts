import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

type Pattern = 'edge' | 'noise' | 'lines';
interface Run {
  readonly kind: 'layer' | 'mask';
  readonly pattern: Pattern;
  readonly width: number;
  readonly height: number;
  readonly rect: { x: number; y: number; w: number; h: number };
  readonly nextWidth: number;
  readonly nextHeight: number;
  readonly throwOnInstall?: boolean;
}
interface Result {
  /** Raw texel values of the resampled drawable, bottom row first, as `readPixels` gives them. */
  readonly after: number[];
  /** The same resample through the old one-sample program, for the byte-identity pin. */
  readonly reference: number[];
  /** The layer's own texels before the resample, bottom row first. */
  readonly original: number[];
  readonly taps: number;
  readonly areas: number;
  readonly framebuffersLeft: number;
  readonly threw: boolean;
}

/**
 * Crop Layer and Replace Contents resample a layer or mask in place (`resampleDrawableToLayer`). On real WebGL2:
 * a cut-out's clear neighbour adds no dark rim, a shrunk mask keeps the average of its fine lines, and an opaque
 * layer gives exactly the bytes the one-sample copy gave.
 */
describe('Compositor.resampleDrawableToLayer on WebGL2', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  async function resample(run: Run): Promise<Result> {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      return await page.evaluate(async (input) => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const fbModule = await (0, eval)('import("/src/engine/gl/framebuffer.ts")') as typeof import('./gl/framebuffer');
        const downsample = await (0, eval)('import("/src/engine/gl/draftDownsample.ts")') as Partial<typeof import('./gl/draftDownsample')>;
        const canvas = document.createElement('canvas'); canvas.width = 8; canvas.height = 8;
        const renderer = new engine.Compositor(canvas);
        const gl = canvas.getContext('webgl2')!;
        const counts = { taps: 0, areas: 0 };
        const live = new Set<unknown>();
        const tapProto = downsample.CoverageTap?.prototype as { draw?: (...args: unknown[]) => void } | undefined;
        const tapDraw = tapProto?.draw;
        if (tapProto && tapDraw) tapProto.draw = function (this: unknown, ...args: unknown[]) { counts.taps += 1; return tapDraw.apply(this, args); };
        const areaProto = downsample.DraftDownsampler?.prototype as { draw?: (...args: unknown[]) => void } | undefined;
        const areaDraw = areaProto?.draw;
        if (areaProto && areaDraw) areaProto.draw = function (this: unknown, ...args: unknown[]) { counts.areas += 1; return areaDraw.apply(this, args); };
        const create = fbModule.Framebuffer.create;
        const destroy = fbModule.Framebuffer.prototype.destroy;
        fbModule.Framebuffer.create = function (...args: Parameters<typeof create>) { const made = create.apply(this, args); live.add(made); return made; };
        fbModule.Framebuffer.prototype.destroy = function (this: InstanceType<typeof fbModule.Framebuffer>) { live.delete(this); return destroy.call(this); };
        let seed = 9876;
        const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
        const { width, height } = input;
        const value = (x: number): [number, number] => {
          if (input.pattern === 'edge') return x < width / 2 ? [0, 0] : [255, 255];
          if (input.pattern === 'lines') return [x % 4 === 0 ? 255 : 0, 255];
          return [Math.floor(random() * 256), 255];
        };
        const image = document.createElement('canvas'); image.width = width; image.height = height;
        const context = image.getContext('2d')!;
        const pixels = context.createImageData(width, height);
        const coverage = new Float32Array(width * height);
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const [v, a] = value(x);
            const i = (y * width + x) * 4;
            pixels.data[i] = v; pixels.data[i + 1] = input.pattern === 'noise' ? Math.floor(random() * 256) : v; pixels.data[i + 2] = v; pixels.data[i + 3] = a;
            coverage[y * width + x] = v / 255;
          }
        }
        context.putImageData(pixels, 0, 0);
        const id = 'photo';
        renderer.uploadImageToLayer(id, image);
        if (input.kind === 'mask') renderer.uploadMaskDataTopDown(id, width, height, coverage);
        const internals = renderer as unknown as {
          resources: { getTexture(id: string): import('./gl/texture').Texture | null; getMask(id: string): import('./gl/texture').Texture | null; createLayerTexture: (...args: unknown[]) => unknown };
          resampleDraftTexture(source: unknown, target: unknown, rect: { x: number; y: number; width: number; height: number }): void;
        };
        const readRaw = (texture: import('./gl/texture').Texture): number[] => {
          const fb = new fbModule.Framebuffer(gl, texture, false);
          try {
            fb.bind();
            if (input.kind === 'mask') {
              const out = new Uint8Array(texture.width * texture.height * 4);
              gl.readPixels(0, 0, texture.width, texture.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
              return Array.from(out);
            }
            const out = new Float32Array(texture.width * texture.height * 4);
            gl.readPixels(0, 0, texture.width, texture.height, gl.RGBA, gl.FLOAT, out);
            return Array.from(out);
          } finally { fb.destroy(); }
        };
        const source = input.kind === 'mask' ? internals.resources.getMask(id)! : internals.resources.getTexture(id)!;
        // The old path, run directly: the one-sample program into a texture of the same format.
        const reference = create(gl, {
          width: input.nextWidth, height: input.nextHeight,
          internalFormat: source.internalFormat, format: source.format, type: source.type, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE,
        });
        internals.resampleDraftTexture(source, reference.texture, { x: input.rect.x, y: input.rect.y, width: input.rect.w, height: input.rect.h });
        const before = readRaw(reference.texture);
        const original = readRaw(source);
        destroy.call(reference);
        live.clear();
        let threw = false;
        if (input.throwOnInstall) {
          internals.resources.createLayerTexture = () => { throw new Error('out of memory'); };
        }
        try {
          renderer.resampleDrawableToLayer(id, input.kind, input.rect, input.nextWidth, input.nextHeight);
        } catch {
          threw = true;
        }
        const resampled = input.kind === 'mask' ? internals.resources.getMask(id)! : internals.resources.getTexture(id)!;
        const after = threw ? [] : readRaw(resampled);
        fbModule.Framebuffer.create = create;
        fbModule.Framebuffer.prototype.destroy = destroy;
        if (tapProto && tapDraw) tapProto.draw = tapDraw;
        if (areaProto && areaDraw) areaProto.draw = areaDraw;
        renderer.dispose();
        return { after, reference: before, original, taps: counts.taps, areas: counts.areas, framebuffersLeft: live.size, threw };
      }, run);
    } finally {
      await page.close();
    }
  }

  const texel = (values: readonly number[], width: number, x: number, row: number) => values.slice((row * width + x) * 4, (row * width + x) * 4 + 4);

  it('adds no dark rim where a cut-out turns clear on a half-pixel crop', async () => {
    // Clear black left of column 32, opaque white from it; a crop that starts half a pixel in samples between them.
    const result = await resample({ kind: 'layer', pattern: 'edge', width: 64, height: 8, rect: { x: 0.5, y: 0, w: 63, h: 8 }, nextWidth: 63, nextHeight: 8 });
    expect(result.taps).toBeGreaterThan(0);
    const [r, g, b, a] = texel(result.after, 63, 31, 4);
    // The old copy averaged the hidden black in: (0.5, 0.5, 0.5, 0.5) in linear light.
    expect(a).toBeCloseTo(0.5, 2);
    expect(Math.min(r!, g!, b!)).toBeGreaterThan(0.99);
    expect(texel(result.reference, 63, 31, 4)[0]).toBeLessThan(0.6);
    expect(result.framebuffersLeft).toBe(0);
  }, 120_000);

  it('gives an opaque layer exactly the old bytes on half-pixel and whole-pixel crops', async () => {
    const half = await resample({ kind: 'layer', pattern: 'noise', width: 96, height: 40, rect: { x: 10.5, y: 3.25, w: 70, h: 30 }, nextWidth: 70, nextHeight: 30 });
    expect(half.taps).toBeGreaterThan(0);
    expect(half.after).toEqual(half.reference);
    const whole = await resample({ kind: 'layer', pattern: 'noise', width: 96, height: 40, rect: { x: 10, y: 3, w: 70, h: 30 }, nextWidth: 70, nextHeight: 30 });
    expect(whole.after).toEqual(whole.reference);
    // A whole-pixel crop is a move, not a resample: every texel is the original one, on software GL as well.
    // Rows count from the bottom: 40 rows less the 3 above and 30 inside the crop leaves 7 below it.
    const cropped = Array.from({ length: 30 }, (_, row) => whole.original.slice(((row + 7) * 96 + 10) * 4, ((row + 7) * 96 + 80) * 4)).flat();
    expect(whole.after).toEqual(cropped);
  }, 120_000);

  it('keeps the average of fine mask lines when Replace Contents shrinks a mask', async () => {
    // One lit column in four: a 4:1 shrink must read a quarter everywhere, not whichever column a sample lands on.
    const result = await resample({ kind: 'mask', pattern: 'lines', width: 64, height: 64, rect: { x: 0, y: 0, w: 64, h: 64 }, nextWidth: 16, nextHeight: 16 });
    expect(result.areas).toBeGreaterThan(0);
    const reds = result.after.filter((_, i) => i % 4 === 0);
    expect(Math.min(...reds)).toBeGreaterThanOrEqual(62);
    expect(Math.max(...reds)).toBeLessThanOrEqual(66);
    expect(result.framebuffersLeft).toBe(0);
  }, 120_000);

  it('keeps a mask upscale and the clear fill outside an offset mask as they were', async () => {
    const up = await resample({ kind: 'mask', pattern: 'lines', width: 32, height: 32, rect: { x: -8, y: 0, w: 32, h: 32 }, nextWidth: 48, nextHeight: 48 });
    expect(up.after).toEqual(up.reference);
  }, 120_000);

  it('destroys its scratch framebuffer when installing the result throws', async () => {
    const result = await resample({ kind: 'layer', pattern: 'edge', width: 64, height: 8, rect: { x: 0.5, y: 0, w: 63, h: 8 }, nextWidth: 63, nextHeight: 8, throwOnInstall: true });
    expect(result.threw).toBe(true);
    expect(result.framebuffersLeft).toBe(0);
  }, 120_000);
});
