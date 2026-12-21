import { startModuleBrowser } from '@/test/moduleBrowser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// A layer whose top half is dark and bottom half bright. A selection over one
// half must give that half's histogram from both the sync readback and the
// async PBO readback (whose rows arrive bottom-up), including when the layer is
// offset from the document origin.
describe('layer histogram follows the selection rows', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it('reads the selected half on the sync and async paths', async () => {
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
        context.fillStyle = '#202020';
        context.fillRect(0, 0, width, height / 2);
        context.fillStyle = '#e0e0e0';
        context.fillRect(0, height / 2, width, height / 2);

        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const compositor = new Compositor(canvas);
        const base = createRasterLayer({ id: 'hist-sel', name: 'Histogram selection', width, height });
        compositor.uploadImageToLayer(base.id, source);

        // Selection over document rows [from, to) of a docHeight-tall document.
        const selection = (docHeight: number, from: number, to: number) => {
          const data = new Float32Array(width * docHeight);
          data.fill(1, from * width, to * width);
          return { id: `sel-${from}-${to}`, width, height: docHeight, data, bounds: null, feather: 0 };
        };
        type Hist = { luminance: Uint32Array; sampleCount: number } | null;
        const summary = (histogram: Hist) => {
          if (!histogram) return null;
          let dark = 0;
          let bright = 0;
          histogram.luminance.forEach((count, bin) => { if (bin < 128) dark += count; else bright += count; });
          return { dark, bright, sampleCount: histogram.sampleCount };
        };
        const both = async (layer: typeof base, sel: ReturnType<typeof selection> | null) => ({
          sync: summary(compositor.captureLayerHistogram(layer, 256, 192, sel)),
          async: summary(await compositor.captureLayerHistogramAsync(layer, 256, 192, undefined, sel)),
        });

        const offsetLayer = { ...base, offset: { x: 0, y: 32 } };
        return {
          none: await both(base, null),
          top: await both(base, selection(height, 0, height / 2)),
          bottom: await both(base, selection(height, height / 2, height)),
          // Layer moved down 32 px in a 128-px document: document rows 32-64 are its dark top half.
          offsetTop: await both(offsetLayer, selection(128, 32, 64)),
          // Document rows 0-32 sit above the offset layer: no sample is selected, so the whole layer is measured.
          offsetMiss: await both(offsetLayer, selection(128, 0, 32)),
        };
      });

      const half = (width: number, height: number) => (width * height) / 2;
      const selectedHalf = half(80, 64);
      for (const path of ['sync', 'async'] as const) {
        expect(result.none[path]).toEqual({ dark: half(80, 64), bright: half(80, 64), sampleCount: 80 * 64 });
        expect(result.top[path]).toEqual({ dark: selectedHalf, bright: 0, sampleCount: selectedHalf });
        expect(result.bottom[path]).toEqual({ dark: 0, bright: selectedHalf, sampleCount: selectedHalf });
        expect(result.offsetTop[path]).toEqual({ dark: selectedHalf, bright: 0, sampleCount: selectedHalf });
        expect(result.offsetMiss[path]).toEqual(result.none[path]);
      }
    } finally { await page.close(); }
  }, 60_000);
});
