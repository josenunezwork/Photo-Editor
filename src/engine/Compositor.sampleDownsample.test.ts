import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

type Reader = 'layer' | 'composite';
interface Run {
  readonly reader: Reader;
  readonly pattern: 'edge' | 'noise';
  readonly width: number;
  readonly height: number;
  readonly maxEdge: number;
  /** Adds a half-opacity copy on top so the composite path, not the single-layer shortcut, is read. */
  readonly stacked?: boolean;
}
interface Result {
  readonly width: number;
  readonly height: number;
  readonly data: number[];
  /** The same read through the old one-sample path, for the byte-identity pin. */
  readonly reference: number[];
  readonly taps: number;
  readonly framebuffersLeft: number;
}

/**
 * Filter previews (`readLayerSampleSrgb`) and scopes (`captureCompositeSample`) shrink a big photo for a quick read.
 * On real WebGL2: a cut-out's clear neighbour adds no dark rim, and an opaque photo reads exactly the old bytes, so
 * every measurement built on these samples is unchanged for opaque photos.
 */
describe('Compositor sample downsampling on WebGL2', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  async function read(run: Run): Promise<Result> {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      return await page.evaluate(async (input) => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const fbModule = await (0, eval)('import("/src/engine/gl/framebuffer.ts")') as typeof import('./gl/framebuffer');
        const downsample = await (0, eval)('import("/src/engine/gl/draftDownsample.ts")') as Partial<typeof import('./gl/draftDownsample')>;
        const canvas = document.createElement('canvas'); canvas.width = 8; canvas.height = 8;
        const renderer = new engine.Compositor(canvas);
        const gl = canvas.getContext('webgl2')!;
        let taps = 0;
        const tapProto = downsample.CoverageTap?.prototype as { draw?: (...args: unknown[]) => void } | undefined;
        const tapDraw = tapProto?.draw;
        if (tapProto && tapDraw) tapProto.draw = function (this: unknown, ...args: unknown[]) { taps += 1; return tapDraw.apply(this, args); };
        const live = new Set<unknown>();
        const create = fbModule.Framebuffer.create;
        const destroy = fbModule.Framebuffer.prototype.destroy;
        let seed = 4242;
        const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
        const { width, height } = input;
        const image = document.createElement('canvas'); image.width = width; image.height = height;
        const context = image.getContext('2d')!;
        const pixels = context.createImageData(width, height);
        // Edge: clear black left of column 297, opaque white from it; a 600 -> 100 read samples column 49 between them.
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const i = (y * width + x) * 4;
            const clear = input.pattern === 'edge' && x < 297;
            for (let c = 0; c < 3; c += 1) pixels.data[i + c] = input.pattern === 'edge' ? (clear ? 0 : 255) : Math.floor(random() * 256);
            pixels.data[i + 3] = clear ? 0 : 255;
          }
        }
        context.putImageData(pixels, 0, 0);
        const photo = layers.createRasterLayer({ id: 'photo', name: 'photo', width, height });
        renderer.uploadImageToLayer(photo.id, image);
        const list = [photo];
        if (input.stacked) {
          const copy = { ...layers.createRasterLayer({ id: 'copy', name: 'copy', width, height }), opacity: 0.5 };
          renderer.uploadImageToLayer(copy.id, image);
          list.push(copy);
        }
        const model = docs.createDocument({ name: 'sample', width, height, layers: list });
        const internals = renderer as unknown as {
          resources: { getTexture(id: string): import('./gl/texture').Texture | null };
          readTextureSrgb(texture: unknown, width: number, height: number, maskOnly: boolean): { width: number; height: number; data: Uint8Array };
          composite(document: unknown): { texture: import('./gl/texture').Texture };
        };
        fbModule.Framebuffer.create = function (...args: Parameters<typeof create>) { const made = create.apply(this, args); live.add(made); return made; };
        fbModule.Framebuffer.prototype.destroy = function (this: InstanceType<typeof fbModule.Framebuffer>) { live.delete(this); return destroy.call(this); };
        const sample = input.reader === 'layer'
          ? renderer.readLayerSampleSrgb(photo, input.maxEdge)!.pixels
          : renderer.captureCompositeSample(model, input.maxEdge);
        fbModule.Framebuffer.create = create;
        fbModule.Framebuffer.prototype.destroy = destroy;
        if (tapProto && tapDraw) tapProto.draw = tapDraw;
        const framebuffersLeft = [...live].filter((made) => (made as { texture: { width: number } }).texture.width !== width).length;
        // The old path: one bilinear sample per pixel straight from the source.
        const source = input.reader === 'composite' && input.stacked ? internals.composite(model).texture : internals.resources.getTexture(photo.id)!;
        source.setFilter(gl.LINEAR);
        const reference = internals.readTextureSrgb(source, sample.width, sample.height, false);
        source.setFilter(gl.NEAREST);
        renderer.dispose();
        return { width: sample.width, height: sample.height, data: Array.from(sample.data), reference: Array.from(reference.data), taps, framebuffersLeft };
      }, run);
    } finally {
      await page.close();
    }
  }

  // Column 49 straddles the cut-out edge: some coverage, and its colour must be the white it covers, not grey.
  const rimColumn = (result: Result) => {
    const texels = [];
    for (let y = 0; y < result.height; y += 1) texels.push(result.data.slice((y * result.width + 49) * 4, (y * result.width + 49) * 4 + 4));
    return texels;
  };

  it.each<[Reader, boolean]>([['layer', false], ['composite', true]])('adds no dark rim on a cut-out edge (%s)', async (reader, stacked) => {
    const result = await read({ reader, pattern: 'edge', width: 600, height: 60, maxEdge: 100, stacked });
    expect(result.width).toBe(100);
    for (const [r, g, b, a] of rimColumn(result)) {
      expect(a).toBeGreaterThan(0);
      expect(a).toBeLessThan(255);
      expect(Math.min(r!, g!, b!)).toBeGreaterThanOrEqual(254);
    }
    expect(result.taps).toBeGreaterThan(0);
    expect(result.framebuffersLeft).toBe(0);
  }, 120_000);

  // 1000 x 667 and 3000 x 2000 are the 3:2 sizes where a flipped-row sample differed from the old one by a float step.
  it.each<[Reader, boolean, number, number, number, number]>([
    ['layer', false, 900, 600, 256, 171], ['composite', false, 900, 600, 256, 171], ['composite', true, 900, 600, 256, 171],
    ['layer', false, 1000, 667, 256, 171], ['composite', true, 1000, 667, 256, 171], ['layer', false, 3000, 2000, 640, 427],
  ])('reads an opaque photo as exactly the old bytes (%s, stacked %s, %i x %i)', async (reader, stacked, width, height, maxEdge, sampleHeight) => {
    const result = await read({ reader, pattern: 'noise', width, height, maxEdge, stacked });
    expect(result.taps).toBeGreaterThan(0);
    expect(result.data.length).toBe(maxEdge * sampleHeight * 4);
    // Counted, not compared with toEqual: a diff of 175k numbers takes minutes to print.
    expect(result.data.filter((value, i) => value !== result.reference[i]).length).toBe(0);
  }, 120_000);
});
