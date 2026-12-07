import { startModuleBrowser } from '@/test/moduleBrowser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// A layer whose top half is red and bottom half is blue must give a thumbnail
// with red on top, the same row order as the layer's own pixel readback.
describe('layer thumbnail row order', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it('keeps the top of the layer at the top of the sync and async thumbnails', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const { Compositor } = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const { createRasterLayer } = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const width = 80;
        const height = 64;
        const source = document.createElement('canvas');
        source.width = width;
        source.height = height;
        const context = source.getContext('2d')!;
        context.fillStyle = '#ff0000';
        context.fillRect(0, 0, width, height / 2);
        context.fillStyle = '#0000ff';
        context.fillRect(0, height / 2, width, height / 2);

        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const compositor = new Compositor(canvas);
        const layer = createRasterLayer({ id: 'row-order', name: 'Row order', width, height });
        compositor.uploadImageToLayer(layer.id, source);

        const decode = async (url: string | null) => {
          if (!url) return null;
          const image = new Image();
          image.src = url;
          await image.decode();
          const target = document.createElement('canvas');
          target.width = image.width;
          target.height = image.height;
          const targetContext = target.getContext('2d')!;
          targetContext.drawImage(image, 0, 0);
          const top = Array.from(targetContext.getImageData(Math.floor(image.width / 2), 2, 1, 1).data);
          const bottom = Array.from(targetContext.getImageData(Math.floor(image.width / 2), image.height - 3, 1, 1).data);
          return { top, bottom };
        };
        const pixels = compositor.readLayerPixelsSrgb(layer)!;
        const pixelAt = (y: number) => Array.from(pixels.data.subarray((y * width + width / 2) * 4, (y * width + width / 2) * 4 + 4));
        const sync = await decode(compositor.captureLayerThumbnail(layer, false, 40, 32));
        const asyncThumb = await decode(await compositor.captureLayerThumbnailAsync(layer, false, 40, 32));
        return { readbackTop: pixelAt(2), readbackBottom: pixelAt(height - 3), sync, asyncThumb };
      });
      const red = [255, 0, 0, 255];
      const blue = [0, 0, 255, 255];
      expect(result.readbackTop).toEqual(red);
      expect(result.readbackBottom).toEqual(blue);
      expect(result.sync).toEqual({ top: red, bottom: blue });
      expect(result.asyncThumb).toEqual({ top: red, bottom: blue });
    } finally { await page.close(); }
  }, 60_000);
});
